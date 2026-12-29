import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlarmClock,
  AtSign,
  Bell,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  ListChecks,
  MessageSquare,
  UserPlus,
} from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { SidePanel } from '../../components/SidePanel'
import { timeAgo } from '../../lib/activity'
import { api } from '../../lib/api'
import { describeNotification } from '../../lib/notifications'
import type { AppNotification, NotificationPage } from '../../lib/types'

const ICONS: Record<string, typeof Bell> = {
  'task.assigned': UserPlus,
  'comment.mention': AtSign,
  'comment.on_your_task': MessageSquare,
  'leave.requested': CalendarClock,
  'leave.approved': CalendarCheck,
  'leave.rejected': CalendarX,
  'task.overdue': AlarmClock,
  'digest.daily': ListChecks,
  'leave.balances_ready': CalendarPlus,
}

// The bell in the sidebar: unread count + a panel with the latest notifications.
// No polling: the live-update connection says when to re-fetch (RealtimeProvider).
export function NotificationsBell() {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: ({ signal }) => api<NotificationPage>('/notifications?pageSize=30', { signal }),
  })
  const unread = data?.unreadCount ?? 0
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['notifications'] })

  const markRead = useMutation({ mutationFn: (id: number) => api(`/notifications/${id}/read`, { method: 'POST' }), onSuccess: refresh })
  const markAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: refresh })

  function openNotification(n: AppNotification) {
    if (!n.read) markRead.mutate(n.id)
    setOpen(false)
    void navigate(describeNotification(n).href)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
        title="Notifications"
        className="relative flex h-10 w-10 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-ink"
      >
        <Bell size={18} aria-hidden />
        {unread > 0 && (
          <span
            className="absolute top-1 right-1 min-w-4 rounded-full bg-accent-bg px-1 text-center text-[10px] leading-4 font-semibold text-white"
            aria-hidden
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <SidePanel title="Notifications" onClose={() => setOpen(false)}>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted">{unread === 0 ? 'All caught up' : `${unread} unread`}</p>
            {unread > 0 && (
              <button type="button" onClick={() => markAll.mutate()} className="text-sm text-accent hover:underline">
                Mark all as read
              </button>
            )}
          </div>
          {!data || data.notifications.length === 0 ? (
            <p className="text-sm text-muted">No notifications yet.</p>
          ) : (
            <ul className="space-y-1">
              {data.notifications.map((n) => {
                const Icon = ICONS[n.type] ?? Bell
                const { text } = describeNotification(n)
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openNotification(n)}
                      className={`flex w-full gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-surface-2 ${n.read ? 'text-muted' : 'text-ink'}`}
                    >
                      <Icon size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block">{text}</span>
                        <span className="mt-0.5 block text-xs text-faint">{timeAgo(n.createdAt)}</span>
                      </span>
                      {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent-bg" aria-label="Unread" />}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </SidePanel>
      )}
    </>
  )
}
