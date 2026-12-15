import { test, expect, devices } from '@playwright/test';
import { signIn, state } from './helpers.mjs';

// One guest orders from table 2; the kitchen cooks it; the cashier takes payment and a bill is issued.
test.describe.serial('QR order from scan to paid invoice', () => {
  let guest; let guestCtx; let orderNo;

  test.beforeAll(async ({ browser }) => {
    guestCtx = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:5175' });
    guest = await guestCtx.newPage();
  });
  test.afterAll(async () => { await guestCtx?.close(); });

  test('guest scans the table QR, sees the menu and places a pay-at-counter order', async () => {
    await guest.goto(state().table2);
    await expect(guest.getByRole('button', { name: 'Add', exact: true }).first()).toBeVisible();
    await guest.getByRole('searchbox').or(guest.getByPlaceholder(/search/i)).first().fill('fries');
    const fries = guest.locator('section li, article, div').filter({ hasText: 'French Fries' }).filter({ has: guest.getByRole('button', { name: /^Add/ }) }).last();
    await fries.getByRole('button', { name: /^Add/ }).click();
    await guest.getByRole('dialog', { name: 'French Fries' }).getByRole('button', { name: /^Add 1 to cart/ }).click();
    await guest.getByRole('button', { name: /^Cart \(1\)/ }).click();
    await expect(guest.getByRole('dialog', { name: 'Your order' })).toBeVisible();
    await guest.getByRole('radio', { name: /counter/i }).check();
    const place = guest.getByRole('button', { name: /^Place order/ });
    await expect(place).toBeEnabled();                    // waits for the server's price quote
    await place.click();
    await expect(guest.getByText(/order #\d+ placed|Order placed|#\d+/).first()).toBeVisible();
    orderNo = (await guest.locator('text=/Order #/').first().innerText()).match(/#([\d-]+)/)?.[1];
    expect(orderNo).toBeTruthy();
  });

  test('the kitchen sees it live and moves it to Ready', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: 'http://localhost:5175' });
    const page = await ctx.newPage();
    await signIn(page, 'chef@spicegarden.local');
    await page.goto('/kitchen');
    const card = page.locator('article, li, div').filter({ hasText: 'French Fries' }).filter({ hasText: /Table\s*2|T2|\b2\b/ }).filter({ has: page.getByRole('button', { name: 'Start cooking' }) }).last();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.getByRole('button', { name: 'Start cooking' }).click();
    // the ticket moves to the Preparing column, so find it again by its own button (this is the only ticket in the fresh database)
    const ready = page.getByRole('button', { name: 'Mark ready' });
    await expect(ready).toBeEnabled();
    await ready.click();
    await expect(page.getByText(/Ready to serve/).first()).toBeVisible();
    await ctx.close();
  });

  test('the guest sees the status change without reloading', async () => {
    // the "Your orders" panel opened itself after the order was placed; it must update with no reload or tap
    const panel = guest.getByRole('dialog', { name: 'Your orders' });
    await expect(panel.getByText('ready', { exact: true })).toBeVisible({ timeout: 20_000 });
  });

  test('the cashier takes cash and the bill becomes paid', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: 'http://localhost:5175' });
    const page = await ctx.newPage();
    await signIn(page, 'cashier@spicegarden.local');
    await page.goto('/admin/billing');
    await expect(page.getByText(/Table 2/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Generate bill' }).first().click();
    await expect(page.getByRole('button', { name: 'Print bill' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Take payment' }).first().click();
    await page.getByRole('button', { name: /^Receive/ }).click();
    await expect(page.getByRole('button', { name: 'Take payment' })).toHaveCount(0); // nothing left to collect
    await ctx.close();
  });

  test('the owner finds the paid invoice in the invoice list', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: 'http://localhost:5175' });
    const page = await ctx.newPage();
    await signIn(page, 'owner@spicegarden.local');
    await page.goto('/admin/invoices');
    await expect(page.getByText(/INV-\d+/).first()).toBeVisible();
    await expect(page.getByText('₹135.46').first()).toBeVisible();
    await ctx.close();
  });
});
