import { z } from 'zod';
import { Role } from '../../generated/prisma/client';

// URL values always arrive as TEXT ("5"), so z.coerce turns them into numbers.

// Largest value of a Postgres INTEGER (INT4) column, which our ids are.
// Bigger numbers would pass .int() but make Postgres throw "out of range" -> 500.
export const MAX_DB_INT = 2_147_483_647;

// /users/:id
export const userIdParamsSchema = z.object({
  id: z.coerce.number().int().positive().max(MAX_DB_INT),
});

// GET /users?search=maya&role=MANAGER&page=1&pageSize=20
export const listUsersQuerySchema = z.object({
  search: z.string().trim().min(1).max(100).optional(),
  role: z.enum(Role).optional(),
  page: z.coerce.number().int().min(1).default(1),
  // Upper limit, so nobody can ask for a million rows in one request
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// PATCH /users/:id/role   body: { "role": "MANAGER" }
export const updateRoleSchema = z.object({
  role: z.enum(Role),
});

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
