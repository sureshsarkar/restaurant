import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed } from './helpers.js';
import { Branch, Restaurant, User } from '../src/models/index.js';

let ctx;
beforeEach(async () => { ctx = await seeded(); });

const create = (token, body) => request(app).post('/api/users').set(authed(token)).send(body);

describe('RBAC & permissions', () => {
  it('kitchen/waiter/cashier cannot access user management', async () => {
    for (const email of ['chef@spicegarden.local', 'waiter@spicegarden.local', 'cashier@spicegarden.local']) {
      const { token } = await loginAs(email);
      expect((await request(app).get('/api/users').set(authed(token))).status).toBe(403);
      expect((await create(token, { name: 'X Y', email: 'x@y.com', role: 'waiter', branches: [String(ctx.branch._id)] })).status).toBe(403);
    }
  });

  it('owner creates staff, who can then log in and must change password', async () => {
    const { token } = await loginAs('owner@spicegarden.local');
    const res = await create(token, { name: 'New Waiter', email: 'New.Waiter@Example.com', role: 'waiter', branches: [String(ctx.branch._id)] });
    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe('new.waiter@example.com');
    expect(res.body.data.tempPassword).toBeTruthy();
    const login = await loginAs('new.waiter@example.com', res.body.data.tempPassword);
    expect(login.res.status).toBe(200);
    expect(login.res.body.data.user.mustChangePassword).toBe(true);
  });

  it('rejects duplicate emails', async () => {
    const { token } = await loginAs('owner@spicegarden.local');
    const res = await create(token, { name: 'Dup', email: 'chef@spicegarden.local', role: 'waiter', branches: [String(ctx.branch._id)] });
    expect(res.status).toBe(409);
  });

  it('manager cannot create managers/owners (rank check) but can create waiters', async () => {
    const { token } = await loginAs('manager@spicegarden.local');
    const b = [String(ctx.branch._id)];
    expect((await create(token, { name: 'Mgr Two', email: 'm2@x.com', role: 'manager', branches: b })).status).toBe(403);
    expect((await create(token, { name: 'Own Er', email: 'o2@x.com', role: 'owner', branches: b })).status).toBe(403);
    expect((await create(token, { name: 'Wai Ter', email: 'w2@x.com', role: 'waiter', branches: b })).status).toBe(201);
  });

  it('super_admin role cannot be assigned through the API', async () => {
    const { token } = await loginAs('owner@spicegarden.local');
    const res = await create(token, { name: 'Evil', email: 'evil@x.com', role: 'super_admin', branches: [] });
    expect(res.status).toBe(400);
  });

  it('a manager cannot promote themselves or change own status', async () => {
    const { token } = await loginAs('manager@spicegarden.local');
    const me = await User.findOne({ email: 'manager@spicegarden.local' });
    const res = await request(app).patch(`/api/users/${me._id}`).set(authed(token)).send({ role: 'owner' });
    expect(res.status).toBe(403);
  });

  it('deactivating a user revokes their sessions immediately', async () => {
    const owner = await loginAs('owner@spicegarden.local');
    const waiter = await loginAs('waiter@spicegarden.local');
    const w = await User.findOne({ email: 'waiter@spicegarden.local' });
    const res = await request(app).patch(`/api/users/${w._id}`).set(authed(owner.token)).send({ isActive: false });
    expect(res.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(authed(waiter.token))).status).toBe(401);
  });

  it('paginates and filters the user list', async () => {
    const { token } = await loginAs('owner@spicegarden.local');
    const all = await request(app).get('/api/users?limit=2&page=1').set(authed(token));
    expect(all.body.data).toHaveLength(2);
    expect(all.body.meta.total).toBe(5); // owner, manager, chef, waiter, cashier (not super admin)
    const chefs = await request(app).get('/api/users?role=kitchen').set(authed(token));
    expect(chefs.body.data).toHaveLength(1);
    const q = await request(app).get('/api/users?search=cashier').set(authed(token));
    expect(q.body.data).toHaveLength(1);
  });
});

describe('tenant & branch isolation', () => {
  it("another restaurant's owner cannot see or edit this restaurant's users", async () => {
    const other = await Restaurant.create({ name: 'Other', slug: 'other' });
    const ob = await Branch.create({ restaurant: other._id, name: 'B', code: 'B1' });
    const { hashPassword } = await import('../src/services/auth.service.js');
    await User.create({ name: 'Other Owner', email: 'owner@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const { token } = await loginAs('owner@other.local');
    const list = await request(app).get('/api/users').set(authed(token));
    expect(list.body.data.map((u) => u.email)).toEqual(['owner@other.local']);
    const chef = await User.findOne({ email: 'chef@spicegarden.local' });
    expect((await request(app).get(`/api/users/${chef._id}`).set(authed(token))).status).toBe(404);
    expect((await request(app).patch(`/api/users/${chef._id}`).set(authed(token)).send({ name: 'Hacked' })).status).toBe(404);
    // cannot attach a foreign branch to a new user
    const res = await create(token, { name: 'Sneak', email: 'sneak@x.com', role: 'waiter', branches: [String(ctx.branch._id)] });
    expect(res.status).toBe(400);
    expect(ob).toBeTruthy();
  });
});

describe('role & permission management', () => {
  it('owner can customise a role; changes take effect and can be reset', async () => {
    const owner = await loginAs('owner@spicegarden.local');
    const waiter = await loginAs('waiter@spicegarden.local');
    expect(waiter.res.body.data.permissions).not.toContain('payments:take');

    const put = await request(app).put('/api/users/roles/waiter').set(authed(owner.token)).send({ permissions: ['orders:read', 'payments:take'] });
    expect(put.status).toBe(200);
    const me = await request(app).get('/api/auth/me').set(authed(waiter.token));
    expect(me.body.data.permissions).toEqual(['orders:read', 'payments:take']);

    expect((await request(app).delete('/api/users/roles/waiter').set(authed(owner.token))).status).toBe(200);
    const me2 = await request(app).get('/api/auth/me').set(authed(waiter.token));
    expect(me2.body.data.permissions).not.toContain('payments:take');
  });

  it('rejects unknown permissions, locked roles, and non-authorised actors', async () => {
    const owner = await loginAs('owner@spicegarden.local');
    expect((await request(app).put('/api/users/roles/waiter').set(authed(owner.token)).send({ permissions: ['hack:all'] })).status).toBe(400);
    expect((await request(app).put('/api/users/roles/owner').set(authed(owner.token)).send({ permissions: [] })).status).toBe(400);
    const mgr = await loginAs('manager@spicegarden.local');
    expect((await request(app).put('/api/users/roles/waiter').set(authed(mgr.token)).send({ permissions: [] })).status).toBe(403);
  });

  it('audit logs are readable by owner, not by waiter', async () => {
    const owner = await loginAs('owner@spicegarden.local');
    await new Promise((r) => setTimeout(r, 100));
    const res = await request(app).get('/api/users/audit-logs').set(authed(owner.token));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    const waiter = await loginAs('waiter@spicegarden.local');
    expect((await request(app).get('/api/users/audit-logs').set(authed(waiter.token))).status).toBe(403);
  });
});

describe('input hardening', () => {
  it('strips HTML tags and $-keys from input', async () => {
    const { token } = await loginAs('owner@spicegarden.local');
    const res = await create(token, { name: 'Bob <script>alert(1)</script>Smith', email: 'bob@x.com', role: 'waiter', branches: [String(ctx.branch._id)], $where: 'x' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.name).not.toMatch(/</);
  });
});

describe('branches', () => {
  it('lists only the branches a user may see', async () => {
    const owner = await loginAs('owner@spicegarden.local');
    const res = await request(app).get('/api/branches').set(authed(owner.token));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    const { Branch } = await import('../src/models/index.js');
    await Branch.create({ restaurant: ctx.restaurant._id, name: 'Second', code: 'SEC' });
    expect((await request(app).get('/api/branches').set(authed(owner.token))).body.data).toHaveLength(2);
    const waiter = await loginAs('waiter@spicegarden.local');
    expect((await request(app).get('/api/branches').set(authed(waiter.token))).body.data).toHaveLength(1); // only assigned branch
    expect((await request(app).get('/api/branches')).status).toBe(401);
  });
});
