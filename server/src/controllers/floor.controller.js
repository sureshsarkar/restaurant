import * as floor from '../services/floor.service.js';
import * as pos from '../services/pos.service.js';
import * as requests from '../services/serviceRequest.service.js';
import * as register from '../services/register.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

// Floor plan
export const floorView = asyncHandler(async (req, res) => send(res, { tables: await floor.floorView(req.user, req.query), serverNow: Date.now() }));
export const tableDetail = asyncHandler(async (req, res) => send(res, await floor.tableDetail(req.user, req.params.id)));
export const closeSession = asyncHandler(async (req, res) => {
  const r = await floor.closeSession(req.user, req.params.id, req.body);
  audit(req, 'table.session.close', { entity: 'TableSession', entityId: r.sessionId, meta: { table: r.table, orders: r.orders } });
  send(res, r);
});
export const transfer = asyncHandler(async (req, res) => {
  const r = await floor.transferSession(req.user, req.body);
  audit(req, 'table.transfer', { entity: 'TableSession', entityId: r.sessionId, meta: { from: r.from, to: r.to } });
  send(res, r);
});
export const merge = asyncHandler(async (req, res) => {
  const r = await floor.mergeTables(req.user, req.body);
  audit(req, 'table.merge', { entity: 'Table', entityId: req.body.primary, meta: r });
  send(res, r);
});
export const unmerge = asyncHandler(async (req, res) => {
  const r = await floor.unmergeTables(req.user, req.params.id);
  audit(req, 'table.unmerge', { entity: 'Table', entityId: req.params.id, meta: r });
  send(res, r);
});
export const assign = asyncHandler(async (req, res) => send(res, await floor.assignWaiter(req.user, req.params.id, req.body.waiter)));
export const cleaning = asyncHandler(async (req, res) => send(res, await floor.setCleaning(req.user, req.params.id, req.body.needed)));
export const reserve = asyncHandler(async (req, res) => send(res, await floor.setReserved(req.user, req.params.id, req.body.reserved)));
export const requestBill = asyncHandler(async (req, res) => send(res, await floor.requestBillForTable(req.user, req.params.id), 201));

// Orders entered by staff
export const staffOrder = asyncHandler(async (req, res) => {
  const { order, replay, tableNumber } = await pos.placeStaffOrder(req.user, req.body, req.get('idempotency-key'));
  if (!replay) audit(req, 'order.staff.create', { entity: 'Order', entityId: order._id, branch: order.branch, meta: { orderNo: order.orderNo, type: order.type, table: tableNumber, discount: order.manualDiscount?.amount } });
  res.status(replay ? 200 : 201).json({ success: true, data: await pos.orderForStaff(order), replay });
});

export const staffQuote = asyncHandler(async (req, res) => send(res, await pos.quoteStaff(req.user, req.body)));

// Waiter
export const waiterOverview = asyncHandler(async (req, res) => send(res, await pos.waiterOverview(req.user, req.query)));
export const waiterHistory = asyncHandler(async (req, res) => send(res, await pos.waiterHistory(req.user, req.query)));
export const listRequests = asyncHandler(async (req, res) => send(res, await requests.listRequests(req.user, req.query)));
export const updateRequest = asyncHandler(async (req, res) => send(res, await requests.updateRequest(req.user, req.params.id, req.body.status)));
export const listNotifications = asyncHandler(async (req, res) => send(res, await requests.listNotifications(req.user, req.query)));
export const readNotifications = asyncHandler(async (req, res) => send(res, await requests.markNotificationsRead(req.user, req.body.ids)));

// Cash register
export const regCurrent = asyncHandler(async (req, res) => send(res, await register.currentRegister(req.user, req.query)));
export const regOpen = asyncHandler(async (req, res) => {
  const r = await register.openRegister(req.user, req.body);
  audit(req, 'register.open', { entity: 'CashRegister', entityId: r._id, branch: r.branch, meta: { openingCash: r.openingCash } });
  send(res, r, 201);
});
export const regMovement = asyncHandler(async (req, res) => {
  const r = await register.addMovement(req.user, req.body);
  audit(req, `register.${req.body.type}`, { entity: 'CashRegister', entityId: r._id, branch: r.branch, meta: { amount: req.body.amount, reason: req.body.reason } });
  send(res, r);
});
export const regClose = asyncHandler(async (req, res) => {
  const r = await register.closeRegister(req.user, req.body);
  audit(req, 'register.close', { entity: 'CashRegister', entityId: r._id, branch: r.branch, meta: { counted: r.countedCash, expected: r.summary.expectedCash, variance: r.summary.variance } });
  send(res, r);
});
export const regList = asyncHandler(async (req, res) => { const r = await register.listRegisters(req.user, req.query); res.json({ success: true, data: r.items, meta: r.meta }); });
export const regGet = asyncHandler(async (req, res) => send(res, await register.getRegister(req.user, req.params.id)));
export const regDaily = asyncHandler(async (req, res) => send(res, await register.dailyReconciliation(req.user, req.query)));
