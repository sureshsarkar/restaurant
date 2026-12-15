import request from 'supertest';
import { createApp } from '../src/app.js';
import { seed } from '../src/seed/seed.js';

export const app = createApp();
export const PASSWORD = 'Password@123';
export const CSRF = { 'X-Requested-With': 'XMLHttpRequest' };

export async function seeded() {
  return seed({ password: PASSWORD });
}

export async function loginAs(email, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return { res, token: res.body?.data?.accessToken, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] };
}

export const authed = (token) => ({ Authorization: `Bearer ${token}` });
