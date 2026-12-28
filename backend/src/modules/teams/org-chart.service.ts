import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';

// THE ORG CHART, read with a RECURSIVE CTE.
//
// team_members.reports_to_user_id points to another team member, so the data
// is a TREE stored one link per row:
//
//     Ava (reports to nobody)
//      ├─ Maya              (reports_to = Ava)
//      │   └─ Hana          (reports_to = Maya)
//      │       ├─ Leo       (reports_to = Hana)
//      │       └─ Priya     (reports_to = Hana)
//      └─ Omar              (reports_to = Ava)
//
// A normal query only follows ONE link. A recursive CTE ("WITH RECURSIVE")
// follows them to any depth in a single query:
//   1. the ANCHOR part selects the starting rows (the top of the chart)
//   2. the RECURSIVE part joins the table to the rows found so far, again and
//      again, until a round adds no new rows.

type Db = Prisma.TransactionClient;

interface OrgRow {
  user_id: number;
  reports_to_user_id: number | null;
  depth: number;
  name: string;
  avatar_url: string | null;
  designation: string;
  team_id: number;
  team_name: string;
}

export interface OrgNode {
  userId: number;
  name: string;
  avatarUrl: string | null;
  designation: string;
  team: { id: number; name: string };
  depth: number; // 0 = top of the chart
  reports: OrgNode[]; // direct reports
}

export async function getOrgChart(db: Db = prisma): Promise<{ roots: OrgNode[] }> {
  // Parameter-free, read-only SQL. Starts from people who report to nobody,
  // then walks DOWN one level per round. (A loop of people that never reaches
  // the top can't be reached from it either, so the query always ends; the
  // service also refuses to create loops.)
  const rows = await db.$queryRaw<OrgRow[]>`
    WITH RECURSIVE chart AS (
      SELECT user_id, reports_to_user_id, 0 AS depth
      FROM team_members
      WHERE reports_to_user_id IS NULL
      UNION ALL
      SELECT tm.user_id, tm.reports_to_user_id, chart.depth + 1
      FROM team_members tm
      JOIN chart ON tm.reports_to_user_id = chart.user_id
    )
    SELECT chart.user_id, chart.reports_to_user_id, chart.depth::int AS depth,
           u.name, u.avatar_url, tm.designation, t.id AS team_id, t.name AS team_name
    FROM chart
    JOIN users u         ON u.id = chart.user_id
    JOIN team_members tm ON tm.user_id = chart.user_id
    JOIN teams t         ON t.id = tm.team_id
    ORDER BY chart.depth, u.name, u.id`;

  // Flat rows -> nested tree. Rows come parents-first (ordered by depth), so a
  // parent's node always exists before its children are attached.
  const byId = new Map<number, OrgNode>();
  const roots: OrgNode[] = [];
  for (const row of rows) {
    const node: OrgNode = {
      userId: row.user_id,
      name: row.name,
      avatarUrl: row.avatar_url,
      designation: row.designation,
      team: { id: row.team_id, name: row.team_name },
      depth: row.depth,
      reports: [],
    };
    byId.set(node.userId, node);
    const manager = row.reports_to_user_id === null ? undefined : byId.get(row.reports_to_user_id);
    if (manager) manager.reports.push(node);
    else roots.push(node);
  }
  return { roots };
}

// Everyone below `userId` in the chart (direct AND indirect reports).
// Used to refuse loops: you can't report to someone who reports to you.
// UNION (not UNION ALL) drops rows already found, so even bad data with a
// loop can't make this query run forever.
export async function getAllReports(db: Db, userId: number): Promise<number[]> {
  const rows = await db.$queryRaw<{ user_id: number }[]>`
    WITH RECURSIVE below AS (
      SELECT user_id FROM team_members WHERE reports_to_user_id = ${userId}
      UNION
      SELECT tm.user_id FROM team_members tm JOIN below ON tm.reports_to_user_id = below.user_id
    )
    SELECT user_id FROM below`;
  return rows.map((r) => r.user_id);
}
