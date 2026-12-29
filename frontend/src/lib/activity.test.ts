import { describe, expect, it } from 'vitest'
import { describeActivity, timeAgo } from './activity'
import { formatDueDate } from './format'

// UNIT test of the activity sentences (pure function)

const entry = (action: string, metadata: Record<string, unknown>) => ({ action, metadata, actor: null })

describe('describeActivity', () => {
  it.each([
    ['task.created', { title: 'Fix login' }, 'created task “Fix login”'],
    ['task.moved', { title: 'Fix login', from: 'TODO', to: 'DONE' }, 'moved “Fix login” from To do to Done'],
    ['task.deleted', { title: 'Old' }, 'deleted task “Old”'],
    ['comment.added', { taskTitle: 'Fix login', excerpt: 'On it' }, 'commented on “Fix login”: “On it”'],
    ['project.archived', {}, 'archived the project'],
    ['member.added', { user: { id: 4, name: 'Leo Martins' }, role: 'MEMBER' }, 'added Leo Martins as member'],
    ['member.role_changed', { user: { id: 4, name: 'Leo Martins' }, from: 'MEMBER', to: 'OWNER' }, 'made Leo Martins owner'],
    ['member.removed', { user: { id: 4, name: 'Leo Martins' }, left: true }, 'left the project'],
    ['member.removed', { user: { id: 4, name: 'Leo Martins' }, left: false }, 'removed Leo Martins'],
    ['project.updated', { name: 'New name', changes: { name: { from: 'Old', to: 'New name' } } }, 'renamed the project to “New name”'],
    ['something.new', {}, 'something.new'], // unknown action: still readable
  ])('%s', (action, metadata, expected) => {
    expect(describeActivity(entry(action, metadata))).toBe(expected)
  })

  it('lists every change of a task update', () => {
    const text = describeActivity(
      entry('task.updated', {
        title: 'Fix login bug',
        changes: {
          title: { from: 'Fix login', to: 'Fix login bug' },
          assignee: { from: null, to: { id: 4, name: 'Leo Martins' } },
          priority: { from: 'LOW', to: 'HIGH' },
          dueDate: { from: null, to: '2030-03-08' },
          description: { changed: true },
        },
      }),
    )
    expect(text).toBe(
      `updated “Fix login bug”: renamed it from “Fix login”, assigned it to Leo Martins, priority low → high, due date → ${formatDueDate('2030-03-08')}, edited the description`,
    )
    expect(describeActivity(entry('task.updated', { title: 'T', changes: { assignee: { from: { id: 1, name: 'A' }, to: null } } }))).toBe(
      'updated “T”: unassigned it',
    )
  })
})

describe('timeAgo', () => {
  const now = Date.parse('2030-03-08T12:00:00Z')
  it('uses the largest fitting unit', () => {
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }) // the viewer's language, like the app
    expect(timeAgo('2030-03-08T11:55:00Z', now)).toBe(rtf.format(-5, 'minute'))
    expect(timeAgo('2030-03-08T09:00:00Z', now)).toBe(rtf.format(-3, 'hour'))
    expect(timeAgo('2030-03-07T12:00:00Z', now)).toBe(rtf.format(-1, 'day'))
    expect(timeAgo('2030-03-08T11:59:40Z', now)).toBe(rtf.format(0, 'second'))
  })
})
