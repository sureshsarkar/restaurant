import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as c from '../controllers/restaurant.controller.js';
import { createBranchSchema, updateBranchSchema } from '../validators/restaurant.validators.js';

const r = Router();
r.use(authenticate);
r.get('/', c.listBranches);
r.post('/', authorize(P.BRANCHES_MANAGE), validate(createBranchSchema), c.createBranch);
r.patch('/:id', authorize(P.BRANCHES_MANAGE), validate(updateBranchSchema), c.updateBranch);
export default r;
