import * as svc from '../services/menu.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200, meta) => res.status(status).json({ success: true, data, ...(meta && { meta }) });

export const listCategories = asyncHandler(async (req, res) => send(res, await svc.listCategories(req.user, req.query)));
export const createCategory = asyncHandler(async (req, res) => {
  const c = await svc.createCategory(req.user, req.body);
  audit(req, 'category.create', { entity: 'Category', entityId: c._id, branch: c.branch });
  send(res, c, 201);
});
export const updateCategory = asyncHandler(async (req, res) => {
  const c = await svc.updateCategory(req.user, req.params.id, req.body);
  audit(req, 'category.update', { entity: 'Category', entityId: c._id, branch: c.branch });
  send(res, c);
});
export const deleteCategory = asyncHandler(async (req, res) => {
  await svc.deleteCategory(req.user, req.params.id);
  audit(req, 'category.delete', { entity: 'Category', entityId: req.params.id });
  send(res, { message: 'Category deleted' });
});

export const listItems = asyncHandler(async (req, res) => {
  const { items, meta } = await svc.listItems(req.user, req.query);
  send(res, items, 200, meta);
});
export const getItem = asyncHandler(async (req, res) => send(res, await svc.getItem(req.user, req.params.id)));
export const createItem = asyncHandler(async (req, res) => {
  const i = await svc.createItem(req.user, req.body);
  audit(req, 'menu.create', { entity: 'MenuItem', entityId: i._id, branch: i.branch });
  send(res, i, 201);
});
export const updateItem = asyncHandler(async (req, res) => {
  const i = await svc.updateItem(req.user, req.params.id, req.body);
  audit(req, 'menu.update', { entity: 'MenuItem', entityId: i._id, branch: i.branch });
  send(res, i);
});
export const setAvailability = asyncHandler(async (req, res) => {
  const i = await svc.setAvailability(req.user, req.params.id, req.body.isAvailable);
  audit(req, 'menu.availability', { entity: 'MenuItem', entityId: i._id, branch: i.branch, meta: { isAvailable: i.isAvailable } });
  send(res, { id: i._id, isAvailable: i.isAvailable });
});
export const archiveItem = asyncHandler(async (req, res) => {
  await svc.archiveItem(req.user, req.params.id);
  audit(req, 'menu.archive', { entity: 'MenuItem', entityId: req.params.id });
  send(res, { message: 'Item removed from menu' });
});
