import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed } from './helpers.js';
import { Branch, Restaurant, User, Table, MenuItem, TableSession, AuditLog } from '../src/models/index.js';
import { hashPassword } from '../src/services/auth.service.js';

let ctx; let owner; let manager; let waiter; let chef;
const B = () => String(ctx.branch._id);
const as = (t) => authed(t.token);

beforeEach(async () => {
  ctx = await seeded();
  owner = await loginAs('owner@spicegarden.local');
  manager = await loginAs('manager@spicegarden.local');
  waiter = await loginAs('waiter@spicegarden.local');
  chef = await loginAs('chef@spicegarden.local');
});

// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('restaurant, branches, settings', () => {
  it('owner reads and updates restaurant profile; validates GSTIN / FSSAI', async () => {
    const get = await request(app).get('/api/restaurants/me').set(as(owner));
    expect(get.body.data.name).toBe('Spice Garden');
    const bad = await request(app).put('/api/restaurants/me').set(as(owner)).send({ gstin: 'BADGST' });
    expect(bad.status).toBe(400);
    const bad2 = await request(app).put('/api/restaurants/me').set(as(owner)).send({ fssai: '123' });
    expect(bad2.status).toBe(400);
    const ok = await request(app).put('/api/restaurants/me').set(as(owner)).send({ name: 'Spice Garden Deluxe', address: { city: 'Mysuru' } });
    expect(ok.status).toBe(200);
    expect(ok.body.data.address.city).toBe('Mysuru');
    expect(ok.body.data.address.line1).toBe('12 MG Road'); // sibling field preserved
  });

  it('manager cannot edit restaurant profile, settings or create branches', async () => {
    expect((await request(app).put('/api/restaurants/me').set(as(manager)).send({ name: 'X Y' })).status).toBe(403);
    expect((await request(app).put('/api/settings').set(as(manager)).send({ language: 'hi' })).status).toBe(403);
    expect((await request(app).post('/api/branches').set(as(manager)).send({ name: 'New', code: 'NEW' })).status).toBe(403);
  });

  it('owner creates & updates branches; cannot deactivate the last active one; duplicate code rejected', async () => {
    const c = await request(app).post('/api/branches').set(as(owner)).send({ name: 'Airport', code: 'apt' });
    expect(c.status).toBe(201);
    expect(c.body.data.code).toBe('APT');
    expect((await request(app).post('/api/branches').set(as(owner)).send({ name: 'Dup', code: 'APT' })).status).toBe(409);
    expect((await request(app).patch(`/api/branches/${c.body.data._id}`).set(as(owner)).send({ isActive: false })).status).toBe(200);
    expect((await request(app).patch(`/api/branches/${B()}`).set(as(owner)).send({ isActive: false })).status).toBe(400);
  });

  it('settings: configurable tax rules, stations; validation', async () => {
    const s = await request(app).get('/api/settings').set(as(chef)); // any staff may read
    expect(s.status).toBe(200);
    expect(s.body.data.currency).toBe('INR');
    expect(s.body.data.timezone).toBe('Asia/Kolkata');
    const put = await request(app).put('/api/settings').set(as(owner)).send({
      taxRules: [{ key: 'default', name: 'GST 18%', components: [{ name: 'CGST', rateBp: 900 }, { name: 'SGST', rateBp: 900 }] }],
      voice: { language: 'hi', volume: 0.5 },
    });
    expect(put.status).toBe(200);
    expect(put.body.data.taxRules[0].components[0].rateBp).toBe(900);
    expect(put.body.data.voice.language).toBe('hi');
    expect(put.body.data.voice.enabled).toBe(true); // sibling preserved
    expect((await request(app).put('/api/settings').set(as(owner)).send({ taxRules: [{ key: 'a1', name: 'x', components: [{ name: 'T', rateBp: 99999 }] }] })).status).toBe(400);
    expect((await request(app).put('/api/settings').set(as(owner)).send({ stations: [] })).status).toBe(400);
  });

  it('super admin creates a restaurant + branch + owner who can log in', async () => {
    const sa = await loginAs('superadmin@rms.local');
    const res = await request(app).post('/api/restaurants').set(as(sa)).send({ name: 'Chai Point', branch: { name: 'HQ', code: 'hq' }, owner: { name: 'Chai Owner', email: 'o@chai.local', password: 'Chaipass123' } });
    expect(res.status).toBe(201);
    expect((await loginAs('o@chai.local', 'Chaipass123')).res.status).toBe(200);
    expect((await request(app).post('/api/restaurants').set(as(owner)).send({ name: 'Nope', branch: { name: 'a', code: 'AB' }, owner: { name: 'abc', email: 'x@y.com' } })).status).toBe(403);
  });
});

describe('categories & menu', () => {
  const mkCat = async (name = 'Pizza', extra = {}) => (await request(app).post('/api/categories').set(as(owner)).send({ branch: B(), name, ...extra })).body.data;

  it('creates categories with one level of subcategories; blocks delete when in use', async () => {
    const cat = await mkCat('Mains');
    const sub = await request(app).post('/api/categories').set(as(owner)).send({ branch: B(), name: 'Veg', parent: cat._id });
    expect(sub.status).toBe(201);
    const deep = await request(app).post('/api/categories').set(as(owner)).send({ branch: B(), name: 'Deep', parent: sub.body.data._id });
    expect(deep.status).toBe(400);
    expect((await request(app).delete(`/api/categories/${cat._id}`).set(as(owner))).status).toBe(409);
    expect((await request(app).delete(`/api/categories/${sub.body.data._id}`).set(as(owner))).status).toBe(200);
    expect((await request(app).delete(`/api/categories/${cat._id}`).set(as(owner))).status).toBe(200);
  });

  it('creates an item with sizes + add-ons, lists it with variants, updates variants in place', async () => {
    const cat = await mkCat();
    const create = await request(app).post('/api/menu').set(as(owner)).send({
      branch: B(), category: cat._id, name: 'Margherita', basePrice: 19900, isVeg: true, station: 'pizza', taxCategory: 'default',
      variants: [
        { kind: 'size', name: 'Small', priceDelta: 0, isDefault: true }, { kind: 'size', name: 'Medium', priceDelta: 10000 },
        { kind: 'size', name: 'Large', priceDelta: 20000 }, { kind: 'addon', name: 'Extra Cheese', priceDelta: 5000 },
      ],
    });
    expect(create.status).toBe(201);
    expect(create.body.data.variants).toHaveLength(4);
    const id = create.body.data._id;

    const list = await request(app).get(`/api/menu?branch=${B()}&category=${cat._id}`).set(as(waiter));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].variants.map((v) => v.name)).toEqual(['Small', 'Medium', 'Large', 'Extra Cheese']);

    const keep = create.body.data.variants.filter((v) => v.name !== 'Medium').map((v) => ({ ...v, _id: String(v._id), menuItem: undefined, restaurant: undefined, createdAt: undefined, updatedAt: undefined, __v: undefined }));
    keep.find((v) => v.name === 'Large').priceDelta = 25000;
    keep.push({ kind: 'addon', name: 'Mushrooms', priceDelta: 4000 });
    const upd = await request(app).patch(`/api/menu/${id}`).set(as(owner)).send({ variants: keep, basePrice: 20900 });
    expect(upd.status).toBe(200);
    expect(upd.body.data.basePrice).toBe(20900);
    expect(upd.body.data.variants.map((v) => v.name).sort()).toEqual(['Extra Cheese', 'Large', 'Mushrooms', 'Small']);
    expect(upd.body.data.variants.find((v) => v.name === 'Large').priceDelta).toBe(25000);
  });

  it('rejects bad data: float prices, unknown station / tax rule, two default sizes, foreign category', async () => {
    const cat = await mkCat();
    const base = { branch: B(), category: cat._id, name: 'X' };
    const post = (b) => request(app).post('/api/menu').set(as(owner)).send({ ...base, ...b });
    expect((await post({ basePrice: 19.99 })).status).toBe(400);
    expect((await post({ basePrice: -5 })).status).toBe(400);
    expect((await post({ basePrice: 100, station: 'nowhere' })).status).toBe(400);
    expect((await post({ basePrice: 100, taxCategory: 'bogus' })).status).toBe(400);
    expect((await post({ basePrice: 100, variants: [{ kind: 'size', name: 'A', isDefault: true }, { kind: 'size', name: 'B', isDefault: true }] })).status).toBe(400);
    expect((await post({ basePrice: 100, offer: { type: 'percent', value: 150 } })).status).toBe(400);
    expect((await post({ basePrice: 100, category: '64b000000000000000000000' })).status).toBe(400);
  });

  it('instant out-of-stock toggle: kitchen & manager allowed, waiter not; archived items hidden', async () => {
    const cat = await mkCat();
    const item = (await request(app).post('/api/menu').set(as(owner)).send({ branch: B(), category: cat._id, name: 'Dosa', basePrice: 9000 })).body.data;
    const off = await request(app).patch(`/api/menu/${item._id}/availability`).set(as(chef)).send({ isAvailable: false });
    expect(off.status).toBe(200);
    expect((await MenuItem.findById(item._id)).isAvailable).toBe(false);
    expect((await request(app).patch(`/api/menu/${item._id}/availability`).set(as(waiter)).send({ isAvailable: true })).status).toBe(403);
    expect((await request(app).get(`/api/menu?branch=${B()}&available=false`).set(as(waiter))).body.data).toHaveLength(1);
    expect((await request(app).delete(`/api/menu/${item._id}`).set(as(chef))).status).toBe(403);
    expect((await request(app).delete(`/api/menu/${item._id}`).set(as(manager))).status).toBe(200);
    expect((await request(app).get(`/api/menu?branch=${B()}`).set(as(waiter))).body.data).toHaveLength(0);
    expect((await request(app).get(`/api/menu?branch=${B()}&all=true`).set(as(manager))).body.data).toHaveLength(1);
  });

  it('search, veg filter and pagination', async () => {
    const cat = await mkCat();
    for (const [name, isVeg] of [['Paneer Tikka', true], ['Chicken Tikka', false], ['Dal Makhani', true]]) {
      await request(app).post('/api/menu').set(as(owner)).send({ branch: B(), category: cat._id, name, basePrice: 15000, isVeg });
    }
    expect((await request(app).get(`/api/menu?branch=${B()}&search=tikka`).set(as(owner))).body.data).toHaveLength(2);
    expect((await request(app).get(`/api/menu?branch=${B()}&veg=true`).set(as(owner))).body.data).toHaveLength(2);
    const p = await request(app).get(`/api/menu?branch=${B()}&limit=2&page=2`).set(as(owner));
    expect(p.body.data).toHaveLength(1);
    expect(p.body.meta.total).toBe(3);
    expect((await request(app).get(`/api/menu?branch=${B()}&limit=200`).set(as(owner))).status).toBe(200); // the admin UI requests up to 200
    expect((await request(app).get(`/api/menu?branch=${B()}&limit=201`).set(as(owner))).status).toBe(400);
    expect((await request(app).get(`/api/menu?branch=${B()}&search=${encodeURIComponent('.*')}`).set(as(owner))).body.data).toHaveLength(0); // regex-escaped
  });

  it('branch isolation: other branch / other restaurant cannot touch this menu', async () => {
    const cat = await mkCat();
    const item = (await request(app).post('/api/menu').set(as(owner)).send({ branch: B(), category: cat._id, name: 'Tea', basePrice: 2000 })).body.data;
    const second = await Branch.create({ restaurant: ctx.restaurant._id, name: 'Second', code: 'SEC' });
    // waiter is only assigned to MAIN
    expect((await request(app).get(`/api/menu?branch=${second._id}`).set(as(waiter))).status).toBe(403);
    expect((await request(app).post('/api/menu').set(as(manager)).send({ branch: String(second._id), category: cat._id, name: 'Nope', basePrice: 1 })).status).toBe(403);
    // foreign restaurant owner
    const other = await Restaurant.create({ name: 'Other', slug: 'other' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B1' });
    await User.create({ name: 'Other Owner', email: 'o@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o2 = await loginAs('o@other.local');
    expect((await request(app).get(`/api/menu/${item._id}`).set(as(o2))).status).toBe(404);
    expect((await request(app).patch(`/api/menu/${item._id}`).set(as(o2)).send({ name: 'Hacked' })).status).toBe(404);
    expect((await request(app).get(`/api/menu?branch=${B()}`).set(as(o2))).status).toBe(404); // existence of foreign branches is not revealed
  });
});

describe('tables & QR codes', () => {
  const mkTable = async (number, extra = {}) => (await request(app).post('/api/tables').set(as(owner)).send({ branch: B(), number, ...extra })).body.data;

  it('creates tables, enforces unique numbers, bulk create skips existing, never leaks qrToken in lists', async () => {
    const t1 = await mkTable(1, { capacity: 2 });
    expect(t1.qrToken).toBeUndefined();
    expect((await request(app).post('/api/tables').set(as(owner)).send({ branch: B(), number: 1 })).status).toBe(409);
    const bulk = await request(app).post('/api/tables/bulk').set(as(owner)).send({ branch: B(), from: 1, to: 5, capacity: 4 });
    expect(bulk.body.data).toEqual({ created: 4, skipped: 1 });
    expect((await request(app).post('/api/tables/bulk').set(as(owner)).send({ branch: B(), from: 5, to: 1 })).status).toBe(400);
    const list = await request(app).get(`/api/tables?branch=${B()}`).set(as(waiter));
    expect(list.body.data).toHaveLength(5);
    expect(JSON.stringify(list.body)).not.toMatch(/qrToken/);
    const tokens = (await Table.find()).map((t) => t.qrToken);
    expect(new Set(tokens).size).toBe(5);
    tokens.forEach((t) => expect(t.length).toBeGreaterThanOrEqual(21));
  });

  it('only owner/manager can manage tables (waiter reads only)', async () => {
    expect((await request(app).post('/api/tables').set(as(waiter)).send({ branch: B(), number: 9 })).status).toBe(403);
    expect((await request(app).post('/api/tables').set(as(manager)).send({ number: 9 })).status).toBe(201); // branch inferred (single assigned branch)
  });

  it('serves a real PNG QR and PDF cards (single + bulk), downloadable', async () => {
    const t = await mkTable(3);
    const png = await request(app).get(`/api/tables/${t._id}/qr.png?size=300&download=1`).set(as(owner)).buffer().parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(png.status).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect(png.headers['content-disposition']).toMatch(/attachment/);
    expect(png.body.subarray(1, 4).toString()).toBe('PNG');

    const pdf = await request(app).get(`/api/tables/${t._id}/qr-card.pdf`).set(as(owner)).buffer().parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    for (let n = 4; n <= 8; n++) await mkTable(n);
    const bulk = await request(app).get(`/api/tables/qr-cards.pdf?branch=${B()}`).set(as(owner)).buffer().parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(bulk.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((bulk.body.toString('latin1').match(/\/Type \/Page\b/g) || []).length).toBe(2); // 6 tables -> 2 sheets of 4
    expect((await request(app).get(`/api/tables/${t._id}/qr.png`).set(as(waiter))).status).toBe(403);
    expect((await request(app).get(`/api/tables/${t._id}/qr.png`)).status).toBe(401);
  });

  it('public QR resolve: valid token -> menu context; regenerate invalidates old; revoke blocks; garbage 400/404', async () => {
    const t = await mkTable(2);
    const doc = await Table.findById(t._id);
    const old = doc.qrToken;
    const ok = await request(app).get(`/api/public/qr/${old}`);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ restaurant: { name: 'Spice Garden' }, branch: { name: 'Main Branch' }, table: { number: 2 } });
    expect(JSON.stringify(ok.body)).not.toMatch(/gstin|email|phone/i);

    const regen = await request(app).post(`/api/tables/${t._id}/qr/regenerate`).set(as(owner));
    expect(regen.status).toBe(200);
    expect((await request(app).get(`/api/public/qr/${old}`)).status).toBe(404);
    const fresh = (await Table.findById(t._id)).qrToken;
    expect(fresh).not.toBe(old);
    expect((await request(app).get(`/api/public/qr/${fresh}`)).status).toBe(200);

    await request(app).post(`/api/tables/${t._id}/qr/revoke`).set(as(owner));
    expect((await request(app).get(`/api/public/qr/${fresh}`)).status).toBe(404);
    await request(app).post(`/api/tables/${t._id}/qr/regenerate`).set(as(owner)); // un-revokes
    expect((await request(app).get(`/api/public/qr/${(await Table.findById(t._id)).qrToken}`)).status).toBe(200);

    expect((await request(app).get('/api/public/qr/short')).status).toBe(400);
    expect((await request(app).get(`/api/public/qr/${'a'.repeat(22)}`)).status).toBe(404);
  });

  it('deactivated tables stop resolving; cannot deactivate a table with an active session', async () => {
    const t = await mkTable(4);
    const doc = await Table.findById(t._id);
    await TableSession.create({ restaurant: ctx.restaurant._id, branch: ctx.branch._id, table: t._id });
    expect((await request(app).patch(`/api/tables/${t._id}`).set(as(owner)).send({ isActive: false })).status).toBe(409);
    const list = await request(app).get(`/api/tables?branch=${B()}`).set(as(owner));
    expect(list.body.data[0].activeSession).toBeTruthy();
    await TableSession.updateMany({}, { status: 'closed' });
    expect((await request(app).patch(`/api/tables/${t._id}`).set(as(owner)).send({ isActive: false })).status).toBe(200);
    expect((await request(app).get(`/api/public/qr/${doc.qrToken}`)).status).toBe(404);
  });

  it('tenant isolation on tables and QR downloads', async () => {
    const t = await mkTable(6);
    const other = await Restaurant.create({ name: 'Other', slug: 'other2' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B1' });
    await User.create({ name: 'O2', email: 'o2@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o2 = await loginAs('o2@other.local');
    expect((await request(app).get(`/api/tables/${t._id}/qr.png`).set(as(o2))).status).toBe(404);
    expect((await request(app).post(`/api/tables/${t._id}/qr/regenerate`).set(as(o2))).status).toBe(404);
    expect((await request(app).patch(`/api/tables/${t._id}`).set(as(o2)).send({ capacity: 1 })).status).toBe(404);
  });

  it('writes audit entries for QR regeneration', async () => {
    const t = await mkTable(7);
    await request(app).post(`/api/tables/${t._id}/qr/regenerate`).set(as(owner));
    await new Promise((r) => setTimeout(r, 100));
    expect(await AuditLog.countDocuments({ action: 'table.qr_regenerate' })).toBe(1);
  });
});

describe('QR cards with a restaurant logo', () => {
  it('embeds an uploaded logo in the PDF card without failing', async () => {
    const logo = (await request(app).post('/api/uploads/image?folder=logo').set(as(owner)).attach('file', PNG, { filename: 'l.png', contentType: 'image/png' })).body.data;
    expect((await request(app).put('/api/restaurants/me').set(as(owner)).send({ logo })).status).toBe(200);
    const t = (await request(app).post('/api/tables').set(as(owner)).send({ branch: B(), number: 1 })).body.data;
    const pdf = await request(app).get(`/api/tables/${t._id}/qr-card.pdf`).set(as(owner)).buffer().parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.body.toString('latin1')).toMatch(/\/Subtype \/Image/); // logo + QR images present
    expect((await request(app).put('/api/restaurants/me').set(as(owner)).send({ logo: { url: 'https://evil.example/x.png' } })).status).toBe(400);
  });
});

describe('image uploads', () => {
  const up = (token, buf, name = 'a.png', type = 'image/png') => request(app).post('/api/uploads/image?folder=menu').set(authed(token)).attach('file', buf, { filename: name, contentType: type });

  it('accepts a real PNG (local dev storage) and returns a usable url', async () => {
    const res = await up(owner.token, PNG);
    expect(res.status).toBe(201);
    expect(res.body.data.url).toMatch(/^\/uploads\/.+\.png$/);
    const get = await request(app).get(res.body.data.url);
    expect(get.status).toBe(200);
    expect(get.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects fake images (wrong magic bytes), oversize files, missing file, and unauthorised roles', async () => {
    expect((await up(owner.token, Buffer.from('<script>alert(1)</script>'), 'evil.png')).status).toBe(400);
    expect((await up(owner.token, Buffer.concat([PNG, Buffer.alloc(3.5 * 1024 * 1024)]))).status).toBe(413);
    expect((await request(app).post('/api/uploads/image').set(as(owner))).status).toBe(400);
    expect((await up(waiter.token, PNG)).status).toBe(403);
    expect((await request(app).post('/api/uploads/image').attach('file', PNG, 'a.png')).status).toBe(401);
  });

  it('image refs on menu items must come from the upload endpoint', async () => {
    const cat = (await request(app).post('/api/categories').set(as(owner)).send({ branch: B(), name: 'X' })).body.data;
    const bad = await request(app).post('/api/menu').set(as(owner)).send({ branch: B(), category: cat._id, name: 'Img', basePrice: 100, images: [{ url: 'https://evil.example/x.png' }] });
    expect(bad.status).toBe(400);
    const up1 = (await up(owner.token, PNG)).body.data;
    const ok = await request(app).post('/api/menu').set(as(owner)).send({ branch: B(), category: cat._id, name: 'Img', basePrice: 100, images: [up1] });
    expect(ok.status).toBe(201);
  });
});
