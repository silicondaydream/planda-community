import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api';
import { merge3, same } from './merge';
import { clearWaiting, keepWaiting, readWaiting } from './outbox';

/**
 * Loading and keeping the app's data: the sign-in check, loading `/api/state`, saving
 * edits (debounced, with a revision so another tab's or device's edits are never
 * silently overwritten: they're merged), retrying when offline, and demo mode.
 *
 * An app gives it its empty data, a `normalise` that turns anything stored (or
 * imported) into valid data, and a sample for demo mode.
 */

export type Phase = 'checking' | 'signed-out' | 'offline' | 'ready';
export type SyncStatus = 'saved' | 'saving' | 'error';

export interface Toast {
  id: number;
  message: string;
  undo?: () => void;
}

export interface AppDataOptions<T> {
  /** The app's id. */
  id: string;
  empty: () => T;
  normalise: (raw: unknown) => T;
  /** The demo's data; `real` is yours, when loaded, so it can keep your settings. */
  sample: (real: T | null) => T;
  /** Where this device remembers demo mode (default `planda:demo`). */
  demoKey?: string;
  /**
   * Opened at one thing (a search hit): your own data, not the demo, when you have some
   * (and demo mode is switched off for next time too).
   */
  ownData?: () => boolean;
}

export interface AppData<T> {
  phase: Phase;
  /** What went wrong when the server couldn't be reached (empty when simply offline). */
  problem: string;
  data: T | null;
  /** Edit a copy of the data; the result is rendered and saved. */
  mutate: (edit: (draft: T) => void) => void;
  /** Replace all of it (import, erase). */
  replace: (next: T) => void;
  /** Saves now and waits until everything changed so far is on the server (before asking it to act on the data). */
  flush: () => Promise<void>;
  sync: SyncStatus;
  demo: boolean;
  /** First visit: demo mode came on by itself, so the banner says "Start for real". */
  firstVisit: boolean;
  setDemo: (on: boolean) => void;
  toast: Toast | null;
  showToast: (message: string, undo?: () => void) => void;
  dismissToast: () => void;
  retry: () => void;
  /** Today's date key, refreshed when the app comes back to the front. */
  day: string;
  /** How full the document is: its size as last saved or loaded, in bytes, of `limit`. */
  size: { bytes: number; limit: number };
}

/**
 * The most the document can hold (server/handler.ts MAX_BYTES; a D1 row holds 2 MB).
 * Past FULL_WARN of it, the app says so once; past it, the server refuses the save and
 * the edits wait on this device until there's room again.
 */
export const DOC_LIMIT = 2_000_000;
const FULL_WARN = 0.8;
const bytesOf = (text: string) => new TextEncoder().encode(text).length;

const SAVE_DELAY_MS = 500;
const RETRY_MS = 5000;

const today = () => new Date().toDateString();

export function useAppData<T>({ id, empty, normalise, sample, demoKey: demoKeyOption, ownData }: AppDataOptions<T>): AppData<T> {
  const [phase, setPhase] = useState<Phase>('checking');
  const [problem, setProblem] = useState('');
  const [data, setData] = useState<T | null>(null);
  const [sync, setSyncState] = useState<SyncStatus>('saved');
  const syncRef = useRef<SyncStatus>('saved');
  const setSync = (s: SyncStatus) => {
    syncRef.current = s;
    setSyncState(s);
  };
  const [demo, setDemoState] = useState(false);
  const [firstVisit, setFirstVisit] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [day, setDay] = useState(today);
  const [bytes, setBytes] = useState(0);
  /** Told once a session that it's getting full (or is full). */
  const warned = useRef(false);

  const url = '/api/state';
  const demoKey = demoKeyOption ?? `planda:demo`;

  // Save bookkeeping lives in refs so timers always see the latest values.
  const latest = useRef<T | null>(null);
  const rev = useRef(0);
  const dirty = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  /** Demo mode: sample data on screen, nothing saved. */
  const demoRef = useRef(false);
  /** The last copy this device knows the server has: what a merge starts from. */
  const base = useRef<T | null>(null);

  const showToast = (message: string, undo?: () => void) => setToast({ id: Date.now(), message, undo });

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.undo ? 5000 : 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  /* ---------- sign-in and loading ---------- */

  const goOffline = (status: number, body: { error?: string }) => {
    setProblem(status === 0 ? '' : (body.error ?? ''));
    setPhase('offline');
  };

  const load = async () => {
    const { status, data: body } = await api<{ state: unknown; rev: number; reason?: string; error?: string }>(url);
    if (status === 401) return setPhase('signed-out');
    if (status !== 200) return goOffline(status, body);
    rev.current = body.rev;
    if (body.state !== null) setBytes(bytesOf(JSON.stringify(body.state)));
    setPhase('ready');

    // Edits waiting from before a reload of the data: keep them and push them now.
    if (dirty.current && latest.current && !demoRef.current) {
      setData(latest.current);
      save();
      return;
    }
    // Edits made offline last time (the tab closed before they were saved): save them now.
    const waiting = readWaiting<unknown>(id);
    if (waiting && readPref(demoKey) !== 'on') {
      rev.current = waiting.rev;
      base.current = waiting.base === null ? null : normalise(waiting.base);
      latest.current = normalise(waiting.state);
      dirty.current = true;
      demoRef.current = false;
      setDemoState(false);
      setData(latest.current);
      save();
      return;
    }

    const isEmpty = body.state === null;
    const real = isEmpty ? empty() : normalise(body.state);
    // First visit (nothing saved yet, no choice made on this device): show the demo.
    const pref = readPref(demoKey);
    const own = !isEmpty && Boolean(ownData?.());
    if (own && pref === 'on') writePref(demoKey, 'off');
    if (!own && (pref === 'on' || (pref === null && isEmpty))) {
      setFirstVisit(pref === null);
      return showDemo(isEmpty ? null : real);
    }
    demoRef.current = false;
    setDemoState(false);
    dirty.current = false;
    latest.current = real;
    base.current = real;
    setData(real);
    setSync('saved');
  };

  /**
   * Another tab or device may have saved: when this tab comes back to the front, take the
   * newer copy if nothing here is waiting to be saved. (If something is, its save finds
   * the newer copy and merges with it.)
   */
  const pull = async () => {
    if (phaseRef.current !== 'ready' || demoRef.current || dirty.current || inFlight.current) return;
    const { status, data: body } = await api<{ state: unknown; rev: number }>(url);
    if (status !== 200 || typeof body.rev !== 'number' || body.rev <= rev.current) return;
    if (demoRef.current || dirty.current || inFlight.current) return;
    const fresh = body.state === null ? empty() : normalise(body.state);
    rev.current = body.rev;
    latest.current = fresh;
    base.current = fresh;
    setData(fresh);
    setSync('saved');
  };
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    load();
  }, []);

  /* ---------- demo mode ---------- */

  const showDemo = (real: T | null) => {
    demoRef.current = true;
    setDemoState(true);
    dirty.current = false;
    const s = sample(real);
    latest.current = s;
    setData(s);
    setSync('saved');
  };

  const setDemo = async (on: boolean) => {
    if (on) {
      await save(true); // anything real that's still waiting goes first
      writePref(demoKey, 'on');
      showDemo(latest.current);
      return;
    }
    writePref(demoKey, 'off');
    demoRef.current = false;
    setDemoState(false);
    setFirstVisit(false);
    dirty.current = false;
    latest.current = null;
    base.current = null;
    // Nothing on screen until your own data is back: the sample must never be taken
    // for it (an edit made in between would save the sample over your real data).
    setData(null);
    setPhase('checking');
    load(); // back to exactly what's stored
  };

  /* ---------- saving ---------- */

  const save = (keepalive = false): Promise<void> => {
    window.clearTimeout(timer.current);
    if (demoRef.current) return Promise.resolve();
    if (inFlight.current) return inFlight.current; // it re-checks `dirty` when done
    if (!dirty.current || !latest.current) return Promise.resolve();

    dirty.current = false;
    setSync('saving');
    const sent = latest.current;
    const run = async () => {
      const payload = JSON.stringify({ state: sent, rev: rev.current });
      const size = bytesOf(payload);
      setBytes(size);
      if (!warned.current && size > DOC_LIMIT * FULL_WARN && size <= DOC_LIMIT) {
        warned.current = true;
        showToast(`This app’s data is ${Math.round((size / DOC_LIMIT) * 100)}% full. Emptying the trash or removing old things makes room.`);
      }
      const { status, data: body } = await api<{ rev?: number; state?: unknown }>(url, {
        // A keepalive request can't carry more than 64 KB: a bigger one goes as a plain request.
        method: 'PUT',
        body: payload,
        keepalive: keepalive && size < 60_000,
      });
      if (status === 413) {
        // Too big to save: kept on this device (nothing is lost), tried again with the next
        // edit (which may make room), never on a timer.
        dirty.current = true;
        setSync('error');
        keepWaiting(id, { state: sent, base: base.current, rev: rev.current });
        if (!warned.current || size > DOC_LIMIT) {
          warned.current = true;
          showToast('Too much to save: this app’s data is over its 2 MB limit. Your changes are kept on this device; emptying the trash or removing old things makes room.');
        }
        return;
      }
      if (status === 200 && typeof body.rev === 'number') {
        rev.current = body.rev;
        base.current = sent;
        if (!dirty.current) clearWaiting(id);
        setSync(dirty.current ? 'saving' : 'saved');
      } else if (status === 409) {
        // Saved on another device first: merge the two (whatever only one side changed
        // is kept; where both changed the same thing, this device wins), then save that.
        const theirs = body.state === null || body.state === undefined ? empty() : normalise(body.state);
        const mine = latest.current ?? sent;
        const merged = normalise(merge3(base.current ?? undefined, mine, theirs));
        rev.current = body.rev ?? 0;
        base.current = theirs;
        latest.current = merged;
        setData(merged);
        if (same(merged, theirs)) {
          dirty.current = false;
          clearWaiting(id);
          setSync('saved');
        } else {
          dirty.current = true;
          setSync('saving');
        }
      } else if (status === 401) {
        // Signed out mid-session: keep the edits; signing in again saves them.
        dirty.current = true;
        setSync('error');
        setPhase('signed-out');
      } else {
        dirty.current = true;
        setSync('error');
        // Offline: kept on this device, so closing the tab loses nothing.
        if (latest.current) keepWaiting(id, { state: latest.current, base: base.current, rev: rev.current });
        timer.current = window.setTimeout(() => save(), RETRY_MS);
      }
    };
    inFlight.current = run().finally(() => {
      inFlight.current = null;
      // Waiting for room (413) or for the network (the retry timer): not straight away.
      if (dirty.current && syncRef.current !== 'error') timer.current = window.setTimeout(() => save(), SAVE_DELAY_MS);
    });
    return inFlight.current;
  };

  const commit = (next: T) => {
    latest.current = next;
    setData(next);
    if (demoRef.current) return;
    dirty.current = true;
    setSync('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(), SAVE_DELAY_MS);
  };

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        save(true);
        return;
      }
      setDay(today());
      void pull();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const onHide = () => {
      // Still waiting (offline, or mid-save): keep a copy on this device first.
      if (dirty.current && latest.current && !demoRef.current) keepWaiting(id, { state: latest.current, base: base.current, rev: rev.current });
      save(true);
    };
    window.addEventListener('pagehide', onHide);
    const onOnline = () => dirty.current && save();
    window.addEventListener('online', onOnline);
    const tick = window.setInterval(() => setDay(today()), 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('online', onOnline);
      window.clearInterval(tick);
    };
  }, []);

  return {
    phase,
    problem,
    data,
    mutate: (edit) => {
      // Only ever on top of what's loaded. While switching in or out of demo mode
      // there's nothing, and an edit then is dropped rather than saved over your data.
      const base = latest.current;
      if (!base) return;
      const draft = structuredClone(base);
      edit(draft);
      commit(draft);
    },
    replace: (next) => {
      if (!latest.current) return;
      commit(normalise(next));
    },
    flush: async () => {
      for (let i = 0; i < 6 && (dirty.current || inFlight.current); i++) await save();
    },
    sync,
    demo,
    firstVisit,
    setDemo,
    toast,
    showToast,
    dismissToast: () => setToast(null),
    retry: () => {
      setPhase('checking');
      load();
    },
    day,
    size: { bytes, limit: DOC_LIMIT },
  };
}

/** Demo mode is remembered per device and app: "on", "off", or null when never chosen. */
function readPref(key: string): 'on' | 'off' | null {
  try {
    const value = localStorage.getItem(key);
    return value === 'on' || value === 'off' ? value : null;
  } catch {
    return 'off';
  }
}

function writePref(key: string, value: 'on' | 'off') {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: demo mode just won't be remembered.
  }
}
