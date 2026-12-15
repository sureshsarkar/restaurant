import { Coupon, Order } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';

const sum = (a) => a.reduce((x, y) => x + y, 0);
const fail = (m) => { throw ApiError.badRequest(m); };

/** Hour (0-23) and weekday (0=Sun) in a timezone - happy-hour windows follow the branch clock. */
export function localParts(date, timeZone = 'Asia/Kolkata') {
  const f = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(date);
  const hour = Number(f.find((p) => p.type === 'hour').value);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(f.find((p) => p.type === 'weekday').value);
  return { hour, day };
}

/**
 * Pure rule evaluation. Throws a 400 with a customer-friendly message when the coupon does not apply.
 * ctx: { lines, subtotal, now, timezone, phone, hasPriorOrders, priorUses, branchId }
 * Returns the discount in paise (never more than the subtotal).
 */
export function evaluateCoupon(coupon, ctx) {
  const { lines, subtotal, now = new Date(), timezone, phone, hasPriorOrders, priorUses = 0, branchId } = ctx;
  if (!coupon || !coupon.isActive) fail('This coupon is not valid');
  if (coupon.branches?.length && !coupon.branches.some((b) => String(b) === String(branchId))) fail('This coupon is not valid at this branch');
  if (coupon.validFrom && now < coupon.validFrom) fail('This coupon is not active yet');
  if (coupon.validTo && now > coupon.validTo) fail('This coupon has expired');
  if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) fail('This coupon has reached its usage limit');
  if (coupon.perCustomerLimit != null) {
    if (!phone) fail('Enter your mobile number to use this coupon');
    if (priorUses >= coupon.perCustomerLimit) fail('You have already used this coupon');
  }
  if (subtotal < (coupon.minOrderValue || 0)) fail(`Add items worth ₹${((coupon.minOrderValue - subtotal) / 100).toFixed(2).replace(/\.00$/, '')} more to use this coupon`);

  let discount = 0;
  switch (coupon.kind) {
    case 'percent':
    case 'festival':
      discount = Math.round((subtotal * coupon.value) / 100);
      break;
    case 'flat':
      discount = coupon.value;
      break;
    case 'first_order':
      if (!phone) fail('Enter your mobile number to use this first-order offer');
      if (hasPriorOrders) fail('This offer is only for first orders');
      discount = Math.round((subtotal * coupon.value) / 100);
      break;
    case 'happy_hour': {
      const { hour, day } = localParts(now, timezone);
      const hh = coupon.happyHour || {};
      const days = hh.days?.length ? hh.days : [0, 1, 2, 3, 4, 5, 6];
      const inWindow = hh.startHour <= hh.endHour ? hour >= hh.startHour && hour < hh.endHour : hour >= hh.startHour || hour < hh.endHour;
      if (!days.includes(day) || !inWindow) fail(`This offer is valid ${hh.startHour}:00-${hh.endHour}:00 only`);
      discount = Math.round((subtotal * coupon.value) / 100);
      break;
    }
    case 'bogo': {
      const { buyItem, getItem } = coupon.bogo || {};
      const qty = (id) => sum(lines.filter((l) => String(l.menuItem) === String(id)).map((l) => l.quantity));
      const buyQty = qty(buyItem);
      const getQty = qty(getItem);
      const same = String(buyItem) === String(getItem);
      const free = same ? Math.floor(buyQty / 2) : Math.min(buyQty, getQty);
      if (!free) fail('Add the qualifying items to use this buy-one-get-one offer');
      const prices = lines.filter((l) => String(l.menuItem) === String(getItem)).flatMap((l) => Array(l.quantity).fill(l.unitPrice)).sort((a, b) => a - b);
      discount = sum(prices.slice(0, free)); // cheapest units are free
      break;
    }
    case 'combo': {
      const combo = coupon.comboItems || [];
      const sets = Math.min(...combo.map((c) => Math.floor(sum(lines.filter((l) => String(l.menuItem) === String(c.menuItem)).map((l) => l.quantity)) / c.quantity)));
      if (!combo.length || !Number.isFinite(sets) || sets < 1) fail('Add all combo items to use this offer');
      let regular = 0;
      for (const c of combo) {
        const units = lines.filter((l) => String(l.menuItem) === String(c.menuItem)).flatMap((l) => Array(l.quantity).fill(l.unitPrice)).sort((a, b) => a - b);
        regular += sum(units.slice(0, c.quantity * sets)) / sets;
      }
      discount = Math.max(0, Math.round((regular - coupon.value) * sets)); // value = combo price
      break;
    }
    default:
      fail('This coupon is not valid');
  }
  if (coupon.maxDiscount != null && ['percent', 'festival', 'first_order', 'happy_hour'].includes(coupon.kind)) discount = Math.min(discount, coupon.maxDiscount);
  discount = Math.min(discount, subtotal);
  if (discount <= 0) fail('This coupon does not apply to your order');
  return discount;
}

/** Loads the coupon + customer history, then evaluates it. */
export async function resolveCoupon({ restaurantId, branchId, code, lines, subtotal, timezone, phone }) {
  const coupon = await Coupon.findOne({ restaurant: restaurantId, code: String(code).trim().toUpperCase() });
  if (!coupon) fail('Invalid coupon code');
  const counted = { status: { $ne: 'cancelled' } };
  const hasPriorOrders = phone ? Boolean(await Order.exists({ restaurant: restaurantId, customerPhone: phone, ...counted })) : false;
  const priorUses = phone && coupon.perCustomerLimit != null ? await Order.countDocuments({ restaurant: restaurantId, customerPhone: phone, 'coupon.id': coupon._id, ...counted }) : 0;
  const discount = evaluateCoupon(coupon, { lines, subtotal, timezone, phone, hasPriorOrders, priorUses, branchId });
  return { coupon, discount };
}

/** Atomically consumes one use; false if the limit was hit by a concurrent order. */
export async function consumeCoupon(couponId, session) {
  const res = await Coupon.updateOne(
    { _id: couponId, isActive: true, $or: [{ usageLimit: null }, { usageLimit: { $exists: false } }, { $expr: { $lt: ['$usedCount', '$usageLimit'] } }] },
    { $inc: { usedCount: 1 } },
    { session },
  );
  return res.modifiedCount === 1;
}

export const releaseCoupon = (couponId, session) => Coupon.updateOne({ _id: couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }, { session });
