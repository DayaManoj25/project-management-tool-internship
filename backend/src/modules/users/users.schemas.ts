import { z } from 'zod';
import { Role } from '../../generated/prisma/client';
import { idParamsSchema, paginationFields } from '../../lib/schemas';

// /users/:id
export const userIdParamsSchema = idParamsSchema;

// GET /users?search=maya&role=MANAGER&page=1&pageSize=20
export const listUsersQuerySchema = z.object({
  search: z.string().trim().min(1).max(100).optional(),
  role: z.enum(Role).optional(),
  ...paginationFields,
});

// PATCH /users/:id/role   body: { "role": "MANAGER" }
export const updateRoleSchema = z.object({
  role: z.enum(Role),
});

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
