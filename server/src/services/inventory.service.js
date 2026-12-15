import { ORDER_STATUS } from '@rms/shared';
import { Branch, Expense, Ingredient, Inventory, MenuItem, MenuVariant, Order, OrderItem, Purchase, Recipe, StockMovement, Supplier, nextSequence } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';
import { tenantFilter } from '../utils/scope.js';
import { resolveBranch } from './scope.service.js';
import { emitBranch } from './realtime.service.js';
import { notifyBranch } from './notification.service.js';
import { withTxn } from './order.service.js';

/** Quantities are integer milli-units internally (1.5 kg = 1500); the API speaks decimals. */
export const toMilli = (x) => Math.round(Number(x) * 1000);
export const fromMilli = (m) => (m ?? 0) / 1000;
const UNITS = ['kg', 'g', 'l', 'ml', 'pcs'];
const STAGE_RANK = { confirmed: 1, preparing: 2, ready: 3 };
const lineValue = (milli, unitPrice) => Math.round((milli * (unitPrice || 0)) / 1000);

// ---------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------
const ingredientView = (i) => ({ _id: i._id, name: i.name, unit: i.unit, purchasePrice: i.purchasePrice || 0, supplier: i.supplier || null, isActive: i.isActive });
function stockView(ing, inv) {
  const quantity = inv?.quantity || 0;
  const reorderLevel = inv?.reorderLevel || 0;
  const now = Date.now();
  const batches = (inv?.batches || []).filter((b) => b.quantity > 0 && b.expiryDate).sort((a, b) => a.expiryDate - b.expiryDate);
  const next = batches[0]?.expiryDate || null;
  return {
    ingredient: ingredientView(ing),
    quantity: fromMilli(quantity), reorderLevel: fromMilli(reorderLevel),
    value: lineValue(quantity, ing.purchasePrice),
    status: quantity <= 0 ? 'out' : reorderLevel > 0 && quantity <= reorderLevel ? 'low' : 'ok',
    nextExpiry: next, expired: next ? next.getTime() < now : false,
  };
}

async function loadIngredient(user, id) {
  const ing = await Ingredient.findOne({ _id: id, ...(user.role === 'super_admin' ? {} : { restaurant: user.restaurant }) });
  if (!ing) throw ApiError.notFound('Ingredient not found');
  return ing;
}

// ---------------------------------------------------------------------------------------------
// Ingredients and stock levels
// ---------------------------------------------------------------------------------------------
export async function listStock(user, q) {
  const b = await resolveBranch(user, q.branch);
  const filter = { restaurant: b.restaurant, isActive: q.includeArchived ? { $in: [true, false] } : true };
  if (q.search) filter.name = new RegExp(String(q.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const ings = await Ingredient.find(filter).sort({ name: 1 }).populate('supplier', 'name').lean();
  const stocks = await Inventory.find({ branch: b._id, ingredient: { $in: ings.map((i) => i._id) } }).lean();
  const by = new Map(stocks.map((s) => [String(s.ingredient), s]));
  let rows = ings.map((i) => stockView(i, by.get(String(i._id))));
  if (q.status) rows = rows.filter((r) => (q.status === 'attention' ? r.status !== 'ok' || r.expired : r.status === q.status));
  return { rows, summary: { items: rows.length, low: rows.filter((r) => r.status === 'low').length, out: rows.filter((r) => r.status === 'out').length, value: rows.reduce((a, r) => a + r.value, 0) } };
}

export async function createIngredient(user, body) {
  try {
    const ing = await Ingredient.create({ restaurant: user.restaurant, name: body.name, unit: body.unit, purchasePrice: body.purchasePrice || 0, supplier: body.supplier || undefined });
    return ingredientView(ing);
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('An ingredient with this name already exists');
    throw err;
  }
}

export async function updateIngredient(user, id, body) {
  const ing = await loadIngredient(user, id);
  if (body.unit && body.unit !== ing.unit && (await Inventory.exists({ ingredient: ing._id, quantity: { $gt: 0 } }))) throw ApiError.conflict('Change the unit only when no stock is on hand');
  for (const k of ['name', 'unit', 'purchasePrice', 'isActive']) if (body[k] !== undefined) ing[k] = body[k];
  if (body.supplier !== undefined) ing.supplier = body.supplier || undefined;
  try { await ing.save(); } catch (err) { if (err.code === 11000) throw ApiError.conflict('An ingredient with this name already exists'); throw err; }
  return ingredientView(ing);
}

export async function setReorderLevel(user, ingredientId, { branch, reorderLevel }) {
  const b = await resolveBranch(user, branch);
  const ing = await loadIngredient(user, ingredientId);
  const inv = await Inventory.findOneAndUpdate({ branch: b._id, ingredient: ing._id }, { $set: { reorderLevel: toMilli(reorderLevel) }, $setOnInsert: { restaurant: b.restaurant, quantity: 0 } }, { upsert: true, new: true });
  if (inv.quantity > inv.reorderLevel && inv.lowNotifiedAt) await Inventory.updateOne({ _id: inv._id }, { $unset: { lowNotifiedAt: 1 } });
  return stockView(ing, inv);
}

// ---------------------------------------------------------------------------------------------
// Stock changes. Every change goes through one of these and leaves a StockMovement.
// ---------------------------------------------------------------------------------------------
/** Takes `milli` off the oldest-expiring batches first. Returns the new batch list. */
function drawBatches(batches, milli) {
  let left = milli;
  const sorted = [...(batches || [])].sort((a, b) => (a.expiryDate?.getTime?.() ?? Infinity) - (b.expiryDate?.getTime?.() ?? Infinity));
  const out = [];
  for (const b of sorted) {
    if (left > 0) { const take = Math.min(b.quantity, left); left -= take; if (b.quantity - take > 0) out.push({ quantity: b.quantity - take, expiryDate: b.expiryDate, receivedAt: b.receivedAt }); } else out.push(b.toObject ? b.toObject() : b);
  }
  return out;
}

async function lowStockCheck(branchDoc, ids) {
  const rows = await Inventory.find({ branch: branchDoc._id, ingredient: { $in: ids } }).populate('ingredient', 'name unit');
  for (const inv of rows) {
    const low = inv.reorderLevel > 0 && inv.quantity <= inv.reorderLevel;
    if (low && !inv.lowNotifiedAt) {
      const claimed = await Inventory.updateOne({ _id: inv._id, lowNotifiedAt: null }, { lowNotifiedAt: new Date() });
      if (!claimed.modifiedCount) continue;
      const payload = { ingredient: inv.ingredient._id, name: inv.ingredient.name, quantity: fromMilli(inv.quantity), unit: inv.ingredient.unit };
      emitBranch(branchDoc._id, 'inventory:low-stock', payload);
      await notifyBranch({ restaurant: inv.restaurant, branch: branchDoc._id, type: 'low_stock', title: `Low stock: ${inv.ingredient.name}`, message: `${fromMilli(inv.quantity)} ${inv.ingredient.unit} left (reorder level ${fromMilli(inv.reorderLevel)})`, audienceRoles: ['owner', 'manager', 'kitchen'], payload });
    } else if (!low && inv.lowNotifiedAt) await Inventory.updateOne({ _id: inv._id }, { $unset: { lowNotifiedAt: 1 } });
  }
}

/** Sets the counted quantity (stocktake). The difference is logged with the reason. */
export async function adjustStock(user, { branch, ingredient, newQuantity, reason }) {
  const b = await resolveBranch(user, branch);
  const ing = await loadIngredient(user, ingredient);
  const target = toMilli(newQuantity);
  const inv = await withTxn(async (s) => {
    const cur = (await Inventory.findOne({ branch: b._id, ingredient: ing._id }).session(s)) || new Inventory({ restaurant: b.restaurant, branch: b._id, ingredient: ing._id, quantity: 0 });
    const delta = target - cur.quantity;
    if (delta === 0) return cur;
    cur.batches = delta < 0 ? drawBatches(cur.batches, -delta) : [...cur.batches, { quantity: delta, receivedAt: new Date() }];
    cur.quantity = target;
    await cur.save({ session: s });
    await StockMovement.create([{ restaurant: b.restaurant, branch: b._id, ingredient: ing._id, type: 'adjustment', quantity: delta, balanceAfter: target, unitCost: ing.purchasePrice, note: reason, by: user._id }], { session: s });
    return cur;
  });
  lowStockCheck(b, [ing._id]).catch(() => {});
  return stockView(ing, inv);
}

export async function recordWastage(user, { branch, ingredient, quantity, reason }) {
  const b = await resolveBranch(user, branch);
  const ing = await loadIngredient(user, ingredient);
  const amount = toMilli(quantity);
  const inv = await withTxn(async (s) => {
    const cur = await Inventory.findOne({ branch: b._id, ingredient: ing._id }).session(s);
    if (!cur || cur.quantity < amount) throw ApiError.conflict(`Only ${fromMilli(cur?.quantity || 0)} ${ing.unit} of ${ing.name} is on hand`);
    cur.batches = drawBatches(cur.batches, amount);
    cur.quantity -= amount;
    await cur.save({ session: s });
    await StockMovement.create([{ restaurant: b.restaurant, branch: b._id, ingredient: ing._id, type: 'wastage', quantity: -amount, balanceAfter: cur.quantity, unitCost: ing.purchasePrice, note: reason, by: user._id }], { session: s });
    return cur;
  });
  lowStockCheck(b, [ing._id]).catch(() => {});
  return stockView(ing, inv);
}

export async function listMovements(user, q) {
  const b = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 30 });
  const filter = { branch: b._id };
  if (q.ingredient) filter.ingredient = q.ingredient;
  if (q.type) filter.type = q.type;
  if (q.from || q.to) filter.at = { ...(q.from && { $gte: new Date(q.from) }), ...(q.to && { $lt: new Date(q.to) }) };
  const [items, total] = await Promise.all([
    StockMovement.find(filter).sort({ at: -1 }).skip(skip).limit(limit).populate('ingredient', 'name unit').populate('by', 'name').lean(),
    StockMovement.countDocuments(filter),
  ]);
  return { items: items.map((m) => ({ _id: m._id, at: m.at, type: m.type, ingredient: m.ingredient, quantity: fromMilli(m.quantity), shortfall: fromMilli(m.shortfall), balanceAfter: fromMilli(m.balanceAfter), note: m.note, by: m.by?.name, order: m.order })), meta: pageMeta(total, page, limit) };
}

// ---------------------------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------------------------
export const listSuppliers = (user, { all } = {}) => Supplier.find({ restaurant: user.restaurant, ...(all ? {} : { isActive: true }) }).sort({ name: 1 }).lean();
export async function saveSupplier(user, id, body) {
  if (!id) return Supplier.create({ ...body, restaurant: user.restaurant });
  const s = await Supplier.findOneAndUpdate({ _id: id, restaurant: user.restaurant }, { $set: body }, { new: true, runValidators: true });
  if (!s) throw ApiError.notFound('Supplier not found');
  return s;
}

// ---------------------------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------------------------
const purchaseView = (p) => ({
  _id: p._id, poNumber: p.poNumber, status: p.status, supplier: p.supplier, note: p.note, expectedOn: p.expectedOn, receivedAt: p.receivedAt, createdAt: p.createdAt, total: p.total,
  lines: p.lines.map((l) => ({ ingredient: l.ingredient, quantity: fromMilli(l.quantity), unitPrice: l.unitPrice, expiryDate: l.expiryDate, lineTotal: lineValue(l.quantity, l.unitPrice) })),
});
const totalOf = (lines) => lines.reduce((a, l) => a + lineValue(l.quantity, l.unitPrice), 0);

async function checkLines(user, lines) {
  const ids = [...new Set(lines.map((l) => String(l.ingredient)))];
  const found = await Ingredient.countDocuments({ _id: { $in: ids }, restaurant: user.restaurant });
  if (found !== ids.length) throw ApiError.badRequest('One of the ingredients does not exist');
  return lines.map((l) => ({ ingredient: l.ingredient, quantity: toMilli(l.quantity), unitPrice: l.unitPrice, expiryDate: l.expiryDate ? new Date(l.expiryDate) : undefined }));
}
async function loadPurchase(user, id) {
  const p = await Purchase.findOne({ _id: id, ...tenantFilter(user) });
  if (!p) throw ApiError.notFound('Purchase order not found');
  return p;
}
const populatePo = (q) => q.populate('supplier', 'name phone').populate('lines.ingredient', 'name unit');

export async function createPurchase(user, body) {
  const b = await resolveBranch(user, body.branch);
  if (!(await Supplier.exists({ _id: body.supplier, restaurant: b.restaurant, isActive: true }))) throw ApiError.badRequest('Choose an active supplier');
  const lines = await checkLines(user, body.lines);
  const poNumber = `PO-${String(await nextSequence(`po:${b._id}`)).padStart(4, '0')}`;
  const p = await Purchase.create({ restaurant: b.restaurant, branch: b._id, supplier: body.supplier, poNumber, status: body.status === 'ordered' ? 'ordered' : 'draft', lines, total: totalOf(lines), note: body.note, expectedOn: body.expectedOn, createdBy: user._id });
  return purchaseView(await populatePo(Purchase.findById(p._id)));
}

export async function updatePurchase(user, id, body) {
  const p = await loadPurchase(user, id);
  if (p.status !== 'draft') throw ApiError.conflict('Only a draft purchase order can be edited');
  if (body.supplier) p.supplier = body.supplier;
  if (body.lines) { p.lines = await checkLines(user, body.lines); p.total = totalOf(p.lines); }
  if (body.note !== undefined) p.note = body.note;
  if (body.expectedOn !== undefined) p.expectedOn = body.expectedOn;
  await p.save();
  return purchaseView(await populatePo(Purchase.findById(p._id)));
}

export async function listPurchases(user, q) {
  const b = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 20 });
  const filter = { branch: b._id, ...(q.status && { status: q.status }) };
  const [items, total] = await Promise.all([populatePo(Purchase.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)).lean(), Purchase.countDocuments(filter)]);
  return { items: items.map(purchaseView), meta: pageMeta(total, page, limit) };
}
export const getPurchase = async (user, id) => { await loadPurchase(user, id); return purchaseView(await populatePo(Purchase.findById(id))); };

async function flip(user, id, from, to, extra = {}) {
  const p = await loadPurchase(user, id);
  const r = await Purchase.updateOne({ _id: p._id, status: { $in: from } }, { status: to, ...extra });
  if (!r.modifiedCount) throw ApiError.conflict(`This purchase order is ${p.status}`);
  return purchaseView(await populatePo(Purchase.findById(id)));
}
export const markOrdered = (user, id) => flip(user, id, ['draft'], 'ordered');
export const cancelPurchase = (user, id) => flip(user, id, ['draft', 'ordered'], 'cancelled');

/** Receiving adds every line to stock (with its expiry date) and remembers the latest purchase price. Safe to retry: the status flips once. */
export async function receivePurchase(user, id) {
  const p0 = await loadPurchase(user, id);
  const touched = [];
  await withTxn(async (s) => {
    const claimed = await Purchase.findOneAndUpdate({ _id: p0._id, status: { $in: ['draft', 'ordered'] } }, { status: 'received', receivedAt: new Date() }, { new: true, session: s });
    if (!claimed) throw ApiError.conflict(`This purchase order is ${p0.status}`);
    for (const l of claimed.lines) {
      const cur = (await Inventory.findOne({ branch: claimed.branch, ingredient: l.ingredient }).session(s)) || new Inventory({ restaurant: claimed.restaurant, branch: claimed.branch, ingredient: l.ingredient, quantity: 0 });
      cur.quantity += l.quantity;
      cur.batches.push({ quantity: l.quantity, expiryDate: l.expiryDate, receivedAt: new Date() });
      await cur.save({ session: s });
      await Ingredient.updateOne({ _id: l.ingredient }, { purchasePrice: l.unitPrice }, { session: s });
      await StockMovement.create([{ restaurant: claimed.restaurant, branch: claimed.branch, ingredient: l.ingredient, type: 'purchase', quantity: l.quantity, balanceAfter: cur.quantity, unitCost: l.unitPrice, purchase: claimed._id, note: claimed.poNumber, by: user._id }], { session: s });
      touched.push(l.ingredient);
    }
    if (claimed.total > 0) await Expense.create([{ restaurant: claimed.restaurant, branch: claimed.branch, category: 'raw_material', source: 'purchase', ref: claimed._id, title: `Purchase ${claimed.poNumber}`, amount: claimed.total, date: new Date(), paymentMethod: 'other', createdBy: user._id }], { session: s });
  });
  const b = await resolveBranch(user, p0.branch);
  lowStockCheck(b, touched).catch(() => {});
  return purchaseView(await populatePo(Purchase.findById(id)));
}

// ---------------------------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------------------------
const recipeView = (r, ingMap) => ({
  menuItem: r.menuItem, deductAt: r.deductAt,
  lines: r.lines.map((l) => ({ ingredient: l.ingredient, name: ingMap?.get(String(l.ingredient))?.name, unit: ingMap?.get(String(l.ingredient))?.unit, quantity: fromMilli(l.quantity), size: l.size })),
});

export async function listRecipes(user) {
  const recipes = await Recipe.find({ restaurant: user.restaurant }).lean();
  const items = await MenuItem.find({ restaurant: user.restaurant, isActive: true }).select('name category').sort({ name: 1 }).lean();
  const ings = await Ingredient.find({ restaurant: user.restaurant }).select('name unit').lean();
  const ingMap = new Map(ings.map((i) => [String(i._id), i]));
  const by = new Map(recipes.map((r) => [String(r.menuItem), r]));
  return items.map((it) => ({ menuItem: { _id: it._id, name: it.name }, recipe: by.has(String(it._id)) ? recipeView(by.get(String(it._id)), ingMap) : null }));
}

export async function getRecipe(user, menuItemId) {
  const item = await MenuItem.findOne({ _id: menuItemId, restaurant: user.restaurant }).select('name').lean();
  if (!item) throw ApiError.notFound('Menu item not found');
  const variants = await MenuVariant.find({ menuItem: item._id, kind: 'size' }).select('name').lean();
  const r = await Recipe.findOne({ menuItem: item._id }).lean();
  const ings = await Ingredient.find({ restaurant: user.restaurant }).select('name unit').lean();
  return { menuItem: { _id: item._id, name: item.name }, sizes: variants.map((v) => v.name), recipe: r ? recipeView(r, new Map(ings.map((i) => [String(i._id), i]))) : null };
}

export async function saveRecipe(user, menuItemId, body) {
  const item = await MenuItem.findOne({ _id: menuItemId, restaurant: user.restaurant }).select('_id').lean();
  if (!item) throw ApiError.notFound('Menu item not found');
  const ids = [...new Set(body.lines.map((l) => String(l.ingredient)))];
  if ((await Ingredient.countDocuments({ _id: { $in: ids }, restaurant: user.restaurant })) !== ids.length) throw ApiError.badRequest('One of the ingredients does not exist');
  const sizes = (await MenuVariant.find({ menuItem: item._id, kind: 'size' }).select('name').lean()).map((v) => v.name.toLowerCase());
  for (const l of body.lines) if (l.size && !sizes.includes(l.size.toLowerCase())) throw ApiError.badRequest(`"${l.size}" is not a size of this dish`);
  const lines = body.lines.map((l) => ({ ingredient: l.ingredient, quantity: toMilli(l.quantity), ...(l.size && { size: l.size }) }));
  await Recipe.findOneAndUpdate({ menuItem: item._id }, { $set: { restaurant: user.restaurant, lines, deductAt: body.deductAt || 'preparing' } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  return getRecipe(user, menuItemId);
}
export async function deleteRecipe(user, menuItemId) {
  const r = await Recipe.deleteOne({ menuItem: menuItemId, restaurant: user.restaurant });
  return { deleted: r.deletedCount };
}

// ---------------------------------------------------------------------------------------------
// Automatic deduction as orders are fulfilled
// ---------------------------------------------------------------------------------------------
const inflight = new Set();
/** Tests (and shutdown) can wait for background deductions to finish. */
export const settleInventory = () => Promise.allSettled([...inflight]);

/** Fire-and-forget wrapper used by the order flow: a stock problem must never block the kitchen. */
export function deductForOrder(orderId, stage) {
  const p = consumeForOrder(orderId, stage).catch((err) => { console.error('[inventory] deduction failed', orderId?.toString(), err.message); }).finally(() => inflight.delete(p));
  inflight.add(p);
  return p;
}

/**
 * Deducts the recipe quantities for every dish line of the order whose recipe says it is due at `stage` (or earlier).
 * Each line is claimed once (flag on the line + unique ledger entry), so retries, repeated transitions and concurrent
 * calls can never deduct twice. Stock never goes below zero: what the shelf cannot cover is recorded as a shortfall.
 */
export async function consumeForOrder(orderId, stage) {
  const rank = STAGE_RANK[stage];
  if (!rank) return { deducted: 0 };
  const order = await Order.findById(orderId).select('restaurant branch orderNo').lean();
  if (!order) return { deducted: 0 };
  const lines = await OrderItem.find({ order: order._id, inventoryDeducted: { $ne: true }, status: { $ne: 'cancelled' } }).lean();
  if (!lines.length) return { deducted: 0 };
  const recipes = new Map((await Recipe.find({ menuItem: { $in: lines.map((l) => l.menuItem) } }).lean()).map((r) => [String(r.menuItem), r]));
  const due = lines.filter((l) => { const r = recipes.get(String(l.menuItem)); return r && STAGE_RANK[r.deductAt || 'preparing'] <= rank; });
  if (!due.length) return { deducted: 0 };

  const touched = new Set();
  let count = 0;
  await withTxn(async (s) => {
    touched.clear(); count = 0;
    for (const line of due) {
      const claim = await OrderItem.updateOne({ _id: line._id, inventoryDeducted: { $ne: true } }, { inventoryDeducted: true }, { session: s });
      if (!claim.modifiedCount) continue;
      const recipe = recipes.get(String(line.menuItem));
      const need = new Map();
      for (const rl of recipe.lines) {
        if (rl.size && rl.size.toLowerCase() !== (line.size?.name || '').toLowerCase()) continue;
        need.set(String(rl.ingredient), (need.get(String(rl.ingredient)) || 0) + rl.quantity * line.quantity);
      }
      for (const [ingId, wanted] of need) {
        const inv = await Inventory.findOne({ branch: order.branch, ingredient: ingId }).session(s);
        const have = inv?.quantity || 0;
        const take = Math.min(have, wanted);
        if (inv && take > 0) { inv.batches = drawBatches(inv.batches, take); inv.quantity = have - take; await inv.save({ session: s }); }
        const price = (await Ingredient.findById(ingId).select('purchasePrice').session(s).lean())?.purchasePrice || 0; // cost at the time of use
        await StockMovement.create([{ restaurant: order.restaurant, branch: order.branch, ingredient: ingId, type: 'consumption', quantity: -take, shortfall: wanted - take, balanceAfter: have - take, unitCost: price, order: order._id, orderItem: line._id, note: `Order #${order.orderNo}` }], { session: s });
        touched.add(ingId);
      }
      count += 1;
    }
  });
  if (touched.size) {
    const b = await Branch.findById(order.branch).select('_id restaurant').lean();
    if (b) await lowStockCheck(b, [...touched]);
  }
  return { deducted: count };
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------
export async function consumptionReport(user, q) {
  const b = await resolveBranch(user, q.branch);
  const from = q.from ? new Date(q.from) : new Date(Date.now() - 30 * 86400_000);
  const to = q.to ? new Date(q.to) : new Date();
  const rows = await StockMovement.aggregate([
    { $match: { branch: b._id, at: { $gte: from, $lt: to }, type: { $in: ['consumption', 'wastage', 'purchase'] } } },
    { $group: { _id: { ingredient: '$ingredient', type: '$type' }, qty: { $sum: '$quantity' }, shortfall: { $sum: '$shortfall' }, cost: { $sum: { $multiply: ['$quantity', { $ifNull: ['$unitCost', 0] }] } } } },
  ]);
  const ings = await Ingredient.find({ _id: { $in: [...new Set(rows.map((r) => String(r._id.ingredient)))] } }).select('name unit').lean();
  const map = new Map(ings.map((i) => [String(i._id), { ingredient: i, consumed: 0, wasted: 0, purchased: 0, shortfall: 0, consumedCost: 0, wastedCost: 0 }]));
  for (const r of rows) {
    const e = map.get(String(r._id.ingredient));
    if (!e) continue;
    if (r._id.type === 'consumption') { e.consumed += -r.qty; e.shortfall += r.shortfall; e.consumedCost += Math.round(-r.cost / 1000); }
    else if (r._id.type === 'wastage') { e.wasted += -r.qty; e.wastedCost += Math.round(-r.cost / 1000); }
    else e.purchased += r.qty;
  }
  const items = [...map.values()].map((e) => ({ ingredient: e.ingredient, consumed: fromMilli(e.consumed), wasted: fromMilli(e.wasted), purchased: fromMilli(e.purchased), shortfall: fromMilli(e.shortfall), consumedCost: e.consumedCost, wastedCost: e.wastedCost })).sort((a, b2) => b2.consumedCost - a.consumedCost);
  return { from, to, items, totals: { consumedCost: items.reduce((a, i) => a + i.consumedCost, 0), wastedCost: items.reduce((a, i) => a + i.wastedCost, 0) } };
}

export async function expiryReport(user, q) {
  const b = await resolveBranch(user, q.branch);
  const days = Math.min(Number(q.days) || 7, 365);
  const horizon = new Date(Date.now() + days * 86400_000);
  const rows = await Inventory.find({ branch: b._id, 'batches.expiryDate': { $lte: horizon } }).populate('ingredient', 'name unit purchasePrice').lean();
  const out = [];
  for (const inv of rows) for (const bt of inv.batches) if (bt.expiryDate && bt.expiryDate <= horizon && bt.quantity > 0) {
    out.push({ ingredient: inv.ingredient, quantity: fromMilli(bt.quantity), expiryDate: bt.expiryDate, expired: bt.expiryDate.getTime() < Date.now(), value: lineValue(bt.quantity, inv.ingredient?.purchasePrice) });
  }
  return { days, items: out.sort((a, b2) => a.expiryDate - b2.expiryDate) };
}

export { UNITS, ORDER_STATUS };
