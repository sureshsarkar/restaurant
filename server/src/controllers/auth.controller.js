import * as auth from '../services/auth.service.js';
import { REFRESH_COOKIE, setRefreshCookie, clearRefreshCookie } from '../services/token.service.js';
import { audit } from '../services/audit.service.js';
import { env } from '../config/env.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const meta = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });
const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

export const login = asyncHandler(async (req, res) => {
  const { refreshToken, ...payload } = await auth.login(req.body, meta(req));
  setRefreshCookie(res, refreshToken);
  audit(req, 'auth.login', { actor: { _id: payload.user.id, role: payload.user.role, restaurant: payload.user.restaurant }, entity: 'User', entityId: payload.user.id });
  send(res, payload);
});

export const refresh = asyncHandler(async (req, res) => {
  try {
    const { refreshToken, ...payload } = await auth.refresh(req.cookies[REFRESH_COOKIE], meta(req));
    setRefreshCookie(res, refreshToken);
    send(res, payload);
  } catch (err) {
    clearRefreshCookie(res);
    throw err;
  }
});

export const logout = asyncHandler(async (req, res) => {
  await auth.logout(req.cookies[REFRESH_COOKIE]);
  clearRefreshCookie(res);
  send(res, { message: 'Logged out' });
});

export const me = asyncHandler(async (req, res) => {
  send(res, { user: req.user.toSafeJSON(), permissions: req.user.permissions });
});

export const changePassword = asyncHandler(async (req, res) => {
  await auth.changePassword(req.user._id, req.body);
  clearRefreshCookie(res);
  audit(req, 'auth.password_change', { entity: 'User', entityId: req.user._id });
  send(res, { message: 'Password changed. Please sign in again.' });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  await auth.forgotPassword(req.body.email, { clientUrl: env.clientUrls[0] });
  send(res, { message: 'If that account exists, a reset link has been sent.' });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const user = await auth.resetPassword(req.body.token, req.body.password);
  audit(req, 'auth.password_reset', { actor: user, entity: 'User', entityId: user._id });
  send(res, { message: 'Password updated. You can now sign in.' });
});

export const sessions = asyncHandler(async (req, res) => {
  const list = await auth.listSessions(req.user._id);
  send(res, list);
});

export const revokeSession = asyncHandler(async (req, res) => {
  await auth.revokeSession(req.user._id, req.params.id);
  send(res, { message: 'Session revoked' });
});
