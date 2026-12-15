import { Customer, Ingredient, Inventory, MenuItem, Recipe, StockMovement, Supplier } from '../models/index.js';

// Demo stock, recipes and customers for the sample restaurant. Quantities are milli-units (1500 = 1.5 kg). Idempotent.
const INGREDIENTS = [
  // name, unit, price (paise per unit), on hand (milli), reorder level (milli)
  ['Mozzarella', 'kg', 40000, 8000, 2000], ['Pizza base', 'pcs', 2500, 60000, 15000], ['Tomato sauce', 'l', 15000, 6000, 1500],
  ['Coffee powder', 'kg', 90000, 2000, 500], ['Milk', 'l', 6000, 20000, 5000], ['Potatoes', 'kg', 3000, 25000, 6000], ['Paneer', 'kg', 32000, 5000, 1500],
];
const RECIPES = {
  'Margherita Pizza': [['Pizza base', 1000], ['Tomato sauce', 50], ['Mozzarella', 100, 'Small'], ['Mozzarella', 150, 'Medium'], ['Mozzarella', 200, 'Large']],
  'Cold Coffee': [['Coffee powder', 15], ['Milk', 250]],
  'French Fries': [['Potatoes', 250]],
  'Paneer Tikka': [['Paneer', 150]],
};

export async function seedStock(restaurant, branch) {
  if (await Ingredient.exists({ restaurant: restaurant._id })) return { ingredients: 0, recipes: 0, customers: 0 };
  const supplier = await Supplier.create({ restaurant: restaurant._id, name: 'Fresh Farms Wholesale', contactPerson: 'Sanjay Rao', phone: '9876500100', gstin: '27ABCDE1234F1Z5' });
  const byName = new Map();
  for (const [name, unit, purchasePrice, qty, reorder] of INGREDIENTS) {
    const ing = await Ingredient.create({ restaurant: restaurant._id, name, unit, purchasePrice, supplier: supplier._id });
    byName.set(name, ing);
    const expiry = ['Mozzarella', 'Milk', 'Paneer'].includes(name) ? new Date(Date.now() + 10 * 86400_000) : undefined;
    await Inventory.create({ restaurant: restaurant._id, branch: branch._id, ingredient: ing._id, quantity: qty, reorderLevel: reorder, batches: [{ quantity: qty, expiryDate: expiry, receivedAt: new Date() }] });
    await StockMovement.create({ restaurant: restaurant._id, branch: branch._id, ingredient: ing._id, type: 'adjustment', quantity: qty, balanceAfter: qty, note: 'Opening stock' });
  }
  let recipes = 0;
  for (const [dish, lines] of Object.entries(RECIPES)) {
    const item = await MenuItem.findOne({ restaurant: restaurant._id, name: dish }).select('_id');
    if (!item) continue;
    await Recipe.create({ restaurant: restaurant._id, menuItem: item._id, deductAt: 'preparing', lines: lines.map(([n, q, size]) => ({ ingredient: byName.get(n)._id, quantity: q, ...(size && { size }) })) });
    recipes += 1;
  }
  const people = [
    { name: 'Asha Kapoor', phone: '9810000001', loyaltyPoints: 420, totalOrders: 9, totalSpent: 640000, tier: 'silver', marketingConsent: true },
    { name: 'Rohit Verma', phone: '9810000002', loyaltyPoints: 1250, totalOrders: 31, totalSpent: 2480000, tier: 'gold', discountPercent: 0, marketingConsent: true },
    { name: 'Meera Nair', phone: '9810000003', loyaltyPoints: 60, totalOrders: 2, totalSpent: 98000, tier: 'none' },
  ];
  for (const p of people) await Customer.updateOne({ restaurant: restaurant._id, phone: p.phone }, { $setOnInsert: { restaurant: restaurant._id, ...p } }, { upsert: true });
  return { ingredients: INGREDIENTS.length, recipes, customers: people.length };
}
