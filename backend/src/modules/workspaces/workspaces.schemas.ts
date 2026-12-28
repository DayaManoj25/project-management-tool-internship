import { z } from 'zod';

// POST /workspaces and PATCH /workspaces/:id   body: { "name": "Engineering" }
export const workspaceBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
});
