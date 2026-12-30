import { z } from 'zod';
import { Role } from '../../generated/prisma/client';
import { idParamsSchema, paginationFields } from '../../lib/schemas';

// /users/:id
export const userIdParamsSchema = idParamsSchema;

// GET /users?search=maya&role=MANAGER&page=1&pageSize=20
export const listUsersQuerySchema = z.object({
  search: z.string().trim().min(1).max(100).optional(),
  role: z.enum(Role).optional(),
  team: z.enum(['none']).optional(), // none = only people who are in no team yet
  ...paginationFields,
});

// PATCH /users/:id/role   body: { "role": "MANAGER" }
export const updateRoleSchema = z.object({
  role: z.enum(Role),
});

// GET /users/:id/availability?from=2027-01-04&to=2027-01-31   (default: today .. +30 days)
export const availabilityQuerySchema = z
  .object({ from: z.iso.date().optional(), to: z.iso.date().optional() })
  .refine((q) => !q.from || !q.to || q.to >= q.from, { message: 'to must be on or after from', path: ['to'] });

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
