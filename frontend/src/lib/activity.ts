import type { QueryClient } from '@tanstack/react-query'
import { STATUS_LABELS, formatDueDate } from './format'
import type { ActivityEntry, TaskStatus } from './types'

// Turns an activity entry into a sentence (the actor's name is shown before it):
//   "moved “Fix login” from To do to Done"
// The server stores WHAT happened (action + metadata with name snapshots);
// wording lives here, in one pure function that is easy to test.

type Meta = Record<string, unknown>
type Change<T = unknown> = { from: T; to: T }
const q = (text: unknown) => `“${String(text)}”`
const status = (s: unknown) => STATUS_LABELS[s as TaskStatus] ?? String(s)
const lower = (s: unknown) => String(s).toLowerCase()

function describeTaskChanges(changes: Meta): string[] {
  const parts: string[] = []
  const c = changes as Record<string, Change<any> | { changed: true }>
  if ('title' in c) parts.push(`renamed it from ${q((c.title as Change).from)}`)
  if ('assignee' in c) {
    const to = (c.assignee as Change<{ name: string } | null>).to
    parts.push(to ? `assigned it to ${to.name}` : 'unassigned it')
  }
  if ('status' in c) parts.push(`moved it to ${status((c.status as Change).to)}`)
  if ('priority' in c) parts.push(`priority ${lower((c.priority as Change).from)} → ${lower((c.priority as Change).to)}`)
  if ('dueDate' in c) {
    const to = (c.dueDate as Change<string | null>).to
    parts.push(to ? `due date → ${formatDueDate(to)}` : 'removed the due date')
  }
  if ('description' in c) parts.push('edited the description')
  if ('labels' in c) parts.push('changed the labels')
  return parts
}

export function describeActivity(entry: Pick<ActivityEntry, 'action' | 'metadata' | 'actor'>): string {
  const m = entry.metadata
  const user = m.user as { id: number; name: string } | undefined
  switch (entry.action) {
    case 'task.created':
      return `created task ${q(m.title)}`
    case 'task.moved':
      return `moved ${q(m.title)} from ${status(m.from)} to ${status(m.to)}`
    case 'task.updated': {
      const parts = describeTaskChanges((m.changes as Meta) ?? {})
      return `updated ${q(m.title)}${parts.length ? `: ${parts.join(', ')}` : ''}`
    }
    case 'task.deleted':
      return `deleted task ${q(m.title)}`
    case 'comment.added':
      return `commented on ${q(m.taskTitle)}: ${q(m.excerpt)}`
    case 'comment.deleted':
      return `deleted a comment on ${q(m.taskTitle)}`
    case 'attachment.added':
      return `attached ${q(m.filename)} to ${q(m.taskTitle)}`
    case 'attachment.deleted':
      return `removed ${q(m.filename)} from ${q(m.taskTitle)}`
    case 'project.created':
      return 'created the project'
    case 'project.updated': {
      const changes = (m.changes as Meta) ?? {}
      return 'name' in changes ? `renamed the project to ${q(m.name)}` : 'edited the project description'
    }
    case 'project.archived':
      return 'archived the project'
    case 'project.unarchived':
      return 'un-archived the project'
    case 'member.added':
      return `added ${user?.name} as ${lower(m.role)}`
    case 'member.role_changed':
      return `made ${user?.name} ${lower(m.to)}`
    case 'member.removed':
      return m.left ? 'left the project' : `removed ${user?.name}`
    default:
      return entry.action // unknown (newer) action: still show something
  }
}

// "just now", "5 minutes ago", "yesterday", in the viewer's language
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ]
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  }
  return rtf.format(0, 'second') // "now"
}

// Re-fetch the history feeds after a change. A DELETED task's own history
// would answer 404, so pass its id to skip that one (e.g. its panel is still
// open for a moment while it closes).
export function refreshActivity(queryClient: QueryClient, { deletedTaskId }: { deletedTaskId?: number | null } = {}) {
  return queryClient.invalidateQueries({
    queryKey: ['activity'],
    predicate: (query) => !(deletedTaskId && query.queryKey[1] === 'task' && query.queryKey[2] === deletedTaskId),
  })
}
