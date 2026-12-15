import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.mjs',
  workers: 1,               // the specs share one seeded database and run in order
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5175', channel: process.env.E2E_BROWSER || 'chrome', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  outputDir: './.results',
  webServer: [
    { command: 'node tests/e2e/stack.mjs', cwd: '../..', url: 'http://localhost:5002/health', timeout: 180_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 } },
    { command: 'npx vite --port 5175 --strictPort', cwd: '../../client', env: { API_PORT: '5002' }, url: 'http://localhost:5175', timeout: 60_000, reuseExistingServer: false },
  ],
});
