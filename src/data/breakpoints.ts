/**
 * The screen sizes, for scripts (stylesheets write the same numbers out: see
 * src/styles/constants.css). Mobile first: a size and everything wider.
 *
 *   xs 0 · sm 480 · md 768 (the sidebar) · lg 1024 · xl 1280 · xxl 1536
 */
export const BREAKPOINTS = { xs: 0, sm: 480, md: 768, lg: 1024, xl: 1280, xxl: 1536 } as const;
export type Breakpoint = keyof typeof BREAKPOINTS;

/** The narrowest phones, under xs's usual 360px and up: only for squeezing a row on. */
export const NARROWEST = 359;

/** A media query for this size and wider: `up('md')` → "(min-width: 768px)". */
export const up = (bp: Breakpoint) => `(min-width: ${BREAKPOINTS[bp]}px)`;
/** A media query for narrower than this size: `below('md')` → "(max-width: 767px)". */
export const below = (bp: Exclude<Breakpoint, 'xs'>) => `(max-width: ${BREAKPOINTS[bp] - 1}px)`;

/** Whether the window is at least this size now (false off the browser). */
export const atLeast = (bp: Breakpoint) => typeof window !== 'undefined' && window.matchMedia(up(bp)).matches;