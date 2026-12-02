// Before first paint: the light/dark choice from Settings (src/shared/theme.ts).
try {
  var theme = localStorage.getItem('planda:theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch (e) {}
