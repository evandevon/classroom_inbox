import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { standInInbox, INBOX_URL, KEY, b64url } from './stand-in.mjs';

const FILE_DROP = ['pagepal', 'word-helper', 'file-drop'];
const fixture = name => readFileSync(new URL('../fixtures/' + name, import.meta.url));
const PDF = Buffer.from('%PDF-1.4\n% test\n%%EOF');
const joinLink = (o = {}) => 'http://localhost:8765/join/?teacher=' + b64url({ n: 'All classes', u: INBOX_URL, j: 'join0xxxxxxxxxxx', x: 0, ...o });
const MEMBER = { url: INBOX_URL, secret: KEY, scope: 'all', label: 'All classes', classes: [], checked: Date.now() };

/** Open File drop with this iPad's saved settings (connected by default). */
async function openDrop(page, settings = { memberships: [MEMBER] }) {
  await page.goto('/drop/?first');
  await page.evaluate(s => {
    if (s === null) localStorage.removeItem('pagepal.settings');
    else localStorage.setItem('pagepal.settings', JSON.stringify(s));
  }, settings);
  await page.goto('/drop/');
}

const pick = (page, files) => page.locator('#files').setInputFiles(files);
const chooseClass = (page, name = 'Mr Evans 3/4B') => page.getByLabel('Your class').selectOption({ label: name });
const sendButton = page => page.getByRole('button', { name: /^Send/ });

test('a connected iPad: name, choose a file, send; then the next person starts fresh', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await expect(page.getByLabel('Your name')).toBeVisible();
  await expect(sendButton(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next person' })).toBeHidden();

  await pick(page, [{ name: 'Fractions.pdf', mimeType: 'application/pdf', buffer: PDF }]);
  await expect(page.locator('.file-item')).toContainText('Fractions.pdf');
  await sendButton(page).click();
  await expect(page.getByRole('alert')).toHaveText('Type your name first, so your teacher knows who sent it.');
  expect(inbox.drops).toHaveLength(0);

  await page.getByLabel('Your name').fill('  Mia   S ');

  await chooseClass(page);
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✓ Sent to your teacher');
  await expect(page.locator('#send-msg')).toHaveText('Done! Your file was sent.');
  await expect(sendButton(page)).toBeHidden();
  expect(inbox.drops).toHaveLength(1);
  const d = inbox.drops[0];
  expect(d).toMatchObject({ action: 'submit', tool: 'file-drop', secret: KEY, student: 'Mia S', file: { name: 'Fractions.pdf' } });
  expect(Buffer.from(d.file.base64, 'base64').equals(PDF)).toBe(true);
  expect(d.device).toMatch(/^ipad-/);
  expect(d.classId).toBe('c00000001');
  const post = inbox.requests.filter(r => r.method === 'POST').at(-1);
  expect(post.contentType || '').not.toContain('application/json'); // no pre-flight

  await page.getByRole('button', { name: 'Next person' }).click();
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await expect(page.getByLabel('Your name')).toBeFocused();
  await expect(page.locator('.file-item')).toHaveCount(0);
});

test('photos become JPEGs (turned the right way up, details left out)', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.getByLabel('Your name').fill('Sam');
  await chooseClass(page);
  await pick(page, [{ name: 'Drawing.png', mimeType: 'image/png', buffer: fixture('photo.png') }]);
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✓ Sent');
  const d = inbox.drops[0];
  expect(d.file.name).toBe('Drawing.jpg');
  expect(d.convertedFrom).toBe('png');
  const bytes = Buffer.from(d.file.base64, 'base64');
  expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
});

test('a picture over the limit is made smaller until it fits', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  // A noisy picture compresses badly, so the first JPEG is too big for 0.25 MB.
  const noisy = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 700;
    const ctx = c.getContext('2d'); const img = ctx.createImageData(900, 700);
    for (let i = 0; i < img.data.length; i++) img.data[i] = (i % 4 === 3) ? 255 : Math.random() * 255;
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
  });
  inbox.dropKinds.picture.mb = 0.25;
  await page.reload(); // File drop asks the inbox again on opening
  await page.getByLabel('Your name').fill('Sam');
  await chooseClass(page);
  await pick(page, [{ name: 'noise.png', mimeType: 'image/png', buffer: Buffer.from(noisy, 'base64') }]);
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✓ Sent');
  expect(Buffer.from(inbox.drops[0].file.base64, 'base64').length).toBeLessThanOrEqual(0.25 * 1024 * 1024);
});

test('files that can’t go say why, straight away; others in the same batch still go', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  inbox.dropKinds.document.mb = 0.00001;
  await openDrop(page);
  await page.getByLabel('Your name').fill('Ava');
  await chooseClass(page);
  await pick(page, [
    { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },
    { name: 'big.pdf', mimeType: 'application/pdf', buffer: PDF },
    { name: 'game.sb3', mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004') },
  ]);
  await expect(sendButton(page)).toHaveText('Send 3 files to my teacher');
  await sendButton(page).click();
  const items = page.locator('.file-item');
  await expect(items.nth(0)).toContainText('✗ Files ending in .exe can’t be sent.');
  await expect(items.nth(1)).toContainText('✗ That document is bigger than 0.00001 MB');
  await expect(items.nth(2)).toContainText('✓ Sent');
  await expect(page.locator('#send-msg')).toHaveText('1 sent, 2 not sent. Check the red ones.');
  expect(inbox.drops.map(d => d.file.name)).toEqual(['game.sb3']);
});

test('the inbox’s own refusal reason is shown', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  inbox.refuse = 'That file has macros in it, so it can’t be sent. Save it without macros and try again.';
  await openDrop(page);
  await page.getByLabel('Your name').fill('Ava');
  await chooseClass(page);
  await pick(page, [{ name: 'Budget.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004') }]);
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✗ That file has macros in it');
});

test('no wifi: a kind message, and Try again sends it', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.getByLabel('Your name').fill('Ava');
  await chooseClass(page);
  await pick(page, [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: PDF }]);
  await page.evaluate(() => {}); // drop-info is cached from opening
  inbox.down = true;
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('Couldn’t reach your teacher’s inbox');
  inbox.down = false;
  await page.getByRole('button', { name: 'Try again: a.pdf' }).click();
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✓ Sent');
});

test('an inbox from before File drop says it needs updating', async ({ page }) => {
  await standInInbox(page, { joins: {} }); // PagePal and Word Helper only
  await openDrop(page);
  await expect(page.getByRole('heading', { name: 'Can’t send files yet' })).toBeVisible();
  await expect(page.locator('#problem-msg')).toHaveText('Your teacher’s Classroom Inbox needs a quick update before it can take files. Tell your teacher.');
});

test('not connected: paste a class link (any existing class code), say yes, and send', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP });
  await openDrop(page, null);
  await expect(page.getByRole('heading', { name: 'Connect this iPad to your teacher' })).toBeVisible();
  await page.getByLabel('Or paste a class link').fill('Here you go: ' + joinLink({ n: 'Mr Evans 3/4B', j: 'join0xxxxxxxxxxx', x: Date.now() + 86400000 }));
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Connect this iPad to Mr Evans 3/4B?' })).toBeVisible();
  expect(inbox.requests.filter(r => r.method === 'POST')).toHaveLength(0);
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByLabel('Your name')).toBeVisible();
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem('pagepal.settings')));
  expect(s.memberships[0]).toMatchObject({ url: INBOX_URL, secret: KEY, scope: 'class:c00000001' });
});

test('scanning a class QR code from a photo connects', async ({ page }) => {
  await standInInbox(page, { tools: FILE_DROP });
  await page.goto('/qr/#' + joinLink({ n: '3/4K' }));
  const qr = await page.locator('#qr svg').screenshot();
  const photo = await page.evaluate(async png => { // a photo with the QR code in the middle, on a desk
    const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
    const c = document.createElement('canvas'); c.width = 1600; c.height = 1200;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#c9b18f'; ctx.fillRect(0, 0, 1600, 1200);
    ctx.fillStyle = '#fff'; ctx.fillRect(500, 300, 600, 600); ctx.drawImage(img, 540, 340, 520, 520);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, qr.toString('base64'));
  await openDrop(page, null);
  await page.locator('#qr-photo').setInputFiles({ name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') });
  await expect(page.getByRole('heading', { name: 'Connect this iPad to 3/4K?' })).toBeVisible();

  await page.locator('#qr-photo').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: fixture('photo.png') });
  await expect(page.locator('#connect-msg')).toContainText('Couldn’t find a QR code in that photo');
});

test('disconnected by the teacher: back to connecting, with a message', async ({ page }) => {
  await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page, { memberships: [{ ...MEMBER, secret: 'x'.repeat(24) }] });
  await expect(page.getByRole('heading', { name: 'Connect this iPad to your teacher' })).toBeVisible();
  await expect(page.locator('#connect-msg')).toHaveText('This iPad has been disconnected from your teacher’s inbox. Scan a new class QR code.');
});

test('“What can I send?” follows the teacher’s Settings tab', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  inbox.dropKinds.video.mb = 0;
  await openDrop(page);
  await page.getByText('What can I send?').click();
  await expect(page.locator('#what-list')).toContainText('Documents: PDF, Word, Excel, PowerPoint, Pages, Keynote, Numbers, text (up to 10 MB)');
  await expect(page.locator('#what-list')).toContainText('Videos: MP4, MOV, WebM: not at the moment');
});

test('a video over the limit is shrunk to an MP4 that fits (where the browser can make H.264)', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  inbox.dropKinds.video.mb = 0.15; // clip.mov is about 0.4 MB
  await openDrop(page);
  const canH264 = await page.evaluate(async () => typeof VideoEncoder !== 'undefined'
    && (await VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width: 640, height: 360 })).supported);
  await page.getByLabel('Your name').fill('Leo');
  await chooseClass(page);
  await pick(page, [{ name: 'Experiment.mov', mimeType: 'video/quicktime', buffer: fixture('clip.mov') }]);
  await sendButton(page).click();
  if (!canH264) {
    await expect(page.locator('.file-item')).toContainText('this iPad can’t make videos smaller');
    console.log('NOTE: this browser has no H.264 encoder; ran the fallback only.');
    return;
  }
  await expect(page.locator('.file-item')).toContainText('✓ Sent', { timeout: 30000 });
  const d = inbox.drops[0];
  expect(d.file.name).toBe('Experiment.mp4');
  expect(d.convertedFrom).toBe('mov');
  expect(d.shrunkFrom).toBe(fixture('clip.mov').length);
  const bytes = Buffer.from(d.file.base64, 'base64');
  expect(bytes.length).toBeLessThanOrEqual(0.15 * 1024 * 1024);
  expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
});

test('a video that fits is sent as it is', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.getByLabel('Your name').fill('Leo');
  await chooseClass(page);
  await pick(page, [{ name: 'Tall.mp4', mimeType: 'video/mp4', buffer: fixture('portrait.mp4') }]);
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✓ Sent');
  expect(Buffer.from(inbox.drops[0].file.base64, 'base64').equals(fixture('portrait.mp4'))).toBe(true);
  expect(inbox.drops[0].shrunkFrom).toBeUndefined();
});

test('the security policy blocks nothing File drop needs, and it can be driven by keyboard', async ({ page }) => {
  const violations = [];
  await page.exposeFunction('__cspViolation', v => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => window.__cspViolation(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  inbox.dropKinds.video.mb = 0.15;
  await openDrop(page);
  await page.getByLabel('Your name').fill('Kai');
  await chooseClass(page);
  await pick(page, [
    { name: 'a.png', mimeType: 'image/png', buffer: fixture('photo.png') },
    { name: 'b.mov', mimeType: 'video/quicktime', buffer: fixture('clip.mov') },
  ]);
  await page.getByLabel('Your name').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.file-item').nth(1)).toContainText(/✓ Sent|can’t make videos smaller/, { timeout: 30000 });
  expect(violations).toEqual([]);
  for (const b of await page.locator('.btn:visible').all()) {
    const box = await b.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
});

test('a Cutout Animator project (.cutz) is sent as it is', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.getByLabel('Your name').fill('Zoe');
  await chooseClass(page);
  await pick(page, [{ name: 'Test story_2026-12-15_1402.cutz', mimeType: 'application/zip', buffer: fixture('sample.cutz') }]);
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✓ Sent');
  expect(Buffer.from(inbox.drops[0].file.base64, 'base64').equals(fixture('sample.cutz'))).toBe(true);
});

test('Frame by Frame files: a project, an image sequence and an animated GIF go as they are', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.getByLabel('Your name').fill('Zoe');
  await chooseClass(page);
  const gif = Buffer.from('GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000;', 'latin1');
  await pick(page, [
    { name: 'Claymation.smz', mimeType: 'application/zip', buffer: fixture('sample.smz') },
    { name: 'frames.zip', mimeType: 'application/zip', buffer: fixture('frames.zip') },
    { name: 'walk cycle.gif', mimeType: 'image/gif', buffer: gif },
  ]);
  await sendButton(page).click();
  await expect(page.locator('#send-msg')).toHaveText('Done! All 3 files were sent.');
  expect(inbox.drops.map(d => d.file.name)).toEqual(['Claymation.smz', 'frames.zip', 'walk cycle.gif']);
  expect(Buffer.from(inbox.drops[2].file.base64, 'base64').equals(gif)).toBe(true);
  expect(inbox.drops[2].convertedFrom).toBeUndefined();
});

test('the student chooses their class; the class goes with the file, and stays for the next person', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  const pickClass = page.getByLabel('Your class');
  await expect(pickClass.locator('option')).toHaveText(['Choose your class', 'Art', 'Mr Evans 3/4B', 'Ms K 5/6']);
  await expect(pickClass).toHaveValue('');
  await page.getByLabel('Your name').fill('Mia');
  await pick(page, [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: PDF }]);
  await sendButton(page).click();
  await expect(page.locator('#class-msg')).toHaveText('Choose your class, so your work goes to the right teacher.');
  await expect(pickClass).toBeFocused();
  expect(inbox.drops).toHaveLength(0);
  await chooseClass(page, 'Ms K 5/6');
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('✓ Sent');
  expect(inbox.drops[0]).toMatchObject({ classId: 'c00000002', className: 'Ms K 5/6', student: 'Mia' });
  await page.getByRole('button', { name: 'Next person' }).click();
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await expect(pickClass.locator('option:checked')).toHaveText('Ms K 5/6');
});

test('a class code for one class: that class is chosen already', async ({ page }) => {
  await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page, { memberships: [{ ...MEMBER, scope: 'class:c00000003', label: 'Art', classes: [{ id: 'c00000003', name: 'Art' }] }] });
  await expect(page.getByLabel('Your class').locator('option:checked')).toHaveText('Art');
});

test('a class removed from the teacher’s list: told to choose again, and the list is fetched again', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.getByLabel('Your name').fill('Mia');
  await chooseClass(page, 'Art');
  await pick(page, [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: PDF }]);
  inbox.classes = inbox.classes.filter(c => c.name !== 'Art');
  await page.route(INBOX_URL + '**', async (route, req) => {
    const body = JSON.parse(req.postData() || '{}');
    if (body.action === 'submit') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'no-class' }) });
    return route.fallback();
  });
  await sendButton(page).click();
  await expect(page.locator('.file-item')).toContainText('Your class isn’t on your teacher’s list any more. Choose your class again.');
  await expect(page.getByLabel('Your class').locator('option')).toHaveText(['Choose your class', 'Mr Evans 3/4B', 'Ms K 5/6']);
});

test('no classes in the teacher’s list yet: a clear message', async ({ page }) => {
  await standInInbox(page, { tools: FILE_DROP, joins: {}, classes: [] });
  await openDrop(page);
  await expect(page.locator('#problem-msg')).toHaveText('Your teacher hasn’t added any classes yet. Tell your teacher.');
});

test('while sending: a left-to-right sweep and a timer, then they go', async ({ page }) => {
  await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.route(INBOX_URL + '**', async (route, req) => {
    const body = JSON.parse(req.postData() || '{}');
    if (body.action === 'submit') await new Promise(r => setTimeout(r, 2500)); // a slow upload
    return route.fallback();
  });
  await page.getByLabel('Your name').fill('Leo');
  await chooseClass(page);
  await pick(page, [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: PDF }]);
  await sendButton(page).click();
  const item = page.locator('.file-item');
  await expect(item.locator('.sweep[role=progressbar]')).toBeVisible();
  await expect(item.locator('progress')).toHaveCount(0);
  await expect(item.locator('.f-state')).toHaveText(/^Sending \(0 MB\)… 0:0[0-2]$/);
  await expect(item.locator('.f-state')).toHaveText(/^Sending \(0 MB\)… 0:0[1-3]$/, { timeout: 4000 });
  await expect(item).toContainText('✓ Sent', { timeout: 6000 });
  await expect(item.locator('.sweep')).toHaveCount(0);
});

test('File drop: scanning a code the iPad already has goes straight back to sending', async ({ page }) => {
  const inbox = await standInInbox(page, { tools: FILE_DROP, joins: {} });
  await openDrop(page);
  await page.getByRole('button', { name: /Teacher: connect this iPad/ }).click();
  await page.getByLabel('Or paste a class link').fill(joinLink({ n: 'Mr Evans 3/4B' }));
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByLabel('Your name')).toBeVisible();
  expect(inbox.requests.filter(r => r.method === 'POST' && JSON.parse(r.body || '{}').action === 'join')).toHaveLength(0);
});
