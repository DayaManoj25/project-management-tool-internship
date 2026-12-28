import { z } from 'zod';

// Validation pieces shared by several modules (users, workspaces, projects...).
// One definition = every endpoint checks ids and pages the same way.

// Largest value of a Postgres INTEGER (INT4) column, which our ids are.
// Bigger numbers would pass .int() but make Postgres throw "out of range" -> 500.
export const MAX_DB_INT = 2_147_483_647;

// An id from the URL or the body. URL values always arrive as TEXT ("5"),
// so z.coerce turns them into numbers first.
export const dbId = z.coerce.number().int().positive().max(MAX_DB_INT);

// /things/:id
export const idParamsSchema = z.object({ id: dbId });

// ?page=2&pageSize=20, spread into a list endpoint's query schema.
export const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  // Upper limit, so nobody can ask for a million rows in one request
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

// skip/take for Prisma from a page number
export const pageToSkipTake = (page: number, pageSize: number) => ({ skip: (page - 1) * pageSize, take: pageSize });
