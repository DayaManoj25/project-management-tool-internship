import { z } from 'zod';
import { ProjectRole, ProjectStatus } from '../../generated/prisma/client';
import { dbId, paginationFields } from '../../lib/schemas';

const name = z.string().trim().min(1).max(100);
// An empty description is stored as null ("no description"), not as ""
const description = z
  .string()
  .trim()
  .max(2000)
  .transform((v) => v || null);

// GET /projects?workspaceId=1&status=ACTIVE&search=web&page=1&pageSize=20
export const listProjectsQuerySchema = z.object({
  workspaceId: dbId.optional(),
  status: z.enum(ProjectStatus).optional(),
  search: z.string().trim().min(1).max(100).optional(),
  ...paginationFields,
});

// POST /projects   body: { "workspaceId": 1, "name": "...", "description": "..." }
export const createProjectSchema = z.object({
  workspaceId: dbId,
  name,
  description: description.optional(),
});

// PATCH /projects/:id   any subset of the fields; "status": "ARCHIVED" archives it.
// description: null clears it.
export const updateProjectSchema = z
  .object({
    name: name.optional(),
    description: description.nullable().optional(),
    status: z.enum(ProjectStatus).optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: 'Send at least one of: name, description, status',
  });

// /projects/:id/members/:userId
export const memberParamsSchema = z.object({ id: dbId, userId: dbId });

// POST /projects/:id/members   body: { "userId": 7, "projectRole": "MEMBER" }
export const addMemberSchema = z.object({
  userId: dbId,
  projectRole: z.enum(ProjectRole).default('MEMBER'),
});

// PATCH /projects/:id/members/:userId   body: { "projectRole": "OWNER" }
export const updateMemberSchema = z.object({
  projectRole: z.enum(ProjectRole),
});

export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
