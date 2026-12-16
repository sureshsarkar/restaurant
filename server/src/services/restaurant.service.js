import { ROLES } from '@rms/shared';
import { Restaurant, Branch, Settings, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken } from '../utils/crypto.js';
import { hashPassword } from './auth.service.js';
import { sendMail } from './mail.service.js';
import { actingRestaurant } from './scope.service.js';

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

export async function getMyRestaurant(user) {
  const rid = await actingRestaurant(user);
  if (!rid) throw ApiError.badRequest('No restaurant is associated with this account');
  const r = await Restaurant.findById(rid);
  if (!r) throw ApiError.notFound('Restaurant not found');
  return r;
}

export async function updateMyRestaurant(user, body) {
  const r = await getMyRestaurant(user);
  const clean = { ...body };
  for (const k of ['phone', 'email', 'gstin', 'fssai']) if (clean[k] === '') clean[k] = undefined;
  if (clean.logo === null) clean.logo = undefined;
  Object.assign(r, clean.address ? { ...clean, address: { ...(r.address?.toObject?.() ?? {}), ...clean.address } } : clean);
  await r.save();
  return r;
}

export async function createRestaurant({ name, slug, branch, owner }) {
  const finalSlug = slug || slugify(name);
  if (await Restaurant.exists({ slug: finalSlug })) throw ApiError.conflict('A restaurant with this slug already exists');
  if (await User.exists({ email: owner.email })) throw ApiError.conflict('Owner email is already in use');
  const restaurant = await Restaurant.create({ name, slug: finalSlug });
  try {
    const br = await Branch.create({ restaurant: restaurant._id, name: branch.name, code: branch.code });
    await Settings.create({ restaurant: restaurant._id, taxRules: [{ key: 'default', name: 'No tax configured', components: [] }] });
    const tempPassword = owner.password || `${randomToken(6)}9a`;
    const user = await User.create({
      restaurant: restaurant._id, role: ROLES.OWNER, name: owner.name, email: owner.email,
      passwordHash: await hashPassword(tempPassword), mustChangePassword: true,
    });
    restaurant.owner = user._id;
    await restaurant.save();
    sendMail({ to: user.email, subject: `Your ${name} account`, text: `Hi ${user.name}, your owner account is ready.\nEmail: ${user.email}\nTemporary password: ${tempPassword}` }).catch(() => {});
    return { restaurant, branch: br, owner: user.toSafeJSON(), tempPassword: owner.password ? undefined : tempPassword };
  } catch (err) {
    await Promise.all([Restaurant.deleteOne({ _id: restaurant._id }), Branch.deleteMany({ restaurant: restaurant._id }), Settings.deleteMany({ restaurant: restaurant._id }), User.deleteMany({ restaurant: restaurant._id })]);
    throw err;
  }
}

export async function getSettings(user) {
  const rid = await actingRestaurant(user);
  if (!rid) throw ApiError.badRequest('No restaurant is associated with this account');
  return Settings.findOneAndUpdate({ restaurant: rid }, { $setOnInsert: { restaurant: rid } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
}

export async function updateSettings(user, body) {
  const s = await getSettings(user);
  const { taxRules, stations, hours, ...nested } = body;
  if (taxRules) s.taxRules = taxRules;
  if (stations) s.stations = stations;
  if (hours) s.hours = hours;
  for (const [k, v] of Object.entries(nested)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) s.set(`${k}.${k2}`, v2);
    else s.set(k, v);
  }
  await s.save();
  return s;
}
