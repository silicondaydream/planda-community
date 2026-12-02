/**
 * Edits made offline, kept on this device until they're saved (so closing the tab in
 * airplane mode loses nothing). `base` and `rev` are what the edits started from: when
 * the app opens again it saves them from there, and if the account moved on meanwhile
 * the usual 409 merge (merge3) brings both together.
 */
export interface Waiting<T> {
  state: T;
  base: T | null;
  rev: number;
}

const key = (app: string) => `planda:outbox`;

export function keepWaiting<T>(app: string, w: Waiting<T>) {
  try {
    localStorage.setItem(key(app), JSON.stringify(w));
  } catch {
    // Private mode or full: they still save once you're back, if the tab stays open.
  }
}

export function readWaiting<T>(app: string): Waiting<T> | null {
  try {
    const w = JSON.parse(localStorage.getItem(key(app)) ?? 'null') as Waiting<T> | null;
    return w && typeof w === 'object' && 'state' in w && typeof w.rev === 'number' ? w : null;
  } catch {
    return null;
  }
}

export function clearWaiting(app: string) {
  try {
    localStorage.removeItem(key(app));
  } catch {
    // Nothing kept.
  }
}
