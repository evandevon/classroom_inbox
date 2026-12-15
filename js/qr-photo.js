// Reading a class QR code from a photo (File drop's "Scan class QR code").
// A photo, not a live camera view: it works the same on every iPad, needs no
// camera permission, and the iPad's own camera app focuses well.
// Uses the browser's BarcodeDetector where there is one, and jsQR (lib/,
// Apache-2.0) otherwise, which is iPad Safari.

let jsQR = null;
function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (!jsQR) {
    jsQR = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL('../lib/jsQR.js', import.meta.url).href;
      s.onload = () => resolve(window.jsQR);
      s.onerror = () => { jsQR = null; reject(new Error('Could not load the QR reader')); };
      document.head.append(s);
    });
  }
  return jsQR;
}

function canvasOf(img, longest) {
  const scale = Math.min(1, longest / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** A photo (File) → the text in the QR code, or null if none was found. */
export async function readQrPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('cant-open'));
      i.src = url;
    });
    if ('BarcodeDetector' in window) {
      try {
        const found = await new window.BarcodeDetector({ formats: ['qr_code'] }).detect(canvasOf(img, 2000));
        if (found.length) return found[0].rawValue;
      } catch { /* try jsQR */ }
    }
    const read = await loadJsQR();
    // A big photo is slow and no better: try a sensible size, then smaller.
    for (const longest of [1600, 1000, 2400]) {
      const c = canvasOf(img, longest);
      const { data, width, height } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      const code = read(data, width, height, { inversionAttempts: 'attemptBoth' });
      if (code && code.data) return code.data;
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
