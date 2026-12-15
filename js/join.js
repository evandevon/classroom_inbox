// Join page: a student scanned a class QR code with the iPad camera, or
// pasted a class link.
// Swap the join code for the sending key and save the connection where
// PagePal and Word Helper both look (same origin, so one save connects both).
// The key is never shown or logged, and the code leaves the address bar.

import { decodeTeacher, isExpired, teacherCodeFrom } from './links.js';
import { joinInbox, readClasses, readMemberships, saveMembership, inboxError } from './inbox.js';
import { KNOWN_TOOLS } from './tools.js';

const $ = sel => document.querySelector(sel);

function show(id) {
  document.querySelectorAll('main > section').forEach(s => { s.hidden = s.id !== id; });
  const h = $('#' + id + ' h1');
  if (h) h.focus({ preventScroll: true });
}

function setClassName(name) {
  document.querySelectorAll('.class-name').forEach(el => { el.textContent = name; });
}

const params = new URLSearchParams(location.search);
const code = params.get('teacher');
// Take the code out of the address bar (and history) straight away.
if (code !== null) history.replaceState(null, '', location.pathname + location.hash);

let teacher = null; // the class code being joined

/** Expired, or an old link with a key in it (inboxes from version 8 don't take those). */
const tooOld = found => !found.join || isExpired(found);
/** 'A', 'A and B', 'A, B and C' */
function listOf(classes) {
  const n = classes.map(c => c.name);
  return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
}

function toolButtons() {
  $('#tool-buttons').innerHTML = '';
  Object.values(KNOWN_TOOLS).forEach(t => {
    const a = document.createElement('a');
    a.className = 'btn primary';
    a.href = t.url;
    const img = document.createElement('img');
    img.src = t.icon;
    img.alt = '';
    a.append(img, 'Open ' + t.name);
    $('#tool-buttons').append(a);
  });
  // "“Settings › Add a class” in PagePal or Word Helper" when they match.
  const byStep = {};
  Object.values(KNOWN_TOOLS).forEach(t => { (byStep[t.connect] ||= []).push(t.name); });
  $('#connect-hints').textContent = Object.entries(byStep)
    .map(([step, names]) => `“${step}” in ${names.join(' or ')}`).join(', or ');
}

async function connect() {
  show('v-working');
  const result = await joinInbox(teacher.url, teacher.join);
  if (!result.ok || !result.key || !result.scope) {
    if (result.error === 'expired-join') return show('v-expired');
    $('#error-msg').textContent = inboxError(result.ok ? 'bad-reply' : result.error);
    return show('v-error');
  }
  const classes = Array.isArray(result.classes) ? result.classes : [];
  const saved = saveMembership({ url: teacher.url, secret: String(result.key), scope: String(result.scope), label: String(result.label || teacher.name), classes });
  if (!saved) {
    $('#error-msg').textContent = 'This browser won’t let the page save the connection. If Private Browsing is on, turn it off and scan the QR code again.';
    return show('v-error');
  }
  toolButtons();
  $('#h-done').textContent = 'You’re connected';
  $('#done-these').textContent = classes.length
    ? `Students can now send work to ${listOf(classes)}. They choose their class when they send.`
    : 'Your teacher hasn’t added any classes to this code yet. They’ll appear here by themselves once they do.';
  const all = readClasses();
  $('#done-classes').hidden = all.length <= classes.length;
  $('#done-classes').textContent = `All the classes on this iPad: ${listOf(all)}. To remove some, use Settings in PagePal or Word Helper.`;
  show('v-done');
}

/**
 * The iPad already has what this code gives: a working connection to the same
 * inbox that covers all its classes, or one made with a code for the same
 * classes (the code's name matches). Then there's nothing to ask: go straight
 * to the tools. A disconnected one (stale) doesn't count.
 */
function alreadyHas(found) {
  return readMemberships().find(m => !m.stale && m.url === found.url && (m.scope === 'all' || m.label === found.name)) || null;
}

function showTools(m) {
  toolButtons();
  $('#h-done').textContent = 'Already connected';
  const classes = Array.isArray(m.classes) ? m.classes : [];
  $('#done-these').textContent = classes.length
    ? `This iPad already sends work to ${listOf(classes)}. Choose what to open.`
    : 'This iPad is already connected to your teacher. Choose what to open.';
  $('#done-classes').hidden = true;
  show('v-done');
}

/** Ask "Send your work to …?" for a decoded class code. */
function ask(found) {
  teacher = found;
  setClassName(teacher.name);
  const others = readClasses();
  $('#ask-switch').hidden = !others.length;
  if (others.length) $('#ask-switch').textContent = `This iPad already has ${listOf(others)}. Saying yes keeps those and adds this code’s classes; students choose their class when they send work.`;
  show('v-ask');
}

function showNone() {
  const classes = readClasses();
  if (classes.length) {
    $('#none-current').hidden = false;
    $('#none-current').textContent = `Classes on this iPad: ${listOf(classes)}. To add another, scan its class QR code or paste its class link.`;
  }
  show('v-none');
}

// A pasted class link: any web address with ?teacher=… (a Classroom Inbox,
// PagePal or Word Helper link), even inside a longer message, or the bare code.
function codeFromPaste(text) {
  const raw = String(text || '').trim();
  for (const m of raw.match(/https?:\/\/[^\s<>"']+/gi) || []) {
    const c = teacherCodeFrom(m.replace(/[).,;!?]+$/, ''));
    if (c) return c;
  }
  return /^[\w-]{20,}$/.test(raw) ? raw : null;
}

function pasteMessage(text) {
  $('#paste-msg').textContent = text;
  $('#paste-msg').hidden = !text;
}

$('#paste-form').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('#paste-link').value;
  if (!text.trim()) return pasteMessage('Paste the class link your teacher shared first.');
  const pasted = codeFromPaste(text);
  const found = pasted ? decodeTeacher(pasted) : null;
  if (!found) return pasteMessage('That isn’t a class link. Copy the whole link your teacher shared (it starts with https:// and has ?teacher= in it), then paste it again.');
  const has = alreadyHas(found);
  if (!has && tooOld(found)) return pasteMessage('That class link has expired. Ask your teacher for a new one.');
  pasteMessage('');
  $('#paste-link').value = '';
  if (has) showTools(has); else ask(found);
});
$('#paste-link').addEventListener('input', () => pasteMessage(''));
document.querySelectorAll('.try-link').forEach(b => b.addEventListener('click', () => {
  showNone();
  $('#paste-link').focus();
}));
$('#yes').addEventListener('click', connect);
$('#retry').addEventListener('click', connect);
$('#no').addEventListener('click', () => show('v-no'));

if (code === null) {
  showNone();
} else {
  const found = decodeTeacher(code);
  const has = found && alreadyHas(found);
  if (!found) show('v-bad');
  else if (has) showTools(has); // even if the code has since expired: the iPad doesn't need it
  else if (tooOld(found)) show('v-expired');
  else ask(found);
}
