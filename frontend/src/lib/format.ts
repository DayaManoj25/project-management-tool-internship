import type { LeaveStatus, PresenceStatus, TaskPriority, TaskStatus } from './types'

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

// With the year, for text without other context: "Apr 1, 2030"
export function formatFullDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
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

// "Jan 4" or "Jan 4 – Jan 6" for calendar-date ranges (UTC, see formatDueDate)
export function formatDateRange(start: string, end: string): string {
  return start.slice(0, 10) === end.slice(0, 10) ? formatDueDate(start) : `${formatDueDate(start)} – ${formatDueDate(end)}`
}

// Today as "YYYY-MM-DD" in the viewer's own calendar (for date inputs and API windows)
export function todayIso(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
}

// Working days (Mon-Fri) between two "YYYY-MM-DD" dates, both included.
// Same rule as the backend; used only for a live preview, the server decides.
export function countWorkingDays(start: string, end: string): number {
  let count = 0
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
    const day = new Date(t).getUTCDay()
    if (day !== 0 && day !== 6) count++
  }
  return count
}

export const LEAVE_STATUS: Record<LeaveStatus, { label: string; className: string }> = {
  PENDING: { label: 'Pending', className: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' },
  APPROVED: { label: 'Approved', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' },
  REJECTED: { label: 'Rejected', className: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' },
  CANCELLED: { label: 'Cancelled', className: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
}

// File sizes for people: 532 B, 12.4 KB, 3.1 MB (1 KB = 1024 bytes)
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  const mb = kb / 1024
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// The job schedules (cron patterns) in words, for the patterns we use:
//   "0 8 * * *"   -> "Every day at 08:00"
//   "0 7 * * 1-5" -> "Weekdays at 07:00"
//   "5 0 1 1 *"   -> "Every year on 1 January at 00:05"
// Anything else is shown as the raw pattern.
export function describeCron(pattern: string): string {
  const [min, hour, day, month, weekday] = pattern.split(' ')
  if (!/^\d+$/.test(min ?? '') || !/^\d+$/.test(hour ?? '')) return pattern
  const time = `${hour!.padStart(2, '0')}:${min!.padStart(2, '0')}`
  if (day === '*' && month === '*' && weekday === '*') return `Every day at ${time}`
  if (day === '*' && month === '*' && weekday === '1-5') return `Weekdays at ${time}`
  if (/^\d+$/.test(day ?? '') && /^\d+$/.test(month ?? '') && weekday === '*' && MONTHS[Number(month) - 1]) {
    return `Every year on ${Number(day)} ${MONTHS[Number(month) - 1]} at ${time}`
  }
  return pattern
}
