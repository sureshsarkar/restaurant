import { ApiError } from '../utils/ApiError.js';

/**
 * Pure pricing functions. ALL money is integer paise; ALL rates are basis points (1800 = 18%).
 * The server is the only source of truth for totals - clients just display what comes back.
 *
 * Rounding policy (documented so invoices can be reproduced):
 *  - item offer discount: rounded per unit
 *  - coupon discount: allocated to lines proportionally with the largest-remainder method (sums exactly)
 *  - tax: rounded per line, per component (CGST and SGST are each rounded, then summed)
 */

const sum = (arr) => arr.reduce((a, b) => a + b, 0);

/** Splits `total` across `weights` so the parts add up exactly (largest remainder). */
export function allocate(total, weights) {
  const w = sum(weights);
  if (!total || !w) return weights.map(() => 0);
  const raw = weights.map((x) => (total * x) / w);
  const parts = raw.map(Math.floor);
  let left = total - sum(parts);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) parts[order[k][1]] += 1;
  return parts;
}

/** Unit price for one portion: base + size + add-ons, then the item's own offer. */
export function unitPrice(item, size, addOns) {
  const unitBase = item.basePrice + (size?.priceDelta || 0) + sum(addOns.map((a) => a.priceDelta || 0));
  let off = 0;
  if (item.offer?.type === 'percent') off = Math.round((unitBase * item.offer.value) / 100);
  else if (item.offer?.type === 'flat') off = Math.min(unitBase, item.offer.value);
  return { unitBase, unitPrice: Math.max(0, unitBase - off), offerSavings: off };
}

/** Tip from a client request. Percent applies to the post-discount subtotal. */
export function computeTip(base, tip) {
  if (!tip || !tip.value) return 0;
  let amount;
  if (tip.type === 'percent') {
    if (tip.value < 0 || tip.value > 50) throw ApiError.badRequest('Tip percentage must be between 0 and 50');
    amount = Math.round((base * tip.value) / 100);
  } else {
    if (!Number.isInteger(tip.value) || tip.value < 0) throw ApiError.badRequest('Invalid tip amount');
    amount = tip.value;
  }
  if (amount > 1_000_000 || amount > Math.max(base, 10000)) throw ApiError.badRequest('Tip amount is too large');
  return amount;
}

function lineTax(taxable, rule) {
  const comps = rule?.components || [];
  const totalBp = sum(comps.map((c) => c.rateBp));
  if (!comps.length || !totalBp || taxable <= 0) return { parts: [], included: 0 };
  if (rule.inclusive) {
    const tax = Math.round((taxable * totalBp) / (10000 + totalBp));
    let used = 0;
    const parts = comps.map((c, i) => {
      const amt = i === comps.length - 1 ? tax - used : Math.round((tax * c.rateBp) / totalBp);
      used += amt;
      return { name: c.name, rateBp: c.rateBp, amount: amt };
    });
    return { parts, included: tax };
  }
  return { parts: comps.map((c) => ({ name: c.name, rateBp: c.rateBp, amount: Math.round((taxable * c.rateBp) / 10000) })), included: 0 };
}

/**
 * @param lines  resolved lines: { lineTotal, taxCategory, offerSavings*quantity ... }
 * @param taxRules Settings.taxRules
 * @param discount coupon discount (paise), already validated
 * @param tip      tip amount in paise (already computed)
 */
export function computeTotals({ lines, taxRules = [], discount = 0, tip = 0 }) {
  const subtotal = sum(lines.map((l) => l.lineTotal));
  const offerSavings = sum(lines.map((l) => l.offerSavings * l.quantity));
  const disc = Math.min(Math.max(discount, 0), subtotal);
  const alloc = allocate(disc, lines.map((l) => l.lineTotal));

  const byKey = new Map();
  let taxIncluded = 0;
  lines.forEach((l, i) => {
    const rule = taxRules.find((r) => r.key === l.taxCategory) || taxRules.find((r) => r.key === 'default');
    const { parts, included } = lineTax(l.lineTotal - alloc[i], rule);
    taxIncluded += included;
    for (const p of parts) {
      const k = `${p.name}|${p.rateBp}`;
      byKey.set(k, { name: p.name, rateBp: p.rateBp, amount: (byKey.get(k)?.amount || 0) + p.amount });
    }
  });
  const taxes = [...byKey.values()].filter((t) => t.amount > 0);
  const taxTotal = sum(taxes.map((t) => t.amount));
  const grandTotal = subtotal - disc + (taxTotal - taxIncluded) + tip;
  return { subtotal, offerSavings, discount: disc, taxes, taxTotal, taxIncluded, tip, grandTotal };
}
