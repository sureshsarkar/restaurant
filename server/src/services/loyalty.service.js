import { Customer, LoyaltyTransaction, Order, Settings } from '../models/index.js';
import { ROLES } from '@rms/shared';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../config/logger.js';
import { withTxn } from './order.service.js';

export const LOYALTY_DEFAULTS = { enabled: true, pointsPer100: 10, pointValue: 10, minRedeem: 100, birthdayBonus: 100, tiers: [{ name: 'silver', minSpent: 500000, discountPercent: 0 }, { name: 'gold', minSpent: 2000000, discountPercent: 3 }, { name: 'platinum', minSpent: 5000000, discountPercent: 5 }] };

/** The restaurant's loyalty rules; any field never configured falls back to the default. */
export async function loyaltyRules(restaurantId) {
  const s = await Settings.findOne({ restaurant: restaurantId }).select('loyalty timezone pos').lean();
  return { rules: { ...LOYALTY_DEFAULTS, ...(s?.loyalty || {}) }, timezone: s?.timezone || 'Asia/Kolkata', maxDiscountPercent: s?.pos?.maxDiscountPercent ?? 100 };
}

/** Highest tier whose spend threshold is met. */
export function tierFor(rules, totalSpent) {
  let tier = 'none';
  for (const t of [...(rules.tiers || [])].sort((a, b) => a.minSpent - b.minSpent)) if (totalSpent >= t.minSpent) tier = t.name;
  return tier;
}
export const tierDiscount = (rules, tier) => rules.tiers?.find((t) => t.name === tier)?.discountPercent || 0;

export const pointsToMoney = (rules, points) => points * rules.pointValue;
export const moneyToPoints = (rules, paise) => Math.floor((paise * rules.pointsPer100) / 10000);

export const memberView = (c, rules) => c && ({
  _id: c._id, name: c.name, phone: c.phone, tier: c.tier, points: c.loyaltyPoints, pointsValue: pointsToMoney(rules, c.loyaltyPoints),
  discountPercent: Math.max(c.discountPercent || 0, tierDiscount(rules, c.tier)), totalOrders: c.totalOrders, totalSpent: c.totalSpent, birthday: c.birthday,
});

export async function findMember(restaurantId, phone) {
  if (!phone) return null;
  return Customer.findOne({ restaurant: restaurantId, phone, anonymisedAt: null }).lean();
}

/**
 * Turns a staff order's loyalty details into a discount: the customer's own / tier percentage when nothing else was given, or
 * "redeem N points" as a fixed amount. Redemption cannot be combined with a coupon or a manual discount (one discount per order).
 * Returns the discount to price with and, for a redemption, what to deduct inside the order transaction.
 */
export async function resolveMemberBenefit(restaurantId, body, manualDiscount) {
  const { rules, maxDiscountPercent } = await loyaltyRules(restaurantId);
  const member = await findMember(restaurantId, body.customerPhone);
  if (body.redeemPoints) {
    if (!rules.enabled) throw ApiError.badRequest('The loyalty programme is switched off');
    if (!member) throw ApiError.badRequest('Enter the customer\'s phone number (a known member) to redeem points');
    if (manualDiscount || body.couponCode) throw ApiError.badRequest('Points cannot be combined with a coupon or another discount');
    if (body.redeemPoints < rules.minRedeem) throw ApiError.badRequest(`At least ${rules.minRedeem} points are needed to redeem`);
    if (body.redeemPoints > member.loyaltyPoints) throw ApiError.badRequest(`The customer has only ${member.loyaltyPoints} points`);
    return { member: memberView(member, rules), manualDiscount: { type: 'amount', value: pointsToMoney(rules, body.redeemPoints), reason: `Loyalty: ${body.redeemPoints} points` }, redeem: { customerId: member._id, points: body.redeemPoints } };
  }
  if (!manualDiscount && !body.couponCode && member) {
    const view = memberView(member, rules);
    const pct = Math.min(view.discountPercent, maxDiscountPercent);
    if (pct > 0) return { member: view, manualDiscount: { type: 'percent', value: pct, reason: `Member discount${member.tier !== 'none' ? ` (${member.tier})` : ''}` }, redeem: null };
  }
  return { member: member ? memberView(member, rules) : null, manualDiscount, redeem: null };
}

/** Inside the order transaction: take the points (only if still there) and write the ledger entry. */
export async function takeRedeemedPoints(dbSession, { restaurantId, customerId, points, orderId, by, amount }) {
  const c = await Customer.findOneAndUpdate({ _id: customerId, restaurant: restaurantId, loyaltyPoints: { $gte: points } }, { $inc: { loyaltyPoints: -points } }, { new: true, session: dbSession });
  if (!c) throw ApiError.conflict('The customer no longer has enough points');
  await LoyaltyTransaction.create([{ restaurant: restaurantId, customer: customerId, order: orderId, type: 'redeem', points: -points, balanceAfter: c.loyaltyPoints, by, note: 'Redeemed at checkout' }], { session: dbSession });
  await Order.updateOne({ _id: orderId }, { loyaltyRedeemed: { points, amount } }, { session: dbSession });
}

/** A cancelled order gives the redeemed points back, once. */
export async function restoreRedeemedPoints(orderId) {
  const claimed = await Order.findOneAndUpdate({ _id: orderId, 'loyaltyRedeemed.points': { $gt: 0 }, 'loyaltyRedeemed.restoredAt': null }, { $set: { 'loyaltyRedeemed.restoredAt': new Date() } });
  if (!claimed || !claimed.customer) return null;
  const points = claimed.loyaltyRedeemed.points;
  const c = await Customer.findOneAndUpdate({ _id: claimed.customer }, { $inc: { loyaltyPoints: points } }, { new: true });
  await LoyaltyTransaction.create({ restaurant: claimed.restaurant, customer: claimed.customer, order: orderId, type: 'restore', points, balanceAfter: c?.loyaltyPoints, note: `Order ${claimed.orderNo} cancelled` }).catch(() => {});
  return points;
}

/**
 * Called when an order becomes fully paid. Earns points on what the guest actually paid (after any discount), counts the visit and
 * updates the tier. The order is claimed atomically, so the same payment arriving by callback, webhook and recovery job earns once.
 */
export async function awardForOrder(orderId) {
  const order = await Order.findById(orderId).select('restaurant customer customerPhone totals loyaltyAwardedAt orderNo').lean();
  if (!order || order.loyaltyAwardedAt) return null;
  const customerId = order.customer || (await findMember(order.restaurant, order.customerPhone))?._id;
  if (!customerId) return null; // no phone given: nothing to attach points to
  const { rules } = await loyaltyRules(order.restaurant);
  const grand = order.totals?.grandTotal || 0;
  const points = rules.enabled ? moneyToPoints(rules, grand) : 0;
  return withTxn(async (s) => {
    const claim = await Order.updateOne({ _id: orderId, loyaltyAwardedAt: null }, { $set: { loyaltyAwardedAt: new Date(), customer: customerId } }, { session: s });
    if (!claim.modifiedCount) return null;
    const c = await Customer.findOneAndUpdate({ _id: customerId }, { $inc: { loyaltyPoints: points, totalOrders: 1, totalSpent: grand }, $set: { lastVisitAt: new Date() } }, { new: true, session: s });
    if (!c) return null;
    const tier = tierFor(rules, c.totalSpent);
    if (tier !== c.tier) await Customer.updateOne({ _id: c._id }, { tier }, { session: s });
    if (points > 0) await LoyaltyTransaction.create([{ restaurant: order.restaurant, customer: c._id, order: orderId, type: 'earn', points, balanceAfter: c.loyaltyPoints, note: `Order ${order.orderNo}` }], { session: s });
    return { customer: c._id, points, tier };
  }).catch((err) => { logger.error({ err, order: String(orderId) }, 'loyalty award failed'); return null; });
}

/** A manager adds or removes points by hand (never below zero). */
export async function adjustPoints(user, customerId, { points, reason }) {
  if (![ROLES.OWNER, ROLES.MANAGER, ROLES.SUPER_ADMIN].includes(user.role)) throw ApiError.forbidden('Only a manager can change a customer\'s points by hand');
  const c = await Customer.findOneAndUpdate(
    { _id: customerId, restaurant: user.restaurant, anonymisedAt: null, ...(points < 0 && { loyaltyPoints: { $gte: -points } }) },
    { $inc: { loyaltyPoints: points } }, { new: true },
  );
  if (!c) { if (await Customer.exists({ _id: customerId, restaurant: user.restaurant })) throw ApiError.conflict('The customer does not have that many points'); throw ApiError.notFound('Customer not found'); }
  await LoyaltyTransaction.create({ restaurant: user.restaurant, customer: c._id, type: 'adjust', points, balanceAfter: c.loyaltyPoints, by: user._id, note: reason });
  return { points: c.loyaltyPoints };
}

/** Birthday bonus: once per customer per calendar year; safe to run as often as you like. */
export async function awardBirthdays(now = new Date()) {
  let awarded = 0;
  for (const s of await Settings.find().select('restaurant loyalty timezone').lean()) {
    const rules = { ...LOYALTY_DEFAULTS, ...(s.loyalty || {}) };
    if (!rules.enabled || !rules.birthdayBonus) continue;
    const tz = s.timezone || 'Asia/Kolkata';
    const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now).split('-').map(Number);
    const people = await Customer.find({ restaurant: s.restaurant, anonymisedAt: null, birthday: { $ne: null }, $expr: { $and: [{ $eq: [{ $month: { date: '$birthday', timezone: tz } }, m] }, { $eq: [{ $dayOfMonth: { date: '$birthday', timezone: tz } }, d] }] } }).select('_id').lean();
    for (const p of people) {
      if (await LoyaltyTransaction.exists({ customer: p._id, type: 'birthday', year: y })) continue;
      const ok = await withTxn(async (sess) => {
        await LoyaltyTransaction.create([{ restaurant: s.restaurant, customer: p._id, type: 'birthday', points: rules.birthdayBonus, year: y, note: 'Happy birthday!' }], { session: sess }); // a concurrent run hits the unique index and this one stops
        const c = await Customer.findOneAndUpdate({ _id: p._id }, { $inc: { loyaltyPoints: rules.birthdayBonus } }, { new: true, session: sess });
        await LoyaltyTransaction.updateOne({ customer: p._id, type: 'birthday', year: y }, { balanceAfter: c.loyaltyPoints }, { session: sess });
        return true;
      }).catch(() => false);
      if (ok) awarded += 1;
    }
  }
  return awarded;
}

export function startLoyaltyJob(intervalMs = 3_600_000) {
  const t = setInterval(() => awardBirthdays().catch((err) => logger.error({ err }, 'birthday job failed')), intervalMs);
  t.unref();
  return t;
}
