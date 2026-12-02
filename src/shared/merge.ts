/**
 * Merging two devices' edits of the same document, so neither is lost.
 *
 * `base` is the copy both started from (the last one this device knew the server had),
 * `mine` is this device's, `theirs` is what the server has now. Whatever only one side
 * changed is kept; where both changed the same value, this device wins (it's the edit
 * being made right now). Lists of things with an `id` (tasks, note lines, list items)
 * are merged item by item: added on either side, kept; deleted on one side and untouched
 * on the other, gone; and moved on one side, in that side's order.
 */

type Json = unknown;

const isObj = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasIds = (v: Json): v is { id: string }[] => Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string');

export function same(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as Json[];
    return a.length === bb.length && a.every((x, i) => same(x, bb[i]));
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, Json>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, Json>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, Json>)[k], (b as Record<string, Json>)[k]));
}

export function merge3<T>(base: T | undefined, mine: T, theirs: T): T {
  if (same(mine, theirs)) return mine;
  if (base !== undefined && same(mine, base)) return theirs;
  if (base !== undefined && same(theirs, base)) return mine;
  if (hasIds(mine) && hasIds(theirs) && (base === undefined || hasIds(base))) return mergeById(base as { id: string }[] | undefined, mine, theirs) as T;
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : undefined;
    const out: Record<string, Json> = {};
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const inMine = key in mine && mine[key] !== undefined;
      const inTheirs = key in theirs && theirs[key] !== undefined;
      const was = b?.[key];
      if (inMine && inTheirs) out[key] = merge3(was, mine[key], theirs[key]);
      else if (inMine) {
        // Gone from theirs: they removed it, unless I've changed it since.
        if (was === undefined || !same(was, mine[key])) out[key] = mine[key];
      } else if (inTheirs) {
        if (was === undefined || !same(was, theirs[key])) out[key] = theirs[key];
      }
    }
    return out as T;
  }
  // Both changed a plain value: this device's edit wins.
  return mine;
}

function mergeById(base: { id: string }[] | undefined, mine: { id: string }[], theirs: { id: string }[]): { id: string }[] {
  const byId = (list: { id: string }[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]));
  const b = byId(base);
  const m = byId(mine);
  const t = byId(theirs);
  const order = (list: { id: string }[] | undefined) => (list ?? []).map((x) => x.id).join('\u0000');
  // Whoever rearranged leads the order; if both did, this device does.
  const theyMoved = base !== undefined && order(theirs.filter((x) => b.has(x.id))) !== order(base.filter((x) => t.has(x.id)));
  const iMoved = base === undefined || order(mine.filter((x) => b.has(x.id))) !== order(base.filter((x) => m.has(x.id)));
  const [lead, other] = theyMoved && !iMoved ? [theirs, mine] : [mine, theirs];

  const keep = (id: string): { id: string } | null => {
    const mi = m.get(id);
    const ti = t.get(id);
    const bi = b.get(id);
    if (mi && ti) return merge3(bi, mi, ti);
    if (mi) return bi && same(bi, mi) ? null : mi; // they deleted it, and I hadn't touched it
    if (ti) return bi && same(bi, ti) ? null : ti; // I deleted it, and they hadn't touched it
    return null;
  };

  const out: { id: string }[] = [];
  const placed = new Set<string>();
  for (const x of lead) {
    const kept = keep(x.id);
    placed.add(x.id);
    if (kept) out.push(kept);
  }
  // Things only the other side has, each after its neighbor there.
  other.forEach((x, i) => {
    if (placed.has(x.id)) return;
    placed.add(x.id);
    const kept = keep(x.id);
    if (!kept) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex((y) => y.id === other[j].id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, kept);
  });
  return out;
}
