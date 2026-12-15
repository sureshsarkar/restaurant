import { Category, MenuItem, MenuVariant, Table } from '../models/index.js';
import { randomToken } from '../utils/crypto.js';

// Sample menu + tables for the demo branch. Prices are integer paise. Idempotent: skips when data exists.
const MENU = [
  ['Starters', 'स्टार्टर्स', [
    ['Paneer Tikka', 'पनीर टिक्का', 24900, true, 'main', 'default', 15, true, [], ['dairy']],
    ['Chicken 65', 'चिकन 65', 27900, false, 'main', 'default', 18, false, [], []],
    ['French Fries', 'फ्रेंच फ्राइज़', 12900, true, 'main', 'default', 10, false, [['addon', 'Peri Peri Masala', 1500]], []],
  ]],
  ['Pizza', 'पिज़्ज़ा', [
    ['Margherita Pizza', 'मार्गेरिटा पिज़्ज़ा', 19900, true, 'pizza', 'default', 20, true, [['size', 'Small', 0, true], ['size', 'Medium', 10000], ['size', 'Large', 20000], ['addon', 'Extra Cheese', 6000], ['addon', 'Extra Toppings', 8000]], ['gluten', 'dairy']],
    ['Farmhouse Pizza', 'फार्महाउस पिज़्ज़ा', 24900, true, 'pizza', 'default', 22, false, [['size', 'Small', 0, true], ['size', 'Medium', 10000], ['size', 'Large', 20000], ['addon', 'Extra Cheese', 6000]], ['gluten', 'dairy']],
  ]],
  ['Main Course', 'मुख्य व्यंजन', [
    ['Butter Chicken', 'बटर चिकन', 39900, false, 'main', 'default', 25, true, [['size', 'Half', 0, true], ['size', 'Full', 18000]], ['dairy', 'nuts']],
    ['Dal Makhani', 'दाल मखनी', 26900, true, 'main', 'default', 20, false, [['size', 'Half', 0, true], ['size', 'Full', 12000]], ['dairy']],
  ]],
  ['Beverages', 'पेय', [
    ['Cold Coffee', 'कोल्ड कॉफी', 14900, true, 'beverage', 'beverage', 6, true, [['addon', 'Ice Cream Scoop', 4000]], ['dairy']],
    ['Fresh Lime Soda', 'फ्रेश लाइम सोडा', 7900, true, 'beverage', 'beverage', 4, false, [], []],
  ]],
  ['Desserts', 'मिठाई', [
    ['Gulab Jamun', 'गुलाब जामुन', 9900, true, 'dessert', 'default', 5, false, [], ['dairy', 'gluten']],
    ['Brownie with Ice Cream', 'ब्राउनी विद आइसक्रीम', 17900, true, 'dessert', 'default', 8, true, [], ['gluten', 'dairy', 'nuts']],
  ]],
];

export async function seedMenu(restaurant, branch, { tables = 8 } = {}) {
  const out = { categories: 0, items: 0, tables: 0 };
  if (!(await Category.exists({ branch: branch._id }))) {
    for (const [i, [name, nameHi, items]] of MENU.entries()) {
      const cat = await Category.create({ restaurant: restaurant._id, branch: branch._id, name, nameHi, sortOrder: i });
      out.categories += 1;
      for (const [iname, nameHiItem, basePrice, isVeg, station, taxCategory, prepTimeMin, isBestseller, variants, allergens] of items) {
        const item = await MenuItem.create({ restaurant: restaurant._id, branch: branch._id, category: cat._id, name: iname, nameHi: nameHiItem, basePrice, isVeg, station, taxCategory, prepTimeMin, isBestseller, allergens, description: `${iname} prepared fresh to order.` });
        for (const [k, [kind, vname, priceDelta, isDefault]] of variants.entries()) {
          await MenuVariant.create({ restaurant: restaurant._id, menuItem: item._id, kind, name: vname, priceDelta, isDefault: Boolean(isDefault), sortOrder: k });
        }
        out.items += 1;
      }
    }
  }
  for (let n = 1; n <= tables; n++) {
    if (await Table.exists({ branch: branch._id, number: n })) continue;
    await Table.create({ restaurant: restaurant._id, branch: branch._id, number: n, capacity: n <= 4 ? 2 : 4, qrToken: randomToken(16) });
    out.tables += 1;
  }
  return out;
}
