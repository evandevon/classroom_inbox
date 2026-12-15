// File drop's decisions before sending (js/drop-files.js).
// Run: node --test tests/drop-files.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { planFile, planShrink, extOf, renameTo, tidyName, sizeText, inboxesIn, MB } from '../js/drop-files.js';

// What the inbox says it takes (as dropInfo_ replies, with the default sizes).
const INFO = { kinds: {
  picture: { mb: 10, types: ['jpg', 'jpeg', 'gif'] },
  document: { mb: 10, types: ['pdf', 'docx', 'xlsx', 'pptx', 'pages', 'key', 'numbers', 'rtf', 'txt', 'csv'] },
  audio: { mb: 10, types: ['mp3', 'm4a', 'wav'] },
  video: { mb: 25, types: ['mp4', 'm4v', 'mov', 'webm'] },
  project: { mb: 10, types: ['sb3', 'mblock', 'cutz', 'sjr', 'procreate', 'llsp3', 'llsp', 'mcworld', 'usdz', 'hex', 'smz', 'zip', 'stl', '3mf', 'obj'] },
} };
const f = (name, size = 1000, type = '') => ({ name, size, type });

test('every picture becomes a JPEG, whatever it started as', () => {
  for (const name of ['IMG_1.HEIC', 'a.png', 'b.jpg', 'd.webp', 'e.heif']) {
    assert.deepEqual(planFile(f(name), INFO), { action: 'photo', kind: 'picture', limit: 10 * MB }, name);
  }
  assert.equal(planFile(f('image', 1000, 'image/heic'), INFO).action, 'photo', 'no ending, but a picture type');
  assert.equal(planFile(f('huge.heic', 80 * MB), INFO).action, 'photo', 'shrunk to fit, not refused');
  assert.deepEqual(planFile(f('walk cycle.gif', 2 * MB), INFO), { action: 'send', kind: 'picture', limit: 10 * MB }, 'GIFs (animations) go as they are');
  assert.equal(planFile(f('long.gif', 12 * MB), INFO).reason, 'That picture is bigger than 10 MB, the most your teacher takes.');
});

test('videos: sent as they are when they fit, shrunk when they don’t', () => {
  assert.equal(planFile(f('clip.mov', 20 * MB), INFO).action, 'send');
  assert.deepEqual(planFile(f('clip.MOV', 300 * MB), INFO), { action: 'shrink', kind: 'video', limit: 25 * MB });
  assert.equal(planFile(f('clip.webm', 1 * MB), INFO).action, 'send', 'WebM (Frame by Frame on older browsers) goes as it is');
  assert.equal(planFile(f('clip.3gp', 1 * MB), INFO).action, 'shrink', 'not a type the inbox takes: made into MP4');
});

test('other files: sent if allowed and small enough; otherwise a reason', () => {
  assert.deepEqual(planFile(f('Story.docx'), INFO), { action: 'send', kind: 'document', limit: 10 * MB });
  assert.equal(planFile(f('game.sb3'), INFO).kind, 'project');
  assert.deepEqual(planFile(f('My story_2026-12-15_1402.cutz'), INFO), { action: 'send', kind: 'project', limit: 10 * MB });
  assert.equal(planFile(f('Claymation.smz'), INFO).action, 'send');
  assert.equal(planFile(f('frames.zip'), INFO).action, 'send', 'the inbox checks it holds only pictures');
  assert.equal(planFile(f('report.pdf', 11 * MB), INFO).reason, 'That document is bigger than 10 MB, the most your teacher takes.');
  assert.equal(planFile(f('setup.exe'), INFO).reason, 'Files ending in .exe can’t be sent.');
  assert.equal(planFile(f('macro.docm'), INFO).reason, 'Files ending in .docm can’t be sent.');
  assert.match(planFile(f('README'), INFO).reason, /doesn’t end in a type/);
  assert.equal(planFile(f('empty.pdf', 0), INFO).reason, 'That file is empty.');
});

test('a kind set to 0 in the Settings tab is not taken', () => {
  const info = { kinds: { ...INFO.kinds, video: { mb: 0, types: ['mp4', 'mov'] }, picture: { mb: 0, types: ['jpg'] } } };
  assert.equal(planFile(f('clip.mp4'), info).reason, 'Your teacher isn’t taking videos right now.');
  assert.equal(planFile(f('a.heic'), info).reason, 'Your teacher isn’t taking pictures right now.');
  assert.equal(planFile(f('a.pdf', 3 * MB), { kinds: { ...INFO.kinds, document: { mb: 2.5, types: ['pdf'] } } }).reason,
    'That document is bigger than 2.5 MB, the most your teacher takes.');
});

test('shrinking a video: 720p at most, a bitrate that fits, and too long is too long', () => {
  const twoMin = planShrink(120, 25 * MB, { width: 1920, height: 1080 });
  assert.deepEqual([twoMin.width, twoMin.height], [1280, 720]);
  const bits = (twoMin.videoBitrate + twoMin.audioBitrate) * 120 / 8;
  assert.ok(bits <= 25 * MB * 0.9 + 1, 'fits, with room for the MP4 itself');
  const portrait = planShrink(60, 25 * MB, { width: 1080, height: 1920 });
  assert.deepEqual([portrait.width, portrait.height], [720, 1280], 'portrait stays portrait');
  const fiveMin = planShrink(300, 25 * MB, { width: 1920, height: 1080 });
  assert.ok(fiveMin.width < 1280, 'longer videos get smaller pictures');
  assert.equal(planShrink(30 * 60, 25 * MB, { width: 1920, height: 1080 }), null, '30 minutes won’t fit');
  assert.equal(planShrink(0, 25 * MB, {}), null);
  assert.ok(planShrink(10, 25 * MB, { width: 640, height: 360 }).width <= 640, 'never made bigger');
  const squeezed = planShrink(120, 25 * MB, { width: 1920, height: 1080 }, 0.7);
  assert.ok(squeezed.videoBitrate < twoMin.videoBitrate);
});

test('names and small helpers', () => {
  assert.equal(extOf('a.b.PDF'), 'pdf');
  assert.equal(extOf('noext'), '');
  assert.equal(renameTo('IMG_0042.HEIC', 'jpg'), 'IMG_0042.jpg');
  assert.equal(renameTo('.hidden', 'jpg'), 'file.jpg');
  assert.equal(tidyName('  Mia \n  S<script> '), 'Mia Sscript');
  assert.equal(tidyName('x'.repeat(60)).length, 40);
  assert.equal(sizeText(0.42 * MB), '0.4 MB');
  assert.equal(sizeText(123 * MB), '123 MB');
});

test('one inbox per web address; disconnected ones are left out', () => {
  const list = inboxesIn([
    { url: 'https://script.google.com/a', secret: 'k1', label: 'All classes' },
    { url: 'https://script.google.com/a', secret: 'k1', label: '3/4K' },
    { url: 'https://script.google.com/b', secret: 'k2', label: 'Art', stale: true },
    { url: 'https://script.google.com/c', secret: 'k3', label: 'Music' },
  ]);
  assert.deepEqual(list, [
    { url: 'https://script.google.com/a', secret: 'k1', labels: ['All classes', '3/4K'] },
    { url: 'https://script.google.com/c', secret: 'k3', labels: ['Music'] },
  ]);
});
