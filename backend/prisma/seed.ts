/**
 * Demo data for TeamFlow. ALL names and data are made up.
 *
 *   Default:   seeds only if the database is EMPTY (safe to run on every start)
 *   --reset:   wipes all data first, then seeds again (used by `make seed`)
 *
 * Demo logins (all use the password: Password123!)
 *   admin@teamflow.example     (ADMIN)
 *   maya@teamflow.example      (MANAGER, Engineering)
 *   omar@teamflow.example      (MANAGER, Marketing)
 *   leo@teamflow.example       (MEMBER)   ...and more members below
 */
import bcrypt from 'bcryptjs';
import { prisma } from '../src/db/prisma';
import { countWorkingDays } from '../src/modules/leave/working-days';
import { Prisma, Role, TaskPriority, TaskStatus } from '../src/generated/prisma/client';

const DEMO_PASSWORD = 'Password123!';
const RESET = process.argv.includes('--reset');

// ---------------------------------------------------------------------
// Deterministic "random": the same seed number always produces the same
// sequence, so every developer (and every demo) gets IDENTICAL data.
// (mulberry32: a tiny, well-known pseudo-random number generator)
// ---------------------------------------------------------------------
let seedState = 42;
function random(): number {
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = seedState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];

// Date helper: "today + n days" (negative = in the past -> overdue tasks)
function daysFromToday(n: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

const USERS = [
  { name: 'Ava Admin', email: 'admin@teamflow.example', role: Role.ADMIN },
  { name: 'Maya Fernandes', email: 'maya@teamflow.example', role: Role.MANAGER },
  { name: 'Omar Haddad', email: 'omar@teamflow.example', role: Role.MANAGER },
  { name: 'Leo Martins', email: 'leo@teamflow.example', role: Role.MEMBER },
  { name: 'Priya Nair', email: 'priya@teamflow.example', role: Role.MEMBER },
  { name: 'Sam Okafor', email: 'sam@teamflow.example', role: Role.MEMBER },
  { name: 'Hana Kimura', email: 'hana@teamflow.example', role: Role.MEMBER },
  { name: 'Diego Ruiz', email: 'diego@teamflow.example', role: Role.MEMBER },
  { name: 'Zara Ahmed', email: 'zara@teamflow.example', role: Role.MEMBER },
  { name: 'Noah Becker', email: 'noah@teamflow.example', role: Role.MEMBER },
  { name: 'Ines Costa', email: 'ines@teamflow.example', role: Role.MEMBER },
  { name: 'Ravi Menon', email: 'ravi@teamflow.example', role: Role.MEMBER },
] as const;

const TASK_TITLES = [
  'Design login page',
  'Set up CI pipeline',
  'Write API docs',
  'Fix navbar overflow on mobile',
  'Add password reset flow',
  'Create onboarding checklist',
  'Optimize image loading',
  'Review accessibility issues',
  'Add dark mode',
  'Write unit tests for auth',
  'Refactor settings page',
  'Prepare sprint demo',
  'Update dependencies',
  'Add search to task list',
  'Improve error messages',
  'Set up error monitoring',
  'Draft release notes',
  'Plan user interviews',
  'Create landing page copy',
  'Schedule social posts',
  'Design email template',
  'Analyse signup funnel',
  'Fix date picker timezone bug',
  'Add CSV export',
  'Clean up unused CSS',
] as const;

const COMMENTS = [
  'Started working on this today.',
  'Can you take a look when you have time?',
  'Blocked until the API is ready.',
  'Looks good to me!',
  'Moved this to review.',
  'Found an edge case, fixing it now.',
  "Let's discuss this in standup.",
] as const;

async function resetDatabase() {
  // TRUNCATE empties every table instantly; RESTART IDENTITY resets ids to 1;
  // CASCADE also clears rows that reference them. Raw SQL: Prisma has no
  // built-in "truncate everything" command.
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE attachments, notifications, activity_logs, refresh_tokens, comments, task_labels, labels, tasks,
                   project_members, projects, workspaces, team_members, teams,
                   leave_balances, leave_requests, leave_types, users
    RESTART IDENTITY CASCADE
  `);
  console.log('Database wiped.');
}

async function main() {
  if (RESET) {
    await resetDatabase();
  } else if ((await prisma.user.count()) > 0) {
    console.log('Database already has data, skipping seed. (Use --reset to re-seed.)');
    return;
  }

  // --- Users -----------------------------------------------------------
  // Each user gets their own hash (bcrypt adds a random "salt" every time,
  // so even identical passwords produce different hashes). Full explanation in Step 7.
  const users = [];
  for (const u of USERS) {
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    users.push(await prisma.user.create({ data: { ...u, passwordHash } }));
  }
  const [, maya, omar, ...members] = users;
  const engineeringTeam = members.slice(0, 6); // Leo, Priya, Sam, Hana, Diego, Zara
  const marketingTeam = members.slice(6); // Noah, Ines, Ravi

  // --- Workspaces + labels -------------------------------------------------
  const engineering = await prisma.workspace.create({
    data: {
      name: 'Engineering',
      ownerId: maya.id,
      labels: {
        // "Nested create": Prisma inserts the labels and links them in one call
        create: [
          { name: 'bug', color: '#d73a4a' },
          { name: 'feature', color: '#0e8a16' },
          { name: 'frontend', color: '#1d76db' },
          { name: 'backend', color: '#5319e7' },
        ],
      },
    },
    include: { labels: true },
  });
  const marketing = await prisma.workspace.create({
    data: {
      name: 'Marketing',
      ownerId: omar.id,
      labels: {
        create: [
          { name: 'content', color: '#fbca04' },
          { name: 'campaign', color: '#c5def5' },
          { name: 'urgent', color: '#b60205' },
        ],
      },
    },
    include: { labels: true },
  });

  // --- Projects with members and tasks ------------------------------------
  const projectSpecs = [
    {
      ws: engineering,
      name: 'Website Redesign',
      description: 'New marketing site and design system.',
      owner: maya,
      team: engineeringTeam.slice(0, 4),
      taskCount: 14,
      archived: false,
    },
    {
      ws: engineering,
      name: 'Mobile App',
      description: 'First version of the TeamFlow mobile app.',
      owner: maya,
      team: engineeringTeam.slice(2, 6),
      taskCount: 12,
      archived: false,
    },
    {
      ws: engineering,
      name: 'Legacy Cleanup',
      description: 'Old internal tools (archived).',
      owner: maya,
      team: engineeringTeam.slice(0, 2),
      taskCount: 4,
      archived: true,
    },
    {
      ws: marketing,
      name: 'Product Launch Campaign',
      description: 'Q1 launch: content, ads and emails.',
      owner: omar,
      team: marketingTeam,
      taskCount: 10,
      archived: false,
    },
  ];

  const statuses = [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW, TaskStatus.DONE];
  const priorities = [TaskPriority.LOW, TaskPriority.MEDIUM, TaskPriority.MEDIUM, TaskPriority.HIGH, TaskPriority.URGENT];
  let taskTotal = 0;

  for (const spec of projectSpecs) {
    const project = await prisma.project.create({
      data: {
        workspaceId: spec.ws.id,
        name: spec.name,
        description: spec.description,
        status: spec.archived ? 'ARCHIVED' : 'ACTIVE',
        members: {
          create: [
            { userId: spec.owner.id, projectRole: 'OWNER' },
            ...spec.team.map((m) => ({ userId: m.id, projectRole: 'MEMBER' as const })),
          ],
        },
      },
    });

    // History (Phase 3): the activity feed starts with how the project was set up.
    // Timestamps are spread over the past days so the demo feed looks real.
    const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000);
    const history: Prisma.ActivityLogCreateManyInput[] = [
      {
        actorId: spec.owner.id,
        action: 'project.created',
        entityType: 'project',
        entityId: project.id,
        projectId: project.id,
        metadata: { name: spec.name },
        createdAt: hoursAgo(240),
      },
      ...spec.team.map((m, i) => ({
        actorId: spec.owner.id,
        action: 'member.added',
        entityType: 'member',
        entityId: m.id,
        projectId: project.id,
        metadata: { user: { id: m.id, name: m.name }, role: 'MEMBER' },
        createdAt: hoursAgo(239 - i),
      })),
    ];

    // Positions per column: 1000, 2000, 3000... (gaps leave room to insert between)
    const nextPosition: Record<TaskStatus, number> = { TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0 };

    for (let i = 0; i < spec.taskCount; i++) {
      const status = spec.archived ? TaskStatus.DONE : pick(statuses);
      nextPosition[status] += 1000;
      // Due dates from 10 days ago to 20 days ahead; unfinished past dates = overdue
      const dueDate = random() < 0.8 ? daysFromToday(Math.floor(random() * 30) - 10) : null;

      const task = await prisma.task.create({
        data: {
          projectId: project.id,
          title: pick(TASK_TITLES),
          description: 'Demo task generated by the seed script.',
          status,
          priority: pick(priorities),
          position: nextPosition[status],
          assigneeId: random() < 0.85 ? pick(spec.team).id : null, // some unassigned
          reporterId: spec.owner.id,
          dueDate,
          labels: { create: [{ labelId: pick(spec.ws.labels).id }] },
        },
      });
      taskTotal++;
      history.push({
        actorId: spec.owner.id,
        action: 'task.created',
        entityType: 'task',
        entityId: task.id,
        projectId: project.id,
        taskId: task.id,
        metadata: { title: task.title, status: 'TODO' },
        createdAt: hoursAgo(200 - i * 6),
      });
      if (status !== TaskStatus.TODO) {
        const mover = task.assigneeId ?? spec.owner.id;
        history.push({
          actorId: mover,
          action: 'task.moved',
          entityType: 'task',
          entityId: task.id,
          projectId: project.id,
          taskId: task.id,
          metadata: { title: task.title, from: 'TODO', to: status },
          createdAt: hoursAgo(100 - i * 4),
        });
      }

      // Some tasks get 2 subtasks (self-relation via parentTaskId)
      if (i % 4 === 0) {
        for (const [n, title] of ['Research', 'Implement'].entries()) {
          await prisma.task.create({
            data: {
              projectId: project.id,
              parentTaskId: task.id,
              title: `${title}: ${task.title}`,
              status: n === 0 ? TaskStatus.DONE : TaskStatus.TODO,
              position: (n + 1) * 1000,
              assigneeId: task.assigneeId,
              reporterId: spec.owner.id,
            },
          });
          taskTotal++;
        }
      }

      // Some tasks get comments
      if (random() < 0.5) {
        await prisma.comment.create({
          data: { taskId: task.id, userId: pick([spec.owner, ...spec.team]).id, body: pick(COMMENTS) },
        });
      }
    }
    await prisma.activityLog.createMany({ data: history });
  }

  // --- Teams & reporting lines (Phase 2) -----------------------------------
  // member -> team lead -> manager -> head of operations (a tree, see org chart)
  const [ava] = users;
  const [leo, priya, sam, hana, diego, zara] = engineeringTeam;
  const [noah, ines, ravi] = marketingTeam;

  // A team with its lead, then the other members; `reportsTo` is a user id
  async function createTeam(
    name: string,
    lead: { id: number },
    leadDesignation: string,
    leadReportsTo: number | null,
    members: { user: { id: number }; designation: string; reportsTo: number }[],
  ) {
    const team = await prisma.team.create({
      data: {
        name,
        leadId: lead.id,
        members: { create: { userId: lead.id, designation: leadDesignation, reportsToUserId: leadReportsTo } },
      },
    });
    for (const m of members) {
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: m.user.id, designation: m.designation, reportsToUserId: m.reportsTo },
      });
    }
  }

  await createTeam('Leadership', ava, 'Head of Operations', null, [
    { user: maya, designation: 'Engineering Manager', reportsTo: ava.id },
    { user: omar, designation: 'Marketing Manager', reportsTo: ava.id },
  ]);
  await createTeam('Engineering', hana, 'Engineering Team Lead', maya.id, [
    { user: leo, designation: 'Frontend Engineer', reportsTo: hana.id },
    { user: priya, designation: 'Backend Engineer', reportsTo: hana.id },
    { user: sam, designation: 'Full-stack Engineer', reportsTo: hana.id },
    { user: diego, designation: 'QA Engineer', reportsTo: hana.id },
    { user: zara, designation: 'UX Designer', reportsTo: hana.id },
  ]);
  await createTeam('Marketing', noah, 'Marketing Team Lead', omar.id, [
    { user: ines, designation: 'Content Strategist', reportsTo: noah.id },
    { user: ravi, designation: 'Growth Marketer', reportsTo: noah.id },
  ]);

  // --- Leave (Phase 2) --------------------------------------------------------
  // Dates are relative to TODAY, so the demo always has someone on leave today,
  // someone off next week, a pending request to approve, and some history.
  const vacation = await prisma.leaveType.create({ data: { name: 'Vacation', yearlyAllowance: 20 } });
  const sick = await prisma.leaveType.create({ data: { name: 'Sick leave', yearlyAllowance: 10 } });
  const personal = await prisma.leaveType.create({ data: { name: 'Personal', yearlyAllowance: 3 } });

  const DAY = 24 * 60 * 60 * 1000;
  const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  // today, or next Monday if today is a weekend (leave is counted in working days)
  const firstWorkday = (d: Date) => {
    const day = d.getUTCDay();
    return new Date(d.getTime() + (day === 6 ? 2 : day === 0 ? 1 : 0) * DAY);
  };
  const today = firstWorkday(utcDay(new Date()));
  const nextMonday = new Date(today.getTime() + ((8 - today.getUTCDay()) % 7 || 7) * DAY);

  async function seedLeave(
    user: { id: number },
    type: { id: number },
    start: Date,
    workdays: number,
    status: 'PENDING' | 'APPROVED' | 'REJECTED',
    decidedBy: { id: number } | null,
    reason: string,
    decisionNote?: string,
  ) {
    let s0 = start;
    let end = start;
    for (let left = workdays - 1; left > 0;) {
      end = new Date(end.getTime() + DAY);
      if (end.getUTCDay() !== 0 && end.getUTCDay() !== 6) left--;
    }
    // Requests may not cross New Year (balances are per year): move a week later if needed
    if (end.getUTCFullYear() !== s0.getUTCFullYear()) {
      s0 = new Date(s0.getTime() + 7 * DAY);
      end = new Date(end.getTime() + 7 * DAY);
    }
    const days = countWorkingDays(s0, end);
    await prisma.leaveRequest.create({
      data: {
        userId: user.id,
        leaveTypeId: type.id,
        startDate: s0,
        endDate: end,
        days,
        reason,
        status,
        decidedById: decidedBy?.id ?? null,
        decidedAt: decidedBy ? new Date() : null,
        decisionNote: decisionNote ?? null,
      },
    });
    if (status === 'APPROVED') {
      const year = s0.getUTCFullYear();
      const total = (await prisma.leaveType.findUniqueOrThrow({ where: { id: type.id } })).yearlyAllowance;
      await prisma.leaveBalance.upsert({
        where: { userId_leaveTypeId_year: { userId: user.id, leaveTypeId: type.id, year } },
        create: { userId: user.id, leaveTypeId: type.id, year, total, used: days },
        update: { used: { increment: days } },
      });
    }
  }

  await seedLeave(sam, sick, today, 1, 'APPROVED', hana, 'Flu');
  await seedLeave(leo, vacation, nextMonday, 3, 'APPROVED', hana, 'Short trip', 'Have fun!');
  await seedLeave(priya, vacation, new Date(nextMonday.getTime() + 14 * DAY), 5, 'PENDING', null, 'Family visit');
  await seedLeave(zara, personal, new Date(nextMonday.getTime() + 7 * DAY), 1, 'PENDING', null, 'Moving house');
  await seedLeave(diego, vacation, new Date(nextMonday.getTime() + 7 * DAY), 2, 'REJECTED', hana, 'Long weekend', 'Release week, sorry');
  await seedLeave(ines, vacation, new Date(nextMonday.getTime() - 28 * DAY), 2, 'APPROVED', noah, 'Conference');

  console.log(
    `Seeded ${users.length} users, 2 workspaces, ${projectSpecs.length} projects, ${taskTotal} tasks, 3 teams, 3 leave types, 6 leave requests, ${await prisma.activityLog.count()} activity entries.`,
  );
  console.log(`Demo login: admin@teamflow.example / ${DEMO_PASSWORD}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
