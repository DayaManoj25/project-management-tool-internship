import { z } from 'zod';
import { dbId } from '../../lib/schemas';

const name = z.string().trim().min(1).max(100);
const designation = z.string().trim().min(1).max(100); // job title, e.g. "Backend Engineer"

// POST /teams   body: { "name": "Platform", "leadId": 7, "leadDesignation": "Team Lead" }
// The lead joins the team automatically (a lead is always a member).
export const createTeamSchema = z.object({
  name,
  leadId: dbId,
  leadDesignation: designation.default('Team Lead'),
});

// PATCH /teams/:id   rename and/or pick a new lead (who must already be in the team)
export const updateTeamSchema = z
  .object({ name: name.optional(), leadId: dbId.optional() })
  .refine((b) => b.name !== undefined || b.leadId !== undefined, { message: 'Send name and/or leadId' });

// POST /teams/:id/members   reportsToUserId: the person's manager (any team), null = nobody
export const addTeamMemberSchema = z.object({
  userId: dbId,
  designation,
  reportsToUserId: dbId.nullable().default(null),
});

// PATCH /teams/:id/members/:userId   null for reportsToUserId = reports to nobody
export const updateTeamMemberSchema = z
  .object({ designation: designation.optional(), reportsToUserId: dbId.nullable().optional() })
  .refine((b) => b.designation !== undefined || b.reportsToUserId !== undefined, {
    message: 'Send designation and/or reportsToUserId',
  });

export const teamMemberParamsSchema = z.object({ id: dbId, userId: dbId });

export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;
export type AddTeamMemberInput = z.infer<typeof addTeamMemberSchema>;
export type UpdateTeamMemberInput = z.infer<typeof updateTeamMemberSchema>;
