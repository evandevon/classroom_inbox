// File drop: a student types their name, picks files, and sends them to the
// teacher's Classroom Inbox (File drops › date). No class, no sign-in.
//
// The iPad needs the inbox's sending key, which it gets by joining with any
// class QR code, the same codes PagePal uses. In Safari, an iPad that joined
// on the join page (or in PagePal in Safari) is already connected: same
// website, same storage. Added to the Home Screen, File drop keeps its own
// storage, so it's connected once there with "Scan class QR code".
//
// Every picture becomes a JPEG; a video over the teacher's limit is shrunk
// first (video-shrink.js); everything else is sent as it is. The inbox checks
// each file again and says if it's refused, and why.

import { decodeTeacher, isExpired, teacherCodeFrom } from './links.js';
import { joinInbox, saveMembership, postJson, inboxError, SETTINGS_KEY } from './inbox.js';
import { deviceId, classesIn, classKey, refreshMemberships } from './classes.js';
import { planFile, tidyName, sizeText, inboxesIn, extOf, tooBigMessage } from './drop-files.js';
import { photoToJpeg } from './photo.js';
import { shrinkVideo, ShrinkError } from './video-shrink.js';
import { readQrPhoto } from './qr-photo.js';

window.__inboxReady = true;
const $ = sel => document.querySelector(sel);

function show(id) {
  document.querySelectorAll('main > section').forEach(s => { s.hidden = s.id !== id; });
  const h = $('#' + id + ' h1');
  if (h && id !== 'v-send') h.focus({ preventScroll: true });
}

// ── Connecting (once per iPad) ─────────────────────────

let joining = null;

function connectMessage(text) {
  $('#connect-msg').textContent = text;
  $('#connect-msg').hidden = !text;
}

function codeFromText(text) {
  const raw = String(text || '').trim();
  for (const m of raw.match(/https?:\/\/[^\s<>"']+/gi) || []) {
    const c = teacherCodeFrom(m.replace(/[).,;!?]+$/, ''));
    if (c) return c;
  }
  return /^[\w-]{20,}$/.test(raw) ? raw : null;
}

function tryCode(text) {
  const code = codeFromText(text);
  const found = code ? decodeTeacher(code) : null;
  if (!found) return connectMessage('That isn’t a class QR code or link. Use one from your teacher’s Classroom Inbox sheet.');
  // Already connected to this inbox for all its classes, or with a code for the same classes: nothing to ask.
  const has = (readSettings().memberships || []).some(m => m && !m.stale && m.url === found.url && (m.scope === 'all' || m.label === found.name));
  if (has) { connectMessage(''); return start(); }
  if (!found.join || isExpired(found)) return connectMessage('That class QR code has expired. Ask your teacher for a new one.');
  connectMessage('');
  joining = found;
  document.querySelectorAll('.class-name').forEach(el => { el.textContent = found.name; });
  show('v-ask');
}

async function connect() {
  $('#working-msg').textContent = 'Connecting to your teacher…';
  show('v-working');
  const r = await joinInbox(joining.url, joining.join);
  if (!r.ok || !r.key || !r.scope) {
    show('v-connect');
    return connectMessage(r.error === 'expired-join' ? 'That class QR code has expired. Ask your teacher for a new one.'
      : inboxError(r.ok ? 'bad-reply' : r.error));
  }
  const saved = saveMembership({ url: joining.url, secret: String(r.key), scope: String(r.scope),
    label: String(r.label || joining.name), classes: Array.isArray(r.classes) ? r.classes : [] });
  if (!saved) {
    show('v-connect');
    return connectMessage('This iPad won’t let the page save the connection. If Private Browsing is on, turn it off and try again.');
  }
  infoCache.clear();
  start();
}

$('#qr-photo').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  connectMessage('');
  $('#working-msg').textContent = 'Reading the QR code…';
  show('v-working');
  let text = null;
  try { text = await readQrPhoto(file); } catch { text = null; }
  show('v-connect');
  if (!text) return connectMessage('Couldn’t find a QR code in that photo. Hold the iPad closer so the code fills most of the picture, and try again.');
  tryCode(text);
});
$('#paste-form').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('#paste-link').value;
  if (!text.trim()) return connectMessage('Paste the class link your teacher shared first.');
  $('#paste-link').value = '';
  tryCode(text);
});
$('#yes').addEventListener('click', connect);
$('#no').addEventListener('click', () => { joining = null; show('v-connect'); });
$('#reconnect').addEventListener('click', () => { connectMessage(''); show('v-connect'); });

// ── Which class, and what its inbox takes ──────────────

const infoCache = new Map(); // inbox url → {at, info}
let classes = [];            // [{url, secret, id, name, from}] from the iPad's memberships
let chosen = '';             // the class chosen while File drop is open (kept for the next person)

function readSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
}
function writeSettings(changes) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...readSettings(), ...changes })); } catch { /* storage blocked */ }
}

function currentClass() {
  return classes.find(c => classKey(c) === $('#class').value) || null;
}

/** The inbox's drop-info: {ok, info} or {ok: false, error}. Asked again after a minute. */
async function dropInfo(inbox, force = false) {
  const hit = infoCache.get(inbox.url);
  if (!force && hit && Date.now() - hit.at < 60000) return { ok: true, info: hit.info };
  const r = await postJson(inbox.url, { action: 'drop-info', secret: inbox.secret });
  if (r.ok && r.kinds) {
    infoCache.set(inbox.url, { at: Date.now(), info: r });
    return { ok: true, info: r };
  }
  return { ok: false, error: r.error || 'bad-reply' };
}

/** The teacher disconnected every iPad: forget this inbox's connection. */
function markStale(url) {
  const s = readSettings();
  (s.memberships || []).forEach(m => { if (m.url === url) m.stale = true; });
  writeSettings({ memberships: s.memberships || [] });
}

function problemFor(error) {
  if (error === 'bad-request') return 'Your teacher’s Classroom Inbox needs a quick update before it can take files. Tell your teacher.';
  if (error === 'no-class') return 'Your class isn’t on your teacher’s list any more. Choose your class again.';
  return inboxError(error);
}

function problem(text) {
  $('#problem-msg').textContent = text;
  show('v-problem');
}

const KIND_LINES = {
  picture: 'Photos and pictures (GIF animations too)',
  document: 'Documents: PDF, Word, Excel, PowerPoint, Pages, Keynote, Numbers, text',
  audio: 'Recordings: MP3, M4A, WAV',
  video: 'Videos: MP4, MOV, WebM',
  project: 'Projects: Scratch, ScratchJr, mBlock, Cutout Animator, Frame by Frame, Procreate, LEGO SPIKE, Minecraft Education, micro:bit, 3D and AR models (STL, 3MF, OBJ, USDZ), zips of pictures',
};

function showWhatGoes(info) {
  const ul = $('#what-list');
  ul.innerHTML = '';
  Object.keys(KIND_LINES).forEach(k => {
    const mb = info.kinds[k] ? Number(info.kinds[k].mb) : 0;
    const li = document.createElement('li');
    li.textContent = mb ? `${KIND_LINES[k]} (up to ${mb} MB)` : `${KIND_LINES[k]}: not at the moment`;
    ul.append(li);
  });
}

/** Fill "Your class" from the iPad's memberships, asking each inbox for its current classes first. */
async function start() {
  let settings = readSettings();
  if (!inboxesIn(settings.memberships).length) { show('v-connect'); return; }
  $('#working-msg').textContent = 'Checking your teacher’s inbox…';
  show('v-working');
  const changes = await refreshMemberships(settings, postJson, { force: true }).catch(() => null);
  if (changes) { writeSettings(changes); settings = readSettings(); }
  const live = inboxesIn(settings.memberships);
  if (!live.length) {
    connectMessage('This iPad has been disconnected from your teacher’s inbox. Scan a new class QR code.');
    show('v-connect');
    return;
  }
  const r = await dropInfo(live[0], true);
  if (!r.ok) {
    if (r.error === 'wrong-code') {
      markStale(live[0].url);
      connectMessage('This iPad has been disconnected from your teacher’s inbox. Scan a new class QR code.');
      return start();
    }
    return problem(problemFor(r.error));
  }
  classes = classesIn(settings).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  if (!classes.length) return problem('Your teacher hasn’t added any classes yet. Tell your teacher.');
  const pick = $('#class');
  pick.innerHTML = '';
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Choose your class';
  pick.append(none);
  classes.forEach(c => {
    const o = document.createElement('option');
    o.value = classKey(c);
    o.textContent = c.name;
    pick.append(o);
  });
  pick.value = classes.length === 1 ? classKey(classes[0]) : classes.some(c => classKey(c) === chosen) ? chosen : '';
  showWhatGoes(r.info);
  show('v-send');
}

$('#problem-retry').addEventListener('click', () => start());
$('#class').addEventListener('change', async () => {
  chosen = $('#class').value;
  classMessage('');
  const cls = currentClass();
  if (!cls) return;
  const r = await dropInfo(cls);
  if (r.ok) showWhatGoes(r.info);
});

// ── Picking and sending files ──────────────────────────

let items = [];     // {file, li, state: 'ready'|'working'|'sent'|'refused'|'failed', abort?}
let busy = false;

function nameMessage(text) {
  $('#name-msg').textContent = text;
  $('#name-msg').hidden = !text;
}

function classMessage(text) {
  $('#class-msg').textContent = text;
  $('#class-msg').hidden = !text;
}

function setState(item, text, cls = '') {
  item.li.className = 'file-item' + (cls ? ' ' + cls : '');
  item.li.querySelector('.f-state').textContent = text;
}

/**
 * The bar under a file: a number (0…1) shows real progress (shrinking a
 * video); undefined shows a stripe sweeping left to right, for steps whose
 * progress the browser can't report (sending, getting a picture ready);
 * null removes it.
 */
function setProgress(item, value) {
  let bar = item.li.querySelector('progress');
  let sweep = item.li.querySelector('.sweep');
  if (value === null || value === undefined) { if (bar) bar.remove(); }
  if (value === null || typeof value === 'number') { if (sweep) sweep.remove(); }
  if (value === null) return;
  if (value === undefined) {
    if (!sweep) {
      sweep = document.createElement('div');
      sweep.className = 'sweep';
      sweep.setAttribute('role', 'progressbar');
      sweep.setAttribute('aria-label', 'Working on ' + item.file.name);
      sweep.append(document.createElement('span'));
      item.li.append(sweep);
    }
    return;
  }
  if (!bar) {
    bar = document.createElement('progress');
    bar.max = 1;
    bar.setAttribute('aria-label', 'Progress for ' + item.file.name);
    item.li.append(bar);
  }
  bar.value = value;
}

/** "label 0:14", counting up each second until stopTimer. */
function startTimer(item, label) {
  stopTimer(item);
  const start = Date.now();
  const tick = () => {
    const t = Math.floor((Date.now() - start) / 1000);
    item.li.querySelector('.f-state').textContent = `${label} ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  tick();
  item.timer = setInterval(tick, 1000);
}

function stopTimer(item) {
  if (item.timer) { clearInterval(item.timer); item.timer = null; }
}

function setButton(item, label, onClick) {
  const old = item.li.querySelector('.btn');
  if (old) old.remove();
  if (!label) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn';
  b.textContent = label;
  b.setAttribute('aria-label', label + ': ' + item.file.name);
  b.addEventListener('click', onClick);
  item.li.querySelector('.f-name').after(b);
}

function refreshButtons() {
  const waiting = items.filter(i => i.state === 'ready').length;
  $('#send').disabled = busy || !waiting;
  $('#send').textContent = waiting > 1 ? `Send ${waiting} files to my teacher` : 'Send to my teacher';
  $('#add-text').textContent = items.length ? 'Choose more files' : 'Choose files';
  $('#files').disabled = busy;
  $('#add-label').classList.toggle('disabled', busy);
  const done = items.length && items.every(i => i.state !== 'ready' && i.state !== 'working');
  $('#next').hidden = busy || !done;
  $('#send').hidden = !busy && !!done;
}

function addFiles(files) {
  [...files].forEach(file => {
    const li = document.createElement('li');
    li.className = 'file-item';
    const name = document.createElement('span');
    name.className = 'f-name';
    name.textContent = file.name;
    const state = document.createElement('span');
    state.className = 'f-state';
    li.append(name, state);
    $('#file-list').append(li);
    const item = { file, li, state: 'ready' };
    items.push(item);
    setState(item, sizeText(file.size) + ' · ready to send');
    setButton(item, 'Remove', () => {
      items = items.filter(x => x !== item);
      li.remove();
      refreshButtons();
    });
  });
  $('#send-msg').textContent = '';
  refreshButtons();
}

$('#files').addEventListener('change', e => {
  addFiles(e.target.files);
  e.target.value = '';
});

function base64Of(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const SHRINK_WORDS = {
  unsupported: 'This video is too big, and this iPad can’t make videos smaller. Ask your teacher, or record a shorter video.',
  'too-long': 'This video is too long to send. Record a shorter one (about 2 minutes or less is safest).',
  'still-too-big': 'This video couldn’t be made small enough. Record a shorter one.',
  'cant-open': 'This iPad couldn’t open that video to make it smaller.',
  cancelled: 'Stopped. Nothing was sent.',
};

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}

/** Get one file ready and send it. Sets item.state. */
/** inbox = the chosen class: {url, secret, id, name}. */
async function sendOne(item, student, inbox, info) {
  item.state = 'working';
  setButton(item, null);
  const plan = planFile(item.file, info);
  if (plan.action === 'refuse') { item.state = 'refused'; return setState(item, '✗ ' + plan.reason, 'bad'); }

  let file = item.file;
  const extra = {};
  try {
    if (plan.action === 'photo') {
      setState(item, 'Getting the picture ready…');
      setProgress(item, undefined);
      try { file = await photoToJpeg(item.file, plan.limit); } finally { setProgress(item, null); }
      const was = extOf(item.file.name);
      if (was && was !== 'jpg' && was !== 'jpeg') extra.convertedFrom = was;
    } else if (plan.action === 'shrink') {
      const ctl = new AbortController();
      setState(item, `Making the video smaller (it’s ${sizeText(item.file.size)})… Keep this page open.`);
      setProgress(item, 0);
      setButton(item, 'Stop', () => ctl.abort());
      await keepAwake(true);
      try {
        file = await shrinkVideo(item.file, plan.limit, { signal: ctl.signal, onProgress: p => setProgress(item, p) });
      } finally {
        setButton(item, null);
        await keepAwake(false);
      }
      extra.shrunkFrom = item.file.size;
      const was = extOf(item.file.name);
      if (was && was !== 'mp4') extra.convertedFrom = was;
    }
  } catch (err) {
    setProgress(item, null);
    item.state = 'refused';
    const why = err instanceof ShrinkError ? SHRINK_WORDS[err.reason]
      : err && err.message === 'too-big' ? tooBigMessage('picture', info.kinds.picture.mb)
        : 'This iPad couldn’t open that picture. Try taking a screenshot of it and sending that.';
    return setState(item, '✗ ' + why, 'bad');
  }

  setState(item, '');
  startTimer(item, `Sending (${sizeText(file.size)})…`);
  setProgress(item, undefined);
  let r;
  try {
    r = await postJson(inbox.url, {
      action: 'submit', tool: 'file-drop', secret: inbox.secret, student, classId: inbox.id, className: inbox.name,
      file: { name: file.name, base64: await base64Of(file) },
      device: deviceId(), sentAt: new Date().toISOString(), ...extra,
    });
  } catch {
    r = { ok: false, error: 'network' };
  }
  stopTimer(item);
  setProgress(item, null);
  if (r.ok) { item.state = 'sent'; return setState(item, '✓ Sent to your teacher', 'ok'); }
  if (r.error === 'refused') { item.state = 'refused'; return setState(item, '✗ ' + (r.reason || 'Your teacher’s inbox didn’t take this file.'), 'bad'); }
  if (r.error === 'wrong-code') markStale(inbox.url);
  if (r.error === 'no-class') item.noClass = true; // the class list is fetched again after this batch
  item.state = 'failed';
  setState(item, '✗ ' + problemFor(r.error), 'bad');
  setButton(item, 'Try again', () => {
    item.state = 'ready';
    setState(item, sizeText(item.file.size) + ' · ready to send');
    setButton(item, null);
    refreshButtons();
  });
}

$('#send-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (busy) return;
  const student = tidyName($('#student').value);
  if (!student) {
    nameMessage('Type your name first, so your teacher knows who sent it.');
    $('#student').focus();
    return;
  }
  nameMessage('');
  $('#student').value = student;
  const inbox = currentClass();
  if (!inbox) {
    classMessage('Choose your class, so your work goes to the right teacher.');
    $('#class').focus();
    return;
  }
  classMessage('');
  busy = true;
  refreshButtons();
  $('#send-msg').textContent = 'Sending…';
  const r = await dropInfo(inbox);
  if (!r.ok) {
    busy = false;
    $('#send-msg').textContent = problemFor(r.error);
    if (r.error === 'wrong-code') { markStale(inbox.url); start(); }
    refreshButtons();
    return;
  }
  for (const item of items.filter(i => i.state === 'ready')) {
    await sendOne(item, student, inbox, r.info);
  }
  busy = false;
  if (items.some(i => i.noClass)) { items.forEach(i => { delete i.noClass; }); start(); }
  const sent = items.filter(i => i.state === 'sent').length;
  const notSent = items.length - sent;
  $('#send-msg').textContent = !notSent ? (sent === 1 ? 'Done! Your file was sent.' : `Done! All ${sent} files were sent.`)
    : sent ? `${sent} sent, ${notSent} not sent. Check the red ones.` : 'Nothing was sent. Check the red messages.';
  refreshButtons();
  if (!notSent) $('#next').focus();
});

$('#student').addEventListener('input', () => nameMessage(''));

$('#next').addEventListener('click', () => {
  items = [];
  $('#file-list').innerHTML = '';
  $('#student').value = '';
  $('#send-msg').textContent = '';
  refreshButtons();
  $('#student').focus();
});

window.addEventListener('beforeunload', e => {
  if (busy) { e.preventDefault(); e.returnValue = ''; }
});

// A class link opened in File drop itself (…/drop/?teacher=…): connect with it.
const params = new URLSearchParams(location.search);
const linkCode = params.get('teacher');
if (linkCode !== null) {
  history.replaceState(null, '', location.pathname + location.hash);
  start().then(() => tryCode(linkCode));
} else {
  start();
}
refreshButtons();
