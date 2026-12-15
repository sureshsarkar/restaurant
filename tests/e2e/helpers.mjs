import fs from 'node:fs';
import path from 'node:path';
export const state = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '.state.json'), 'utf8'));
export const PASSWORD = 'Password@123';

export async function signIn(page, email, landing = /\/(admin|kitchen|waiter|pos|register)/) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(landing);
}
