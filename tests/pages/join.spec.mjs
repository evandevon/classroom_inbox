import { test, expect } from '@playwright/test';
import { standInInbox, INBOX_URL, KEY, b64url } from './stand-in.mjs';

const OTHER_SETTINGS = {
  studentName: 'Mia S',
  sizeLevels: { text: 2, stamp: 1, ink: 0 },
  displayMode: 'high-contrast',
  voiceName: 'Karen',
  speechRate: 0.75,
  teacherEmail: 'ev@example.edu.au',
  futureField: [1, 2, 3],
};

function link({ n = 'Mr Evans 3/4B', u = INBOX_URL, j = 'join0xxxxxxxxxxx', x = Date.now() + 86400000, k } = {}) {
  return '/join/?teacher=' + b64url(k ? { n, u, k } : { n, u, j, x });
}

/** Open the join page with some existing settings on this "iPad". */
async function openWith(page, path, settings = OTHER_SETTINGS) {
  await page.goto('/join/');
  await page.evaluate(s => {
    if (s === undefined) localStorage.removeItem('pagepal.settings');
    else localStorage.setItem('pagepal.settings', typeof s === 'string' ? s : JSON.stringify(s));
  }, settings);
  await page.goto(path);
}

const settings = page => page.evaluate(() => JSON.parse(localStorage.getItem('pagepal.settings')));

test('joining one class saves it, keeps every other setting, and tidies the address', async ({ page }) => {
  const logs = [];
  page.on('console', m => logs.push(m.text()));
  const inbox = await standInInbox(page);
  await openWith(page, link());

  await expect(page.getByRole('heading', { name: 'Connect this iPad to Mr Evans 3/4B?' })).toBeVisible();
  await expect(page.getByText('Only say yes to a QR code your teacher gave you.')).toBeVisible();
  expect(page.url()).not.toContain('teacher=');
  expect(inbox.requests).toHaveLength(0); // nothing sent before the student says yes

  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: 'You’re connected' })).toBeVisible();
  await expect(page.locator('#done-these')).toHaveText('Students can now send work to Mr Evans 3/4B. They choose their class when they send.');

  const s = await settings(page);
  expect(s.memberships).toHaveLength(1);
  const { checked, ...m } = s.memberships[0];
  expect(m).toEqual({ url: INBOX_URL, secret: KEY, scope: 'class:c00000001', label: 'Mr Evans 3/4B', classes: [{ id: 'c00000001', name: 'Mr Evans 3/4B' }] });
  expect(checked).toBeGreaterThan(Date.now() - 60000);
  expect(s.lastClass).toBe(INBOX_URL + '\nc00000001');
  const { memberships, lastClass, classes, teacher, ...rest } = s;
  expect(rest).toEqual(OTHER_SETTINGS);
  expect(classes).toEqual([]);
  expect(teacher).toBeNull();

  const post = inbox.requests.find(r => r.method === 'POST');
  expect(JSON.parse(post.body)).toEqual({ action: 'join', join: 'join0xxxxxxxxxxx' });
  expect(post.contentType || '').not.toContain('application/json'); // a "simple" request: no pre-flight

  await expect(page.getByRole('link', { name: 'Open PagePal' })).toHaveAttribute('href', 'https://evandevon.github.io/PagePal/');
  await expect(page.getByRole('link', { name: 'Open Word Helper' })).toHaveAttribute('href', 'https://evandevon.github.io/Word_Helper/');
  await expect(page.locator('main')).toContainText('“Settings › Add a class” in PagePal or Word Helper');
  expect(await page.locator('body').innerText()).not.toContain(KEY);
  expect(logs.join('\n')).not.toContain(KEY);
});

test('an "All classes" code: every class, and the iPad keeps what it had', async ({ page }) => {
  const inbox = await standInInbox(page, { joins: { joinALLxxxxxxxxx: { scope: 'all', label: 'All classes', expires: 0, used: 0, ipads: 0 } } });
  // This iPad joined one class before.
  await openWith(page, link());
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: 'You’re connected' })).toBeVisible();
  await page.goto(link({ n: 'All classes', j: 'joinALLxxxxxxxxx', x: 0 }));
  await expect(page.getByRole('heading', { name: 'Connect this iPad to All classes?' })).toBeVisible();
  await expect(page.locator('#ask-switch')).toHaveText('This iPad already has Mr Evans 3/4B. Saying yes keeps those and adds this code’s classes; students choose their class when they send work.');
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.locator('#done-these')).toHaveText('Students can now send work to Mr Evans 3/4B, Ms K 5/6 and Art. They choose their class when they send.');
  const s = await settings(page);
  expect(s.memberships.map(m => m.scope)).toEqual(['class:c00000001', 'all']);
  expect(inbox.joins.joinALLxxxxxxxxx.used).toBe(1);
});

test('a group code with no classes yet says they’ll appear', async ({ page }) => {
  await standInInbox(page, { joins: { joinGRPxxxxxxxxx: { scope: 'group:2028', label: 'Group: 2028', expires: 0, used: 0, ipads: 0 } } });
  await openWith(page, link({ n: 'Group: 2028', j: 'joinGRPxxxxxxxxx' }));
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.locator('#done-these')).toContainText('hasn’t added any classes to this code yet');
});

test('works on a fresh iPad and when the saved settings are damaged', async ({ page }) => {
  await standInInbox(page);
  for (const start of [undefined, '{not json', '"a string"', '[1,2]', JSON.stringify({ memberships: 'nope' })]) {
    await openWith(page, link(), start);
    await page.getByRole('button', { name: 'Yes, connect' }).click();
    await expect(page.getByRole('heading', { name: /You’re connected/ })).toBeVisible();
    expect((await settings(page)).memberships[0].secret).toBe(KEY);
  }
});

test('an expired class QR code says so, and contacts nobody', async ({ page }) => {
  const inbox = await standInInbox(page);
  await openWith(page, link({ x: Date.now() - 1000 }));
  await expect(page.getByRole('heading', { name: 'That class QR code has expired.' })).toBeVisible();
  await expect(page.getByText('Ask your teacher for a new one.', { exact: true })).toBeVisible();
  expect(inbox.requests).toHaveLength(0);
  expect((await settings(page)).memberships).toBeUndefined();
});

test('a code the inbox no longer knows shows the expired message', async ({ page }) => {
  const inbox = await standInInbox(page);
  inbox.joins = {};
  await openWith(page, link());
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: 'That class QR code has expired.' })).toBeVisible();
  expect((await settings(page)).memberships).toBeUndefined();
});

test('an old link with a key in it (before version 8) is treated as expired', async ({ page }) => {
  const inbox = await standInInbox(page);
  await openWith(page, link({ k: 'oldkey0123456789abcdef01' }));
  await expect(page.getByRole('heading', { name: 'That class QR code has expired.' })).toBeVisible();
  expect(inbox.requests).toHaveLength(0);
});

test('only Google Apps Script addresses are accepted', async ({ page }) => {
  const seen = [];
  page.on('request', r => seen.push(r.url()));
  for (const u of ['https://evil.example/exec', 'http://script.google.com/macros/s/x/exec', 'https://script.google.com.evil.example/x']) {
    await openWith(page, link({ u }));
    await expect(page.getByRole('heading', { name: 'That QR code didn’t work' })).toBeVisible();
  }
  await openWith(page, '/join/?teacher=%%%not-base64');
  await expect(page.getByRole('heading', { name: 'That QR code didn’t work' })).toBeVisible();
  expect(seen.filter(u => u.includes('evil'))).toEqual([]);
});

test('saying no changes nothing', async ({ page }) => {
  const inbox = await standInInbox(page);
  await openWith(page, link());
  await page.getByRole('button', { name: 'No' }).click();
  await expect(page.getByRole('heading', { name: 'OK, not connected' })).toBeVisible();
  expect(await settings(page)).toEqual(OTHER_SETTINGS);
  expect(inbox.requests).toHaveLength(0);
});

test('no wifi, a full code, a paused inbox: a kind message and Try again', async ({ page }) => {
  const inbox = await standInInbox(page);
  inbox.down = true;
  await openWith(page, link());
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByText('Couldn’t reach your teacher’s inbox. Check the wifi and try again.')).toBeVisible();
  inbox.down = false;
  inbox.paused = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Your teacher’s inbox is turned off right now. Tell your teacher.')).toBeVisible();
  inbox.paused = false;
  inbox.joins.join0xxxxxxxxxxx.ipads = 1;
  inbox.joins.join0xxxxxxxxxxx.used = 1;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('That class QR code has been used by as many iPads as it allows.')).toBeVisible();
  inbox.joins.join0xxxxxxxxxxx.ipads = 0;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: /You’re connected/ })).toBeVisible();
});

test('scanning the same code again goes straight to the tools (no duplicate, nothing sent)', async ({ page }) => {
  const inbox = await standInInbox(page);
  await openWith(page, link());
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: /You’re connected/ })).toBeVisible();
  const posts = inbox.requests.filter(r => r.method === 'POST').length;
  await page.goto(link());
  await expect(page.getByRole('heading', { name: 'Already connected' })).toBeVisible();
  expect(inbox.requests.filter(r => r.method === 'POST').length).toBe(posts);
  expect((await settings(page)).memberships).toHaveLength(1);
});

test('opened with no code: how to scan, and the classes already on the iPad', async ({ page }) => {
  const m = { url: INBOX_URL, secret: KEY, scope: 'all', label: 'All classes', checked: 1, classes: [
    { id: 'c00000001', name: 'Mr Evans 3/4B' }, { id: 'c00000002', name: 'Ms K 5/6' }, { id: 'c00000003', name: 'Art' }] };
  await openWith(page, '/join/', { ...OTHER_SETTINGS, memberships: [m] });
  await expect(page.getByRole('heading', { name: 'Scan your class QR code' })).toBeVisible();
  await expect(page.getByText('Classes on this iPad: Mr Evans 3/4B, Ms K 5/6 and Art.')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toContain(KEY);
});

test('everything can be done with the keyboard, with large tap targets', async ({ page }) => {
  await standInInbox(page);
  await openWith(page, link());
  for (const name of ['Yes, connect', 'No']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
  await page.getByRole('button', { name: 'Yes, connect' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /You’re connected/ })).toBeFocused();
});

// ── Pasting a class link ───────────────────────────────

const fullLink = (path, o) => 'https://evandevon.github.io' + path + '?teacher=' + b64url(o);
const CODE = () => ({ n: 'Mr Evans 3/4B', u: INBOX_URL, j: 'join0xxxxxxxxxxx', x: Date.now() + 86400000 });

for (const [what, text] of [
  ['a Classroom Inbox link', () => fullLink('/classroom_inbox/join/', CODE())],
  ['a PagePal class link', () => fullLink('/PagePal/', CODE())],
  ['a link inside a longer message', () => 'Hi 3/4B! Join here: ' + fullLink('/classroom_inbox/join/', CODE()) + '. Thanks!'],
  ['a forever link (no expiry)', () => fullLink('/classroom_inbox/join/', { ...CODE(), x: 0 })],
]) {
  test(`pasting ${what} connects, after asking`, async ({ page }) => {
    const inbox = await standInInbox(page);
    await openWith(page, '/join/');
    await page.getByLabel('Got a class link instead? Paste it here.').fill(text());
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByRole('heading', { name: 'Connect this iPad to Mr Evans 3/4B?' })).toBeVisible();
    expect(inbox.requests).toHaveLength(0);
    await page.getByRole('button', { name: 'Yes, connect' }).click();
    await expect(page.getByRole('heading', { name: 'You’re connected' })).toBeVisible();
    expect((await settings(page)).memberships[0].secret).toBe(KEY);
    expect((await settings(page)).studentName).toBe('Mia S');
  });
}

test('pasting something that isn’t a class link says what to copy; nothing is contacted', async ({ page }) => {
  const inbox = await standInInbox(page);
  await openWith(page, '/join/');
  const box = page.getByLabel('Got a class link instead? Paste it here.');
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('alert')).toContainText('Paste the class link');
  for (const bad of ['hello', 'https://evandevon.github.io/PagePal/', fullLink('/x/', { n: 'x', u: 'https://evil.example/exec', j: 'jjjjjjjjjjjjjjjj', x: 0 })]) {
    await box.fill(bad);
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByRole('alert')).toContainText('That isn’t a class link');
  }
  await box.fill(fullLink('/classroom_inbox/join/', { ...CODE(), x: Date.now() - 1000 }));
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('alert')).toContainText('expired');
  await box.fill('x');
  await expect(page.getByRole('alert')).toBeHidden();
  expect(inbox.requests).toHaveLength(0);
});

test('after a bad or expired QR code, the student can paste a link instead', async ({ page }) => {
  await standInInbox(page);
  await openWith(page, link({ x: Date.now() - 1000 }));
  await expect(page.getByRole('heading', { name: 'That class QR code has expired.' })).toBeVisible();
  await page.getByRole('button', { name: 'Paste a class link' }).click();
  await expect(page.getByLabel('Got a class link instead? Paste it here.')).toBeFocused();
});

const ALL = { url: INBOX_URL, secret: KEY, scope: 'all', label: 'All classes', classes: [{ id: 'c00000001', name: 'Mr Evans 3/4B' }, { id: 'c00000002', name: 'Ms K 5/6' }], checked: Date.now() };

test('already connected for all classes: scanning any code goes straight to the tools', async ({ page }) => {
  const inbox = await standInInbox(page);
  await openWith(page, link(), { ...OTHER_SETTINGS, memberships: [ALL] });
  await expect(page.getByRole('heading', { name: 'Already connected' })).toBeVisible();
  await expect(page.locator('#done-these')).toHaveText('This iPad already sends work to Mr Evans 3/4B and Ms K 5/6. Choose what to open.');
  await expect(page.getByRole('link', { name: 'Open File drop' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open PagePal' })).toBeVisible();
  expect(inbox.requests.filter(r => r.method === 'POST')).toHaveLength(0);
  expect((await settings(page)).memberships).toHaveLength(1);
});

test('already connected with the same code (same classes): straight to the tools, even once the code has expired', async ({ page }) => {
  await standInInbox(page);
  const one = { ...ALL, scope: 'class:c00000001', label: 'Mr Evans 3/4B', classes: [{ id: 'c00000001', name: 'Mr Evans 3/4B' }] };
  await openWith(page, link({ x: Date.now() - 1000 }), { memberships: [one] });
  await expect(page.getByRole('heading', { name: 'Already connected' })).toBeVisible();
});

test('connected to other classes, or disconnected, or another inbox: still asks', async ({ page }) => {
  await standInInbox(page);
  const art = { ...ALL, scope: 'class:c00000003', label: 'Art', classes: [{ id: 'c00000003', name: 'Art' }] };
  for (const memberships of [[art], [{ ...ALL, stale: true }], [{ ...ALL, url: 'https://script.google.com/macros/s/OTHER/exec' }]]) {
    await openWith(page, link(), { memberships });
    await expect(page.getByRole('heading', { name: 'Connect this iPad to Mr Evans 3/4B?' })).toBeVisible();
  }
});

test('an old copy of the page reloads itself once, fresh, keeping the class link', async ({ page }) => {
  await standInInbox(page);
  let served = 0;
  await page.route('**/version.json*', route => { served++; route.fulfill({ contentType: 'application/json', body: JSON.stringify({ join: '9.9.9', drop: '9.9.9', files: ['css/site.css'] }) }); });
  const loads = [];
  page.on('framenavigated', f => { if (f === page.mainFrame()) loads.push(f.url()); });
  await page.goto(link());
  await expect(page.getByRole('heading', { name: 'Connect this iPad to Mr Evans 3/4B?' })).toBeVisible();
  await page.waitForTimeout(1500);
  const full = loads.filter(u => u.includes('teacher='));
  expect(full.length).toBe(2); // opened, then reloaded once with the same code
  expect(served).toBe(2);      // asked again after the reload, and didn't reload a third time
});

test('an up-to-date page doesn’t reload', async ({ page }) => {
  await standInInbox(page);
  const loads = [];
  page.on('framenavigated', f => { if (f === page.mainFrame()) loads.push(f.url()); });
  await page.goto(link());
  await expect(page.getByRole('heading', { name: 'Connect this iPad to Mr Evans 3/4B?' })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(loads.filter(u => u.includes('teacher='))).toHaveLength(1);
});
