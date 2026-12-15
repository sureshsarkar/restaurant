import bcrypt from 'bcrypt';
import { User, Session } from '../models/index.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { signAccessToken, issueRefreshToken, rotateRefreshToken, revokeAllForUser } from './token.service.js';
import { getPermissions } from './permission.service.js';
import { sendMail } from './mail.service.js';

const BCRYPT_COST = env.isTest ? 4 : 12;
// Used to equalise timing when the e-mail does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_COST);

export const hashPassword = (pw) => bcrypt.hash(pw, BCRYPT_COST);

async function buildAuthPayload(user) {
  return { accessToken: signAccessToken(user), user: user.toSafeJSON(), permissions: await getPermissions(user) };
}

export async function login({ email, password }, meta) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const invalid = ApiError.unauthorized('Invalid email or password');

  if (!user) {
    await bcrypt.compare(password, DUMMY_HASH);
    throw invalid;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new ApiError(423, 'Account temporarily locked due to repeated failed logins. Try again later.', 'LOCKED');
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    user.failedLogins += 1;
    if (user.failedLogins >= env.MAX_FAILED_LOGINS) {
      user.lockedUntil = new Date(Date.now() + env.LOCKOUT_MINUTES * 60_000);
      user.failedLogins = 0;
    }
    await user.save();
    throw invalid;
  }
  if (!user.isActive) throw ApiError.forbidden('This account has been deactivated');

  user.failedLogins = 0;
  user.lockedUntil = undefined;
  user.lastLoginAt = new Date();
  await user.save();

  const refresh = await issueRefreshToken(user, meta);
  return { ...(await buildAuthPayload(user)), refreshToken: refresh.raw };
}

export async function refresh(rawToken, meta) {
  const { session, issueNext } = await rotateRefreshToken(rawToken, meta);
  const user = await User.findById(session.user);
  if (!user || !user.isActive) throw ApiError.unauthorized('Account unavailable');
  const next = await issueNext(user);
  return { ...(await buildAuthPayload(user)), refreshToken: next.raw };
}

export async function logout(rawToken) {
  if (!rawToken) return;
  await Session.updateOne({ tokenHash: sha256(rawToken), revokedAt: { $exists: false } }, { revokedAt: new Date() });
}

export const listSessions = (userId) =>
  Session.find({ user: userId, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } })
    .sort({ lastUsedAt: -1 })
    .select('userAgent ip createdAt lastUsedAt family')
    .lean();

export async function revokeSession(userId, sessionId) {
  const s = await Session.findOne({ _id: sessionId, user: userId });
  if (!s) throw ApiError.notFound('Session not found');
  await Session.updateMany({ family: s.family, revokedAt: { $exists: false } }, { revokedAt: new Date() });
}

export async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw ApiError.badRequest('Current password is incorrect');
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
  user.mustChangePassword = false;
  await user.save();
  await revokeAllForUser(user._id);
}

export async function forgotPassword(email, { clientUrl }) {
  const user = await User.findOne({ email, isActive: true });
  if (!user) return; // never reveal whether the account exists
  const token = randomToken(32);
  user.resetTokenHash = sha256(token);
  user.resetTokenExpires = new Date(Date.now() + 60 * 60_000);
  await user.save();
  const link = `${clientUrl.replace(/\/$/, '')}/reset-password/${token}`;
  await sendMail({
    to: user.email,
    subject: 'Reset your password',
    text: `Hi ${user.name},\n\nUse this link to reset your password (valid for 1 hour):\n${link}\n\nIf you did not request this, ignore this email.`,
    html: `<p>Hi ${user.name},</p><p><a href="${link}">Reset your password</a> (valid for 1 hour).</p><p>If you did not request this, ignore this email.</p>`,
  });
}

export async function resetPassword(token, newPassword) {
  const user = await User.findOne({ resetTokenHash: sha256(token), resetTokenExpires: { $gt: new Date() } }).select('+resetTokenHash +resetTokenExpires');
  if (!user) throw ApiError.badRequest('Reset link is invalid or has expired');
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
  user.resetTokenHash = undefined;
  user.resetTokenExpires = undefined;
  user.failedLogins = 0;
  user.lockedUntil = undefined;
  user.mustChangePassword = false;
  await user.save();
  await revokeAllForUser(user._id);
  return user;
}
