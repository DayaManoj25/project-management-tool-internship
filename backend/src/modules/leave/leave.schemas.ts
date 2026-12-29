import { z } from 'zod';
import { LeaveStatus } from '../../generated/prisma/client';
import { dbId, paginationFields } from '../../lib/schemas';

const calendarDate = z.iso.date(); // "2027-03-05"
const note = z
  .string()
  .trim()
  .max(500)
  .transform((v) => v || null);

// POST /leave-requests   body: { leaveTypeId, startDate, endDate, reason? }
export const applyLeaveSchema = z
  .object({
    leaveTypeId: dbId,
    startDate: calendarDate,
    endDate: calendarDate,
    reason: note.optional(),
  })
  // ISO dates compare correctly as text: "2027-03-05" < "2027-03-12"
  .refine((b) => b.endDate >= b.startDate, { message: 'endDate must be on or after startDate', path: ['endDate'] });

// GET /leave-requests?view=mine|team&status=PENDING&page=1
//   mine = my own requests; team = requests I can decide on (my direct reports; admins: everyone else)
export const listLeaveQuerySchema = z.object({
  view: z.enum(['mine', 'team']).default('mine'),
  status: z.enum(LeaveStatus).optional(),
  ...paginationFields,
});

// POST /leave-requests/:id/approve|reject   body: { note? }
export const decisionSchema = z.object({ note: note.optional() });

// GET /leave-balances?userId=7&year=2027   (default: me, this year)
export const balancesQuerySchema = z.object({
  userId: dbId.optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});

export type ApplyLeaveInput = z.infer<typeof applyLeaveSchema>;
export type ListLeaveQuery = z.infer<typeof listLeaveQuerySchema>;
