/* NullAll theme init — alag file taake CSP mein script-src
   'unsafe-inline' na rakhna pare. Head mein sab se pehle chalta
   hai: framed (clickjacking) ho to page hide, phir theme set. */
(function () {
  'use strict';
  if (window.top !== window.self) {
    try { window.top.location = window.self.location; } catch (e) {}
    /* Bust fail ho jaye to bhi page framed haalat mein nahi dikhega. */
    document.documentElement.classList.add('framed-hidden');
  }
  var t = 'dark';
  try { t = sessionStorage.getItem('nullall_theme') || 'dark'; } catch (e) {}
  if (t !== 'light') t = 'dark';
  document.documentElement.setAttribute('data-theme', t);
})();
