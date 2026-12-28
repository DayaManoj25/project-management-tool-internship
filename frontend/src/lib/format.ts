import type { PresenceStatus, TaskPriority, TaskStatus } from './types'

// "Maya Patel" -> "MP"
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase()
}

// Due dates are calendar dates sent as "2027-01-31T00:00:00.000Z". Format in
// UTC so the day never shifts with the viewer's time zone.
export function formatDueDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

// Overdue = due date before TODAY (local calendar day) and not done yet
export function isOverdue(dueDate: string | null, status: TaskStatus, today = new Date()): boolean {
  if (!dueDate || status === 'DONE') return false
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return dueDate.slice(0, 10) < todayKey
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  IN_REVIEW: 'In review',
  DONE: 'Done',
}

// Priority badges: a light tint in light mode, a deep tint with light text in dark mode
export const PRIORITY_STYLES: Record<TaskPriority, string> = {
  LOW: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300',
  MEDIUM: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  HIGH: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  URGENT: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
}

// The dot in each column header pill. The column NAME is always written next
// to it, so the colour is a helper, never the only signal.
export const STATUS_DOTS: Record<TaskStatus, string> = {
  TODO: 'bg-zinc-400',
  IN_PROGRESS: 'bg-amber-400',
  IN_REVIEW: 'bg-blue-400',
  DONE: 'bg-emerald-400',
}

// Presence on the Team Board: always a coloured dot PLUS a text label
export const PRESENCE: Record<PresenceStatus, { label: string; dot: string }> = {
  AVAILABLE: { label: 'Available', dot: 'bg-emerald-400' },
  BUSY: { label: 'Busy', dot: 'bg-amber-400' },
  ON_LEAVE: { label: 'On leave', dot: 'bg-zinc-400' },
}

// "Due today" / "Overdue · Dec 12" / "Due Dec 18" for a card's top-right corner
export function dueLabel(dueDate: string, status: TaskStatus, today = new Date()): { text: string; overdue: boolean } {
  const overdue = isOverdue(dueDate, status, today)
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  if (overdue) return { text: `Overdue · ${formatDueDate(dueDate)}`, overdue }
  if (dueDate.slice(0, 10) === todayKey && status !== 'DONE') return { text: 'Due today', overdue }
  return { text: `Due ${formatDueDate(dueDate)}`, overdue }
}
