// Teacher page: the set-up guide, connecting to and running the inbox
// (pause, limits, class codes), making class QR codes, and the tool list.

import qrcode from '../lib/qrcode.js';
import { isInboxUrl, joinLink } from './links.js';
import { inboxInfo, newJoinCode, adminCall, LATEST_VERSION } from './inbox.js';
import { toolList } from './tools.js';
import { TEMPLATE_COPY_URL } from './config.js';

const $ = sel => document.querySelector(sel);
const JOIN_PAGE = new URL('join/', location.href).href;
const SAVED_KEY = 'classroomInbox.teacherPage';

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

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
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

// ── Step 2: connect ───────────────────────────────────

const nameIn = $('#in-name'), urlIn = $('#in-url'), secretIn = $('#in-secret');

$('#show-secret').addEventListener('click', e => {
  const show = secretIn.type === 'password';
  secretIn.type = show ? 'text' : 'password';
  e.currentTarget.textContent = show ? 'Hide' : 'Show';
  e.currentTarget.setAttribute('aria-pressed', String(show));
});

// Remember the class name and address (never the teacher key). The old
// PagePal teacher page saved the same two things, so start from those. A
// link from the sheet's Settings tab (…/?inbox=ADDRESS) fills in the address.
try {
  const saved = JSON.parse(localStorage.getItem(SAVED_KEY) || localStorage.getItem('pagepal.teacherPage') || 'null');
  if (saved) { nameIn.value = saved.name || ''; urlIn.value = saved.url || ''; }
} catch { /* ignore */ }
{
  const params = new URLSearchParams(location.search);
  const fromSheet = params.get('inbox');
  if (fromSheet && isInboxUrl(fromSheet)) urlIn.value = fromSheet;
  if (params.has('inbox')) history.replaceState(null, '', location.pathname + location.hash);
}

function remember(name, url) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify({ name, url })); } catch { /* ignore */ }
}

const CHECKLIST = `<ul>
  <li>the address is the <strong>Web app URL</strong> from Deploy, ending in <code>/exec</code>;</li>
  <li>in <span class="path">Deploy › Manage deployments</span>, <strong>Execute as</strong> is Me and <strong>Who has access</strong> is Anyone;</li>
  <li>opening the address in a new tab shows <code>{"ok":true</code>.</li></ul>`;

const UPDATE_HOW = 'Update it: in step 1 choose <strong>By hand, or updating</strong>, follow it with the same sheet, then <strong>Deploy it › Updating</strong>.';

let checked = null; // {url, version, tools} after a successful check

/** Reads the fields. Puts a message in el and returns null if something's missing. */
function readFields(el, needAll) {
  const name = nameIn.value.trim();
  const url = urlIn.value.trim();
  const secret = secretIn.value.trim();
  if (needAll && !name) { setStatus(el, 'error', 'Type the class name, as students know it.'); nameIn.focus(); return null; }
  if (!isInboxUrl(url)) {
    setStatus(el, 'error', 'The Web app URL (step 2) should start with <code>https://script.google.com/</code> and end in <code>/exec</code>. Copy it from <span class="path">Deploy › Manage deployments</span>.');
    urlIn.focus();
    return null;
  }
  if (needAll && !secret) {
    setStatus(el, 'error', 'Paste your teacher key (step 2). Your sheet’s <span class="path">Classroom Inbox › Show status and teacher key</span> shows it.');
    secretIn.focus();
    return null;
  }
  return { name, url, secret };
}

/** GET the address and explain what's there. Returns the info, or null. */
async function check(el) {
  const f = readFields(el, false);
  if (!f) return null;
  setStatus(el, 'ok', 'Checking…');
  const info = await inboxInfo(f.url);
  if (!info.ok) {
    checked = null;
    renderTools(null);
    setStatus(el, 'error', info.error === 'not-inbox'
      ? 'That address answered, but it isn’t the Classroom Inbox script. Check you copied the Web app URL of the right project.'
      : 'Couldn’t reach your inbox. Check:' + CHECKLIST);
    return null;
  }
  checked = { url: f.url, ...info };
  remember(nameIn.value.trim(), f.url);
  renderTools(info.tools);
  const names = toolList(info.tools).filter(t => t.accepted).map(t => escapeHtml(t.name));
  const accepts = `It accepts work from ${names.join(' and ')}.`;
  if (info.version >= 7) {
    if (!f.secret) {
      hideManage();
      setStatus(el, 'warn', `<p>Found your Classroom Inbox (version ${info.version}). ${accepts}</p><p>Paste your teacher key to manage it and make class QR codes.</p>`);
      return checked;
    }
    const st = await adminCall(f.url, f.secret, 'status');
    if (!st.ok) {
      hideManage();
      setStatus(el, 'error', st.error === 'wrong-code'
        ? '<p>Your inbox answered, but that isn’t its teacher key. In your sheet, <span class="path">Classroom Inbox › Show status and teacher key</span> shows it.</p><p>(The old secret code from version 6 or earlier is now only for iPads, so it won’t work here.)</p>'
        : st.error === 'busy' ? 'Your inbox is busy. Wait a minute and try again.' : 'Couldn’t reach your inbox. Check:' + CHECKLIST);
      return null;
    }
    managing = { url: f.url, key: f.secret };
    renderManage(st);
    setStatus(el, 'ok', `<p>Connected: Classroom Inbox, version ${info.version}. ${accepts}</p>` +
      (info.version < LATEST_VERSION ? `<p>A newer version (${LATEST_VERSION}) is available. ${UPDATE_HOW}</p>` : ''));
    return checked;
  }
  hideManage();
  const pausedNote = info.paused
    ? '<p><strong>Your inbox is paused</strong>, so nothing is being received. Run <code>resumeInbox</code> in Apps Script to turn it back on.</p>' : '';
  if (info.version >= 5) {
    setStatus(el, 'warn', `<p>Connected: Classroom Inbox, version ${info.version}. ${accepts}</p>` + pausedNote +
      `<p>It works, using your secret code. Version ${LATEST_VERSION} adds a separate teacher key, pausing and limits from this page, and class codes limited to a number of iPads. ${UPDATE_HOW}</p>`);
  } else if (info.version >= 4) {
    setStatus(el, 'warn', `<p>Connected, but your script is version ${info.version}. ${accepts}</p>` +
      `<p>It still works. Version ${LATEST_VERSION} puts every tool’s work in one Classroom Inbox folder, with a spreadsheet each. ${UPDATE_HOW}</p>`);
  } else if (info.version >= 2) {
    setStatus(el, 'warn', `<p>Connected, but your script is version ${info.version}, which takes PagePal work only. Word Helper can’t send to it.</p><p>${UPDATE_HOW}</p>`);
  } else {
    setStatus(el, 'error', `<p>Your script is an early version that can’t make class QR codes.</p><p>${UPDATE_HOW}</p>`);
  }
  return checked;
}

$('#check').addEventListener('click', () => check($('#check-status')));
urlIn.addEventListener('change', () => { checked = null; hideManage(); });
secretIn.addEventListener('change', () => { if (managing && managing.key !== secretIn.value.trim()) hideManage(); });

// ── Step 2: managing the inbox (version 7) ────────────

let managing = null;   // {url, key} while the panel is showing
let shownLimits = null; // the limits as last read, to spot a change made in the sheet
const LIMIT_KEYS = ['sendsPerDay', 'sendsPerDevice', 'joinsPerDay'];
const LIMIT_NAMES = { sendsPerDay: 'sends per day', sendsPerDevice: 'sends per iPad per day', joinsPerDay: 'joins per day' };

function hideManage() {
  managing = null;
  $('#manage').hidden = true;
}

function fmtDate(ms) {
  return new Date(ms).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Show the inbox's state. keepLimits: don't overwrite numbers the teacher is typing. */
function renderManage(st, keepLimits) {
  $('#manage').hidden = false;
  $('#m-state').textContent = st.paused
    ? 'Inbox: Paused. Nothing is received or joined.'
    : 'Inbox: On. Receiving work.';
  $('#m-state').className = 'm-state ' + (st.paused ? 'is-paused' : 'is-on');
  $('#m-pause').textContent = st.paused ? 'Resume inbox' : 'Pause inbox';
  $('#m-pause').classList.toggle('primary', !!st.paused);
  $('#m-today').textContent = `Today: ${st.today.sends} send${st.today.sends === 1 ? '' : 's'} and ${st.today.joins} join${st.today.joins === 1 ? '' : 's'}.` +
    (st.problems && st.problems.length ? ' Settings tab: ' + st.problems.join(' ') : '');
  const typing = keepLimits && shownLimits && LIMIT_KEYS.some(k => String($('#lim-' + k).value) !== String(shownLimits[k]));
  if (!typing) LIMIT_KEYS.forEach(k => { $('#lim-' + k).value = st.limits[k]; });
  shownLimits = { ...st.limits };
  const list = $('#m-codes');
  list.innerHTML = '';
  if (!st.codes.length) {
    list.innerHTML = '<li class="code-none">None. New iPads can’t join until you make a class QR code (step 3).</li>';
  }
  st.codes.forEach(c => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'code-name';
    name.textContent = c.label || '(no class name)';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = 'Cancel';
    btn.setAttribute('aria-label', `Cancel the class code for ${c.label} (${c.id})`);
    btn.addEventListener('click', () => manageOp('cancelCode', { id: c.id },
      `Cancel the class code for ${c.label}?\n\nNo more iPads can join with it. iPads that already joined keep sending.`, `Cancelled the code for ${c.label}.`));
    const meta = document.createElement('span');
    meta.className = 'code-meta';
    meta.textContent = [
      `Code ${c.id}`,
      c.expires ? `joins until ${fmtDate(c.expires)}` : 'never expires',
      c.ipads ? `${c.used} of ${c.ipads} iPads joined` : `${c.used} iPad${c.used === 1 ? '' : 's'} joined`,
    ].join(' · ');
    li.append(name, btn, meta);
    list.append(li);
  });
  $('#m-cancel-all').disabled = !st.codes.length;
}

/** Run an inbox action, then show the result. */
async function manageOp(op, extra, ask, done) {
  if (!managing) return;
  if (ask && !confirm(ask)) return;
  const el = $('#manage-status');
  setStatus(el, 'ok', 'Working…');
  const st = await adminCall(managing.url, managing.key, op, extra);
  if (!st.ok) {
    setStatus(el, 'error', st.error === 'wrong-code' ? 'The teacher key no longer matches. Connect again (step 2).'
      : st.error === 'busy' ? 'Your inbox is busy. Wait a minute and try again.' : 'Couldn’t reach your inbox. Try again.');
    return;
  }
  renderManage(st, true);
  setStatus(el, 'ok', done);
}

$('#m-pause').addEventListener('click', () => {
  const pausing = $('#m-pause').textContent.startsWith('Pause');
  manageOp('setPaused', { paused: pausing },
    pausing ? 'Pause your inbox?\n\nStudents are told it’s turned off, and nothing is saved until you resume it.' : null,
    pausing ? 'Paused. Resume it here or in your sheet’s Settings tab.' : 'Your inbox is on again.');
});
$('#m-cancel-all').addEventListener('click', () => manageOp('cancelAllCodes', {},
  'Cancel every class code?\n\nNo new iPads can join until you make a new one. iPads that already joined keep sending.', 'All class codes are cancelled.'));
$('#m-reset').addEventListener('click', () => manageOp('resetSendingKey', {},
  'Disconnect every iPad?\n\nEvery class code is cancelled and iPads can’t send until they join again with a new class QR code. Work already received is kept. Your teacher key stays the same.',
  'Every iPad is disconnected. Make a new class QR code (step 3) for students to join again.'));

$('#m-save-limits').addEventListener('click', async () => {
  if (!managing) return;
  const el = $('#limits-status');
  const limits = {};
  for (const k of LIMIT_KEYS) {
    const n = Number($('#lim-' + k).value);
    const max = Number($('#lim-' + k).max);
    if ($('#lim-' + k).value === '' || !Number.isInteger(n) || n < 0 || n > max) {
      setStatus(el, 'error', `Use a whole number from 0 to ${max} for ${LIMIT_NAMES[k]}.`);
      $('#lim-' + k).focus();
      return;
    }
    limits[k] = n;
  }
  await saveLimits(limits, false);
});

async function saveLimits(limits, force) {
  const el = $('#limits-status');
  setStatus(el, 'ok', 'Saving…');
  const st = await adminCall(managing.url, managing.key, 'setLimits', { limits, expect: shownLimits, force });
  if (!st.ok && st.error === 'changed') {
    const now = LIMIT_KEYS.map(k => `${LIMIT_NAMES[k]} ${st.limits[k]}`).join(', ');
    setStatus(el, 'warn', `<p>These were changed in your sheet since this page read them: ${escapeHtml(now)}.</p>` +
      '<div class="buttons"><button id="lim-mine" class="btn primary" type="button">Save mine anyway</button>' +
      '<button id="lim-sheet" class="btn" type="button">Use the sheet’s</button></div>');
    $('#lim-mine').addEventListener('click', () => saveLimits(limits, true));
    $('#lim-sheet').addEventListener('click', () => {
      LIMIT_KEYS.forEach(k => { $('#lim-' + k).value = st.limits[k]; });
      shownLimits = { ...st.limits };
      setStatus(el, 'ok', 'Showing the sheet’s limits. Nothing was changed.');
    });
    return;
  }
  if (!st.ok) { setStatus(el, 'error', 'Couldn’t save. Connect again (step 2) and try again.'); return; }
  renderManage(st);
  setStatus(el, 'ok', 'Saved. They also show in your sheet’s Settings tab, and take effect within about a minute.');
}

// Back on this tab (say, after changing the Settings tab in your sheet): read the inbox again.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !managing) return;
  const st = await adminCall(managing.url, managing.key, 'status');
  if (st.ok && managing) renderManage(st, true);
});

// ── Step 3: class QR code ─────────────────────────────

function makeQr(text) {
  const qr = qrcode(0, 'M'); // size picked automatically, medium error correction
  qr.addData(text, 'Byte');
  qr.make();
  return qr;
}

function qrSvg(qr, label) {
  const n = qr.getModuleCount(), m = 4, size = n + m * 2;
  let path = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${escapeHtml(label)}">` +
    `<rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** A printable picture: QR code with the class and expiry underneath. */
function qrPng(qr, lines) {
  const n = qr.getModuleCount(), cell = 16, margin = 4 * cell, qrSize = n * cell + margin * 2;
  const c = document.createElement('canvas');
  c.width = qrSize;
  c.height = qrSize + 40 + lines.length * 52;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) ctx.fillRect(margin + col * cell, margin + r * cell, cell, cell);
  ctx.textAlign = 'center';
  lines.forEach((line, i) => {
    ctx.font = i === 0 ? 'bold 44px system-ui, Arial, sans-serif' : '30px system-ui, Arial, sans-serif';
    ctx.fillStyle = i === 0 ? '#000' : '#333';
    ctx.fillText(line, c.width / 2, qrSize + 20 + i * 52, c.width - 40);
  });
  return new Promise(r => c.toBlob(r, 'image/png'));
}

const fileSlug = s => String(s).trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'class';

let current = null; // {qr, url, label, expiry}

$('#make').addEventListener('click', async e => {
  const btn = e.currentTarget;
  const el = $('#make-status');
  $('#qr-result').hidden = true;
  const f = readFields(el, true);
  if (!f) return;
  btn.disabled = true;
  try {
    const info = checked && checked.url === f.url ? checked : await check($('#check-status'));
    if (!info) { setStatus(el, 'error', 'Couldn’t connect. See step 2.'); return; }
    if (info.version < 2) { setStatus(el, 'error', 'Your script needs updating before it can make class QR codes. See step 2.'); return; }
    setStatus(el, 'ok', 'Making the QR code…');
    const forever = $('#in-days').value === 'forever';
    if (forever && info.version < 6) {
      setStatus(el, 'error', `Your inbox script is version ${info.version}, which can’t make QR codes that never expire. Choose a length, or update the script (see step 2).`);
      return;
    }
    const days = forever ? 'forever' : Number($('#in-days').value) || 7;
    const ipads = ipadLimit();
    if (ipads === null) { setStatus(el, 'error', 'Use a whole number of iPads from 1 to 500.'); $('#in-ipads-n').focus(); return; }
    if (ipads && info.version < 7) {
      setStatus(el, 'error', `Your inbox script is version ${info.version}, which can’t limit a code to a number of iPads. Choose “No limit”, or update the script (see step 1).`);
      return;
    }
    const result = await newJoinCode(f.url, f.secret, days, f.name, ipads);
    if (!result.ok || !result.join) {
      setStatus(el, 'error', result.error === 'paused'
        ? 'Your inbox is paused. Resume it (step 2), then try again.'
        : result.error === 'too-many-codes'
          ? 'You already have 20 QR codes that never expire. Cancel some (step 2), then make a new one.'
          : result.error === 'wrong-code'
        ? 'Your inbox answered, but that isn’t its teacher key. In your sheet, <span class="path">Classroom Inbox › Show status and teacher key</span> shows it.'
        : result.error === 'busy' ? 'Your inbox is busy. Wait a minute and try again.'
          : 'Couldn’t make the QR code. Check:' + CHECKLIST);
      return;
    }
    remember(f.name, f.url);
    const url = joinLink(JOIN_PAGE, { name: f.name, url: f.url, join: result.join, expires: result.expires });
    const until = result.expires
      ? 'Connects new iPads until ' + new Date(result.expires).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : 'Connects new iPads until you cancel it';
    const who = result.ipads ? ` · up to ${result.ipads} iPad${result.ipads === 1 ? '' : 's'}` : '';
    current = { qr: makeQr(url), url, label: f.name, expiry: until + who };
    $('#qr').innerHTML = qrSvg(current.qr, 'Class QR code for ' + f.name);
    $('#qr-label').textContent = f.name;
    $('#qr-expiry').textContent = current.expiry;
    $('#qr-link').textContent = url;
    setStatus(el, result.expires ? 'ok' : 'warn', result.expires
      ? 'Done. Print it, or show it on the board while students scan it.'
      : 'Done. This QR code never expires, so anyone with it (or a photo of it) can join your inbox until you cancel it (step 2). Keep it somewhere students only see in class.');
    if (managing) { const st = await adminCall(managing.url, managing.key, 'status'); if (st.ok) renderManage(st, true); }
    $('#qr-result').hidden = false;
    requestAnimationFrame(() => $('#qr-result').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  } finally {
    btn.disabled = false;
  }
});

// How many iPads: a list, or "Another number…".
$('#in-ipads').addEventListener('change', () => {
  const other = $('#in-ipads').value === 'other';
  $('#in-ipads-n').hidden = !other;
  if (other) $('#in-ipads-n').focus();
});
/** 0 = no limit; null = not a sensible number. */
function ipadLimit() {
  const v = $('#in-ipads').value;
  if (v !== 'other') return Number(v) || 0;
  const n = Number($('#in-ipads-n').value);
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : null;
}

$('#qr-copy').addEventListener('click', () => copyText(current.url, 'Class link copied.', $('#qr-link')));
$('#qr-png').addEventListener('click', async () => {
  downloadBlob(await qrPng(current.qr, [current.label, 'Scan with the iPad camera', current.expiry]), `Class-QR-${fileSlug(current.label)}.png`);
});
$('#qr-print').addEventListener('click', () => {
  const section = $('#qr-result').closest('section');
  section.classList.add('printing');
  window.print();
  setTimeout(() => section.classList.remove('printing'), 500);
});

// ── Your tools ────────────────────────────────────────

function renderTools(accepted) {
  const list = toolList(accepted);
  $('#tools-lead').textContent = accepted
    ? 'Where each tool’s work goes, inside your Classroom Inbox folder.'
    : 'Check the connection (step 2) to see which tools your inbox accepts.';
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
