// If the page's code can't start (opened as a file, or a blocked download), say so.
// A plain script (not a module), so it runs even where modules fail.
window.addEventListener('load', function () {
  setTimeout(function () {
    if (window.__inboxReady) return;
    var b = document.createElement('p');
    b.className = 'status error';
    b.setAttribute('role', 'alert');
    b.textContent = location.protocol === 'file:'
      ? 'This page can’t run from a file on your computer. Open https://evandevon.github.io/classroom_inbox/ instead.'
      : 'This page didn’t start properly, so the buttons won’t work. Reload it (Ctrl + Shift + R, or ⌘ + Shift + R), or try Chrome, Edge or Safari.';
    document.querySelector('main').prepend(b);
  }, 3000);
});
