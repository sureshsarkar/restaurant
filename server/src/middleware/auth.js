import { ROLE_RANK } from '@rms/shared';
import { User } from '../models/index.js';
import { verifyAccessToken } from '../services/token.service.js';
import { getPermissions } from '../services/permission.service.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const authenticate = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw ApiError.unauthorized();
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw ApiError.unauthorized('Invalid or expired token');
  }
  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) throw ApiError.unauthorized('Account unavailable');
  if (user.passwordChangedAt && payload.iat * 1000 < user.passwordChangedAt.getTime() - 1000) {
    throw ApiError.unauthorized('Password changed - please sign in again');
  }
  user.permissions = await getPermissions(user);
  req.user = user;
  next();
});

/** Requires ALL listed permissions. */
export const authorize = (...needed) => (req, _res, next) => {
  const have = req.user?.permissions || [];
  if (!needed.every((p) => have.includes(p))) return next(ApiError.forbidden());
  next();
};

export const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user?.role) ? next() : next(ApiError.forbidden());

export const outranks = (actorRole, targetRole) => ROLE_RANK[actorRole] > ROLE_RANK[targetRole];

/** CSRF defence for cookie-authenticated endpoints: a custom header forces a CORS preflight. */
export const requireCsrfHeader = (req, _res, next) =>
  req.get('x-requested-with') === 'XMLHttpRequest' ? next() : next(ApiError.forbidden('Missing CSRF header'));

/** Requires AT LEAST ONE of the listed permissions. */
export const authorizeAny = (...options) => (req, _res, next) => {
  const have = req.user?.permissions || [];
  if (!options.some((p) => have.includes(p))) return next(ApiError.forbidden());
  next();
};
