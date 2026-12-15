// File drop: every picture becomes a JPEG before it's sent.
// Drawing it onto a canvas also turns it the right way up and leaves out the
// photo's hidden details (like where it was taken). If the JPEG is over the
// teacher's limit, it's made smaller until it fits.

import { renameTo } from './drop-files.js';

const LONGEST = 3000;     // pixels: plenty for a photo of a worksheet
const SMALLEST = 600;     // below this it's not worth sending

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve({ img, done: () => URL.revokeObjectURL(url) });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('cant-open')); };
    img.src = url;
  });
}

function toJpeg(img, longest, quality) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const scale = Math.min(1, longest / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; // see-through PNGs get a white background, not black
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error('cant-open'))), 'image/jpeg', quality));
}

/**
 * file → a JPEG File no bigger than limit bytes.
 * Throws Error('cant-open') or Error('too-big').
 */
export async function photoToJpeg(file, limit) {
  const { img, done } = await loadImage(file);
  try {
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('cant-open');
    let longest = Math.min(LONGEST, Math.max(img.naturalWidth, img.naturalHeight));
    for (const quality of [0.85, 0.75]) {
      const blob = await toJpeg(img, longest, quality);
      if (blob.size <= limit) return new File([blob], renameTo(file.name, 'jpg'), { type: 'image/jpeg' });
    }
    while (longest > SMALLEST) {
      longest = Math.max(SMALLEST, Math.round(longest * 0.75));
      const blob = await toJpeg(img, longest, 0.75);
      if (blob.size <= limit) return new File([blob], renameTo(file.name, 'jpg'), { type: 'image/jpeg' });
    }
    throw new Error('too-big');
  } finally {
    done();
  }
}
