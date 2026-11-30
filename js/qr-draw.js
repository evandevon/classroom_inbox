// Drawing a class QR code: on screen (SVG) and as a picture to download (PNG).

import qrcode from '../lib/qrcode.js';

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function makeQr(text) {
  const qr = qrcode(0, 'M'); // size picked automatically, medium error correction
  qr.addData(text, 'Byte');
  qr.make();
  return qr;
}

export function qrSvg(qr, label) {
  const n = qr.getModuleCount(), m = 4, size = n + m * 2;
  let path = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${escapeHtml(label)}">` +
    `<rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** A printable picture: QR code with lines of text underneath. */
export function qrPng(qr, lines) {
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

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const fileSlug = s => String(s).trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'class';
