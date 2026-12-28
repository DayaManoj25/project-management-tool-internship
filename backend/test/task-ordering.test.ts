import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Role, TaskStatus } from '../src/generated/prisma/client';
import { moveTask } from '../src/modules/tasks/tasks.service';
import { authHeader, createProject, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for drag and drop: PATCH /tasks/:id/position

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const move = (user: U, taskId: number, body: object) =>
  request(app).patch(`/api/v1/tasks/${taskId}/position`).set('Authorization', authHeader(user)).send(body);

// One project (Maya OWNER, Leo MEMBER); TODO column A(1000) B(2000) C(3000);
// DONE column D(1000). Zara is an outsider.
async function seedBoard() {
  const maya = await createUser({ email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ email: 'leo@teamflow.example' });
  const zara = await createUser({ email: 'zara@teamflow.example' });
  const project = await createProject([
    { userId: maya.id, projectRole: 'OWNER' },
    { userId: leo.id, projectRole: 'MEMBER' },
  ]);
  const card = (title: string, position: number, status: TaskStatus = 'TODO') =>
    prisma.task.create({ data: { projectId: project.id, reporterId: maya.id, title, position, status } });
  const A = await card('A', 1000);
  const B = await card('B', 2000);
  const C = await card('C', 3000);
  const D = await card('D', 1000, 'DONE');
  return { maya, leo, zara, project, card, A, B, C, D };
}

// Titles of a column in board order, read from the database
async function column(projectId: number, status: TaskStatus) {
  const tasks = await prisma.task.findMany({
    where: { projectId, status, parentTaskId: null },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { title: true },
  });
  return tasks.map((t) => t.title);
}

describe('moving a card within its column', () => {
  it('puts it between its new neighbours by updating only that card', async () => {
    const { leo, project, A, B, C } = await seedBoard();
    const res = await move(leo, C.id, { afterTaskId: A.id });

    expect(res.status).toBe(200);
    expect(res.body.task).toMatchObject({ id: C.id, status: 'TODO', position: 1500 });
    expect(await column(project.id, 'TODO')).toEqual(['A', 'C', 'B']);
    // the neighbours were not touched
    expect((await prisma.task.findUnique({ where: { id: B.id } }))?.position).toBe(2000);
  });

  it('moves a card to the top (afterTaskId: null) and to the bottom', async () => {
    const { leo, project, A, C } = await seedBoard();
    expect((await move(leo, C.id, { afterTaskId: null })).body.task.position).toBe(0); // 1000 - 1000
    expect(await column(project.id, 'TODO')).toEqual(['C', 'A', 'B']);

    await move(leo, A.id, { afterTaskId: (await prisma.task.findFirst({ where: { title: 'B' } }))!.id });
    expect(await column(project.id, 'TODO')).toEqual(['C', 'B', 'A']);
  });

  it('leaves the order unchanged when a card is dropped where it already is', async () => {
    const { leo, project, A, B } = await seedBoard();
    const res = await move(leo, B.id, { afterTaskId: A.id });
    // B's real neighbours are A (1000) and C (3000): the card itself must not
    // count as its own neighbour, so it lands on the midpoint 2000 again
    expect(res.body.task.position).toBe(2000);
    expect(await column(project.id, 'TODO')).toEqual(['A', 'B', 'C']);
  });

  it('handles a no-op drop even when the gap above the card is too small', async () => {
    const { leo, project, card, A } = await seedBoard();
    const tight = await card('Tight', 1000.0004); // directly below A, gap < MIN_GAP
    const res = await move(leo, tight.id, { afterTaskId: A.id });
    expect(res.status).toBe(200);
    expect(await column(project.id, 'TODO')).toEqual(['A', 'Tight', 'B', 'C']);
  });
});

describe('moving a card to another column', () => {
  it('changes its status and places it after the given card', async () => {
    const { leo, project, B, D } = await seedBoard();
    const res = await move(leo, B.id, { status: 'DONE', afterTaskId: D.id });
    expect(res.body.task).toMatchObject({ status: 'DONE', position: 2000 });
    expect(await column(project.id, 'DONE')).toEqual(['D', 'B']);
    expect(await column(project.id, 'TODO')).toEqual(['A', 'C']);
  });

  it('can drop into an empty column', async () => {
    const { leo, project, A } = await seedBoard();
    const res = await move(leo, A.id, { status: 'IN_REVIEW', afterTaskId: null });
    expect(res.body.task).toMatchObject({ status: 'IN_REVIEW', position: 1000 });
    expect(await column(project.id, 'IN_REVIEW')).toEqual(['A']);
  });
});

describe('when the gap runs out', () => {
  it('rebalances the column (1000, 2000, ...) when neighbours are too close', async () => {
    const { leo, project, card, A } = await seedBoard();
    await card('Close', 1000.0004); // right below A: gap < MIN_GAP
    const X = await card('X', 2500); // in the MIDDLE of the column: B(2000) X C(3000)

    await move(leo, X.id, { afterTaskId: A.id });

    expect(await column(project.id, 'TODO')).toEqual(['A', 'X', 'Close', 'B', 'C']);
    // evenly renumbered, with no hole where X used to be
    const positions = await prisma.task.findMany({
      where: { projectId: project.id, status: 'TODO' },
      orderBy: { position: 'asc' },
      select: { title: true, position: true },
    });
    expect(positions).toEqual([
      { title: 'A', position: 1000 },
      { title: 'X', position: 1500 },
      { title: 'Close', position: 2000 },
      { title: 'B', position: 3000 },
      { title: 'C', position: 4000 },
    ]);
  });

  it('handles cards with EQUAL positions (ties broken by id)', async () => {
    const { leo, project, card, A } = await seedBoard();
    await prisma.task.update({ where: { id: A.id }, data: { position: 2000 } }); // A and B both 2000
    const X = await card('X', 9000);
    await move(leo, X.id, { afterTaskId: A.id });
    expect(await column(project.id, 'TODO')).toEqual(['A', 'X', 'B', 'C']);
  });

  it('keeps the order right after 60 drops into the same spot', async () => {
    const { leo, project, card, A } = await seedBoard();
    const expected = ['A'];
    for (let i = 0; i < 60; i++) {
      const t = await card(`N${i}`, 10_000 + i);
      await move(leo, t.id, { afterTaskId: A.id }); // always right below A
      expected.splice(1, 0, `N${i}`); // newest is directly below A
    }
    expect(await column(project.id, 'TODO')).toEqual([...expected, 'B', 'C']);
  }, 60_000);
});

describe('rules', () => {
  it('rejects invalid moves (400 INVALID_MOVE)', async () => {
    const { leo, maya, project, A, B, D } = await seedBoard();
    const sub = await prisma.task.create({
      data: { projectId: project.id, reporterId: maya.id, title: 'sub', position: 1000, parentTaskId: A.id },
    });
    const other = await createProject([{ userId: maya.id, projectRole: 'OWNER' }]);
    const foreign = await prisma.task.create({ data: { projectId: other.id, reporterId: maya.id, title: 'F', position: 1000 } });

    for (const [taskId, body] of [
      [B.id, { afterTaskId: B.id }], // after itself
      [B.id, { afterTaskId: D.id }], // D is in DONE, target column is TODO
      [B.id, { afterTaskId: sub.id }], // a subtask is not a board card
      [B.id, { afterTaskId: foreign.id }], // another project
      [sub.id, { afterTaskId: null }], // subtasks can't be moved on the board
    ] as const) {
      const res = await move(leo, taskId, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_MOVE');
    }
    expect(await column(project.id, 'TODO')).toEqual(['A', 'B', 'C']); // nothing moved
  });

  it('validates the body (400): afterTaskId is required, status must be valid', async () => {
    const { leo, B } = await seedBoard();
    for (const body of [{}, { status: 'DONE' }, { afterTaskId: 'top' }, { afterTaskId: null, status: 'LATER' }]) {
      expect((await move(leo, B.id, body)).status).toBe(400);
    }
  });

  it('hides the task from outsiders (404) and blocks archived projects (409)', async () => {
    const { leo, zara, project, B } = await seedBoard();
    expect((await move(zara, B.id, { afterTaskId: null })).status).toBe(404);
    await prisma.project.update({ where: { id: project.id }, data: { status: 'ARCHIVED' } });
    expect((await move(leo, B.id, { afterTaskId: null })).status).toBe(409);
  });
});

describe('two people dropping cards into the same gap at the same time', () => {
  it('both moves succeed and the cards never share a position (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const { maya, leo, project, card, A } = await seedBoard();
      const X = await card('X', 8000);
      const Y = await card('Y', 9000);

      // Both want "right after A". Without serializable isolation both would
      // compute 1500 and the two cards would tie.
      const results = await Promise.allSettled([
        moveTask(maya, X.id, { afterTaskId: A.id }),
        moveTask(leo, Y.id, { afterTaskId: A.id }),
      ]);

      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      const order = await column(project.id, 'TODO');
      expect(order.slice(0, 1)).toEqual(['A']);
      expect(order.slice(1, 3).sort()).toEqual(['X', 'Y']); // both right below A, in some order
      const [x, y] = await Promise.all([
        prisma.task.findUnique({ where: { id: X.id } }),
        prisma.task.findUnique({ where: { id: Y.id } }),
      ]);
      expect(x!.position).not.toBe(y!.position);
    }
  }, 60_000);
});
