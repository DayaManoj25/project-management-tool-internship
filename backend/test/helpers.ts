import { prisma } from '../src/db/prisma';
import { hashPassword } from '../src/modules/auth/password';
import { signAccessToken } from '../src/modules/auth/tokens';
import type { ProjectRole, Role } from '../src/generated/prisma/client';

// Empty every table so each test starts from a clean, known state.
// (Tests must not depend on each other or on leftovers from earlier tests.)
export async function resetDatabase() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE attachments, notifications, activity_logs, refresh_tokens, comments, task_labels, labels, tasks,
                   project_members, projects, workspaces, team_members, teams,
                   leave_balances, leave_requests, leave_types, users
    RESTART IDENTITY CASCADE
  `);
}

export const TEST_PASSWORD = 'CorrectHorse123';

export async function createUser(overrides: { email?: string; name?: string; role?: Role } = {}) {
  return prisma.user.create({
    data: {
      name: overrides.name ?? 'Test User',
      email: overrides.email ?? 'test@teamflow.example',
      role: overrides.role ?? 'MEMBER',
      passwordHash: await hashPassword(TEST_PASSWORD),
    },
  });
}

// Pull the refresh_token value out of a response's Set-Cookie header
export function getRefreshCookie(setCookie: string | string[] | undefined): string | undefined {
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const match = cookies.find((c) => c.startsWith('refresh_token='));
  return match?.split(';')[0]?.split('=')[1] || undefined;
}

// A ready-to-use "Authorization: Bearer ..." value for a user, without going
// through /auth/login (faster, and keeps permission tests focused).
export function authHeader(user: { id: number; role: Role }): string {
  return `Bearer ${signAccessToken({ sub: user.id, role: user.role })}`;
}

// One workspace + one project, with the given users as project members.
export async function createProject(members: { userId: number; projectRole: ProjectRole }[]) {
  const owner = members[0]?.userId ?? (await createUser({ email: 'workspace-owner@teamflow.example' })).id;
  const workspace = await prisma.workspace.create({ data: { name: 'Test Workspace', ownerId: owner } });
  return prisma.project.create({
    data: { name: 'Test Project', workspaceId: workspace.id, members: { create: members } },
  });
}
