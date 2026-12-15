import { ROLES, ROLE_RANK } from '@rms/shared';
import { User, Branch } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken } from '../utils/crypto.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';
import { hashPassword } from './auth.service.js';
import { revokeAllForUser } from './token.service.js';
import { sendMail } from './mail.service.js';

const isSuper = (u) => u.role === ROLES.SUPER_ADMIN;
const outranks = (a, b) => isSuper({ role: a }) || ROLE_RANK[a] > ROLE_RANK[b];

function visibilityFilter(actor) {
  if (isSuper(actor)) return {};
  const f = { restaurant: actor.restaurant };
  if (actor.role !== ROLES.OWNER) f.$or = [{ branches: { $in: actor.branches } }, { _id: actor._id }];
  return f;
}

async function assertBranchesAllowed(actor, restaurant, branches) {
  if (!branches?.length) return;
  const found = await Branch.countDocuments({ _id: { $in: branches }, restaurant });
  if (found !== new Set(branches.map(String)).size) throw ApiError.badRequest('One or more branches do not belong to this restaurant');
  if (!isSuper(actor) && actor.role !== ROLES.OWNER) {
    const mine = actor.branches.map(String);
    if (!branches.every((b) => mine.includes(String(b)))) throw ApiError.forbidden('You can only assign your own branches');
  }
}

async function loadManageable(actor, id) {
  const target = await User.findOne({ _id: id, ...visibilityFilter(actor) });
  if (!target) throw ApiError.notFound('User not found');
  return target;
}

export async function listUsers(actor, q) {
  const { page, limit, skip } = parsePagination(q);
  const filter = { ...visibilityFilter(actor) };
  if (q.role) filter.role = q.role;
  if (q.active) filter.isActive = q.active === 'true';
  if (q.branch) filter.branches = q.branch;
  if (q.search) {
    const rx = new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const search = [{ name: rx }, { email: rx }];
    filter.$and = [...(filter.$and || []), { $or: search }];
  }
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);
  return { items: items.map((u) => u.toSafeJSON()), meta: pageMeta(total, page, limit) };
}

export async function getUser(actor, id) {
  return (await loadManageable(actor, id)).toSafeJSON();
}

export async function createUser(actor, body) {
  const restaurant = isSuper(actor) ? body.restaurant : actor.restaurant;
  if (!restaurant) throw ApiError.badRequest('restaurant is required');
  if (!outranks(actor.role, body.role)) throw ApiError.forbidden('You cannot create a user with this role');
  if (body.role !== ROLES.OWNER && !body.branches.length) throw ApiError.badRequest('Assign at least one branch');
  await assertBranchesAllowed(actor, restaurant, body.branches);

  const tempPassword = body.password || `${randomToken(6)}9a`;
  const user = await User.create({
    restaurant,
    branches: body.role === ROLES.OWNER ? [] : body.branches,
    role: body.role,
    name: body.name,
    email: body.email,
    phone: body.phone,
    passwordHash: await hashPassword(tempPassword),
    mustChangePassword: true,
  });
  sendMail({
    to: user.email,
    subject: 'Your staff account',
    text: `Hi ${user.name}, an account was created for you. Email: ${user.email}  Temporary password: ${tempPassword}\nYou will be asked to change it after signing in.`,
  }).catch(() => {});
  return { user: user.toSafeJSON(), tempPassword: body.password ? undefined : tempPassword };
}

export async function updateUser(actor, id, body) {
  const target = await loadManageable(actor, id);
  const self = String(target._id) === String(actor._id);
  if (!self && !outranks(actor.role, target.role)) throw ApiError.forbidden('You cannot modify this user');
  if (self && (body.role !== undefined || body.isActive !== undefined || body.branches !== undefined)) {
    throw ApiError.forbidden('You cannot change your own role, branches or status');
  }
  if (body.role !== undefined && !outranks(actor.role, body.role)) throw ApiError.forbidden('You cannot assign this role');
  if (body.branches) await assertBranchesAllowed(actor, target.restaurant, body.branches);

  for (const k of ['name', 'phone', 'role', 'branches', 'isActive', 'language']) {
    if (body[k] !== undefined) target[k] = body[k] === null ? undefined : body[k];
  }
  await target.save();
  if (body.isActive === false || body.role !== undefined) await revokeAllForUser(target._id);
  return target.toSafeJSON();
}

export async function adminResetPassword(actor, id, password) {
  const target = await loadManageable(actor, id);
  if (!outranks(actor.role, target.role)) throw ApiError.forbidden('You cannot modify this user');
  const tempPassword = password || `${randomToken(6)}9a`;
  target.passwordHash = await hashPassword(tempPassword);
  target.passwordChangedAt = new Date();
  target.mustChangePassword = true;
  target.failedLogins = 0;
  target.lockedUntil = undefined;
  await target.save();
  await revokeAllForUser(target._id);
  return { tempPassword: password ? undefined : tempPassword };
}
