import { useRef } from 'preact/hooks';

/**
 * Drag to reorder, by mouse, pen or finger, with one code path (Pointer Events).
 *
 * It starts from a grip handle (`touch-action: none`), so a finger on the handle
 * drags at once while a finger anywhere else still scrolls the page as usual. Rows
 * carry `data-drag-id`; the areas they can land in (a list's sections) carry
 * `data-drop-section`. A floating copy follows the pointer, a line shows where it
 * will land, and the page scrolls near the top and bottom edges. With the handle
 * focused, ↑ and ↓ move the item instead.
 */

export interface DropAt {
  /** The section it lands in ('' = the top of the list). */
  section: string;
  /** The item it lands before, or null for the end of the section. */
  before: string | null;
}

interface Drag {
  id: string;
  pointerId: number;
  row: HTMLElement;
  ghost: HTMLElement;
  dx: number;
  dy: number;
  x: number;
  y: number;
  at: DropAt | null;
  marked: HTMLElement | null;
  frame: number;
  /** Where it was picked up: the page only scrolls once it has really moved. */
  y0: number;
  moved: boolean;
  /** List view: where across to look for rows (the grip sits outside them, in the gutter). */
  midX: number;
}

const EDGE = 72;

/** The visible band between the sticky top bar and the phone's tab bar. */
function band() {
  const tabbar = document.querySelector<HTMLElement>('.tabbar');
  const bar = document.querySelector<HTMLElement>('.top-bar');
  const visible = (el: HTMLElement | null) => el && el.offsetParent !== null && getComputedStyle(el).display !== 'none';
  return {
    top: visible(bar) ? bar!.getBoundingClientRect().bottom : 0,
    bottom: visible(tabbar) ? tabbar!.getBoundingClientRect().top : window.innerHeight,
  };
}

export function useDragSort({
  enabled,
  grid,
  across,
  onDrop,
  onStep,
}: {
  enabled: boolean;
  /** Grid view: before/after is read across, not down. */
  grid?: boolean;
  /** Lists side by side (Planda's note columns): find the list under the pointer, not under the row's middle. */
  across?: boolean;
  onDrop: (id: string, at: DropAt) => void;
  /** Keyboard: move one place up (-1) or down (+1). */
  onStep: (id: string, by: -1 | 1) => void;
}) {
  const drag = useRef<Drag | null>(null);

  const unmark = (d: Drag) => {
    d.marked?.classList.remove('drop-before', 'drop-after', 'drop-into');
    d.marked = null;
  };

  /** Where the pointer is now: over a row (before or after it) or a section. */
  const hitTest = (d: Drag) => {
    unmark(d);
    d.at = null;
    // Under the bars, read what's just inside them: that's where things are passing.
    const { top, bottom } = band();
    const hy = Math.min(Math.max(d.y, top + 4), bottom - 4);
    const hx = grid || across ? d.x : d.midX;
    const el = document.elementFromPoint(hx, hy) as HTMLElement | null;
    const zone = el?.closest<HTMLElement>('[data-drop-section]');
    if (!zone) return;
    const section = zone.dataset.dropSection ?? '';
    const row = el?.closest<HTMLElement>('[data-drag-id]');
    if (row && row !== d.row && zone.contains(row)) {
      const r = row.getBoundingClientRect();
      const before = grid ? d.x < r.left + r.width / 2 : hy < r.top + r.height / 2;
      const rows = [...zone.querySelectorAll<HTMLElement>('[data-drag-id]')].filter((x) => x !== d.row);
      const next = rows[rows.indexOf(row) + 1];
      d.at = { section, before: before ? row.dataset.dragId! : (next?.dataset.dragId ?? null) };
      row.classList.add(before ? 'drop-before' : 'drop-after');
      d.marked = row;
    } else if (!row || row === d.row) {
      d.at = { section, before: null };
      // Over itself: it stays where it is.
      if (row === d.row) {
        const rows = [...zone.querySelectorAll<HTMLElement>('[data-drag-id]')];
        const next = rows[rows.indexOf(row) + 1];
        d.at = { section, before: next?.dataset.dragId ?? null };
        return;
      }
      zone.classList.add('drop-into');
      d.marked = zone;
    }
  };

  // Near the top or bottom of what's visible, scroll, faster the closer it gets. On
  // phones "the bottom" is the top of the tab bar, and the top is under the sticky bar.
  const tick = () => {
    const d = drag.current;
    if (!d) return;
    const edges = band();
    const top = edges.top + EDGE;
    const bottom = edges.bottom - EDGE;
    const speed = !d.moved ? 0 : d.y < top ? -Math.ceil((top - d.y) / 6) : d.y > bottom ? Math.ceil((d.y - bottom) / 6) : 0;
    if (speed) {
      window.scrollBy(0, speed);
      hitTest(d);
    }
    d.frame = requestAnimationFrame(tick);
  };

  const finish = (drop: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.frame);
    unmark(d);
    d.ghost.remove();
    d.row.classList.remove('drag-source');
    document.body.classList.remove('dragging');
    if (drop && d.at) onDrop(d.id, d.at);
  };

  return (id: string) => ({
    'data-grip': '',
    // A handle you can focus and move with the arrow keys: a button, to screen readers.
    role: 'button',
    tabIndex: enabled ? 0 : -1,
    'aria-label': enabled ? 'Drag to move. Or use the arrow keys.' : 'Switch to My order to rearrange',
    'aria-disabled': !enabled,
    onPointerDown: (e: PointerEvent) => {
      if (!enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const handle = e.currentTarget as HTMLElement;
      const row = handle.closest<HTMLElement>('[data-drag-id]');
      if (!row) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const r = row.getBoundingClientRect();
      const ghost = row.cloneNode(true) as HTMLElement;
      ghost.classList.add('drag-ghost');
      ghost.removeAttribute('data-drag-id');
      ghost.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;margin:0;pointer-events:none;z-index:200`;
      document.body.append(ghost);
      row.classList.add('drag-source');
      document.body.classList.add('dragging');
      navigator.vibrate?.(8);
      const d: Drag = { id, pointerId: e.pointerId, row, ghost, dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY, at: null, marked: null, frame: 0, y0: e.clientY, moved: false, midX: r.left + r.width / 2 };
      drag.current = d;
      d.frame = requestAnimationFrame(tick);
    },
    onPointerMove: (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      e.preventDefault();
      d.x = e.clientX;
      d.y = e.clientY;
      if (Math.abs(d.y - d.y0) > 12) d.moved = true;
      d.ghost.style.transform = `translate(${e.clientX - d.dx - parseFloat(d.ghost.style.left)}px, ${e.clientY - d.dy - parseFloat(d.ghost.style.top)}px) rotate(${grid ? 2 : 0.6}deg)`;
      hitTest(d);
    },
    onPointerUp: (e: PointerEvent) => drag.current?.pointerId === e.pointerId && finish(true),
    onPointerCancel: () => finish(false),
    onLostPointerCapture: () => finish(true),
    onKeyDown: (e: KeyboardEvent) => {
      if (!enabled) return;
      if (e.key === 'ArrowUp' || (grid && e.key === 'ArrowLeft')) {
        e.preventDefault();
        onStep(id, -1);
      } else if (e.key === 'ArrowDown' || (grid && e.key === 'ArrowRight')) {
        e.preventDefault();
        onStep(id, 1);
      } else if (e.key === 'Escape') finish(false);
    },
  });
}
