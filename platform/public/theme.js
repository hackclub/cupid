// Runs before the page paints (a plain script in <head>): the theme
// (cupid.theme: "system" | "light" | "dark") and high contrast
// (cupid.contrast: "high"). "system" is resolved to light or dark here and
// kept in step with the OS, so high contrast always knows which it is.
(function () {
  var root = document.documentElement;
  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  var media = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  function apply() {
    var t = read('cupid.theme') || 'system';
    var resolved = t === 'light' || t === 'dark' ? t : media && media.matches ? 'dark' : 'light';
    root.setAttribute('data-theme', resolved);
    root.setAttribute('data-theme-choice', t === 'light' || t === 'dark' ? t : 'system');
    if (read('cupid.contrast') === 'high') root.setAttribute('data-contrast', 'high');
    else root.removeAttribute('data-contrast');
  }
  apply();
  if (media && media.addEventListener) media.addEventListener('change', apply);
  window.cupidApplyTheme = apply;
})();
