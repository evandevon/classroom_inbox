// The version check (js/fresh.js) only works if version.json agrees with the
// pages and lists every file a page loads. These keep them in step.
// Run: node --test tests/versions.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const v = JSON.parse(read('version.json'));

for (const [app, page] of [['join', 'join/index.html'], ['drop', 'drop/index.html']]) {
  test(`${page}: its version is the same in <html>, its label and version.json`, () => {
    const html = read(page);
    const tag = html.match(/<html[^>]*data-app="([^"]+)"[^>]*data-version="([^"]+)"/);
    assert.ok(tag, 'data-app and data-version on <html>');
    assert.equal(tag[1], app);
    assert.equal(tag[2], v[app], 'data-version matches version.json');
    assert.match(html, new RegExp(`class="app-version"[^>]*>v${tag[2].replace(/\./g, '\\.')}</span>`), 'the label matches');
    assert.match(html, /<script src="\.\.\/js\/fresh\.js"><\/script>/, 'loads the version check');
    assert.ok(html.indexOf('fresh.js') < html.indexOf('type="module"'), 'before the page’s own script');
  });
}

test('version.json lists every script and stylesheet, and nothing that isn’t there', () => {
  const want = ['css/site.css', ...readdirSync(new URL('../js', import.meta.url)).filter(f => f.endsWith('.js')).map(f => 'js/' + f)].sort();
  assert.deepEqual([...v.files].sort(), want);
});
