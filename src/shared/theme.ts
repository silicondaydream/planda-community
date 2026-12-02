/**
 * Light / dark, chosen in Settings and remembered on this device. public/theme.js applies
 * it before first paint, so the page never flashes the wrong one.
 */
export type Theme = 'system' | 'light' | 'dark';

export const THEME_KEY = 'planda:theme';

export function readTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(theme: Theme) {
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode: just this visit.
  }
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
}
