import type { Prisma, TaskStatus } from '../../generated/prisma/client';

type Tx = Prisma.TransactionClient;

// HOW CARDS ARE ORDERED ON THE BOARD
//
// Every card has a `position` number (a Float). A column shows its cards
// sorted by (position, id). To move a card BETWEEN two others we give it the
// number halfway between its new neighbours:
//
//     A=1000   B=2000            move C between A and B
//     A=1000   C=1500   B=2000   -> only ONE row (C) is updated
//
// The naive alternative ("position = index 0,1,2,...") has to renumber every
// card below the drop point on each move: many writes, and many chances for
// two users' moves to collide.
//
// The catch: halving the gap again and again (1500, 1250, 1125...) runs out
// of room after about 20 drops into the same spot (gap < MIN_GAP), and a
// float can't hold endless decimals. Then we REBALANCE: renumber the whole
// column 1000, 2000, 3000... in ONE SQL statement, and try again. That is
// rare, so moves stay cheap on average.

// Distance between cards when a column is (re)numbered or a card is added at an end
export const POSITION_GAP = 1000;
// Below this gap we rebalance instead of halving again
export const MIN_GAP = 0.001;

// The position for a card placed between `prev` (card above) and `next`
// (card below). null = no card on that side. Returns null when there is no
// room left between them: the caller must rebalance the column first.
// Pure function: easy to unit test.
export function positionBetween(prev: number | null, next: number | null): number | null {
  if (prev === null && next === null) return POSITION_GAP; // empty column
  if (prev === null) return next! - POSITION_GAP; // top (may go below 0: that's fine)
  if (next === null) return prev + POSITION_GAP; // bottom
  if (next - prev < MIN_GAP) return null; // no room (also: equal positions)
  return (prev + next) / 2;
}

// One list of cards = same project + same parent + same status (a board column)
export interface ColumnKey {
  projectId: number;
  parentTaskId: number | null;
  status: TaskStatus;
}

const columnWhere = ({ projectId, parentTaskId, status }: ColumnKey) => ({ projectId, parentTaskId, status });

// Position for a card added at the BOTTOM of a column
export async function endOfColumn(tx: Tx, column: ColumnKey) {
  const { _max } = await tx.task.aggregate({ where: columnWhere(column), _max: { position: true } });
  return positionBetween(_max.position, null)!;
}

// The cards that will be directly above and below the moved card.
// `after` = the card it is dropped after (null = top of the column).
// The moving card itself is ignored: it is leaving its old spot.
export async function findNeighbours(
  tx: Tx,
  column: ColumnKey,
  movingId: number,
  after: { id: number; position: number } | null,
) {
  const next = await tx.task.findFirst({
    where: {
      ...columnWhere(column),
      id: { not: movingId },
      // "comes after `after` in (position, id) order": handles equal positions too
      ...(after && {
        OR: [{ position: { gt: after.position } }, { position: after.position, id: { gt: after.id } }],
      }),
    },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { position: true },
  });
  return { prev: after?.position ?? null, next: next?.position ?? null };
}

// Renumber a column 1000, 2000, 3000... keeping its current order, in ONE
// statement. ROW_NUMBER() is a SQL "window function": it numbers the rows of
// the subquery in the given order. The moving card is left out (it gets its
// new position right after). $executeRaw with a template string sends the
// values as PARAMETERS, never pasted into the SQL text, so no SQL injection.
export async function rebalanceColumn(tx: Tx, column: ColumnKey, movingId: number) {
  const { projectId, parentTaskId, status } = column;
  await tx.$executeRaw`
    UPDATE tasks AS t
    SET position = ranked.rn * ${POSITION_GAP}
    FROM (
      SELECT id, ROW_NUMBER() OVER (ORDER BY position, id) AS rn
      FROM tasks
      WHERE project_id = ${projectId}
        AND parent_task_id IS NOT DISTINCT FROM ${parentTaskId}::int
        AND status = ${status}::"TaskStatus"
        AND id <> ${movingId}
    ) AS ranked
    WHERE t.id = ranked.id`;
}
