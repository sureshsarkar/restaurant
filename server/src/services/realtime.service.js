import { emitTo, rooms } from '../sockets/index.js';

/** Fan-out helpers. Safe no-ops when sockets are not running (tests, scripts). */
export const emitBranch = (branchId, event, payload) => emitTo(rooms.branch(branchId), event, payload);
