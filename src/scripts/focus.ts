/**
 * Dialogs and sheets, for keyboards and screen readers: while one is open, Tab stays in
 * it, the rest of the page is inert (not focusable, not read out), and when it closes,
 * focus goes back to what opened it. Used by the Sheet (src/shared/ui.tsx).
 */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** What can take the focus inside `root`, in order, skipping what can't be seen. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden], [inert]') && el.getClientRects().length > 0);
}

/** Open dialogs, innermost last: only the top one keeps the focus. */
const stack: HTMLElement[] = [];

/**
 * Holds the focus in `root` until the returned function is called. `first`: what to
 * focus at the start (default: something already focused inside, else the first field,
 * else the dialog itself).
 */
export function trapFocus(root: HTMLElement, first?: HTMLElement | null, opener?: HTMLElement | null): () => void {
  // What opened it (passed in when a field inside took the focus before this ran).
  const before = opener ?? (document.activeElement as HTMLElement | null);
  stack.push(root);
  // Everything else on the page sits behind it.
  const layer = [...document.body.children].find((c) => c.contains(root)) as HTMLElement | undefined;
  const made: HTMLElement[] = [];
  for (const el of [...document.body.children] as HTMLElement[]) {
    if (el === layer || el.hasAttribute('inert') || el.tagName === 'SCRIPT') continue;
    el.setAttribute('inert', '');
    made.push(el);
  }
  if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
  requestAnimationFrame(() => {
    if (root.contains(document.activeElement) && document.activeElement !== root) return;
    (first ?? focusables(root).find((el) => el.matches('input, select, textarea, [contenteditable="true"]')) ?? root).focus({ preventScroll: true });
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || stack[stack.length - 1] !== root) return;
    const list = focusables(root);
    if (!list.length) {
      e.preventDefault();
      return root.focus();
    }
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && (at <= 0 || !root.contains(document.activeElement))) {
      e.preventDefault();
      list[list.length - 1].focus();
    } else if (!e.shiftKey && (at === list.length - 1 || !root.contains(document.activeElement))) {
      e.preventDefault();
      list[0].focus();
    }
  };
  document.addEventListener('keydown', onKey, true);

  return () => {
    document.removeEventListener('keydown', onKey, true);
    const i = stack.lastIndexOf(root);
    if (i >= 0) stack.splice(i, 1);
    for (const el of made) el.removeAttribute('inert');
    if (before && document.contains(before)) before.focus({ preventScroll: true });
  };
}
