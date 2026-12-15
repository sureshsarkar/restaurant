import { Router } from 'express';
import * as c from '../controllers/auth.controller.js';
import { authenticate, requireCsrfHeader } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { authLimiter } from '../middleware/security.js';
import { loginSchema, forgotSchema, resetSchema, changePasswordSchema, sessionIdSchema } from '../validators/auth.validators.js';

const r = Router();
r.post('/login', authLimiter, validate(loginSchema), c.login);
r.post('/refresh', requireCsrfHeader, c.refresh);
r.post('/logout', requireCsrfHeader, c.logout);
r.post('/forgot-password', authLimiter, validate(forgotSchema), c.forgotPassword);
r.post('/reset-password', authLimiter, validate(resetSchema), c.resetPassword);
r.get('/me', authenticate, c.me);
r.post('/change-password', authenticate, validate(changePasswordSchema), c.changePassword);
r.get('/sessions', authenticate, c.sessions);
r.delete('/sessions/:id', authenticate, validate(sessionIdSchema), c.revokeSession);
export default r;
