import { describe, it, expect } from 'vitest';
import { allocate, computeTotals, computeTip, unitPrice } from '../src/services/pricing.service.js';
import { evaluateCoupon, localParts } from '../src/services/coupon.service.js';

const GST5 = { key: 'default', name: 'GST 5%', components: [{ name: 'CGST', rateBp: 250 }, { name: 'SGST', rateBp: 250 }] };
const GST12 = { key: 'beverage', name: 'GST 12%', components: [{ name: 'CGST', rateBp: 600 }, { name: 'SGST', rateBp: 600 }] };
const line = (over = {}) => ({ menuItem: 'a', taxCategory: 'default', quantity: 1, unitPrice: 10000, lineTotal: 10000, offerSavings: 0, ...over });

describe('allocate', () => {
  it('always sums exactly (largest remainder)', () => {
    for (const [total, w] of [[100, [1, 1, 1]], [1, [5, 5]], [999, [3333, 3333, 3334]], [0, [1, 2]], [7, [0, 0]]]) {
      const parts = allocate(total, w);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(w.every((x) => x === 0) ? 0 : total);
      parts.forEach((p) => expect(Number.isInteger(p)).toBe(true));
    }
  });
});

describe('unitPrice', () => {
  const item = { basePrice: 19900 };
  it('adds size and add-ons', () => {
    expect(unitPrice(item, { priceDelta: 20000 }, [{ priceDelta: 6000 }, { priceDelta: 8000 }])).toEqual({ unitBase: 53900, unitPrice: 53900, offerSavings: 0 });
  });
  it('applies percent and flat item offers per unit, never below zero', () => {
    expect(unitPrice({ ...item, offer: { type: 'percent', value: 10 } }, null, []).unitPrice).toBe(17910);
    expect(unitPrice({ ...item, offer: { type: 'flat', value: 5000 } }, null, []).unitPrice).toBe(14900);
    expect(unitPrice({ ...item, offer: { type: 'flat', value: 999999 } }, null, []).unitPrice).toBe(0);
  });
});

describe('computeTotals', () => {
  it('exclusive GST: CGST/SGST computed per component and added on top', () => {
    const t = computeTotals({ lines: [line({ quantity: 2, unitPrice: 19900, lineTotal: 39800 })], taxRules: [GST5] });
    expect(t.subtotal).toBe(39800);
    expect(t.taxes).toEqual([{ name: 'CGST', rateBp: 250, amount: 995 }, { name: 'SGST', rateBp: 250, amount: 995 }]);
    expect(t.taxTotal).toBe(1990);
    expect(t.grandTotal).toBe(41790);
  });
  it('uses the line tax rule and falls back to "default"', () => {
    const t = computeTotals({ lines: [line(), line({ taxCategory: 'beverage' }), line({ taxCategory: 'unknown' })], taxRules: [GST5, GST12] });
    expect(t.taxes.map((x) => `${x.name}${x.rateBp}:${x.amount}`).sort()).toEqual(['CGST250:500', 'CGST600:600', 'SGST250:500', 'SGST600:600']);
  });
  it('discount reduces the taxable base proportionally', () => {
    const t = computeTotals({ lines: [line(), line({ taxCategory: 'beverage' })], taxRules: [GST5, GST12], discount: 2000 });
    expect(t.discount).toBe(2000);
    // each line is discounted 1000 -> taxable 9000
    expect(t.taxTotal).toBe(2 * Math.round(9000 * 0.025) + 2 * Math.round(9000 * 0.06));
    expect(t.grandTotal).toBe(20000 - 2000 + t.taxTotal);
  });
  it('inclusive tax is carved out of the price, not added', () => {
    const inc = { ...GST5, inclusive: true };
    const t = computeTotals({ lines: [line({ lineTotal: 10500, unitPrice: 10500 })], taxRules: [inc] });
    expect(t.taxTotal).toBe(500);
    expect(t.taxIncluded).toBe(500);
    expect(t.grandTotal).toBe(10500);
    expect(t.taxes.reduce((a, x) => a + x.amount, 0)).toBe(500);
  });
  it('tip is added after tax and discount is capped at the subtotal', () => {
    const t = computeTotals({ lines: [line()], taxRules: [GST5], discount: 999999, tip: 500 });
    expect(t.discount).toBe(10000);
    expect(t.taxTotal).toBe(0);
    expect(t.grandTotal).toBe(500);
  });
  it('no tax rules means no tax (never invents a rate)', () => {
    expect(computeTotals({ lines: [line()], taxRules: [] }).grandTotal).toBe(10000);
    expect(computeTotals({ lines: [line()], taxRules: [{ key: 'default', name: 'none', components: [] }] }).taxTotal).toBe(0);
  });
  it('all outputs are integers (no float drift) over many random carts', () => {
    for (let n = 0; n < 200; n++) {
      const lines = Array.from({ length: 1 + (n % 5) }, (_, i) => { const up = 100 + ((n * 7919 + i * 104729) % 90000); const q = 1 + ((n + i) % 4); return line({ unitPrice: up, quantity: q, lineTotal: up * q, taxCategory: i % 2 ? 'beverage' : 'default' }); });
      const t = computeTotals({ lines, taxRules: [GST5, GST12], discount: (n * 37) % 3000, tip: (n * 11) % 900 });
      for (const v of [t.subtotal, t.discount, t.taxTotal, t.grandTotal, ...t.taxes.map((x) => x.amount)]) expect(Number.isInteger(v)).toBe(true);
      expect(t.grandTotal).toBe(t.subtotal - t.discount + t.taxTotal + t.tip);
    }
  });
});

describe('computeTip', () => {
  it('percent and amount tips; rejects abusive values', () => {
    expect(computeTip(20000, { type: 'percent', value: 10 })).toBe(2000);
    expect(computeTip(20000, { type: 'amount', value: 1500 })).toBe(1500);
    expect(computeTip(20000, undefined)).toBe(0);
    expect(() => computeTip(20000, { type: 'percent', value: 80 })).toThrow();
    expect(() => computeTip(20000, { type: 'amount', value: -5 })).toThrow();
    expect(() => computeTip(20000, { type: 'amount', value: 12.5 })).toThrow();
    expect(() => computeTip(20000, { type: 'amount', value: 90_000_000 })).toThrow();
  });
});

describe('evaluateCoupon', () => {
  const lines = [line({ menuItem: 'pizza', unitPrice: 20000, quantity: 2, lineTotal: 40000 }), line({ menuItem: 'coffee', unitPrice: 15000, lineTotal: 15000 })];
  const subtotal = 55000;
  const base = { kind: 'percent', value: 10, isActive: true, usedCount: 0 };
  const ctx = { lines, subtotal, now: new Date('2026-12-14T10:00:00Z') };
  const bad = (c, extra = {}) => { try { evaluateCoupon(c, { ...ctx, ...extra }); } catch (e) { return e.message; } return null; };

  it('percent with max-discount cap, flat capped at subtotal', () => {
    expect(evaluateCoupon(base, ctx)).toBe(5500);
    expect(evaluateCoupon({ ...base, maxDiscount: 3000 }, ctx)).toBe(3000);
    expect(evaluateCoupon({ kind: 'flat', value: 99999999, isActive: true, usedCount: 0 }, ctx)).toBe(55000);
  });
  it('rejects inactive, expired, not-yet-valid, over-limit and below-minimum', () => {
    expect(bad({ ...base, isActive: false })).toMatch(/not valid/);
    expect(bad({ ...base, validTo: new Date('2026-01-01') })).toMatch(/expired/);
    expect(bad({ ...base, validFrom: new Date('2027-01-01') })).toMatch(/not active yet/);
    expect(bad({ ...base, usageLimit: 5, usedCount: 5 })).toMatch(/usage limit/);
    expect(bad({ ...base, minOrderValue: 100000 })).toMatch(/more to use/);
    expect(bad({ ...base, branches: ['b2'] }, { branchId: 'b1' })).toMatch(/branch/);
  });
  it('per-customer limit needs a phone and counts previous uses', () => {
    const c = { ...base, perCustomerLimit: 1 };
    expect(bad(c)).toMatch(/mobile number/);
    expect(bad(c, { phone: '9999999999', priorUses: 1 })).toMatch(/already used/);
    expect(bad(c, { phone: '9999999999', priorUses: 0 })).toBeNull();
  });
  it('first-order offer only for customers without previous orders', () => {
    const c = { ...base, kind: 'first_order' };
    expect(bad(c)).toMatch(/mobile number/);
    expect(bad(c, { phone: '9999999999', hasPriorOrders: true })).toMatch(/first orders/);
    expect(evaluateCoupon(c, { ...ctx, phone: '9999999999', hasPriorOrders: false })).toBe(5500);
  });
  it('happy hour follows the branch clock (IST) and weekday', () => {
    const hh = { ...base, kind: 'happy_hour', happyHour: { startHour: 15, endHour: 18 } };
    expect(localParts(new Date('2026-12-14T10:00:00Z'), 'Asia/Kolkata').hour).toBe(15); // 15:30 IST
    expect(bad(hh)).toBeNull();
    expect(bad(hh, { now: new Date('2026-12-14T03:00:00Z') })).toMatch(/valid 15:00-18:00/); // 08:30 IST
    expect(bad({ ...hh, happyHour: { startHour: 15, endHour: 18, days: [0] } })).toMatch(/valid/); // Monday, not Sunday
  });
  it('BOGO gives the cheapest qualifying units free', () => {
    const c = { ...base, kind: 'bogo', bogo: { buyItem: 'pizza', getItem: 'pizza' } };
    expect(evaluateCoupon(c, ctx)).toBe(20000); // 2 pizzas -> 1 free
    expect(bad(c, { lines: [line({ menuItem: 'pizza', unitPrice: 20000, lineTotal: 20000 })] })).toMatch(/qualifying/);
    const c2 = { ...base, kind: 'bogo', bogo: { buyItem: 'pizza', getItem: 'coffee' } };
    expect(evaluateCoupon(c2, ctx)).toBe(15000);
  });
  it('combo discounts the regular price down to the combo price', () => {
    const c = { ...base, kind: 'combo', value: 30000, comboItems: [{ menuItem: 'pizza', quantity: 1 }, { menuItem: 'coffee', quantity: 1 }] };
    expect(evaluateCoupon(c, ctx)).toBe(5000); // 20000 + 15000 - 30000
    expect(bad({ ...c, comboItems: [{ menuItem: 'pizza', quantity: 1 }, { menuItem: 'missing', quantity: 1 }] })).toMatch(/combo/);
  });
});
