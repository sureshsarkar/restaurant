import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParam } from '../validators/common.js';
import * as c from '../controllers/menu.controller.js';
import * as v from '../validators/menu.validators.js';

export const categoryRouter = Router();
categoryRouter.use(authenticate);
categoryRouter.get('/', authorize(P.MENU_READ), validate(v.listCategoriesSchema), c.listCategories);
categoryRouter.post('/', authorize(P.MENU_MANAGE), validate(v.createCategorySchema), c.createCategory);
categoryRouter.patch('/:id', authorize(P.MENU_MANAGE), validate(v.updateCategorySchema), c.updateCategory);
categoryRouter.delete('/:id', authorize(P.MENU_MANAGE), validate({ params: idParam }), c.deleteCategory);

export const menuRouter = Router();
menuRouter.use(authenticate);
menuRouter.get('/', authorize(P.MENU_READ), validate(v.listItemsSchema), c.listItems);
menuRouter.post('/', authorize(P.MENU_MANAGE), validate(v.createItemSchema), c.createItem);
menuRouter.get('/:id', authorize(P.MENU_READ), validate({ params: idParam }), c.getItem);
menuRouter.patch('/:id', authorize(P.MENU_MANAGE), validate(v.updateItemSchema), c.updateItem);
menuRouter.patch('/:id/availability', authorize(P.MENU_AVAILABILITY), validate(v.availabilitySchema), c.setAvailability);
menuRouter.delete('/:id', authorize(P.MENU_MANAGE), validate({ params: idParam }), c.archiveItem);
