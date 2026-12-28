import { useQuery } from '@tanstack/react-query'
import { FolderKanban, ListTodo, Users } from 'lucide-react'
import { Link } from 'react-router'
import { PageHeader } from '../components/PageHeader'
import { api } from '../lib/api'
import type { ProjectList } from '../lib/types'

export function ProjectsPage() {
  // TanStack Query: fetches, caches under the key ['projects'], and tracks
  // loading / error states for us. Revisiting the page shows the cached list
  // instantly while it re-checks the server in the background.
  const { data, isPending, error } = useQuery({
    queryKey: ['projects'],
    queryFn: ({ signal }) => api<ProjectList>('/projects?pageSize=100', { signal }),
  })

  return (
    <div>
      <PageHeader title="Your projects" subtitle={data ? `${data.total} project${data.total === 1 ? '' : 's'}` : undefined} />
      <div className="p-6">
        {isPending ? (
          <p className="text-muted">Loading projects…</p>
        ) : error ? (
          <p role="alert" className="text-danger">
            Could not load projects: {error.message}
          </p>
        ) : data.projects.length === 0 ? (
          <p className="text-muted">You are not a member of any project yet.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.projects.map((project) => (
              <li key={project.id}>
                <Link
                  to={`/projects/${project.id}`}
                  className="flex h-full flex-col rounded-2xl border border-line bg-surface p-5 transition hover:border-accent"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <FolderKanban size={18} aria-hidden />
                    </span>
                    {project.status === 'ARCHIVED' && (
                      <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs text-muted">Archived</span>
                    )}
                  </div>
                  <h2 className="mt-4 font-semibold">{project.name}</h2>
                  <p className="text-xs text-muted">{project.workspace.name}</p>
                  {project.description && <p className="mt-2 line-clamp-2 text-sm text-muted">{project.description}</p>}
                  <p className="mt-auto flex items-center gap-4 pt-4 text-xs text-muted">
                    <span className="flex items-center gap-1">
                      <ListTodo size={14} aria-hidden /> {project._count.tasks} tasks
                    </span>
                    <span className="flex items-center gap-1">
                      <Users size={14} aria-hidden /> {project._count.members} members
                    </span>
                    {project.myRole && <span className="ml-auto">you: {project.myRole.toLowerCase()}</span>}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
