// Keeps a page from showing an old copy of itself.
//
// GitHub Pages lets browsers keep a page and its files for up to 10 minutes
// without checking for a newer one, so a QR code scanned just after an update
// can open the old page. This asks for version.json (never from the cache)
// and, if it names a newer version of this page (<html data-app data-version>),
// fetches the page and the files in version.json's "files" afresh (which
// replaces the browser's copies) and reloads once, at the same address, so a
// class link's ?teacher= code is kept. Once per version per tab, so it can't
// loop while GitHub's own servers catch up. A plain script, loaded first.
(function () {
  var root = document.documentElement;
  var app = root.getAttribute('data-app');
  var mine = root.getAttribute('data-version');
  var me = document.currentScript;
  if (!app || !mine || !me || !window.fetch || !window.URL) return;
  var here = location.href.split('#')[0]; // before the page tidies its address
  var site = new URL('../', me.src);
  fetch(new URL('version.json?' + Date.now(), site).href, { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (v) {
      var latest = v && v[app];
      if (!latest || latest === mine) return;
      var key = 'fresh:' + app + ':' + latest;
      try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, '1');
      } catch (e) { return; }
      var files = [here, here.split('?')[0]].concat((v.files || []).map(function (f) { return new URL(f, site).href; }));
      return Promise.all(files.map(function (u) { return fetch(u, { cache: 'reload' }).catch(function () {}); }))
        .then(function () { location.replace(here); });
    })
    .catch(function () { /* offline or blocked: carry on with this copy */ });
})();
