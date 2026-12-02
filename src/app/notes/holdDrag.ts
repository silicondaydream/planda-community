/**
 * Notes on phones and tablets: press and hold a line to pick it up, then drag it where it
 * goes (the same feel as the board's cards). No handles needed.
 *
 *  - Hold still for a moment (a little buzz where phones allow) and the line lifts.
 *    Moving before then is an ordinary scroll, untouched; a quick tap still puts you in
 *    the text.
 *  - While you're typing (the editor has the keyboard), lines aren't picked up: holding
 *    selects text as usual.
 *  - Once a line is lifted the page stops scrolling under the finger, and scrolls near
 *    the top and bottom of the screen instead.
 *  - The tap that ends a drag doesn't also land in the text.
 */

const HOLD_MS = 380;
const SLOP = 8;
const EDGE = 64;

interface Pending {
  block: HTMLElement;
  pointerId: number;
  x0: number;
  y0: number;
  timer: number;
}

interface Active {
  block: HTMLElement;
  id: string;
  pointerId: number;
  ghost: HTMLElement;
  dy: number;
  y: number;
  before: string | null | undefined;
  /** Over a page line it can go inside: that line's id. */
  into: string | null;
  marked: HTMLElement | null;
  frame: number;
  /** The finger has moved since the line lifted (only then does the page scroll). */
  moved: boolean;
  y0: number;
}

/** The part of the screen you can see: under the top bar, above the keyboard bar and tab bar. */
function band(): { top: number; bottom: number } {
  const vv = window.visualViewport;
  let top = vv ? vv.offsetTop : 0;
  let bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  for (const sel of ['.top-bar']) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el && el.offsetParent) top = Math.max(top, el.getBoundingClientRect().bottom);
  }
  for (const sel of ['.pd-kbd-bar', '.tabbar']) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el && el.offsetParent) bottom = Math.min(bottom, el.getBoundingClientRect().top);
  }
  return { top, bottom };
}

/** Wires hold-to-drag onto a notes editor. Returns a function that removes it. */
export interface Nesting {
  /** Whether line `id`, held at `y` over `row`, would go inside it (a page into a page). */
  into: (id: string, row: HTMLElement, y: number) => boolean;
  onInto: (id: string, intoLine: string) => void;
}

export function holdDrag(editor: HTMLElement, onMove: (id: string, before: string | null) => void, nesting?: Nesting): () => void {
  let pending: Pending | null = null;
  let active: Active | null = null;
  let swallowClick = false;

  const blocks = () => [...editor.querySelectorAll<HTMLElement>('.pd-block[data-drag-id]')];

  const clearPending = () => {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.block.classList.remove('pressing');
    pending = null;
  };

  const unmark = (a: Active) => {
    a.marked?.classList.remove('drop-before', 'drop-after', 'pd-drop-into');
    a.marked = null;
  };

  /** Which line the finger is over, and whether it goes before or after it. */
  const hitTest = (a: Active) => {
    unmark(a);
    a.before = undefined;
    a.into = null;
    const rows = blocks().filter((b) => b !== a.block);
    if (!rows.length) return;
    if (nesting) {
      const over = rows.find((row) => {
        const r = row.getBoundingClientRect();
        return a.y >= r.top && a.y <= r.bottom;
      });
      if (over && nesting.into(a.id, over, a.y)) {
        a.into = over.dataset.dragId!;
        over.classList.add('pd-drop-into');
        a.marked = over;
        return;
      }
    }
    let target = rows[rows.length - 1];
    let before = false;
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (a.y < r.top + r.height / 2) {
        target = row;
        before = true;
        break;
      }
    }
    const i = rows.indexOf(target);
    a.before = before ? target.dataset.dragId! : (rows[i + 1]?.dataset.dragId ?? null);
    target.classList.add(before ? 'drop-before' : 'drop-after');
    a.marked = target;
  };

  const begin = (p: Pending) => {
    const block = p.block;
    clearPending();
    const r = block.getBoundingClientRect();
    const ghost = block.cloneNode(true) as HTMLElement;
    ghost.classList.add('drag-ghost');
    ghost.removeAttribute('data-drag-id');
    ghost.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;margin:0;pointer-events:none;z-index:200`;
    document.body.append(ghost);
    block.classList.add('drag-source');
    document.body.classList.add('dragging');
    navigator.vibrate?.(10);
    // Nothing else is going on while a line is held: no text selected, no keyboard.
    window.getSelection()?.removeAllRanges();
    active = { block, id: block.dataset.dragId!, pointerId: p.pointerId, ghost, dy: p.y0 - r.top, y: p.y0, before: undefined, into: null, marked: null, frame: 0, moved: false, y0: p.y0 };
    active.frame = requestAnimationFrame(tick);
  };

  const move = (y: number) => {
    const a = active;
    if (!a) return;
    a.y = y;
    if (Math.abs(y - a.y0) > 12) a.moved = true;
    a.ghost.style.top = `${y - a.dy}px`;
    hitTest(a);
  };

  // Near the top or bottom of what you can see, scroll, gently, once the finger has moved.
  const tick = () => {
    const a = active;
    if (!a) return;
    if (a.moved) {
      const { top, bottom } = band();
      const speed = a.y < top + EDGE ? -Math.min(10, Math.ceil((top + EDGE - a.y) / 6)) : a.y > bottom - EDGE ? Math.min(10, Math.ceil((a.y - (bottom - EDGE)) / 6)) : 0;
      if (speed) {
        window.scrollBy(0, speed);
        hitTest(a);
      }
    }
    a.frame = requestAnimationFrame(tick);
  };

  const finish = (drop: boolean) => {
    const a = active;
    clearPending();
    if (!a) return;
    active = null;
    cancelAnimationFrame(a.frame);
    unmark(a);
    a.ghost.remove();
    a.block.classList.remove('drag-source');
    document.body.classList.remove('dragging');
    window.getSelection()?.removeAllRanges();
    swallowClick = true;
    window.setTimeout(() => (swallowClick = false), 400);
    if (drop && a.into) nesting?.onInto(a.id, a.into);
    else if (drop && a.before !== undefined) onMove(a.id, a.before);
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' || active) return;
    const target = e.target as HTMLElement;
    const block = target.closest<HTMLElement>('.pd-block[data-drag-id]');
    if (!block || !editor.contains(block)) return;
    // Checkboxes and task chips stay buttons (a page line can be held, to move it or put it inside another page).
    const control = target.closest('button, a, input, select');
    if (control && !control.matches('.pd-pagelink')) return;
    // While you're typing (the keyboard's up), holding selects text as usual.
    if (editor.querySelector('.ProseMirror-focused')) return;
    clearPending();
    const p: Pending = { block, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, timer: 0 };
    pending = p;
    block.classList.add('pressing');
    p.timer = window.setTimeout(() => pending === p && begin(p), HOLD_MS);
  };

  const onMovePointer = (e: PointerEvent) => {
    if (active && e.pointerId === active.pointerId) {
      e.preventDefault();
      move(e.clientY);
      return;
    }
    const p = pending;
    if (p && e.pointerId === p.pointerId && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > SLOP) clearPending();
  };

  const onUp = (e: PointerEvent) => {
    if (active && e.pointerId === active.pointerId) finish(true);
    else if (pending && e.pointerId === pending.pointerId) clearPending();
  };
  const onCancel = (e: PointerEvent) => {
    if (active && e.pointerId === active.pointerId) finish(false);
    else if (pending && e.pointerId === pending.pointerId) clearPending();
  };
  // Once a line is lifted the page mustn't scroll; a long press mustn't select or open the callout.
  const onTouchMove = (e: TouchEvent) => active && e.cancelable && e.preventDefault();
  const quiet = (e: Event) => (pending || active) && e.preventDefault();
  const onClick = (e: Event) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  };
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && finish(false);

  editor.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMovePointer, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  editor.addEventListener('contextmenu', quiet);
  editor.addEventListener('selectstart', quiet);
  editor.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey);
  return () => {
    finish(false);
    editor.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMovePointer);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    document.removeEventListener('touchmove', onTouchMove);
    editor.removeEventListener('contextmenu', quiet);
    editor.removeEventListener('selectstart', quiet);
    editor.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey);
  };
}
