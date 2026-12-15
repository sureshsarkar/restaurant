import { loadSession } from '../services/tableSession.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';

/** Authenticates a guest by the signed table-session token (header X-Table-Session). */
export const tableSessionAuth = asyncHandler(async (req, _res, next) => {
  const token = req.get('x-table-session');
  if (!token) throw ApiError.unauthorized('Missing table session');
  const { session, table } = await loadSession(token);
  req.tableSession = session;
  req.table = table;
  next();
});
