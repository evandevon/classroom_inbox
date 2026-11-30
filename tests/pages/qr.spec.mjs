import { test, expect } from '@playwright/test';
import { INBOX_URL, b64url } from './stand-in.mjs';

const join = (o = {}) => 'http://localhost:8765/join/?teacher=' + b64url({ n: 'All classes', u: INBOX_URL, j: 'join0xxxxxxxxxxx', x: 0, ...o });

test('the QR page draws the class link from the sheet, and contacts nobody', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const seen = [];
  page.on('request', r => seen.push(r.url()));
  await page.goto('/qr/#' + join());
  await expect(page.locator('#qr svg')).toBeVisible();
  await expect(page.locator('#qr-label')).toHaveText('All classes');
  await expect(page.locator('#qr-expiry')).toHaveText('New iPads can join until it’s cancelled');
  await expect(page).toHaveTitle('Class QR code: All classes');
  await page.getByRole('button', { name: 'Copy link' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(join());
  expect(seen.filter(u => !u.startsWith('http://localhost:8765/'))).toEqual([]);
  expect(seen.some(u => u.includes('teacher='))).toBe(false); // the link stays after #, never sent
});

test('a dated code shows its last day', async ({ page }) => {
  const x = new Date(2030, 2, 14, 12).getTime();
  await page.goto('/qr/#' + join({ n: '3/4K', x }));
  await expect(page.locator('#qr-expiry')).toHaveText('New iPads can join until Thursday 14 March 2030');
});

test('anything that isn’t one of our class links shows how to get here instead', async ({ page }) => {
  for (const hash of ['', '#hello', '#https://evil.example/join/?teacher=abc', '#' + join().replace('localhost:8765', 'evil.example'),
    '#http://localhost:8765/join/?teacher=' + b64url({ n: 'x', u: 'https://evil.example/exec', j: 'jjjjjjjjjjjjjjjj', x: 0 })]) {
    await page.goto('/qr/' + hash);
    await expect(page.getByRole('heading', { name: 'No class code here' })).toBeVisible();
    await expect(page.locator('#qr-result')).toBeHidden();
  }
});
