import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed } from './helpers.js';
import { buildOpenApi } from '../src/services/openapi.service.js';

describe('health and docs', () => {
  it('health and readiness endpoints answer without signing in', async () => {
    expect((await request(app).get('/health')).body.status).toBe('ok');
    const r = await request(app).get('/ready');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ready');
  });

  it('the OpenAPI document lists every mounted area and marks guest routes as open', async () => {
    const res = await request(app).get('/api/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    const paths = Object.keys(res.body.paths);
    expect(paths.length).toBeGreaterThan(100);
    for (const p of ['/api/auth/login', '/api/orders', '/api/kitchen/board', '/api/analytics/overview', '/api/expenses', '/api/webhooks/razorpay']) expect(paths).toContain(p);
    expect(res.body.paths['/api/auth/login'].post.security).toEqual([]);
    expect(res.body.paths['/api/orders'].get.security).toBeUndefined();
    expect(Object.keys(res.body.paths['/api/analytics/reports/{key}'].get.parameters.map((p) => p.name))).toHaveLength(1);
  });

  it('serves the docs page and its assets from the same origin (no inline scripts)', async () => {
    const page = await request(app).get('/api/docs');
    expect(page.status).toBe(200);
    expect(page.text).not.toMatch(/<script>[^<]+<\/script>/);
    expect((await request(app).get('/api/docs/init.js')).status).toBe(200);
    const css = await request(app).get('/api/docs/assets/swagger-ui.css');
    expect(css.status).toBe(200);
    expect(css.headers['content-type']).toMatch(/css/);
    expect((await request(app).get('/api/docs/assets/package.json')).status).toBe(404); // only the built UI files, nothing else
  });
});

describe('security basics', () => {
  it('sends hardened headers and does not advertise Express', async () => {
    const r = await request(app).get('/health');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBeTruthy();
    expect(r.headers['strict-transport-security']).toBeTruthy();
  });

  it('allows the configured web origin and refuses others in CORS', async () => {
    const ok = await request(app).get('/health').set('Origin', 'http://localhost:5173');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const bad = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('every staff GET route without a path parameter refuses anonymous callers', async () => {
    const doc = buildOpenApi();
    const failures = [];
    for (const [path, ops] of Object.entries(doc.paths)) {
      const get = ops.get;
      if (!get || path.includes('{') || get.security) continue;
      const res = await request(app).get(path);
      if (res.status !== 401) failures.push(`${path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('a staff token cannot be replaced by a forged or unsigned one', async () => {
    const forged = 'eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiIxMjMiLCJyb2xlIjoib3duZXIifQ.';
    expect((await request(app).get('/api/orders').set(authed(forged))).status).toBe(401);
    expect((await request(app).get('/api/orders').set({ Authorization: 'Bearer not.a.token' })).status).toBe(401);
  });

  it('refuses a webhook with a missing or wrong signature', async () => {
    const r = await request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json').set('x-razorpay-signature', 'deadbeef').send('{"event":"payment.captured"}');
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  });

  it('refuses oversized JSON bodies', async () => {
    const r = await request(app).post('/api/auth/login').send({ email: 'a@b.co', password: 'x'.repeat(1_200_000) });
    expect(r.status).toBe(413);
  });
});

describe('login rate limit', () => {
  beforeEach(() => { process.env.TEST_RATE_LIMIT = '1'; });
  afterEach(() => { delete process.env.TEST_RATE_LIMIT; });
  it('slows down repeated login attempts from one address', async () => {
    await seeded();
    let limited = 0;
    for (let i = 0; i < 40; i++) {
      const r = await request(app).post('/api/auth/login').send({ email: 'nobody@spicegarden.local', password: 'wrong-password' });
      if (r.status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);
    const r = await request(app).post('/api/auth/login').send({ email: 'nobody@spicegarden.local', password: 'wrong-password' });
    expect(r.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('production settings are checked at start-up', () => {
  const run = (envVars) => import('node:child_process').then(({ spawnSync }) => spawnSync(process.execPath, ['-e', "import('./src/config/env.js').then(()=>console.log('OK'))"], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, ...envVars }, encoding: 'utf8' }));
  const good = { NODE_ENV: 'production', JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_TABLE_SECRET: 'b'.repeat(40) };
  it('accepts a sound production configuration', async () => { expect((await run(good)).stdout).toContain('OK'); });
  it('refuses short or identical secrets and a missing webhook secret', async () => {
    expect((await run({ ...good, JWT_ACCESS_SECRET: 'short-secret-1234' })).status).toBe(1);
    expect((await run({ ...good, JWT_TABLE_SECRET: good.JWT_ACCESS_SECRET })).status).toBe(1);
    expect((await run({ ...good, RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'y' })).status).toBe(1);
  });
  it('keeps the API docs off in production unless asked', async () => {
    const r = await import('node:child_process').then(({ spawnSync }) => spawnSync(process.execPath, ['-e', "import('./src/config/env.js').then(({env})=>console.log('DOCS='+env.docsEnabled))"], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, ...good }, encoding: 'utf8' }));
    expect(r.stdout).toContain('DOCS=false');
  });
});
