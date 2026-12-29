import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Role } from '../src/generated/prisma/client';
import { updateMember } from '../src/modules/teams/teams.service';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for teams, reporting lines and the org chart.

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const api = (user: U) => ({
  get: (url: string) => request(app).get(url).set('Authorization', authHeader(user)),
  post: (url: string, body: object) => request(app).post(url).set('Authorization', authHeader(user)).send(body),
  patch: (url: string, body: object) => request(app).patch(url).set('Authorization', authHeader(user)).send(body),
  delete: (url: string) => request(app).delete(url).set('Authorization', authHeader(user)),
});

// Leadership: Ava (top)  <- Maya
// Engineering (lead Hana): Hana reports to Maya; Leo and Priya report to Hana.
// Zara is in no team.
async function seedOrg() {
  const ava = await createUser({ name: 'Ava Admin', email: 'ava@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const hana = await createUser({ name: 'Hana Lead', email: 'hana@teamflow.example' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Dev', email: 'priya@teamflow.example' });
  const zara = await createUser({ name: 'Zara Free', email: 'zara@teamflow.example' });

  const leadership = await prisma.team.create({
    data: { name: 'Leadership', leadId: ava.id, members: { create: { userId: ava.id, designation: 'Head of Operations' } } },
  });
  await prisma.teamMember.create({
    data: { userId: maya.id, teamId: leadership.id, designation: 'Engineering Manager', reportsToUserId: ava.id },
  });
  const engineering = await prisma.team.create({
    data: {
      name: 'Engineering',
      leadId: hana.id,
      members: { create: { userId: hana.id, designation: 'Team Lead', reportsToUserId: maya.id } },
    },
  });
  for (const u of [leo, priya]) {
    await prisma.teamMember.create({ data: { userId: u.id, teamId: engineering.id, designation: 'Developer', reportsToUserId: hana.id } });
  }
  return { ava, maya, hana, leo, priya, zara, leadership, engineering };
}

const reportsTo = async (userId: number) =>
  (await prisma.teamMember.findUnique({ where: { userId }, select: { reportsToUserId: true } }))?.reportsToUserId;

describe('reading teams (any logged-in user)', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get('/api/v1/teams')).status).toBe(401);
    expect((await request(app).get('/api/v1/org-chart')).status).toBe(401);
  });

  it('lists teams with their lead and member count', async () => {
    const { zara, hana } = await seedOrg();
    const res = await api(zara).get('/api/v1/teams');
    expect(res.status).toBe(200);
    expect(res.body.teams).toEqual([
      expect.objectContaining({ name: 'Engineering', lead: { id: hana.id, name: 'Hana Lead', avatarUrl: null }, _count: { members: 3 } }),
      expect.objectContaining({ name: 'Leadership', _count: { members: 2 } }),
    ]);
  });

  it('shows a team with members, designations and who they report to', async () => {
    const { leo, maya, hana, engineering } = await seedOrg();
    const res = await api(leo).get(`/api/v1/teams/${engineering.id}`);
    expect(res.status).toBe(200);
    expect(res.body.team.lead.id).toBe(hana.id);
    expect(res.body.team.members.map((m: { user: { name: string } }) => m.user.name)).toEqual(['Hana Lead', 'Leo Dev', 'Priya Dev']);
    expect(res.body.team.members[0]).toMatchObject({ designation: 'Team Lead', reportsTo: { id: maya.id, name: 'Maya Manager' } });
    expect(res.body.team.members[0].user).not.toHaveProperty('email');
    expect((await api(leo).get('/api/v1/teams/999999')).status).toBe(404);
  });
});

describe('GET /api/v1/org-chart', () => {
  it('builds the reporting tree with a recursive query', async () => {
    const { zara } = await seedOrg();
    const res = await api(zara).get('/api/v1/org-chart');
    expect(res.status).toBe(200);

    // Simplify each node to "Name (depth)" with its reports, to compare the shape
    type Node = { name: string; depth: number; reports: Node[] };
    const shape = (n: Node): unknown => ({ [`${n.name} (${n.depth})`]: n.reports.map(shape) });
    expect(res.body.roots.map(shape)).toEqual([
      { 'Ava Admin (0)': [{ 'Maya Manager (1)': [{ 'Hana Lead (2)': [{ 'Leo Dev (3)': [] }, { 'Priya Dev (3)': [] }] }] }] },
    ]);
    expect(res.body.roots[0]).toMatchObject({ designation: 'Head of Operations', team: { name: 'Leadership' } });
  });

  it('is empty when there are no teams', async () => {
    const zara = await createUser({ email: 'z@teamflow.example' });
    expect((await api(zara).get('/api/v1/org-chart')).body).toEqual({ roots: [] });
  });
});

describe('creating and changing teams (admins only)', () => {
  it('creates a team; the lead joins it automatically', async () => {
    const { ava, zara } = await seedOrg();
    const res = await api(ava).post('/api/v1/teams', { name: ' Design ', leadId: zara.id });
    expect(res.status).toBe(201);
    expect(res.body.team).toMatchObject({ name: 'Design', lead: { id: zara.id } });
    expect(res.body.team.members).toEqual([expect.objectContaining({ userId: zara.id, designation: 'Team Lead', reportsTo: null })]);
  });

  it('forbids non-admins, before even looking at the body (403)', async () => {
    const { maya, leo, engineering } = await seedOrg();
    expect((await api(maya).post('/api/v1/teams', {})).status).toBe(403); // a manager, invalid body: still 403
    expect((await api(leo).patch(`/api/v1/teams/${engineering.id}`, { name: 'X' })).status).toBe(403);
    expect((await api(leo).delete(`/api/v1/teams/${engineering.id}`)).status).toBe(403);
    expect((await api(maya).post(`/api/v1/teams/${engineering.id}/members`, { userId: 1, designation: 'X' })).status).toBe(403);
  });

  it('refuses duplicate names, busy leads and unknown users', async () => {
    const { ava, leo, zara } = await seedOrg();
    const dup = await api(ava).post('/api/v1/teams', { name: 'Engineering', leadId: zara.id });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'TEAM_NAME_TAKEN']);
    const busy = await api(ava).post('/api/v1/teams', { name: 'New', leadId: leo.id });
    expect([busy.status, busy.body.error.code]).toEqual([409, 'ALREADY_IN_TEAM']);
    expect((await api(ava).post('/api/v1/teams', { name: 'New', leadId: 999999 })).status).toBe(404);
    expect((await api(ava).post('/api/v1/teams', { name: '', leadId: zara.id })).status).toBe(400);
  });

  it('renames a team and changes the lead (the new lead must be a member)', async () => {
    const { ava, leo, zara, maya, engineering } = await seedOrg();
    const url = `/api/v1/teams/${engineering.id}`;
    const notMember = await api(ava).patch(url, { leadId: zara.id }); // in no team
    expect([notMember.status, notMember.body.error.code]).toEqual([400, 'LEAD_NOT_MEMBER']);
    const otherTeam = await api(ava).patch(url, { leadId: maya.id }); // in ANOTHER team (Leadership)
    expect([otherTeam.status, otherTeam.body.error.code]).toEqual([400, 'LEAD_NOT_MEMBER']);
    expect((await api(ava).patch(url, { name: 'Leadership' })).status).toBe(409);

    const res = await api(ava).patch(url, { name: 'Platform', leadId: leo.id });
    expect(res.status).toBe(200);
    expect(res.body.team).toMatchObject({ name: 'Platform', lead: { id: leo.id } });
    expect((await api(ava).patch(url, {})).status).toBe(400);
  });

  it('deletes a team; people who reported to its members move to the top', async () => {
    const { ava, maya, hana, leadership } = await seedOrg();
    expect((await api(ava).delete(`/api/v1/teams/${leadership.id}`)).status).toBe(204);
    expect(await prisma.teamMember.findUnique({ where: { userId: maya.id } })).toBeNull();
    expect(await reportsTo(hana.id)).toBeNull(); // Hana reported to Maya (SET NULL)
    expect((await api(ava).delete(`/api/v1/teams/${leadership.id}`)).status).toBe(404);
  });
});

describe('team members and reporting lines', () => {
  it('adds a member with a manager', async () => {
    const { ava, hana, zara, engineering } = await seedOrg();
    const res = await api(ava).post(`/api/v1/teams/${engineering.id}/members`, {
      userId: zara.id,
      designation: 'QA Engineer',
      reportsToUserId: hana.id,
    });
    expect(res.status).toBe(201);
    expect(res.body.member).toMatchObject({ userId: zara.id, designation: 'QA Engineer', reportsTo: { id: hana.id } });
  });

  it('refuses people already in a team, unknown users, unknown teams and managers outside any team', async () => {
    const { ava, leo, zara, engineering, leadership } = await seedOrg();
    const url = `/api/v1/teams/${engineering.id}/members`;
    expect((await api(ava).post(`/api/v1/teams/${leadership.id}/members`, { userId: leo.id, designation: 'X' })).body.error.code).toBe(
      'ALREADY_IN_TEAM',
    );
    expect((await api(ava).post(url, { userId: 999999, designation: 'X' })).status).toBe(404);
    expect((await api(ava).post('/api/v1/teams/999999/members', { userId: zara.id, designation: 'X' })).status).toBe(404);
    const other = await createUser({ email: 'other@teamflow.example' });
    const badManager = await api(ava).post(url, { userId: zara.id, designation: 'X', reportsToUserId: other.id });
    expect([badManager.status, badManager.body.error.code]).toEqual([400, 'INVALID_MANAGER']);
  });

  it('changes designation and manager; null means reports to nobody', async () => {
    const { ava, maya, leo, engineering } = await seedOrg();
    const url = `/api/v1/teams/${engineering.id}/members/${leo.id}`;
    const res = await api(ava).patch(url, { designation: 'Senior Developer', reportsToUserId: maya.id });
    expect(res.body.member).toMatchObject({ designation: 'Senior Developer', reportsTo: { id: maya.id } });
    expect((await api(ava).patch(url, { reportsToUserId: null })).body.member.reportsTo).toBeNull();
  });

  it('refuses reporting loops: yourself, or someone below you', async () => {
    const { ava, maya, leo, leadership } = await seedOrg();
    const url = `/api/v1/teams/${leadership.id}/members/${maya.id}`;
    const self = await api(ava).patch(url, { reportsToUserId: maya.id });
    expect([self.status, self.body.error.code]).toEqual([400, 'REPORTING_CYCLE']);
    // Leo reports to Hana, who reports to Maya: Maya can't report to Leo
    const loop = await api(ava).patch(url, { reportsToUserId: leo.id });
    expect([loop.status, loop.body.error.code]).toEqual([400, 'REPORTING_CYCLE']);
    expect(await reportsTo(maya.id)).not.toBe(leo.id);
  });

  it('only changes members of THIS team (404 otherwise)', async () => {
    const { ava, maya, engineering } = await seedOrg();
    expect((await api(ava).patch(`/api/v1/teams/${engineering.id}/members/${maya.id}`, { designation: 'X' })).status).toBe(404);
    expect((await api(ava).delete(`/api/v1/teams/${engineering.id}/members/${maya.id}`)).status).toBe(404);
  });

  it("removes a member (their reports move to the top) but never the team's lead", async () => {
    const { ava, hana, leo, priya, engineering, leadership, maya } = await seedOrg();
    const lead = await api(ava).delete(`/api/v1/teams/${engineering.id}/members/${hana.id}`);
    expect([lead.status, lead.body.error.code]).toEqual([409, 'TEAM_LEAD']);

    await prisma.teamMember.update({ where: { userId: priya.id }, data: { reportsToUserId: leo.id } });
    expect((await api(ava).delete(`/api/v1/teams/${engineering.id}/members/${leo.id}`)).status).toBe(204);
    expect(await reportsTo(priya.id)).toBeNull();
    expect((await api(ava).delete(`/api/v1/teams/${leadership.id}/members/${maya.id}`)).status).toBe(204);
  });

  it('the database itself refuses self-reporting (CHECK constraint)', async () => {
    const { leo } = await seedOrg();
    await expect(prisma.teamMember.update({ where: { userId: leo.id }, data: { reportsToUserId: leo.id } })).rejects.toThrow();
  });
});

describe('two admins creating a loop at the same moment', () => {
  it('A -> B and B -> A at once: exactly one wins, no loop is stored (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const { leadership } = await seedOrg();
      const a = await createUser({ email: `a${round}@teamflow.example` });
      const b = await createUser({ email: `b${round}@teamflow.example` });
      for (const u of [a, b]) await prisma.teamMember.create({ data: { userId: u.id, teamId: leadership.id, designation: 'X' } });

      // Each change alone is fine (both are at the top). Together: a loop.
      const results = await Promise.allSettled([
        updateMember(leadership.id, a.id, { reportsToUserId: b.id }),
        updateMember(leadership.id, b.id, { reportsToUserId: a.id }),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(loser.reason).toMatchObject({ statusCode: 400, code: 'REPORTING_CYCLE' });
      expect([await reportsTo(a.id), await reportsTo(b.id)]).toContain(null);
    }
  }, 30_000);
});
