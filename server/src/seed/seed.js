import mongoose from 'mongoose';
import { ROLES } from '@rms/shared';
import { connectDb, disconnectDb } from '../config/db.js';
import { env } from '../config/env.js';
import { Restaurant, Branch, User, Settings } from '../models/index.js';
import { hashPassword } from '../services/auth.service.js';
import { seedMenu } from './menu.seed.js';
import { seedStock } from './stock.seed.js';

/** Idempotent seed: sample restaurant, branch, settings (configurable GST rules) and one account per role. */
export async function seed({ password = process.env.SEED_PASSWORD || 'Password@123' } = {}) {
  let restaurant = await Restaurant.findOne({ slug: 'spice-garden' });
  if (!restaurant) {
    restaurant = await Restaurant.create({
      name: 'Spice Garden', slug: 'spice-garden', phone: '+91 98765 43210', email: 'hello@spicegarden.example',
      gstin: '29ABCDE1234F1Z5', fssai: '12345678901234',
      address: { line1: '12 MG Road', city: 'Bengaluru', state: 'Karnataka', pincode: '560001' },
    });
  }
  let branch = await Branch.findOne({ restaurant: restaurant._id, code: 'MAIN' });
  if (!branch) branch = await Branch.create({ restaurant: restaurant._id, name: 'Main Branch', code: 'MAIN', address: restaurant.address });

  await Settings.updateOne(
    { restaurant: restaurant._id },
    {
      $setOnInsert: {
        restaurant: restaurant._id,
        // Sample rules only - edit in Settings. GST is NOT hardcoded anywhere in code.
        taxRules: [
          { key: 'default', name: 'GST 5%', components: [{ name: 'CGST', rateBp: 250 }, { name: 'SGST', rateBp: 250 }] },
          { key: 'beverage', name: 'GST 12%', components: [{ name: 'CGST', rateBp: 600 }, { name: 'SGST', rateBp: 600 }] },
        ],
        stations: [{ key: 'main', name: 'Main Kitchen' }, { key: 'pizza', name: 'Pizza Station' }, { key: 'beverage', name: 'Beverage Station' }, { key: 'dessert', name: 'Dessert Station' }],
      },
    },
    { upsert: true },
  );

  const accounts = [
    { role: ROLES.SUPER_ADMIN, name: 'Platform Admin', email: 'superadmin@rms.local', scoped: false },
    { role: ROLES.OWNER, name: 'Olivia Owner', email: 'owner@spicegarden.local' },
    { role: ROLES.MANAGER, name: 'Manoj Manager', email: 'manager@spicegarden.local' },
    { role: ROLES.KITCHEN, name: 'Chef Karan', email: 'chef@spicegarden.local' },
    { role: ROLES.WAITER, name: 'Wasim Waiter', email: 'waiter@spicegarden.local' },
    { role: ROLES.CASHIER, name: 'Chitra Cashier', email: 'cashier@spicegarden.local' },
  ];
  const passwordHash = await hashPassword(password);
  const created = [];
  for (const a of accounts) {
    const exists = await User.findOne({ email: a.email });
    if (exists) continue;
    const u = await User.create({
      name: a.name, email: a.email, role: a.role, passwordHash,
      ...(a.scoped === false ? {} : { restaurant: restaurant._id, branches: a.role === ROLES.OWNER ? [] : [branch._id] }),
    });
    if (a.role === ROLES.OWNER) await Restaurant.updateOne({ _id: restaurant._id }, { owner: u._id });
    created.push(a.email);
  }
  return { restaurant, branch, created, password };
}

// CLI entry
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed.js')) {
  if (env.isProd && process.env.ALLOW_PROD_SEED !== 'true') {
    console.error('Refusing to seed in production (set ALLOW_PROD_SEED=true to override).');
    process.exit(1);
  }
  await connectDb();
  const r = await seed();
  const m = await seedMenu(r.restaurant, r.branch);
  console.log(`Menu seed: ${m.categories} categories, ${m.items} items, ${m.tables} tables`);
  const st = await seedStock(r.restaurant, r.branch);
  console.log(`Stock seed: ${st.ingredients} ingredients, ${st.recipes} recipes, ${st.customers} customers`);
  console.log(`\nSeeded "${r.restaurant.name}" / ${r.branch.name}. New accounts: ${r.created.join(', ') || '(none - already existed)'}`);
  if (r.created.length) console.log(`Password for new accounts: ${r.password}  (change it after first login)`);
  await disconnectDb();
  await mongoose.disconnect();
}
