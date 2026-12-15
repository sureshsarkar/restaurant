import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as v from '../validators/employee.validators.js';
import * as c from '../controllers/employee.controller.js';

const r = Router();
r.use(authenticate);

// Self service: any signed-in staff member, about themselves only
r.post('/me/check-in', c.checkIn);
r.post('/me/check-out', c.checkOut);
r.get('/me/attendance', validate(v.monthQuery), c.myAttendance);
r.get('/me/shifts', validate(v.myRangeQuery), c.myShifts);
r.get('/me/leaves', c.myLeaves);
r.post('/me/leaves', validate(v.leaveRequestSchema), c.requestLeave);

// Management
const manage = authorize(P.EMPLOYEES_MANAGE);
r.get('/', manage, validate(v.listSchema), c.list);
r.get('/payroll', manage, validate(v.payrollQuery), c.payroll);
r.post('/payroll/pay', manage, validate(v.payrollPaySchema), c.paySalary);
r.get('/performance', manage, validate(v.rangeQuery), c.performance);
r.get('/attendance', manage, validate(v.attendanceQuery), c.attendance);
r.post('/attendance', manage, validate(v.markSchema), c.mark);
r.get('/shifts', manage, validate(v.rangeQuery), c.shifts);
r.post('/shifts', manage, validate(v.shiftSchema), c.createShift);
r.delete('/shifts/:id', manage, validate(v.idOnly), c.deleteShift);
r.get('/leaves', manage, validate(v.leaveListQuery), c.leaves);
r.post('/leaves/decide', manage, validate(v.leaveDecisionSchema), c.decideLeave);
r.get('/:userId', manage, validate(v.userOnly), c.detail);
r.patch('/:userId', manage, validate(v.profileSchema), c.profile);
r.put('/:userId/tables', manage, validate(v.tablesSchema), c.tables);
export default r;
