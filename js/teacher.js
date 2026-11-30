// Teacher page: the set-up guide, a check that an inbox is working, and the
// tool list. Running the inbox (classes, class codes, pausing, limits)
// happens in the teacher's own Google Sheet, never here.

import { isInboxUrl } from './links.js';
import { inboxInfo, LATEST_VERSION } from './inbox.js';
import { toolList } from './tools.js';
import { TEMPLATE_COPY_URL } from './config.js';

const $ = sel => document.querySelector(sel);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer = 0;
function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function setStatus(el, kind, html) {
  el.className = 'status ' + kind;
  el.innerHTML = html;
  if (html) requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
}

async function copyText(text, done, el) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    if (el) { // fall back: select it so the teacher can press Ctrl + C
      el.closest('details') && (el.closest('details').open = true);
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      toast('Couldn’t copy automatically. It’s selected: press Ctrl + C (or ⌘ + C).', 6000);
    } else {
      toast('Couldn’t copy. Select the text and copy it yourself.');
    }
  }
}

// ── Step 1: the script and manifest ───────────────────

const files = { gs: '', json: '' };

async function loadText(url, el, key) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    files[key] = await res.text();
    el.textContent = files[key];
  } catch {
    el.textContent = 'Couldn’t load this file. Reload the page, or get it from GitHub (link at the bottom of the page).';
  }
}

loadText('apps-script/Classroom-Inbox.gs', $('#gs-text'), 'gs');
loadText('apps-script/appsscript.json', $('#json-text'), 'json');

$('#copy-gs').addEventListener('click', () => {
  if (!files.gs) return toast('The script is still loading. Try again in a moment.');
  copyText(files.gs, 'Script copied. Paste it into Code.gs.', $('#gs-text'));
});
$('#copy-json').addEventListener('click', () => {
  if (!files.json) return toast('Still loading. Try again in a moment.');
  copyText(files.json, 'Copied. Paste it into appsscript.json.', $('#json-text'));
});

// Tab pairs (set-up method, deploying): click, or arrow keys between them.
function tabPair(tabs) {
  const select = (tab, focus) => {
    tabs.forEach(t => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $('#' + t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); select(tabs[(i + 1) % 2], true); }
    });
  });
  return select;
}
tabPair([$('#tab-first'), $('#tab-update')]);
const selectSetupTab = tabPair([$('#tab-template'), $('#tab-hand')]);
if (TEMPLATE_COPY_URL) {
  $('#template-link').href = TEMPLATE_COPY_URL;
} else {
  $('#template-ready').hidden = true;
  $('#template-missing').hidden = false;
  selectSetupTab($('#tab-hand'));
}

// ── Check an inbox ────────────────────────────────────

const urlIn = $('#in-url');
const SAVED_URL = 'classroomInbox.teacherPage';
try {
  const saved = JSON.parse(localStorage.getItem(SAVED_URL) || 'null');
  if (saved && isInboxUrl(saved.url)) urlIn.value = saved.url;
} catch { /* ignore */ }

const CHECKLIST = `<ul>
  <li>the address is the <strong>Web app URL</strong> from Deploy, ending in <code>/exec</code> (your sheet’s Settings tab shows it);</li>
  <li>in <span class="path">Deploy › Manage deployments</span>, <strong>Execute as</strong> is Me and <strong>Who has access</strong> is Anyone;</li>
  <li>opening the address in a new tab shows <code>{"ok":true</code>.</li></ul>`;

$('#check').addEventListener('click', async () => {
  const el = $('#check-status');
  const url = urlIn.value.trim();
  if (!isInboxUrl(url)) {
    setStatus(el, 'error', 'The address should start with <code>https://script.google.com/</code> and end in <code>/exec</code>. Your sheet’s Settings tab shows it.');
    urlIn.focus();
    return;
  }
  setStatus(el, 'ok', 'Checking…');
  const info = await inboxInfo(url);
  if (!info.ok) {
    setStatus(el, 'error', info.error === 'not-inbox'
      ? 'That address answered, but it isn’t the Classroom Inbox script. Check you copied the Web app URL of the right project.'
      : 'Couldn’t reach that inbox. Check:' + CHECKLIST);
    return;
  }
  try { localStorage.setItem(SAVED_URL, JSON.stringify({ url })); } catch { /* ignore */ }
  const names = toolList(info.tools).filter(t => t.accepted).map(t => escapeHtml(t.name));
  const state = info.paused ? '<strong>It’s paused</strong>: nothing is being received. Resume it from the Classroom Inbox menu in your sheet.' : 'It’s on.';
  const update = info.version < LATEST_VERSION
    ? `<p>A newer version (${LATEST_VERSION}) is available. Update it: step 1, <strong>By hand, or updating</strong>, with the same sheet, then <strong>Deploy it › Updating</strong>.${info.version < 8 ? ' Version 8 runs everything from your sheet; iPads join again afterwards.' : ''}</p>` : '';
  setStatus(el, info.version < LATEST_VERSION || info.paused ? 'warn' : 'ok',
    `<p>Found a Classroom Inbox, version ${info.version}. ${state} It accepts work from ${names.join(' and ')}.</p>` + update);
});

// ── Your tools ────────────────────────────────────────

function renderTools(accepted) {
  const list = toolList(accepted);
  $('#tools').innerHTML = list.map(t => {
    const badge = t.accepted === null ? ''
      : t.accepted ? '<span class="badge yes">Accepted</span>'
        : '<span class="badge no">Needs the new script</span>';
    const icon = t.icon ? `<img src="${escapeHtml(t.icon)}" alt="">` : '<span class="tool-icon-blank" aria-hidden="true"></span>';
    const open = t.url ? ` <a href="${escapeHtml(t.url)}" target="_blank" rel="noopener">Open ${escapeHtml(t.name)}</a>` : '';
    return `<li class="tool">${icon}<div>
      <div class="tool-name">${escapeHtml(t.name)}${badge}</div>
      <p>${escapeHtml(t.what)}${open}</p>
      <p class="where">Work goes to: ${escapeHtml(t.where)}</p></div></li>`;
  }).join('');
}

renderTools(null);

// "Here's what they mean" links open the explanation box and go to it.
for (const a of document.querySelectorAll('a.open-details')) {
  a.addEventListener('click', e => {
    const box = document.querySelector(a.getAttribute('href'));
    if (!box) return;
    e.preventDefault();
    box.open = true;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    box.querySelector('summary').focus({ preventScroll: true });
  });
}

// Tells the start-up check in the page that the code loaded.
window.__inboxReady = true;
