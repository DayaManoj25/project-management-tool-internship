import type { Task, TaskStatus } from '../../lib/types'

// PURE board logic: no React, no network, so it's simple to unit test.
// The board is held as "columns": for each status, the card ids in order.

export const STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE']

export type Columns = Record<TaskStatus, number[]>

// Server tasks -> columns, ordered like the backend: (position, id)
export function groupIntoColumns(tasks: Task[]): Columns {
  const columns: Columns = { TODO: [], IN_PROGRESS: [], IN_REVIEW: [], DONE: [] }
  const sorted = [...tasks].sort((a, b) => a.position - b.position || a.id - b.id)
  for (const task of sorted) columns[task.status].push(task.id)
  return columns
}

export function findColumn(columns: Columns, taskId: number): TaskStatus | undefined {
  return STATUSES.find((status) => columns[status].includes(taskId))
}

// Move a card to `toStatus` at `toIndex` (index in the column WITHOUT the card).
// Returns NEW objects (never changes the input): React and TanStack Query
// detect changes by comparing references.
export function moveCard(columns: Columns, taskId: number, toStatus: TaskStatus, toIndex: number): Columns {
  const next: Columns = { TODO: [], IN_PROGRESS: [], IN_REVIEW: [], DONE: [] }
  for (const status of STATUSES) next[status] = columns[status].filter((id) => id !== taskId)
  const target = next[toStatus]
  target.splice(Math.max(0, Math.min(toIndex, target.length)), 0, taskId)
  return next
}

// What the backend's PATCH /tasks/:id/position needs: the column, and the card
// directly ABOVE the moved card (null = it's at the top).
export function moveRequestFor(columns: Columns, taskId: number): { status: TaskStatus; afterTaskId: number | null } {
  const status = findColumn(columns, taskId)
  if (!status) throw new Error(`Task ${taskId} is not on the board`)
  const index = columns[status].indexOf(taskId)
  return { status, afterTaskId: index > 0 ? columns[status][index - 1]! : null }
}

// OPTIMISTIC UPDATE: show the new order immediately, before the server
// answers. Positions here are temporary (the real ones arrive with the refetch).
export function applyColumnsToTasks(tasks: Task[], columns: Columns): Task[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  return STATUSES.flatMap((status) =>
    columns[status].flatMap((id, index) => {
      const task = byId.get(id)
      return task ? [{ ...task, status, position: (index + 1) * 1000 }] : []
    }),
  )
}
