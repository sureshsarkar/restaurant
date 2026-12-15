import * as inv from '../services/inventory.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
const page = (res, r) => res.json({ success: true, data: r.items, meta: r.meta });
const aud = (req, action, entity, entityId, meta) => audit(req, action, { entity, entityId, meta });

export const stock = asyncHandler(async (req, res) => send(res, await inv.listStock(req.user, req.query)));
export const createIngredient = asyncHandler(async (req, res) => { const r = await inv.createIngredient(req.user, req.body); aud(req, 'inventory.ingredient.create', 'Ingredient', r._id, { name: r.name }); send(res, r, 201); });
export const updateIngredient = asyncHandler(async (req, res) => { const r = await inv.updateIngredient(req.user, req.params.id, req.body); aud(req, 'inventory.ingredient.update', 'Ingredient', r._id); send(res, r); });
export const reorder = asyncHandler(async (req, res) => send(res, await inv.setReorderLevel(req.user, req.params.ingredientId, req.body)));
export const adjust = asyncHandler(async (req, res) => { const r = await inv.adjustStock(req.user, req.body); aud(req, 'inventory.adjust', 'Ingredient', req.body.ingredient, { to: req.body.newQuantity, reason: req.body.reason }); send(res, r); });
export const wastage = asyncHandler(async (req, res) => { const r = await inv.recordWastage(req.user, req.body); aud(req, 'inventory.wastage', 'Ingredient', req.body.ingredient, { quantity: req.body.quantity, reason: req.body.reason }); send(res, r); });
export const movements = asyncHandler(async (req, res) => page(res, await inv.listMovements(req.user, req.query)));

export const suppliers = asyncHandler(async (req, res) => send(res, await inv.listSuppliers(req.user, { all: req.query.all === 'true' })));
export const createSupplier = asyncHandler(async (req, res) => { const r = await inv.saveSupplier(req.user, null, req.body); aud(req, 'inventory.supplier.create', 'Supplier', r._id); send(res, r, 201); });
export const updateSupplier = asyncHandler(async (req, res) => { const r = await inv.saveSupplier(req.user, req.params.id, req.body); aud(req, 'inventory.supplier.update', 'Supplier', r._id); send(res, r); });

export const purchases = asyncHandler(async (req, res) => page(res, await inv.listPurchases(req.user, req.query)));
export const purchase = asyncHandler(async (req, res) => send(res, await inv.getPurchase(req.user, req.params.id)));
export const createPurchase = asyncHandler(async (req, res) => { const r = await inv.createPurchase(req.user, req.body); aud(req, 'inventory.purchase.create', 'Purchase', r._id, { po: r.poNumber }); send(res, r, 201); });
export const updatePurchase = asyncHandler(async (req, res) => send(res, await inv.updatePurchase(req.user, req.params.id, req.body)));
export const orderPurchase = asyncHandler(async (req, res) => send(res, await inv.markOrdered(req.user, req.params.id)));
export const receivePurchase = asyncHandler(async (req, res) => { const r = await inv.receivePurchase(req.user, req.params.id); aud(req, 'inventory.purchase.receive', 'Purchase', r._id, { po: r.poNumber, total: r.total }); send(res, r); });
export const cancelPurchase = asyncHandler(async (req, res) => { const r = await inv.cancelPurchase(req.user, req.params.id); aud(req, 'inventory.purchase.cancel', 'Purchase', r._id); send(res, r); });

export const recipes = asyncHandler(async (req, res) => send(res, await inv.listRecipes(req.user)));
export const recipe = asyncHandler(async (req, res) => send(res, await inv.getRecipe(req.user, req.params.menuItemId)));
export const saveRecipe = asyncHandler(async (req, res) => { const r = await inv.saveRecipe(req.user, req.params.menuItemId, req.body); aud(req, 'inventory.recipe.save', 'MenuItem', req.params.menuItemId, { lines: req.body.lines.length }); send(res, r); });
export const deleteRecipe = asyncHandler(async (req, res) => send(res, await inv.deleteRecipe(req.user, req.params.menuItemId)));

export const consumption = asyncHandler(async (req, res) => send(res, await inv.consumptionReport(req.user, req.query)));
export const expiry = asyncHandler(async (req, res) => send(res, await inv.expiryReport(req.user, req.query)));
