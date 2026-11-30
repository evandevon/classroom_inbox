import { test, expect } from '@playwright/test';
import { standInInbox, INBOX_URL } from './stand-in.mjs';

// ── Step 1 ─────────────────────────────────────────────

test('the script and manifest are on the page, ready to copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByText('Show the script').click();
  await expect(page.locator('#gs-text')).toContainText('Classroom Inbox (version 8, update');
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
  await expect(page.locator('#panel-hand')).toContainText('no teacher key any more');
});

// ── Step 2 and the rest ────────────────────────────────

test('step 2 explains classes and class codes in the sheet; nothing here can run the inbox', async ({ page }) => {
  await page.goto('/');
  const step = page.getByRole('region', { name: /Add your classes and make class QR codes/ });
  for (const s of ['Classes tab', 'Class codes tab', 'Make class codes', 'Show QR code', 'All classes']) await expect(step).toContainText(s);
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(page.getByText(/teacher key/i)).toHaveCount(1); // only "no teacher key any more"
  const off = page.getByRole('region', { name: 'Turning the inbox off' });
  for (const s of ['Cancel all class codes', 'Pause inbox', 'Disconnect every iPad', 'Archive']) await expect(off).toContainText(s);
});

test('checking an inbox: on, paused, out of date, or unreachable; the address is remembered', async ({ page }) => {
  const inbox = await standInInbox(page);
  await page.goto('/');
  await page.getByLabel(/Web app address/).fill(INBOX_URL);
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#check-status')).toContainText('Found a Classroom Inbox, version 8. It’s on. It accepts work from PagePal and Word Helper.');
  expect(inbox.requests.every(r => r.method === 'GET')).toBe(true);
  inbox.paused = true;
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#check-status')).toContainText('It’s paused');
  inbox.version = 7; inbox.paused = false;
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#check-status')).toContainText('A newer version (8) is available');
  await expect(page.locator('#check-status')).toContainText('iPads join again afterwards');
  await page.reload();
  await expect(page.getByLabel(/Web app address/)).toHaveValue(INBOX_URL);
  inbox.down = true;
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#check-status')).toContainText('Couldn’t reach that inbox');
  await page.getByLabel(/Web app address/).fill('https://evil.example/exec');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#check-status')).toContainText('should start with');
});

test('the security policy blocks nothing the pages need (teacher, QR and join pages)', async ({ page }) => {
  const violations = [];
  await page.exposeFunction('__cspViolation', v => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => window.__cspViolation(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await standInInbox(page);
  await page.goto('/');
  await page.getByText('Show the script').click();
  await expect(page.locator('#gs-text')).toContainText('version 8');
  await page.getByLabel(/Web app address/).fill(INBOX_URL);
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.locator('#check-status')).toContainText('Found');
  const joinLink = 'http://localhost:8765/join/?teacher=' + Buffer.from(JSON.stringify({ n: 'All classes', u: INBOX_URL, j: 'join0xxxxxxxxxxx', x: 0 })).toString('base64url');
  await page.goto('/qr/#' + joinLink.replace('http://localhost:8765/', 'http://localhost:8765/'));
  await expect(page.locator('#qr svg')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download picture' }).click()]);
  expect(download.suggestedFilename()).toBe('Class-QR-All-classes.png');
  await page.goto(joinLink);
  await page.getByRole('button', { name: 'Yes, connect' }).click();
  await expect(page.getByRole('heading', { name: /You’re connected/ })).toBeVisible();
  await expect(page.locator('#tool-buttons img').first()).toBeVisible();
  expect(violations).toEqual([]);
});
