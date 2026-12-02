/**
 * Reading stored data carefully, for every app's `normalise*`: a value of the wrong type
 * becomes the fallback, words are cut to a length. One copy, so every app reads alike.
 */

/** Words, at most `max` characters; anything else is `fallback`. */
export const text = (v: unknown, max = Infinity, fallback = ''): string => (typeof v === 'string' ? v.slice(0, max) : fallback);

/** A finite number; anything else is `fallback`. */
export const finite = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** A list (anything else is empty). */
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** True only when it's true. */
export const flag = (v: unknown): boolean => v === true;
