import { prisma } from '../src/db/prisma';
import { hashPassword } from '../src/modules/auth/password';
import type { Role } from '../src/generated/prisma/client';

// Empty every table so each test starts from a clean, known state.
// (Tests must not depend on each other or on leftovers from earlier tests.)
export async function resetDatabase() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE refresh_tokens, comments, task_labels, labels, tasks,
                   project_members, projects, workspaces, users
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
