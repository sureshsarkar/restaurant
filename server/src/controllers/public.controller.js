import { Category, MenuItem, MenuVariant } from '../models/index.js';
import * as requests from '../services/serviceRequest.service.js';
import * as sessions from '../services/tableSession.service.js';
import * as orders from '../services/order.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

export const join = asyncHandler(async (req, res) => {
  const { session, table, token } = await sessions.joinByQrToken(req.body.token);
  send(res, { sessionToken: token, ...sessions.publicContext(table, session) });
});

export const context = asyncHandler(async (req, res) => send(res, sessions.publicContext(req.table, req.tableSession)));

/** Everything the guest menu needs in one call. Internal fields (station, tax category, ids of other tenants) are not exposed. */
export const menu = asyncHandler(async (req, res) => {
  const { table } = req;
  const [settings, categories, items] = await Promise.all([
    orders.loadSettings(table.restaurant._id),
    Category.find({ branch: table.branch._id, isActive: true }).sort({ sortOrder: 1, name: 1 }).select('name nameHi parent image').lean(),
    MenuItem.find({ branch: table.branch._id, isActive: true }).sort({ name: 1 }).lean(),
  ]);
  const variants = await MenuVariant.find({ menuItem: { $in: items.map((i) => i._id) } }).sort({ sortOrder: 1 }).lean();
  const vOf = (id, kind) => variants.filter((v) => String(v.menuItem) === String(id) && v.kind === kind).map((v) => ({ _id: v._id, name: v.name, nameHi: v.nameHi, priceDelta: v.priceDelta, isDefault: v.isDefault, isAvailable: v.isAvailable }));
  send(res, {
    currency: settings.currency,
    tipOptionsPercent: settings.payment?.tipOptionsPercent ?? [0, 5, 10],
    paymentOptions: orders.paymentOptions(settings),
    categories,
    items: items.map((i) => ({
      _id: i._id, category: i.category, name: i.name, nameHi: i.nameHi, description: i.description, images: i.images?.map((m) => ({ url: m.url })),
      basePrice: i.basePrice, isVeg: i.isVeg, isBestseller: i.isBestseller, isRecommended: i.isRecommended, ingredients: i.ingredients, allergens: i.allergens,
      prepTimeMin: i.prepTimeMin, rating: i.rating, isAvailable: i.isAvailable, offer: i.offer,
      sizes: vOf(i._id, 'size'),
      addOns: vOf(i._id, 'addon'),
    })),
  });
});

export const quote = asyncHandler(async (req, res) => send(res, await orders.quote(req.table, req.body)));

export const placeOrder = asyncHandler(async (req, res) => {
  const { order, replay } = await orders.placeOrder({ table: req.table, session: req.tableSession }, req.body, req.get('idempotency-key'));
  res.status(replay ? 200 : 201).json({ success: true, data: await orders.publicOrderView(order), replay });
});

export const listOrders = asyncHandler(async (req, res) => send(res, await orders.publicOrderView(await orders.sessionOrders(req.tableSession))));

export const getOrder = asyncHandler(async (req, res) => {
  const list = await orders.sessionOrders(req.tableSession);
  const o = list.find((x) => String(x._id) === req.params.id);
  if (!o) throw ApiError.notFound('Order not found');
  send(res, await orders.publicOrderView(o));
});

export const cancelOrder = asyncHandler(async (req, res) => {
  const o = await orders.guestCancel({ session: req.tableSession }, req.params.id, req.body.reason);
  send(res, await orders.publicOrderView(o));
});

export const serviceRequest = asyncHandler(async (req, res) => {
  await requests.createRequest({ table: req.table, session: req.tableSession, kind: req.body.type, source: 'guest' });
  send(res, { message: 'Staff have been notified' }, 201);
});
