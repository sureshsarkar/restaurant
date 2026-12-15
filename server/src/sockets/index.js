import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { User, Branch } from '../models/index.js';
import { verifyAccessToken } from '../services/token.service.js';
import { loadSession } from '../services/tableSession.service.js';
import { ROLES } from '@rms/shared';

let io;
export const getIo = () => io;

/** Emit helper used by services; no-ops when sockets are not initialised (tests, scripts). */
export const emitTo = (room, event, payload) => io?.to(room).emit(event, payload);
export const rooms = {
  restaurant: (id) => `restaurant:${id}`,
  branch: (id) => `branch:${id}`,
  kitchen: (branchId, station) => `kitchen:${branchId}:${station}`,
  user: (id) => `user:${id}`,
  session: (id) => `session:${id}`,
};

export function initSockets(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: env.clientUrls, credentials: true },
    pingInterval: 20_000,
    pingTimeout: 20_000,
  });

  // Staff authenticate with the access token. (Customer table-session tokens are added in Phase 3.)
  io.use(async (socket, next) => {
    try {
      const guestToken = socket.handshake.auth?.tableToken;
      if (guestToken) {
        const { session, table } = await loadSession(guestToken);
        socket.data.guest = { sessionId: String(session._id), branchId: String(table.branch._id) };
        return next();
      }
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('unauthorized'));
      const payload = verifyAccessToken(token);
      const user = await User.findById(payload.sub).lean();
      if (!user || !user.isActive) return next(new Error('unauthorized'));
      socket.data.user = user;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    if (socket.data.guest) {
      // Guests only ever see their own dining session's events.
      socket.join(rooms.session(socket.data.guest.sessionId));
      socket.emit('connected', { guest: true });
      return;
    }
    const u = socket.data.user;
    socket.join(rooms.user(u._id));
    if (u.restaurant) socket.join(rooms.restaurant(u.restaurant));
    // Branch rooms: only branches the user is assigned to (owners join on demand in Phase 2).
    for (const b of u.branches || []) socket.join(rooms.branch(b));
    if (u.role === ROLES.OWNER) {
      const all = await Branch.find({ restaurant: u.restaurant }).select('_id').lean();
      for (const b of all) socket.join(rooms.branch(b._id));
    }
    if (u.role === ROLES.KITCHEN) for (const b of u.branches || []) socket.join(rooms.kitchen(b, 'all'));
    socket.emit('connected', { userId: String(u._id), role: u.role });
    logger.debug({ user: String(u._id) }, 'socket connected');
  });
  return io;
}
