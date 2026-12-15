// File drop: making a video small enough to send, on the iPad itself.
// Uses the browser's own video encoder (WebCodecs: iPadOS 17 and later,
// Chrome, Edge) through Mediabunny (lib/, MPL-2.0), loaded only when a video
// needs shrinking. It re-encodes to H.264 MP4, at 720p or smaller, at a
// bitrate worked out to fit the teacher's limit (see planShrink).

import { planShrink, renameTo } from './drop-files.js';

let lib = null;
function load() {
  if (!lib) {
    // Mediabunny's helper worker from our own site (the page allows no other).
    globalThis[Symbol.for('mediabunny:workerUrl')] = new URL('../lib/mediabunny.worker.js', import.meta.url).href;
    lib = import('../lib/mediabunny.min.mjs').catch(err => { lib = null; throw err; });
  }
  return lib;
}

export class ShrinkError extends Error {
  /** reason: 'unsupported' | 'too-long' | 'cant-open' | 'still-too-big' | 'cancelled' */
  constructor(reason) { super(reason); this.reason = reason; }
}

/** Can this browser make H.264 video at all? */
export async function canShrink() {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return false;
  try {
    const m = await load();
    return await m.canEncodeVideo('avc', { width: 1280, height: 720 });
  } catch {
    return false;
  }
}

/**
 * file → an MP4 File no bigger than limit bytes.
 * onProgress(0…1); signal: an AbortSignal to stop. Throws ShrinkError.
 */
export async function shrinkVideo(file, limit, { onProgress = () => {}, signal } = {}) {
  if (!(await canShrink())) throw new ShrinkError('unsupported');
  const m = await load();
  const audioCodec = await m.getFirstEncodableAudioCodec(['aac', 'opus']).catch(() => null);
  let squeeze = 1;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal && signal.aborted) throw new ShrinkError('cancelled');
    const input = new m.Input({ source: new m.BlobSource(file), formats: m.ALL_FORMATS });
    let track, seconds;
    try {
      track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error('no video');
      seconds = await input.computeDuration();
    } catch {
      throw new ShrinkError('cant-open');
    }
    const plan = planShrink(seconds, limit, { width: track.displayWidth, height: track.displayHeight }, squeeze);
    if (!plan) throw new ShrinkError(attempt ? 'still-too-big' : 'too-long');

    const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new m.BufferTarget() });
    const conversion = await m.Conversion.init({
      input, output,
      tracks: 'primary',
      video: { width: plan.width, codec: 'avc', bitrate: plan.videoBitrate, forceTranscode: true },
      audio: audioCodec ? { codec: audioCodec, bitrate: plan.audioBitrate } : { discard: true },
      showWarnings: false,
    });
    if (!conversion.isValid) throw new ShrinkError('cant-open');
    // Progress over all attempts: the first gets most of the bar.
    conversion.onProgress = p => onProgress(Math.min(0.99, attempt === 0 ? 0.85 * p : 0.85 + 0.14 * p));
    const stop = () => { conversion.cancel().catch(() => {}); };
    if (signal) signal.addEventListener('abort', stop, { once: true });
    try {
      await conversion.execute();
    } catch (err) {
      if (signal && signal.aborted) throw new ShrinkError('cancelled');
      throw new ShrinkError('cant-open');
    } finally {
      if (signal) signal.removeEventListener('abort', stop);
    }
    if (signal && signal.aborted) throw new ShrinkError('cancelled');
    const buffer = output.target.buffer;
    if (buffer && buffer.byteLength <= limit) {
      onProgress(1);
      return new File([buffer], renameTo(file.name, 'mp4'), { type: 'video/mp4' });
    }
    // A little over: try again with less, in proportion to how far over it was.
    squeeze *= Math.min(0.85, (limit / Math.max(1, buffer ? buffer.byteLength : limit * 2)) * 0.95);
  }
  throw new ShrinkError('still-too-big');
}
