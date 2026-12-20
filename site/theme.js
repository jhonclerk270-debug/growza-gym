/* Runs before the page paints: the visitor's light/dark choice (saved by the switch in the header). Dark is the default. */
(function () {
  try {
    var t = localStorage.getItem('site.theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch { /* private mode: stay dark */ }
})();
