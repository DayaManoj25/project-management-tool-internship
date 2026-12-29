import { formatDateRange } from './format'
import type { AppNotification } from './types'

// What a notification says and where clicking it goes (pure, tested)

type Payload = { actor?: { name: string }; title?: string; excerpt?: string; leaveType?: string; startDate?: string; endDate?: string; note?: string | null; taskId?: number; projectId?: number }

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
    default:
      return { text: n.type, href: '/' }
  }
}
