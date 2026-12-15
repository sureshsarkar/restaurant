import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed, CSRF, PASSWORD } from './helpers.js';
import { outbox } from '../src/services/mail.service.js';
import { Session, User, AuditLog } from '../src/models/index.js';

beforeEach(async () => { await seeded(); outbox.length = 0; });

describe('auth: login', () => {
  it('logs in with valid credentials, returns access token, permissions and httpOnly refresh cookie', async () => {
    const { res } = await loginAs('owner@spicegarden.local');
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.user.role).toBe('owner');
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.permissions).toContain('users:manage');
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/rms_rt=/);
  });

  it('rejects bad password and unknown email with the same message', async () => {
    const a = await request(app).post('/api/auth/login').send({ email: 'owner@spicegarden.local', password: 'wrong-pass1' });
    const b = await request(app).post('/api/auth/login').send({ email: 'nobody@x.com', password: 'wrong-pass1' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('validates the payload', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('locks the account after repeated failures', async () => {
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ email: 'cashier@spicegarden.local', password: 'badpass123' });
    const res = await loginAs('cashier@spicegarden.local'); // correct password, but locked
    expect(res.res.status).toBe(423);
  });

  it('refuses deactivated accounts', async () => {
    await User.updateOne({ email: 'waiter@spicegarden.local' }, { isActive: false });
    const { res } = await loginAs('waiter@spicegarden.local');
    expect(res.status).toBe(403);
  });

  it('does not allow NoSQL operator injection in login', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
  });
});

describe('auth: tokens & sessions', () => {
  it('protects /me and returns the profile with a valid token', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const { token } = await loginAs('manager@spicegarden.local');
    const res = await request(app).get('/api/auth/me').set(authed(token));
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('manager@spicegarden.local');
  });

  it('rejects refresh without the CSRF header', async () => {
    const { cookie } = await loginAs('owner@spicegarden.local');
    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(403);
  });

  it('rotates refresh tokens and detects reuse (revoking the family)', async () => {
    const { cookie: c1 } = await loginAs('owner@spicegarden.local');
    const r1 = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', c1);
    expect(r1.status).toBe(200);
    expect(r1.body.data.accessToken).toBeTruthy();
    const c2 = r1.headers['set-cookie'][0].split(';')[0];
    expect(c2).not.toBe(c1);

    // replay the OLD token -> reuse detected
    const replay = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', c1);
    expect(replay.status).toBe(401);
    // the new token from the same family is now revoked too
    const r2 = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', c2);
    expect(r2.status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const { cookie } = await loginAs('owner@spicegarden.local');
    expect((await request(app).post('/api/auth/logout').set(CSRF).set('Cookie', cookie)).status).toBe(200);
    expect((await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', cookie)).status).toBe(401);
  });

  it('lists and revokes sessions', async () => {
    const { token } = await loginAs('owner@spicegarden.local');
    await loginAs('owner@spicegarden.local');
    const list = await request(app).get('/api/auth/sessions').set(authed(token));
    expect(list.body.data.length).toBe(2);
    const del = await request(app).delete(`/api/auth/sessions/${list.body.data[0]._id}`).set(authed(token));
    expect(del.status).toBe(200);
    const after = await request(app).get('/api/auth/sessions').set(authed(token));
    expect(after.body.data.length).toBe(1);
  });

  it('writes an audit log on login', async () => {
    await loginAs('owner@spicegarden.local');
    await new Promise((r) => setTimeout(r, 100));
    expect(await AuditLog.countDocuments({ action: 'auth.login' })).toBe(1);
  });
});

describe('auth: password flows', () => {
  it('forgot + reset password end to end, single-use token, old sessions revoked', async () => {
    const { cookie } = await loginAs('owner@spicegarden.local');
    const f = await request(app).post('/api/auth/forgot-password').send({ email: 'owner@spicegarden.local' });
    expect(f.status).toBe(200);
    expect(outbox).toHaveLength(1);
    const token = outbox[0].text.match(/reset-password\/([\w-]+)/)[1];

    const weak = await request(app).post('/api/auth/reset-password').send({ token, password: 'short' });
    expect(weak.status).toBe(400);

    const ok = await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd!' });
    expect(ok.status).toBe(200);
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'Another1pass' })).status).toBe(400);

    expect((await loginAs('owner@spicegarden.local', PASSWORD)).res.status).toBe(401);
    expect((await loginAs('owner@spicegarden.local', 'NewPassw0rd!')).res.status).toBe(200);
    expect((await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', cookie)).status).toBe(401);
  });

  it('does not reveal whether an email exists', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@nowhere.com' });
    expect(res.status).toBe(200);
    expect(outbox).toHaveLength(0);
  });

  it('change-password requires the current password', async () => {
    const { token } = await loginAs('cashier@spicegarden.local');
    const bad = await request(app).post('/api/auth/change-password').set(authed(token)).send({ currentPassword: 'nope12345', newPassword: 'Brandnew123' });
    expect(bad.status).toBe(400);
    const ok = await request(app).post('/api/auth/change-password').set(authed(token)).send({ currentPassword: PASSWORD, newPassword: 'Brandnew123' });
    expect(ok.status).toBe(200);
    expect(await Session.countDocuments({ revokedAt: { $exists: false } })).toBe(0);
  });
});

describe('infra', () => {
  it('exposes health and readiness probes', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get('/ready')).status).toBe(200);
  });
  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});
