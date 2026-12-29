import { describe, expect, it } from 'vitest'
import type { Task, TaskStatus } from '../../lib/types'
import { applyColumnsToTasks, groupIntoColumns, moveCard, moveRequestFor, type Columns } from './board-logic'

const task = (id: number, status: TaskStatus, position: number): Task => ({
  id,
  title: `Task ${id}`,
  description: null,
  status,
  position,
  priority: 'MEDIUM',
  dueDate: null,
  parentTaskId: null,
  assignee: null,
  labels: [],
  _count: { subtasks: 0, comments: 0, attachments: 0 },
})

const board: Columns = { TODO: [1, 2, 3], IN_PROGRESS: [4], IN_REVIEW: [], DONE: [5] }

describe('groupIntoColumns', () => {
  it('groups by status and sorts by (position, id)', () => {
    const cols = groupIntoColumns([task(3, 'TODO', 2000), task(1, 'TODO', 1000), task(2, 'TODO', 2000), task(4, 'DONE', 5)])
    expect(cols).toEqual({ TODO: [1, 2, 3], IN_PROGRESS: [], IN_REVIEW: [], DONE: [4] })
  })
})

describe('moveCard', () => {
  it('reorders within a column', () => {
    expect(moveCard(board, 3, 'TODO', 0).TODO).toEqual([3, 1, 2])
  })

  it('moves between columns, including into an empty one', () => {
    const next = moveCard(board, 2, 'IN_REVIEW', 0)
    expect(next.TODO).toEqual([1, 3])
    expect(next.IN_REVIEW).toEqual([2])
  })

  it('clamps the index and never changes the input', () => {
    const next = moveCard(board, 1, 'DONE', 99)
    expect(next.DONE).toEqual([5, 1])
    expect(board.TODO).toEqual([1, 2, 3]) // original untouched
  })
})

describe('moveRequestFor (what the API needs)', () => {
  it('names the card above, or null at the top', () => {
    expect(moveRequestFor(board, 2)).toEqual({ status: 'TODO', afterTaskId: 1 })
    expect(moveRequestFor(board, 1)).toEqual({ status: 'TODO', afterTaskId: null })
    expect(moveRequestFor(moveCard(board, 3, 'IN_PROGRESS', 1), 3)).toEqual({ status: 'IN_PROGRESS', afterTaskId: 4 })
  })

  it('throws for a card that is not on the board', () => {
    expect(() => moveRequestFor(board, 42)).toThrow()
  })
})

describe('applyColumnsToTasks (optimistic update)', () => {
  it('gives tasks their new status and an order matching the columns', () => {
    const tasks = [task(1, 'TODO', 1000), task(2, 'TODO', 2000), task(3, 'DONE', 1000)]
    const result = applyColumnsToTasks(tasks, { TODO: [2], IN_PROGRESS: [1], IN_REVIEW: [], DONE: [3] })
    expect(groupIntoColumns(result)).toEqual({ TODO: [2], IN_PROGRESS: [1], IN_REVIEW: [], DONE: [3] })
    expect(result.find((t) => t.id === 1)?.status).toBe('IN_PROGRESS')
  })
})
