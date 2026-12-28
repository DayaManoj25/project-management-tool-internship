import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Crown, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Avatar } from '../components/Avatar'
import { PageHeader } from '../components/PageHeader'
import { ApiError, api } from '../lib/api'
import { PRESENCE, STATUS_DOTS, STATUS_LABELS, dueLabel } from '../lib/format'
import type { TeamBoard, UserSummary, UserTask } from '../lib/types'
import { NotFoundPage } from './NotFoundPage'

type Member = TeamBoard['members'][number]

// THE TEAM BOARD: a card per member (who they are, who they report to, their
// status and workload). Clicking a card opens a side panel with their tasks.
export function TeamBoardPage() {
  const teamId = Number(useParams().teamId)
  const validId = Number.isInteger(teamId) && teamId > 0
  const [selected, setSelected] = useState<UserSummary | null>(null)

  const { data, error } = useQuery({
    queryKey: ['team-board', teamId],
    queryFn: ({ signal }) => api<{ board: TeamBoard }>(`/teams/${teamId}/board`, { signal }),
    enabled: validId,
  })

  if (!validId || (error instanceof ApiError && error.status === 404)) return <NotFoundPage what="team" />
  if (error) return <p role="alert" className="p-6 text-danger">Could not load the team: {error.message}</p>
  if (!data) return <p className="p-6 text-muted">Loading team…</p>

  const { board } = data
  return (
    <div>
      <PageHeader
        title={board.name}
        subtitle={
          <Link to="/teams" className="inline-flex items-center gap-1 hover:text-ink">
            <ArrowLeft size={14} aria-hidden /> All teams · {board.members.length} members
          </Link>
        }
      />
      <ul aria-label="Team members" className="grid gap-4 p-6 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {board.members.map((member) => (
          <li key={member.user.id}>
            <MemberCard member={member} onOpen={() => setSelected(member.user)} />
          </li>
        ))}
      </ul>
      {selected && <MemberTasksPanel user={selected} onClose={() => setSelected(null)} />}
    </div>
  )
}

function MemberCard({ member, onOpen }: { member: Member; onOpen: () => void }) {
  const { user, designation, isLead, reportsTo, tasks } = member
  const presence = PRESENCE[user.status]
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${user.name}: open tasks and workload`}
      className="w-full rounded-2xl border border-line bg-surface p-5 text-left transition hover:border-accent"
    >
      <div className="flex items-start gap-3">
        <Avatar user={user} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-semibold">{user.name}</span>
            {isLead && <Crown size={14} className="shrink-0 text-warn" aria-label="Team lead" />}
          </div>
          <div className="truncate text-sm text-muted">{designation}</div>
        </div>
        {/* Presence: dot + text, never colour alone */}
        <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">
          <span className={`h-1.5 w-1.5 rounded-full ${presence.dot}`} aria-hidden />
          {presence.label}
        </span>
      </div>

      <div className="mt-4 flex items-center gap-2 text-xs text-muted">
        {reportsTo ? (
          <>
            Reports to <Avatar user={reportsTo} size="sm" /> <span className="text-ink">{reportsTo.name}</span>
          </>
        ) : (
          'Top of the org chart'
        )}
      </div>

      {/* Workload: four small figures */}
      <dl className="mt-4 grid grid-cols-4 gap-2 border-t border-line pt-4 text-center">
        <Figure label="Assigned" value={tasks.assigned} />
        <Figure label="In progress" value={tasks.inProgress} />
        <Figure label="Done" value={tasks.done} />
        <Figure label="Overdue" value={tasks.overdue} critical={tasks.overdue > 0} />
      </dl>
    </button>
  )
}

function Figure({ label, value, critical = false }: { label: string; value: number; critical?: boolean }) {
  return (
    <div>
      <dd className={`text-lg font-semibold tabular-nums ${critical ? 'text-danger' : ''}`}>
        {critical && <AlertTriangle size={12} className="mr-0.5 inline align-baseline" aria-hidden />}
        {value}
      </dd>
      <dt className="text-[11px] text-muted">{label}</dt>
    </div>
  )
}

// Side panel with one person's tasks. The backend only returns tasks in
// projects the VIEWER is a member of, so private project titles never show up.
function MemberTasksPanel({ user, onClose }: { user: UserSummary; onClose: () => void }) {
  const { data, isPending, error } = useQuery({
    queryKey: ['user-tasks', user.id],
    queryFn: ({ signal }) => api<{ tasks: UserTask[] }>(`/users/${user.id}/tasks`, { signal }),
  })

  // Escape closes the panel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <aside
      role="dialog"
      aria-label={`${user.name}'s tasks`}
      className="fixed inset-y-0 right-0 z-20 flex w-full max-w-md flex-col border-l border-line bg-sidebar shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <div className="flex items-center gap-3">
          <Avatar user={user} />
          <h2 className="font-semibold">{user.name}'s tasks</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-ink"
        >
          <X size={18} aria-hidden />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-5">
        <p className="mb-4 text-xs text-muted">Only tasks in projects you are a member of are listed.</p>
        {isPending ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : error ? (
          <p role="alert" className="text-sm text-danger">
            {error.message}
          </p>
        ) : data.tasks.length === 0 ? (
          <p className="text-sm text-muted">No tasks you can see.</p>
        ) : (
          <ul className="space-y-2">
            {data.tasks.map((t) => {
              const due = t.dueDate ? dueLabel(t.dueDate, t.status) : null
              return (
                <li key={t.id} className="rounded-xl border border-line bg-surface p-3">
                  <div className="flex items-start gap-2">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[t.status]}`} aria-hidden />
                    <span className="min-w-0 flex-1 text-sm font-medium">{t.title}</span>
                    {due && <span className={`shrink-0 text-xs ${due.overdue ? 'text-danger' : 'text-muted'}`}>{due.text}</span>}
                  </div>
                  <div className="mt-1 pl-4 text-xs text-muted">
                    {STATUS_LABELS[t.status]}
                    {t.parentTaskId && ' · subtask'} ·{' '}
                    <Link to={`/projects/${t.project.id}`} className="hover:text-accent">
                      {t.project.name}
                    </Link>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </aside>
  )
}
