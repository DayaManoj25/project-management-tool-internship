import { formatDateRange } from './format'
import type { AppNotification } from './types'

// What a notification says and where clicking it goes (pure, tested)

type Payload = {
  actor?: { name: string }
  title?: string
  excerpt?: string
  leaveType?: string
  startDate?: string
  endDate?: string
  note?: string | null
  taskId?: number
  projectId?: number
  // from the background jobs
  daysOverdue?: number
  overdue?: number
  dueToday?: number
  dueSoon?: number
  year?: number
  balances?: { leaveType: string; total: number }[]
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function describeNotification(n: Pick<AppNotification, 'type' | 'payload'>): { text: string; href: string } {
  const p = n.payload as Payload
  const who = p.actor?.name ?? 'Someone'
  const task = `“${p.title}”`
  const dates = p.startDate && p.endDate ? formatDateRange(p.startDate, p.endDate) : ''
  const taskHref = `/projects/${p.projectId}?task=${p.taskId}` // opens the task panel
  switch (n.type) {
    case 'task.assigned':
      return { text: `${who} assigned you to ${task}`, href: taskHref }
    case 'comment.mention':
      return { text: `${who} mentioned you on ${task}: “${p.excerpt}”`, href: taskHref }
    case 'comment.on_your_task':
      return { text: `${who} commented on your task ${task}: “${p.excerpt}”`, href: taskHref }
    case 'leave.requested':
      return { text: `${who} requested ${p.leaveType} (${dates})`, href: '/leave?tab=approvals' }
    case 'leave.approved':
      return { text: `${who} approved your ${p.leaveType} (${dates})${p.note ? `: “${p.note}”` : ''}`, href: '/leave' }
    case 'leave.rejected':
      return { text: `${who} rejected your ${p.leaveType} (${dates})${p.note ? `: “${p.note}”` : ''}`, href: '/leave' }
    // ---- from the background worker (no actor: "the system") ----
    case 'task.overdue':
      return { text: `${task} is overdue by ${plural(p.daysOverdue ?? 0, 'day')}`, href: taskHref }
    case 'digest.daily': {
      const parts = [
        p.overdue ? `${p.overdue} overdue` : '',
        p.dueToday ? `${p.dueToday} due today` : '',
        p.dueSoon ? `${p.dueSoon} due in the next 7 days` : '',
      ].filter(Boolean)
      return { text: `Your tasks today: ${parts.join(', ')}`, href: '/' }
    }
    case 'leave.balances_ready': {
      const list = (p.balances ?? []).map((b) => `${b.leaveType} ${plural(b.total, 'day')}`).join(', ')
      return { text: `Your ${p.year} leave balances are ready: ${list}`, href: '/leave' }
    }
    default:
      return { text: n.type, href: '/' }
  }
}
