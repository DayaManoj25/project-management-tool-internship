import type { Prisma } from '../../generated/prisma/client';

// What we send back for a project member's user: enough to show a name and
// an avatar. (Never the whole user row: that has the password hash.)
export const memberUserFields = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
} satisfies Prisma.UserSelect;

export const projectMemberFields = {
  userId: true,
  projectRole: true,
  joinedAt: true,
  user: { select: memberUserFields },
} satisfies Prisma.ProjectMemberSelect;

// The full project, as returned by GET /projects/:id, create and update
export const projectDetailFields = {
  id: true,
  name: true,
  description: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  workspace: { select: { id: true, name: true } },
  // Owners first (Postgres sorts enum values in the order they were declared:
  // OWNER, MEMBER), then by who joined first
  members: { select: projectMemberFields, orderBy: [{ projectRole: 'asc' }, { joinedAt: 'asc' }, { userId: 'asc' }] },
  _count: { select: { tasks: true } },
} satisfies Prisma.ProjectSelect;
