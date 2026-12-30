import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, History, Plus, Search, UserRound, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { Avatar } from '../components/Avatar'
import { PageHeader, ghostButton, primaryButton } from '../components/PageHeader'
import { ProjectActivityPanel } from '../features/activity/ProjectActivityPanel'
import { KanbanBoard } from '../features/board/KanbanBoard'
import { TaskPanel } from '../features/board/TaskPanel'
import { MembersPanel } from '../features/projects/MembersPanel'
import { ApiError, api } from '../lib/api'
import type { ProjectDetail, Task, TaskPriority, TaskStatus } from '../lib/types'
import { LiveIndicator } from '../realtime/LiveIndicator'
import { useProjectChannel } from '../realtime/useProjectChannel'
import { NotFoundPage } from './NotFoundPage'

const PRIORITIES: TaskPriority[] = ['URGENT', 'HIGH', 'MEDIUM', 'LOW']

export function BoardPage() {
  const projectId = Number(useParams().projectId)
  const validId = Number.isInteger(projectId) && projectId > 0
  const { state } = useAuth()
  const me = state.status === 'authenticated' ? state.user.id : null

  // Toolbar filters (client-side: the board already has every card)
  const [search, setSearch] = useState('')
  const [onlyMine, setOnlyMine] = useState(false)
  const [priority, setPriority] = useState<TaskPriority | ''>('')
  const [addFormStatus, setAddFormStatus] = useState<TaskStatus | null>(null)
  // ?task=42 (e.g. from a notification) opens that task's panel
  const [searchParams, setSearchParams] = useSearchParams()
  const openTaskId = Number(searchParams.get('task')) || null
  const setOpenTaskId = (id: number | null) =>
    setSearchParams((params) => {
      if (id) params.set('task', String(id))
      else params.delete('task')
      return params
    })
  const [activityOpen, setActivityOpen] = useState(false)
  const [membersOpen, setMembersOpen] = useState(false)
  // Live updates: other people's changes to this board appear without a reload
  useProjectChannel(validId ? projectId : null)

  // Two independent queries, fetched in parallel. Their keys ['project', id]
  // and ['tasks', id] let other code refresh exactly this data (e.g. after a move).
  const project = useQuery({
    queryKey: ['project', projectId],
    queryFn: ({ signal }) => api<{ project: ProjectDetail }>(`/projects/${projectId}`, { signal }),
    enabled: validId,
  })
  const tasks = useQuery({
    queryKey: ['tasks', projectId],
    queryFn: ({ signal }) => api<{ tasks: Task[] }>(`/projects/${projectId}/tasks`, { signal }),
    enabled: validId,
    // Coming back to the board: nobody told us what changed while it was closed
    refetchOnMount: 'always',
  })

  const filtering = search.trim() !== '' || onlyMine || priority !== ''
  const visibleTasks = useMemo(() => {
    const all = tasks.data?.tasks ?? []
    const needle = search.trim().toLowerCase()
    return all.filter(
      (t) =>
        (!needle || t.title.toLowerCase().includes(needle)) &&
        (!onlyMine || t.assignee?.id === me) &&
        (!priority || t.priority === priority),
    )
  }, [tasks.data, search, onlyMine, priority, me])

  // 404 = doesn't exist OR not a member (the backend doesn't tell us which, on purpose)
  const notFound = [project.error, tasks.error].some((e) => e instanceof ApiError && e.status === 404)
  if (!validId || notFound) return <NotFoundPage what="project" />

  const error = project.error ?? tasks.error
  // Only without data: a refresh that fails must not close an open panel and
  // lose what someone typed in it
  if (error && !(project.data && tasks.data))
    return (
      <p role="alert" className="p-6 text-danger">
        Could not load the board: {error.message}
      </p>
    )
  // Checking the data itself (not isPending) lets TypeScript know both are loaded below
  if (!project.data || !tasks.data) return <p className="p-6 text-muted">Loading board…</p>

  const p = project.data.project
  const archived = p.status === 'ARCHIVED'
  const openTask = tasks.data.tasks.find((t) => t.id === openTaskId)

  return (
    <div>
      <PageHeader
        title={p.name}
        subtitle={
          <Link to="/projects" className="inline-flex items-center gap-1 hover:text-ink">
            <ArrowLeft size={14} aria-hidden /> All projects · {p.workspace.name}
          </Link>
        }
        actions={
          <>
            <LiveIndicator />
            {/* Small gaps, not overlap: overlapping initials hide letters ("LM" -> "LI") */}
            <button
              type="button"
              onClick={() => setMembersOpen(true)}
              aria-label={`Members (${p.members.length})`}
              title="Members"
              className="mr-2 flex items-center gap-1 rounded-xl p-1.5 hover:bg-surface-2"
            >
              {p.members.slice(0, 5).map((m) => (
                <Avatar key={m.userId} user={m.user} size="sm" />
              ))}
              {p.members.length > 5 && <span className="text-xs text-muted">+{p.members.length - 5}</span>}
              <Users size={16} className="ml-1 text-muted" aria-hidden />
            </button>
            <button type="button" className={ghostButton} onClick={() => setActivityOpen(true)}>
              <History size={16} aria-hidden /> Activity
            </button>
            {!archived && (
              <button type="button" className={primaryButton} onClick={() => setAddFormStatus('TODO')}>
                <Plus size={16} aria-hidden /> Add task
              </button>
            )}
          </>
        }
      />

      {/* Toolbar: search + quick filters */}
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-3">
        <label className="flex min-w-56 flex-1 items-center gap-2 text-sm text-muted">
          <Search size={16} aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            className="w-full bg-transparent py-1 text-ink placeholder:text-faint focus:outline-none"
          />
        </label>
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as TaskPriority | '')}
          aria-label="Filter by priority"
          className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm text-ink"
        >
          <option value="">All priorities</option>
          {PRIORITIES.map((pr) => (
            <option key={pr} value={pr}>
              {pr.charAt(0) + pr.slice(1).toLowerCase()}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={onlyMine}
          onClick={() => setOnlyMine((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${
            onlyMine ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-ink'
          }`}
        >
          <UserRound size={14} aria-hidden /> Me
        </button>
      </div>

      <div className="space-y-4 p-6">
        {archived && (
          <p className="rounded-xl bg-warn-soft px-4 py-2 text-sm text-warn">This project is archived: the board is read-only.</p>
        )}
        {filtering && !archived && (
          <p className="text-xs text-muted">
            Showing {visibleTasks.length} of {tasks.data.tasks.length} tasks. Clear the filters to drag cards.
          </p>
        )}
        <KanbanBoard
          projectId={p.id}
          tasks={visibleTasks}
          readOnly={archived}
          dragDisabled={filtering}
          addFormStatus={addFormStatus}
          onAddFormStatusChange={setAddFormStatus}
          onOpenTask={(task) => setOpenTaskId(task.id)}
        />
      </div>
      {membersOpen && <MembersPanel key={p.id} project={p} onClose={() => setMembersOpen(false)} />}
      {activityOpen && <ProjectActivityPanel projectId={p.id} onClose={() => setActivityOpen(false)} />}
      {openTask && (
        // key: a different task gets a fresh form (no leftover edits)
        <TaskPanel
          key={openTask.id}
          task={openTask}
          members={p.members}
          projectId={p.id}
          readOnly={archived}
          onClose={() => setOpenTaskId(null)}
        />
      )}
    </div>
  )
}
