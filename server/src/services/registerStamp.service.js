import { CashRegister, Settings } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';

/** The signed-in user's open till at a branch, if any. Payments and refunds taken meanwhile are stamped with it. */
export const openRegisterFor = (user, branchId) => CashRegister.findOne({ cashier: user._id, branch: branchId, status: 'open' });

/** Cash can only be taken when the restaurant asks for tills to be used and the user has none open. */
export async function assertCanTakeCash(user, branchId, method) {
  if (method !== 'cash') return;
  const settings = await Settings.findOne({ restaurant: user.restaurant }).select('pos').lean();
  if (settings?.pos?.requireRegister && !(await openRegisterFor(user, branchId))) {
    throw Object.assign(ApiError.conflict('Open your cash register before taking cash'), { code: 'REGISTER_CLOSED' });
  }
}
