import { z } from 'zod';
import { email, objectId, password, phone } from './common.js';
import { imageRef } from './common2.js';

const gstin = z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Invalid GSTIN');
const fssai = z.string().trim().regex(/^\d{14}$/, 'FSSAI number must be 14 digits');
const address = z.object({
  line1: z.string().trim().max(200), line2: z.string().trim().max(200), city: z.string().trim().max(80),
  state: z.string().trim().max(80), pincode: z.string().trim().regex(/^\d{6}$/, 'Pincode must be 6 digits'),
}).partial();

export const updateRestaurantSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120), phone: phone.or(z.literal('')), email: email.or(z.literal('')),
    gstin: gstin.or(z.literal('')), fssai: fssai.or(z.literal('')), address, logo: imageRef.nullable(),
  }).partial(),
};

export const createRestaurantSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,50}$/).optional(),
    branch: z.object({ name: z.string().trim().min(2).max(100), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,10}$/) }),
    owner: z.object({ name: z.string().trim().min(2).max(100), email, password: password.optional() }),
  }),
};

export const branchBody = z.object({
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,10}$/, 'Code: 2-10 letters/digits'),
  phone: phone.or(z.literal('')),
  timezone: z.string().trim().max(60),
  address,
  isActive: z.boolean(),
});
export const createBranchSchema = { body: branchBody.pick({ name: true, code: true }).extend({ phone: branchBody.shape.phone.optional(), timezone: branchBody.shape.timezone.optional(), address: address.optional() }) };
export const updateBranchSchema = { params: z.object({ id: objectId }), body: branchBody.partial() };

const rateBp = z.number().int().min(0).max(10000);
export const updateSettingsSchema = {
  body: z.object({
    currency: z.string().length(3).toUpperCase(),
    timezone: z.string().max(60),
    language: z.enum(['en', 'hi']),
    hours: z.array(z.object({ day: z.number().int().min(0).max(6), open: z.string().regex(/^\d{2}:\d{2}$/), close: z.string().regex(/^\d{2}:\d{2}$/), closed: z.boolean().optional() })).max(7),
    taxRules: z.array(z.object({
      key: z.string().regex(/^[a-z0-9_-]{2,30}$/), name: z.string().trim().min(1).max(60), inclusive: z.boolean().optional(),
      components: z.array(z.object({ name: z.string().trim().min(1).max(20), rateBp })).max(5),
    })).max(20).refine((r) => new Set(r.map((x) => x.key)).size === r.length, 'Tax rule keys must be unique'),
    invoice: z.object({ prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,10}$/), footer: z.string().max(300) }).partial(),
    payment: z.object({ razorpayEnabled: z.boolean(), allowPayAtCounter: z.boolean(), allowPayAfterDining: z.boolean(), tipOptionsPercent: z.array(z.number().min(0).max(50)).max(6) }).partial(),
    voice: z.object({ enabled: z.boolean(), language: z.enum(['en', 'hi']), volume: z.number().min(0).max(1) }).partial(),
    notifications: z.object({ sound: z.boolean(), browser: z.boolean() }).partial(),
    orders: z.object({ autoAccept: z.boolean(), requirePrepayment: z.boolean(), delayedAfterMin: z.number().int().min(1).max(240) }).partial(),
    stations: z.array(z.object({ key: z.string().regex(/^[a-z0-9_-]{2,20}$/), name: z.string().trim().min(2).max(40) })).min(1).max(12)
      .refine((s) => new Set(s.map((x) => x.key)).size === s.length, 'Station keys must be unique'),
    theme: z.object({ primary: z.string().regex(/^#[0-9a-fA-F]{6}$/), mode: z.enum(['light', 'dark', 'system']) }).partial(),
    pos: z.object({ requireRegister: z.boolean(), maxDiscountPercent: z.number().min(0).max(100) }).partial(),
    loyalty: z.object({ enabled: z.boolean(), pointsPer100: z.number().min(0).max(1000), pointValue: z.number().int().min(1).max(10000), minRedeem: z.number().int().min(1).max(100000), birthdayBonus: z.number().int().min(0).max(100000),
      tiers: z.array(z.object({ name: z.enum(['silver', 'gold', 'platinum']), minSpent: z.number().int().min(0).max(10_000_000_00), discountPercent: z.number().min(0).max(50) })).max(3).refine((t) => new Set(t.map((x) => x.name)).size === t.length, 'Each tier once') }).partial(),
    reservations: z.object({ durationMin: z.number().int().min(30).max(360), graceMin: z.number().int().min(0).max(120), holdWindowMin: z.number().int().min(0).max(240) }).partial(),
    printer: z.object({ width: z.enum(['58mm', '80mm', 'a4']), autoPrintKot: z.boolean() }).partial(),
  }).partial(),
};
