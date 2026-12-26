/* NullAll privacy page — theme toggle (inline script ki jagah,
   taake CSP script-src mein 'unsafe-inline' na ho). */
(function () {
  'use strict';
  var btn = document.getElementById('themeBtn');
  if (btn) {
    btn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { sessionStorage.setItem('nullall_theme', next); } catch (e) {}
    });
  }
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
})();
