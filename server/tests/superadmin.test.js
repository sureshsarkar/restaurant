import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed } from './helpers.js';

describe('super admin (belongs to no restaurant) can use the analytics screens', () => {
  it('"all branches" works instead of failing with Invalid _id', async () => {
    const ctx = await seeded();
    const sa = await loginAs('superadmin@rms.local');
    expect(sa.token).toBeTruthy();
    for (const url of ['/api/analytics/overview?branch=all', '/api/analytics/breakdown?branch=all&kind=hours', '/api/analytics/breakdown?branch=all&kind=tables', '/api/analytics/overview']) {
      const res = await request(app).get(url).set(authed(sa.token));
      expect(res.status, url).toBe(200);
    }
    const one = await request(app).get(`/api/analytics/overview?branch=${ctx.branch._id}`).set(authed(sa.token));
    expect(one.status).toBe(200);
  });
});

describe('super admin on restaurant-wide screens', () => {
  it('can open settings, restaurant profile and offers (uses the oldest restaurant)', async () => {
    await seeded();
    const sa = await loginAs('superadmin@rms.local');
    for (const url of ['/api/settings', '/api/restaurants/me', '/api/coupons']) {
      const res = await request(app).get(url).set(authed(sa.token));
      expect(res.status, url).toBe(200);
    }
  });
});
