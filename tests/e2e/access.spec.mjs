import { test, expect } from '@playwright/test';
import { signIn } from './helpers.mjs';

test('wrong password shows an error and stays on the login page', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('owner@spicegarden.local');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText(/invalid|incorrect|wrong/i).first()).toBeVisible();
});

test('signed-out visitors are sent to the login page', async ({ page }) => {
  await page.goto('/admin/expenses');
  await expect(page).toHaveURL(/\/login/);
});

test('a waiter cannot open owner-only pages', async ({ page }) => {
  await signIn(page, 'waiter@spicegarden.local');
  await page.goto('/admin/expenses');
  await expect(page).not.toHaveURL(/\/admin\/expenses$/);
  await expect(page.getByRole('heading', { name: 'Expenses' })).toHaveCount(0);
});

test('the owner sees the dashboard and can add and cancel an expense', async ({ page }) => {
  await signIn(page, 'owner@spicegarden.local');
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Total orders')).toBeVisible();
  await page.goto('/admin/expenses');
  await page.getByRole('button', { name: 'Add expense' }).click();
  await page.getByPlaceholder('December rent').fill('E2E test rent');
  await page.getByPlaceholder('0.00').fill('1200');
  await page.getByRole('dialog').getByRole('button', { name: 'Add expense' }).click();
  await expect(page.getByText('E2E test rent')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel expense' }).click();
  await page.getByPlaceholder('Entered twice').fill('e2e cleanup');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel expense' }).click();
  await expect(page.getByText('E2E test rent')).toHaveCount(0);
});
