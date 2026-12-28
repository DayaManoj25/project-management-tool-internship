import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { Avatar } from '../components/Avatar'
import { KanbanBoard } from '../features/board/KanbanBoard'
import { ApiError, api } from '../lib/api'
import type { ProjectDetail, Task } from '../lib/types'
import { NotFoundPage } from './NotFoundPage'

export function BoardPage() {
  const projectId = Number(useParams().projectId)
  const validId = Number.isInteger(projectId) && projectId > 0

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
  })

  // 404 = doesn't exist OR not a member (the backend doesn't tell us which, on purpose)
  const notFound = [project.error, tasks.error].some((e) => e instanceof ApiError && e.status === 404)
  if (!validId || notFound) return <NotFoundPage what="project" />

  const error = project.error ?? tasks.error
  if (error) return <p role="alert" className="text-red-700">Could not load the board: {error.message}</p>
  // Checking the data itself (not isPending) lets TypeScript know both are loaded below
  if (!project.data || !tasks.data) return <p className="text-slate-500">Loading board…</p>

  const p = project.data.project
  const archived = p.status === 'ARCHIVED'

  return (
    <div>
      <Link to="/projects" className="text-sm text-indigo-700 hover:underline">
        ← All projects
      </Link>
      <div className="mt-2 mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{p.name}</h1>
          <p className="text-sm text-slate-500">{p.workspace.name}</p>
        </div>
        <div className="flex -space-x-1" aria-label="Project members">
          {p.members.map((m) => (
            <span key={m.userId} className="rounded-full ring-2 ring-white">
              <Avatar user={m.user} />
            </span>
          ))}
        </div>
      </div>
      {archived && (
        <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          This project is archived: the board is read-only.
        </p>
      )}
      <KanbanBoard projectId={p.id} tasks={tasks.data.tasks} readOnly={archived} />
    </div>
  )
}
