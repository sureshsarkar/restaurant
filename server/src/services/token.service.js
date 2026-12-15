import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { Session } from '../models/index.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { ApiError } from '../utils/ApiError.js';

export const REFRESH_COOKIE = 'rms_rt';

export function signAccessToken(user) {
  return jwt.sign({ role: user.role, rid: user.restaurant ? String(user.restaurant) : undefined }, env.JWT_ACCESS_SECRET, {
    subject: String(user._id),
    expiresIn: env.ACCESS_TOKEN_TTL,
    audience: 'staff',
  });
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET, { audience: 'staff' });
}

const refreshExpiry = () => new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 86400_000);

export async function issueRefreshToken(user, { ip, userAgent, family } = {}) {
  const raw = randomToken(48);
  const session = await Session.create({
    user: user._id,
    family: family || randomToken(12),
    tokenHash: sha256(raw),
    ip,
    userAgent,
    expiresAt: refreshExpiry(),
    lastUsedAt: new Date(),
  });
  return { raw, session };
}

/**
 * Rotates a refresh token. Presenting an already-rotated token means it was stolen/replayed:
 * the entire family is revoked.
 */
export async function rotateRefreshToken(raw, meta) {
  if (!raw) throw ApiError.unauthorized('Missing refresh token');
  const session = await Session.findOne({ tokenHash: sha256(raw) });
  if (!session) throw ApiError.unauthorized('Invalid refresh token');
  if (session.revokedAt) {
    await Session.updateMany({ family: session.family, revokedAt: { $exists: false } }, { revokedAt: new Date() });
    throw ApiError.unauthorized('Refresh token reuse detected - please sign in again');
  }
  if (session.expiresAt < new Date()) throw ApiError.unauthorized('Session expired');
  return { session, issueNext: async (user) => {
    const next = await issueRefreshToken(user, { ...meta, family: session.family });
    session.revokedAt = new Date();
    session.replacedBy = next.session.id;
    await session.save();
    return next;
  } };
}

export const revokeFamily = (family) => Session.updateMany({ family, revokedAt: { $exists: false } }, { revokedAt: new Date() });
export const revokeAllForUser = (userId) => Session.updateMany({ user: userId, revokedAt: { $exists: false } }, { revokedAt: new Date() });

export function setRefreshCookie(res, raw) {
  res.cookie(REFRESH_COOKIE, raw, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.COOKIE_SAMESITE,
    path: '/api/auth',
    maxAge: env.REFRESH_TOKEN_DAYS * 86400_000,
  });
}

export function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: env.cookieSecure, sameSite: env.COOKIE_SAMESITE, path: '/api/auth' });
}
