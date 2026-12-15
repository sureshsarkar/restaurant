import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as v from '../validators/inventory.validators.js';
import * as c from '../controllers/inventory.controller.js';

const r = Router();
r.use(authenticate);
const read = authorize(P.INVENTORY_READ);
const manage = authorize(P.INVENTORY_MANAGE);

r.get('/stock', read, validate(v.stockQuery), c.stock);
r.post('/ingredients', manage, validate(v.createIngredientSchema), c.createIngredient);
r.patch('/ingredients/:id', manage, validate(v.updateIngredientSchema), c.updateIngredient);
r.put('/stock/:ingredientId/reorder', manage, validate(v.reorderSchema), c.reorder);
r.post('/adjust', manage, validate(v.adjustSchema), c.adjust);
r.post('/wastage', read, validate(v.wastageSchema), c.wastage); // the kitchen logs spoiled food
r.get('/movements', read, validate(v.movementsQuery), c.movements);

r.get('/suppliers', read, c.suppliers);
r.post('/suppliers', manage, validate(v.supplierSchema), c.createSupplier);
r.patch('/suppliers/:id', manage, validate(v.supplierUpdateSchema), c.updateSupplier);

r.get('/purchases', read, validate(v.purchaseListQuery), c.purchases);
r.post('/purchases', manage, validate(v.createPurchaseSchema), c.createPurchase);
r.get('/purchases/:id', read, c.purchase);
r.patch('/purchases/:id', manage, validate(v.updatePurchaseSchema), c.updatePurchase);
r.post('/purchases/:id/order', manage, c.orderPurchase);
r.post('/purchases/:id/receive', manage, c.receivePurchase);
r.post('/purchases/:id/cancel', manage, c.cancelPurchase);

r.get('/recipes', read, c.recipes);
r.get('/recipes/:menuItemId', read, validate(v.recipeParam), c.recipe);
r.put('/recipes/:menuItemId', manage, validate(v.recipeSchema), c.saveRecipe);
r.delete('/recipes/:menuItemId', manage, validate(v.recipeParam), c.deleteRecipe);

r.get('/reports/consumption', read, validate(v.reportQuery), c.consumption);
r.get('/reports/expiry', read, validate(v.reportQuery), c.expiry);
export default r;
