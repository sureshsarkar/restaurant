import * as svc from '../services/analytics.service.js';
import * as reports from '../services/report.service.js';
import { FORMATS, renderReport } from '../services/export.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data) => res.json({ success: true, data });

export const overview = asyncHandler(async (req, res) => send(res, await svc.overview(req.user, req.query)));
export const sales = asyncHandler(async (req, res) => send(res, await svc.salesSeries(req.user, req.query)));
export const revenueExpenses = asyncHandler(async (req, res) => send(res, await svc.revenueVsExpenses(req.user, req.query)));
export const breakdown = asyncHandler(async (req, res) => send(res, await svc.breakdown(req.user, req.query)));
export const branches = asyncHandler(async (req, res) => send(res, await svc.branchComparison(req.user, req.query)));
export const reportList = asyncHandler(async (_req, res) => send(res, reports.REPORT_LIST));

export const report = asyncHandler(async (req, res) => {
  const format = req.query.format || 'json';
  const data = await reports.buildReport(req.user, req.params.key, req.query);
  if (format === 'json') return send(res, data);
  const file = await renderReport(data, format, { restaurantName: data.restaurantName });
  audit(req, 'report.export', { entity: 'Report', meta: { report: data.key, format, from: data.range.from, to: data.range.to } });
  const f = FORMATS[format];
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${data.key}_${data.range.from}_${data.range.to}.${f.ext}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(file);
});
