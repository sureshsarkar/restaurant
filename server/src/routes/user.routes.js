import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import * as c from '../controllers/user.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { listUsersSchema, createUserSchema, updateUserSchema, adminResetPasswordSchema, updateRoleSchema } from '../validators/user.validators.js';
import { idParam } from '../validators/common.js';

const r = Router();
r.use(authenticate);

// Roles & audit must be declared before '/:id'
r.get('/roles', authorize(P.USERS_READ), c.listRoles);
r.put('/roles/:key', authorize(P.ROLES_MANAGE), validate(updateRoleSchema), c.updateRole);
r.delete('/roles/:key', authorize(P.ROLES_MANAGE), c.resetRole);
r.get('/audit-logs', authorize(P.AUDIT_READ), c.auditLogs);

r.get('/', authorize(P.USERS_READ), validate(listUsersSchema), c.list);
r.post('/', authorize(P.USERS_MANAGE), validate(createUserSchema), c.create);
r.get('/:id', authorize(P.USERS_READ), validate({ params: idParam }), c.get);
r.patch('/:id', authorize(P.USERS_MANAGE), validate(updateUserSchema), c.update);
r.post('/:id/reset-password', authorize(P.USERS_MANAGE), validate(adminResetPasswordSchema), c.resetPassword);
export default r;
