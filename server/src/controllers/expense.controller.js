import * as svc from '../services/expense.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
const aud = (req, action, id, meta) => audit(req, action, { entity: 'Expense', entityId: id, meta });

export const list = asyncHandler(async (req, res) => { const r = await svc.listExpenses(req.user, req.query); res.json({ success: true, data: r.items, meta: r.meta, summary: r.summary, range: r.range, branches: r.branches }); });
export const create = asyncHandler(async (req, res) => { const r = await svc.createExpense(req.user, req.body); aud(req, 'expense.create', r._id, { amount: r.amount, category: r.category }); send(res, r, 201); });
export const update = asyncHandler(async (req, res) => { const r = await svc.updateExpense(req.user, req.params.id, req.body); aud(req, 'expense.update', req.params.id, { fields: Object.keys(req.body) }); send(res, r); });
export const voidIt = asyncHandler(async (req, res) => { const r = await svc.voidExpense(req.user, req.params.id, req.body.reason); aud(req, 'expense.void', req.params.id, { reason: req.body.reason, amount: r.amount }); send(res, r); });
