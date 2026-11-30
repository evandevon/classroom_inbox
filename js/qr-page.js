// The QR page: the teacher clicked "Show QR code" in their sheet's Class codes
// tab. The class link is in the address after #, which browsers never send to
// a server: this page only draws it. Nothing is saved.

import { makeQr, qrSvg, qrPng, downloadBlob, fileSlug } from './qr-draw.js';
import { decodeTeacher, teacherCodeFrom } from './links.js';

const $ = sel => document.querySelector(sel);
const JOIN_PAGE = new URL('../join/', location.href).href;

let toastTimer = 0;
function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/** The class link in the address, if it's one of ours. → {link, name, expires} or null */
export function linkFromHash(hash, joinPage = JOIN_PAGE) {
  const link = decodeURIComponent(String(hash || '').replace(/^#/, '')).trim();
  if (!link.startsWith(joinPage + '?teacher=')) return null;
  const found = decodeTeacher(teacherCodeFrom(link));
  return found && found.join ? { link, name: found.name, expires: found.expires } : null;
}

function show() {
  const got = linkFromHash(location.hash);
  $('#qr-none').hidden = !!got;
  $('#qr-result').hidden = !got;
  if (!got) return;
  const qr = makeQr(got.link);
  const until = got.expires
    ? 'New iPads can join until ' + new Date(got.expires).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : 'New iPads can join until it’s cancelled';
  $('#qr').innerHTML = qrSvg(qr, 'Class QR code for ' + got.name);
  $('#qr-label').textContent = got.name;
  $('#qr-expiry').textContent = until;
  $('#qr-link').textContent = got.link;
  document.title = 'Class QR code: ' + got.name;
  $('#qr-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(got.link); toast('Class link copied.'); } catch { toast('Couldn’t copy. Select the link below and copy it.'); }
  };
  $('#qr-png').onclick = async () => downloadBlob(await qrPng(qr, [got.name, 'Scan with the iPad camera', until]), `Class-QR-${fileSlug(got.name)}.png`);
  $('#qr-print').onclick = () => window.print();
}

if (typeof window !== 'undefined' && document.querySelector('#qr-result')) {
  show();
  window.addEventListener('hashchange', show);
  window.__inboxReady = true;
}
