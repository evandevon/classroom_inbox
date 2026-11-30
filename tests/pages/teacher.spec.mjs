import { test, expect } from '@playwright/test';
import { standInInbox, INBOX_URL, SECRET, KEY, TEACHER, unb64url } from './stand-in.mjs';

/** Step 2 (address + key) and the class name in step 3. */
async function fill(page, { name = 'Mr Evans 3/4B', key = TEACHER } = {}) {
  await page.getByLabel(/Web app URL/).fill(INBOX_URL);
  await page.getByLabel(/^Teacher key/).fill(key);
  await page.getByLabel(/Class name/).fill(name);
}
async function connect(page, opts) {
  await fill(page, opts);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}
const posts = inbox => inbox.requests.filter(r => r.method === 'POST').map(r => JSON.parse(r.body));

// ── Step 1 ─────────────────────────────────────────────

test('the script and manifest are on the page, ready to copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByText('Show the script').click();
  await expect(page.locator('#gs-text')).toContainText('Classroom Inbox (version 7)');
  await page.getByRole('button', { name: 'Copy the script' }).click();
  await expect(page.locator('#toast')).toContainText('Script copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("app: 'PagePal Inbox'");
  await page.getByRole('button', { name: 'Copy appsscript.json' }).click();
  expect(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())).oauthScopes).toEqual([
    'https://www.googleapis.com/auth/spreadsheets.currentonly',
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/script.container.ui',
  ]);
  await expect(page.getByRole('link', { name: 'Download it' })).toHaveAttribute('download', 'Classroom-Inbox.gs');
});

test('no template link yet: "By hand" is shown, and the template tab says so', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'By hand, or updating' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'From the template' }).click();
  await expect(page.locator('#template-missing')).toBeVisible();
  await expect(page.locator('#template-ready')).toBeHidden();
});

test('with a template link: "Make a copy" opens it', async ({ page }) => {
  await page.route('**/js/config.js', r => r.fulfill({ contentType: 'text/javascript',
    body: "export const TEMPLATE_COPY_URL = 'https://docs.google.com/spreadsheets/d/TEMPLATE/copy';" }));
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'From the template' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('link', { name: 'Make a copy of the Classroom Inbox sheet' }))
    .toHaveAttribute('href', 'https://docs.google.com/spreadsheets/d/TEMPLATE/copy');
});

test('deploy tabs: Updating explains the pencil, and arrow keys move between tabs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tabpanel', { name: 'First time' })).toBeVisible();
  await page.getByRole('tab', { name: 'First time' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Updating', exact: true })).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'Updating', exact: true })).toContainText('greyed out until you click the pencil');
  await expect(page.getByRole('tabpanel', { name: 'First time' })).toBeHidden();
});

// ── Step 2: connecting ─────────────────────────────────

test('connecting a version 7 inbox shows the manage panel; the teacher key is never saved', async ({ page }) => {
  const inbox = await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await expect(page.locator('#check-status')).toContainText('Connected: Classroom Inbox, version 7. It accepts work from PagePal and Word Helper.');
  await expect(page.locator('#manage')).toBeVisible();
  await expect(page.locator('#m-state')).toHaveText('Inbox: On. Receiving work.');
  await expect(page.locator('#m-today')).toHaveText('Today: 3 sends and 1 join.');
  await expect(page.getByLabel('Sends per day (whole inbox)')).toHaveValue('400');
  await expect(page.getByLabel('Sends per iPad per day')).toHaveValue('30');
  await expect(page.getByLabel('Joins per day')).toHaveValue('100');
  await expect(page.locator('#m-codes')).toContainText('None.');
  await expect(page.locator('#tools .badge.yes')).toHaveCount(2);
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).toContain(INBOX_URL);
  expect(stored).not.toContain(TEACHER);
  expect(posts(inbox)).toEqual([{ action: 'admin', teacherKey: TEACHER, op: 'status' }]);
});

test('the old secret code (now the iPads’ sending key) or a wrong key is refused, with what to use instead', async ({ page }) => {
  await standInInbox(page);
  await page.goto('/');
  await connect(page, { key: SECRET });
  await expect(page.locator('#check-status')).toContainText('that isn’t its teacher key');
  await expect(page.locator('#check-status')).toContainText('old secret code');
  await expect(page.locator('#manage')).toBeHidden();
});

test('a link from the sheet fills in the address (and tidies the address bar)', async ({ page }) => {
  await page.goto('/?inbox=' + encodeURIComponent(INBOX_URL));
  await expect(page.getByLabel(/Web app URL/)).toHaveValue(INBOX_URL);
  expect(page.url()).not.toContain('inbox=');
});

test('an older (version 6) inbox still works with its secret code, and is offered the update', async ({ page }) => {
  const inbox = await standInInbox(page, { version: 6 });
  await page.goto('/');
  await connect(page, { key: SECRET });
  await expect(page.locator('#check-status')).toHaveClass(/warn/);
  await expect(page.locator('#check-status')).toContainText('version 6');
  await expect(page.locator('#check-status')).toContainText('separate teacher key');
  await expect(page.locator('#manage')).toBeHidden();
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-result')).toBeVisible();
  expect(posts(inbox)[0]).toMatchObject({ action: 'newJoin', secret: SECRET });
});

test('an older script is flagged for updating', async ({ page }) => {
  const inbox = await standInInbox(page, { version: 4 });
  await page.goto('/');
  await connect(page, { key: SECRET });
  await expect(page.locator('#check-status')).toHaveClass(/warn/);
  await expect(page.locator('#check-status')).toContainText('your script is version 4');
  await expect(page.locator('#check-status')).toContainText('Update it');
  inbox.version = 3; inbox.tools = null; // before tools were listed: PagePal only
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('#check-status')).toContainText('takes PagePal work only');
  await expect(page.locator('.tool', { hasText: 'Word Helper' }).locator('.badge')).toHaveText('Needs the new script');
});

test('a wrong address or unreachable inbox says what to check', async ({ page }) => {
  const inbox = await standInInbox(page);
  await page.goto('/');
  await page.getByLabel(/Web app URL/).fill('https://example.com/exec');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('#check-status')).toContainText('should start with');
  inbox.down = true;
  await connect(page);
  await expect(page.locator('#check-status')).toContainText('Couldn’t reach your inbox');
  await expect(page.locator('#check-status')).toContainText('Who has access');
});

// ── Step 2: managing ───────────────────────────────────

test('pause and resume', async ({ page }) => {
  const inbox = await standInInbox(page);
  page.on('dialog', d => d.accept());
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'Pause inbox' }).click();
  await expect(page.locator('#m-state')).toHaveText('Inbox: Paused. Nothing is received or joined.');
  expect(inbox.paused).toBe(true);
  await page.getByRole('button', { name: 'Resume inbox' }).click();
  await expect(page.locator('#m-state')).toHaveText('Inbox: On. Receiving work.');
  expect(inbox.paused).toBe(false);
});

test('limits: save, refuse nonsense, and spot a change made in the sheet', async ({ page }) => {
  const inbox = await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByLabel('Sends per day (whole inbox)').fill('250');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.locator('#limits-status')).toContainText('Saved.');
  expect(inbox.limits.sendsPerDay).toBe(250);

  await page.getByLabel('Sends per iPad per day').fill('2.5');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.locator('#limits-status')).toContainText('whole number from 0 to 500 for sends per iPad per day');

  inbox.limits.joinsPerDay = 60; // changed in the sheet meanwhile
  await page.getByLabel('Sends per iPad per day').fill('20');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.locator('#limits-status')).toContainText('changed in your sheet');
  await expect(page.locator('#limits-status')).toContainText('joins per day 60');
  await page.getByRole('button', { name: 'Use the sheet’s' }).click();
  await expect(page.getByLabel('Joins per day')).toHaveValue('60');
  await expect(page.getByLabel('Sends per iPad per day')).toHaveValue('30');
  expect(inbox.limits.sendsPerDevice).toBe(30);

  inbox.limits.joinsPerDay = 70;
  await page.getByLabel('Sends per iPad per day').fill('20');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await page.getByRole('button', { name: 'Save mine anyway' }).click();
  await expect(page.locator('#limits-status')).toContainText('Saved.');
  expect(inbox.limits).toEqual({ sendsPerDay: 250, sendsPerDevice: 20, joinsPerDay: 60 });
});

test('coming back to the tab picks up changes made in the sheet', async ({ page }) => {
  const inbox = await standInInbox(page);
  await page.goto('/');
  await connect(page);
  inbox.paused = true;
  inbox.limits.sendsPerDay = 123;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#m-state')).toHaveText('Inbox: Paused. Nothing is received or joined.');
  await expect(page.getByLabel('Sends per day (whole inbox)')).toHaveValue('123');
});

// ── Step 3: class QR codes ─────────────────────────────

test('making a class QR code: it holds a join code, never a key, and shows in the codes list', async ({ page }) => {
  const inbox = await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByLabel(/How many iPads/).selectOption('30');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-result')).toBeVisible();
  await expect(page.locator('#qr svg')).toBeVisible();
  await expect(page.locator('#qr-label')).toHaveText('Mr Evans 3/4B');
  await expect(page.locator('#qr-expiry')).toContainText('Connects new iPads until');
  await expect(page.locator('#qr-expiry')).toContainText('up to 30 iPads');
  const link = await page.locator('#qr-link').textContent();
  const u = new URL(link);
  expect(u.pathname).toBe('/join/');
  const code = unb64url(u.searchParams.get('teacher'));
  expect(code).toMatchObject({ n: 'Mr Evans 3/4B', u: INBOX_URL });
  expect(code.j).toMatch(/^join/);
  expect(link).not.toContain(SECRET);
  expect(link).not.toContain(TEACHER);
  const days = (code.x - Date.now()) / 86400000;
  expect(days).toBeGreaterThan(6.9);
  expect(days).toBeLessThan(7.1);
  expect(posts(inbox).find(b => b.action === 'newJoin')).toMatchObject({ teacherKey: TEACHER, days: 7, ipads: 30 });
  await expect(page.locator('#m-codes')).toContainText('Mr Evans 3/4B');
  await expect(page.locator('#m-codes')).toContainText('0 of 30 iPads joined');
});

test('"Another number" of iPads, and a version 6 inbox can’t limit iPads', async ({ page }) => {
  const inbox = await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByLabel(/How many iPads/).selectOption('other');
  await page.getByLabel('Number of iPads').fill('0');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#make-status')).toContainText('from 1 to 500');
  await page.getByLabel('Number of iPads').fill('12');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-expiry')).toContainText('up to 12 iPads');

  inbox.version = 6;
  await page.getByLabel(/Teacher key/).fill(SECRET);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#make-status')).toContainText('can’t limit a code to a number of iPads');
});

test('cancel one code, cancel all, and disconnect every iPad', async ({ page }) => {
  const inbox = await standInInbox(page);
  const asked = [];
  page.on('dialog', d => { asked.push(d.message().split('\n')[0]); d.accept(); });
  await page.goto('/');
  await connect(page, { name: '3/4K' });
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-result')).toBeVisible();
  await page.getByLabel(/Class name/).fill('5/6L');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#m-codes li')).toHaveCount(2);
  await page.getByRole('button', { name: /Cancel the class code for 3\/4K/ }).click();
  await expect(page.locator('#m-codes li')).toHaveCount(1);
  await expect(page.locator('#m-codes')).toContainText('5/6L');
  await page.getByRole('button', { name: 'Cancel all class codes' }).click();
  await expect(page.locator('#m-codes')).toContainText('None.');
  await page.getByRole('button', { name: 'Disconnect every iPad' }).click();
  await expect(page.locator('#manage-status')).toContainText('Every iPad is disconnected');
  expect(inbox.key).not.toBe(KEY);
  expect(asked).toEqual(['Cancel the class code for 3/4K?', 'Cancel every class code?', 'Disconnect every iPad?']);
});

test('saying no to "Disconnect every iPad" changes nothing', async ({ page }) => {
  const inbox = await standInInbox(page);
  page.on('dialog', d => d.dismiss());
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'Disconnect every iPad' }).click();
  expect(inbox.key).toBe(KEY);
  expect(posts(inbox).filter(b => b.op === 'resetSendingKey')).toHaveLength(0);
});

test('the QR code can last the whole term (80 days)', async ({ page }) => {
  await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByLabel(/New iPads can join with it for/).selectOption('80');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-result')).toBeVisible();
  const code = unb64url(new URL(await page.locator('#qr-link').textContent()).searchParams.get('teacher'));
  expect(Math.round((code.x - Date.now()) / 86400000)).toBe(80);
});

test('Copy link and Download picture work', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-result')).toBeVisible();
  await page.getByRole('button', { name: 'Copy link' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator('#qr-link').textContent());
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download picture' }).click()]);
  expect(download.suggestedFilename()).toBe('Class-QR-Mr-Evans-3-4B.png');
});

test('remembers the class and address from the old PagePal teacher page', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(url => localStorage.setItem('pagepal.teacherPage', JSON.stringify({ name: 'Ms K, 5/6', url })), INBOX_URL);
  await page.reload();
  await expect(page.getByLabel(/Class name/)).toHaveValue('Ms K, 5/6');
  await expect(page.getByLabel(/Web app URL/)).toHaveValue(INBOX_URL);
  await expect(page.getByLabel(/Teacher key/)).toHaveValue('');
});

test('a class QR code made here connects a student, who gets the sending key (never the teacher key)', async ({ page }) => {
  await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-result')).toBeVisible();
  const link = await page.locator('#qr-link').textContent();
  await page.goto(link);
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: 'You’re connected to Mr Evans 3/4B' })).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('pagepal.settings')).teacher);
  expect(saved).toEqual({ name: 'Mr Evans 3/4B', url: INBOX_URL, secret: KEY });
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(TEACHER);
});

test('a full code tells the student so', async ({ page }) => {
  await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByLabel(/How many iPads/).selectOption('1');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-expiry')).toContainText('up to 1 iPad');
  const link = await page.locator('#qr-link').textContent();
  await page.goto(link);
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: /You’re connected/ })).toBeVisible();
  await page.goto(link);
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.locator('body')).toContainText('used by as many iPads as it allows');
});

test('a QR code can last forever: no expiry date, a clear warning, and it connects a student', async ({ page }) => {
  await standInInbox(page);
  await page.goto('/');
  await connect(page);
  await page.getByLabel(/New iPads can join with it for/).selectOption('forever');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr-result')).toBeVisible();
  await expect(page.locator('#qr-expiry')).toHaveText('Connects new iPads until you cancel it');
  await expect(page.locator('#make-status')).toHaveClass(/warn/);
  await expect(page.locator('#make-status')).toContainText('until you cancel it (step 2)');
  await expect(page.locator('#m-codes')).toContainText('never expires');
  const link = await page.locator('#qr-link').textContent();
  const code = unb64url(new URL(link).searchParams.get('teacher'));
  expect(code.x || 0).toBe(0);
  await page.goto(link);
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: 'You’re connected to Mr Evans 3/4B' })).toBeVisible();
});

test('forever needs script version 6: an older script says so and sends nothing', async ({ page }) => {
  const inbox = await standInInbox(page, { version: 5 });
  await page.goto('/');
  await connect(page, { key: SECRET });
  await page.getByLabel(/New iPads can join with it for/).selectOption('forever');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#make-status')).toContainText('can’t make QR codes that never expire');
  await expect(page.locator('#qr-result')).toBeHidden();
  expect(inbox.requests.filter(r => r.method === 'POST')).toHaveLength(0);
});

test('a paused inbox: making a QR code says to resume it in step 2', async ({ page }) => {
  await standInInbox(page, { paused: true });
  await page.goto('/');
  await connect(page);
  await expect(page.locator('#m-state')).toContainText('Paused');
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#make-status')).toContainText('Resume it (step 2)');
});

test('the page explains how to turn the inbox off', async ({ page }) => {
  await page.goto('/');
  const off = page.getByRole('region', { name: 'Turning the inbox off' });
  for (const s of ['Cancel all class codes', 'Pause inbox', 'Disconnect every iPad', 'Classroom Inbox', 'Archive']) await expect(off).toContainText(s);
});

test('the security policy blocks nothing the pages need (teacher page, join page)', async ({ page }) => {
  const violations = [];
  await page.exposeFunction('__cspViolation', v => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => window.__cspViolation(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await standInInbox(page);
  page.on('dialog', d => d.accept());
  await page.goto('/');
  await page.getByText('Show the script').click();
  await expect(page.locator('#gs-text')).toContainText('version 7');
  await connect(page);
  await page.getByRole('button', { name: 'Pause inbox' }).click();
  await page.getByRole('button', { name: 'Resume inbox' }).click();
  await page.getByRole('button', { name: 'Make the QR code' }).click();
  await expect(page.locator('#qr svg')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download picture' }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const link = await page.locator('#qr-link').textContent();
  await page.goto(link);
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: /You’re connected/ })).toBeVisible();
  await expect(page.locator('#tool-buttons img').first()).toBeVisible();
  expect(violations).toEqual([]);
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("script-src 'self'");
});

test('"here’s what they mean" opens the plain-words box about Google’s screens', async ({ page }) => {
  await page.goto('/');
  const box = page.locator('#google-asks');
  await expect(box).not.toHaveAttribute('open', '');
  await page.locator('#tab-hand').click();
  await page.locator('#panel-hand a.open-details').click();
  await expect(box).toHaveAttribute('open', '');
  await expect(box).toContainText('Select all');
  await expect(box).toContainText('only this sheet');
  await expect(page.locator('#panel-hand')).toContainText('rename it Classroom Inbox');
});
