/** The query parameter that opens Planda at one thing: `?open=<kind>:<id>` (the calendar feed's links). */
export const OPEN_PARAM = 'open';

/**
 * Opened at one thing: which, if any. `take` also drops it from the address, so a
 * reload doesn't open it again.
 */
export function openTarget(take = false): { kind: string; id: string } | null {
  const q = new URLSearchParams(location.search);
  const raw = q.get(OPEN_PARAM);
  if (!raw) return null;
  if (take) {
    q.delete(OPEN_PARAM);
    const rest = q.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  }
  const at = raw.indexOf(':');
  return at > 0 ? { kind: raw.slice(0, at), id: raw.slice(at + 1) } : null;
}
