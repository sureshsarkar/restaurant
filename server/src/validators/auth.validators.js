import { z } from 'zod';
import { email, password, objectId } from './common.js';

export const loginSchema = { body: z.object({ email, password: z.string().min(1).max(128) }) };
export const forgotSchema = { body: z.object({ email }) };
export const resetSchema = { body: z.object({ token: z.string().min(20).max(200), password }) };
export const changePasswordSchema = { body: z.object({ currentPassword: z.string().min(1), newPassword: password }) };
export const sessionIdSchema = { params: z.object({ id: objectId }) };
