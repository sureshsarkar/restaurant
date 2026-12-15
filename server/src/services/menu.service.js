import { Category, MenuItem, MenuVariant, Settings } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { tenantFilter } from '../utils/scope.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';
import { resolveBranch } from './scope.service.js';
import { emitBranch } from './realtime.service.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- categories ----------
export async function listCategories(user, { branch, all }) {
  const b = await resolveBranch(user, branch);
  const filter = { branch: b._id };
  if (all !== 'true') filter.isActive = true;
  return Category.find(filter).sort({ sortOrder: 1, name: 1 }).lean();
}

async function assertParentOk(branchId, parentId, selfId) {
  if (!parentId) return;
  if (selfId && String(parentId) === String(selfId)) throw ApiError.badRequest('A category cannot be its own parent');
  const parent = await Category.findOne({ _id: parentId, branch: branchId });
  if (!parent) throw ApiError.badRequest('Parent category not found in this branch');
  if (parent.parent) throw ApiError.badRequest('Only one level of subcategories is supported');
  if (selfId && (await Category.exists({ parent: selfId }))) throw ApiError.badRequest('A category with subcategories cannot become a subcategory');
}

export async function createCategory(user, body) {
  const b = await resolveBranch(user, body.branch);
  await assertParentOk(b._id, body.parent);
  const { branch, ...rest } = body;
  return Category.create({ ...rest, restaurant: b.restaurant, branch: b._id });
}

async function loadCategory(user, id) {
  const c = await Category.findOne({ _id: id, ...tenantFilter(user) });
  if (!c) throw ApiError.notFound('Category not found');
  return c;
}

export async function updateCategory(user, id, body) {
  const c = await loadCategory(user, id);
  if (body.parent !== undefined) await assertParentOk(c.branch, body.parent, c._id);
  if (body.image === null) body.image = undefined;
  Object.assign(c, body);
  await c.save();
  emitBranch(c.branch, 'menu:updated', { kind: 'category', id: c._id });
  return c;
}

export async function deleteCategory(user, id) {
  const c = await loadCategory(user, id);
  if ((await MenuItem.exists({ category: c._id })) || (await Category.exists({ parent: c._id }))) {
    throw ApiError.conflict('This category still has items or subcategories. Move them first, or deactivate the category instead.');
  }
  await c.deleteOne();
}

// ---------- menu items ----------
async function validateItemRefs(restaurantId, branchId, body, isCreate) {
  const settings = await Settings.findOne({ restaurant: restaurantId }).lean();
  if (body.station && settings?.stations?.length && !settings.stations.some((s) => s.key === body.station)) {
    throw ApiError.badRequest(`Unknown kitchen station "${body.station}". Configure stations in Settings.`);
  }
  if (body.taxCategory && settings?.taxRules?.length && !settings.taxRules.some((t) => t.key === body.taxCategory)) {
    throw ApiError.badRequest(`Unknown tax rule "${body.taxCategory}". Configure tax rules in Settings.`);
  }
  if (body.category) {
    const cat = await Category.exists({ _id: body.category, branch: branchId });
    if (!cat) throw ApiError.badRequest('Category not found in this branch');
  } else if (isCreate) throw ApiError.badRequest('category is required');
}

async function attachVariants(items) {
  if (!items.length) return items;
  const vs = await MenuVariant.find({ menuItem: { $in: items.map((i) => i._id) } }).sort({ sortOrder: 1, createdAt: 1 }).lean();
  const by = new Map();
  for (const v of vs) (by.get(String(v.menuItem)) || by.set(String(v.menuItem), []).get(String(v.menuItem))).push(v);
  return items.map((i) => ({ ...i, variants: by.get(String(i._id)) || [] }));
}

async function syncVariants(item, variants) {
  const existing = await MenuVariant.find({ menuItem: item._id });
  const keep = new Set();
  for (const [idx, v] of variants.entries()) {
    const data = { ...v, sortOrder: v.sortOrder || idx };
    delete data._id;
    const match = v._id && existing.find((e) => String(e._id) === String(v._id));
    if (match) { Object.assign(match, data); await match.save(); keep.add(String(match._id)); }
    else { const created = await MenuVariant.create({ ...data, restaurant: item.restaurant, menuItem: item._id }); keep.add(String(created._id)); }
  }
  const stale = existing.filter((e) => !keep.has(String(e._id))).map((e) => e._id);
  if (stale.length) await MenuVariant.deleteMany({ _id: { $in: stale } });
}

export async function createItem(user, body) {
  const b = await resolveBranch(user, body.branch);
  const { variants = [], branch, ...rest } = body;
  await validateItemRefs(b.restaurant, b._id, rest, true);
  const item = await MenuItem.create({ ...rest, restaurant: b.restaurant, branch: b._id });
  try { await syncVariants(item, variants); } catch (e) { await item.deleteOne(); throw e; }
  emitBranch(b._id, 'menu:updated', { kind: 'item', id: item._id });
  return (await attachVariants([item.toObject()]))[0];
}

async function loadItem(user, id) {
  const item = await MenuItem.findOne({ _id: id, ...tenantFilter(user) });
  if (!item) throw ApiError.notFound('Menu item not found');
  return item;
}

export async function getItem(user, id) {
  return (await attachVariants([(await loadItem(user, id)).toObject()]))[0];
}

export async function updateItem(user, id, body) {
  const item = await loadItem(user, id);
  const { variants, ...rest } = body;
  await validateItemRefs(item.restaurant, item.branch, rest, false);
  if (rest.offer === null) rest.offer = undefined;
  Object.assign(item, rest);
  await item.save();
  if (variants) await syncVariants(item, variants);
  emitBranch(item.branch, 'menu:updated', { kind: 'item', id: item._id });
  return (await attachVariants([item.toObject()]))[0];
}

export async function setAvailability(user, id, isAvailable) {
  const item = await loadItem(user, id);
  item.isAvailable = isAvailable;
  await item.save();
  emitBranch(item.branch, 'menu:availability', { id: item._id, isAvailable });
  return item;
}

export async function archiveItem(user, id) {
  const item = await loadItem(user, id);
  item.isActive = false;
  await item.save(); // soft delete: historical orders keep their snapshot
  emitBranch(item.branch, 'menu:updated', { kind: 'item', id: item._id });
}

export async function listItems(user, q) {
  const b = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 50, maxLimit: 200 });
  const filter = { branch: b._id };
  if (q.all !== 'true') filter.isActive = true;
  if (q.category) {
    const subs = await Category.find({ parent: q.category }).distinct('_id');
    filter.category = { $in: [q.category, ...subs] };
  }
  if (q.veg) filter.isVeg = q.veg === 'true';
  if (q.available) filter.isAvailable = q.available === 'true';
  if (q.search) filter.name = new RegExp(esc(q.search), 'i');
  const [items, total] = await Promise.all([
    MenuItem.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    MenuItem.countDocuments(filter),
  ]);
  return { items: await attachVariants(items), meta: pageMeta(total, page, limit) };
}
