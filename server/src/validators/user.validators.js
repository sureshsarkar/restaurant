import { z } from 'zod';
import { STAFF_ROLES } from '@rms/shared';
import { email, password, phone, objectId, pageQuery } from './common.js';

const staffRole = z.enum(STAFF_ROLES);

export const listUsersSchema = {
  query: z.object({
    ...pageQuery,
    search: z.string().trim().max(100).optional(),
    role: z.string().optional(),
    active: z.enum(['true', 'false']).optional(),
    branch: objectId.optional(),
  }),
};

export const createUserSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(100),
    email,
    phone: phone.optional(),
    role: staffRole,
    branches: z.array(objectId).default([]),
    password: password.optional(), // generated if omitted
    restaurant: objectId.optional(), // only honoured for super_admin
  }),
};

export const updateUserSchema = {
  params: z.object({ id: objectId }),
  body: z
    .object({
      name: z.string().trim().min(2).max(100),
      phone: phone.nullable(),
      role: staffRole,
      branches: z.array(objectId),
      isActive: z.boolean(),
      language: z.enum(['en', 'hi']),
    })
    .partial(),
};

export const adminResetPasswordSchema = {
  params: z.object({ id: objectId }),
  body: z.object({ password: password.optional() }),
};

export const updateRoleSchema = {
  params: z.object({ key: z.string().min(2).max(30) }),
  body: z.object({ permissions: z.array(z.string()).max(100) }),
};
