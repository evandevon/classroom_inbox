// File drop: what happens to each file before it's sent.
// Pure functions (no page access), unit-tested in tests/drop-files.test.mjs.
// The inbox checks everything again when a file arrives: this is only so a
// student hears "too big" or "can't be sent" straight away, before uploading.

export const MB = 1024 * 1024;

/** Pictures the iPad can open: every one is turned into a JPEG before sending.
 *  (Not GIFs: they're often animations, so they're sent as they are.) */
const PICTURE = /^(jpe?g|png|heic|heif|webp|bmp|tiff?|avif)$/;
/** Videos we try to shrink (to MP4) when they're over the limit. */
const VIDEO = /^(mp4|m4v|mov|webm|3gp)$/;

const ONE = { picture: 'picture', document: 'document', audio: 'recording', video: 'video', project: 'project file' };
const PLURAL = { picture: 'pictures', document: 'documents', audio: 'recordings', video: 'videos', project: 'project files' };

/** 'Story.final.DOCX' → 'docx' ('' if there's no ending). */
export function extOf(name) {
  const m = String(name || '').match(/\.([A-Za-z0-9]{1,12})$/);
  return m ? m[1].toLowerCase() : '';
}

/** 'IMG_0042.HEIC' → 'IMG_0042.jpg' */
export function renameTo(name, ext) {
  const base = String(name || 'file').replace(/\.[^.]*$/, '') || 'file';
  return base + '.' + ext;
}

export function tooBigMessage(kind, mb) {
  return `That ${ONE[kind]} is bigger than ${mb} MB, the most your teacher takes.`;
}

export function notTakingMessage(kind) {
  return `Your teacher isn’t taking ${PLURAL[kind]} right now.`;
}

/** "0.4 MB", "12 MB" */
export function sizeText(bytes) {
  const mb = bytes / MB;
  return (mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)) + ' MB';
}

/**
 * What to do with a picked file, given the inbox's drop-info reply
 * ({kinds: {picture: {mb, types}, …}}):
 *   {action: 'photo', kind, limit}   turn into a JPEG (shrinking it to fit)
 *   {action: 'shrink', kind, limit}  a video over the limit: make it smaller
 *   {action: 'send', kind, limit}    send as it is
 *   {action: 'refuse', reason}
 * limit is in bytes.
 */
export function planFile(file, info) {
  const ext = extOf(file.name);
  const type = String(file.type || '').toLowerCase();
  const kinds = (info && info.kinds) || {};
  const limitOf = kind => Math.max(0, Number(kinds[kind] && kinds[kind].mb) || 0);

  let kind = '';
  if (PICTURE.test(ext) || (!ext && type.startsWith('image/') && type !== 'image/gif')) kind = 'picture';
  else {
    for (const k of Object.keys(kinds)) if ((kinds[k].types || []).includes(ext)) kind = k;
    if (!kind && (VIDEO.test(ext) || (!ext && type.startsWith('video/')))) kind = 'video';
  }
  if (!kind) {
    return { action: 'refuse', reason: ext ? `Files ending in .${ext} can’t be sent.` : 'That file’s name doesn’t end in a type (like .pdf), so it can’t be sent.' };
  }
  const mb = limitOf(kind);
  if (!mb) return { action: 'refuse', kind, reason: notTakingMessage(kind) };
  const limit = Math.floor(mb * MB);
  if (!file.size) return { action: 'refuse', kind, reason: 'That file is empty.' };
  if (kind === 'picture' && ext !== 'gif') return { action: 'photo', kind, limit };
  const sendable = (kinds[kind].types || []).includes(ext);
  if (kind === 'video' && (file.size > limit || !sendable)) return { action: 'shrink', kind, limit };
  if (file.size > limit) return { action: 'refuse', kind, reason: tooBigMessage(kind, mb) };
  return { action: 'send', kind, limit };
}

/**
 * How to re-encode a video so it fits in limitBytes, or null if it's too long
 * to fit at a watchable quality. display = {width, height} of the video as
 * shown (after rotation). Leaves 10% for the MP4 file's own overheads.
 */
export function planShrink(seconds, limitBytes, display, squeeze = 1) {
  if (!(seconds > 0) || !(limitBytes > 0)) return null;
  const total = (limitBytes * 0.9 * 8 / seconds) * squeeze;
  const audio = total >= 600_000 ? 96_000 : 64_000;
  const video = Math.min(2_500_000, total - audio);
  if (video < 200_000) return null; // under ~0.2 Mbit/s a video is just smudges
  const longest = video >= 1_000_000 ? 1280 : video >= 500_000 ? 854 : 640;
  const w = Math.max(2, Number(display && display.width) || 1280);
  const h = Math.max(2, Number(display && display.height) || 720);
  const scale = Math.min(1, longest / Math.max(w, h));
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  return { videoBitrate: Math.round(video), audioBitrate: audio, width: even(w * scale), height: even(h * scale) };
}

/** A tidy student name: one line, no odd characters, at most 40 letters. */
export function tidyName(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** The inboxes this device can send to: one per web app address. */
export function inboxesIn(memberships) {
  const out = [];
  (memberships || []).forEach(m => {
    if (m.stale) return;
    const had = out.find(x => x.url === m.url);
    if (had) { if (!had.labels.includes(m.label)) had.labels.push(m.label); return; }
    out.push({ url: m.url, secret: m.secret, labels: [m.label] });
  });
  return out;
}
