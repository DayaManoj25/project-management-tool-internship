import { useQuery } from '@tanstack/react-query'
import { FolderKanban, ListTodo, Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { PageHeader, primaryButton } from '../components/PageHeader'
import { CreateProjectPanel } from '../features/projects/CreateProjectPanel'
import { api } from '../lib/api'
import type { ProjectList } from '../lib/types'

export function ProjectsPage() {
  const { state } = useAuth()
  // A project needs a workspace you own, and only managers and admins can create
  // those. (The server checks the workspace; this only hides the button.)
  const canCreate = state.status === 'authenticated' && state.user.role !== 'MEMBER'
  const [creating, setCreating] = useState(false)

  // TanStack Query: fetches, caches under the key ['projects'], and tracks
  // loading / error states for us. Revisiting the page shows the cached list
  // instantly while it re-checks the server in the background.
  const { data, isPending, error } = useQuery({
    queryKey: ['projects'],
    queryFn: ({ signal }) => api<ProjectList>('/projects?pageSize=100', { signal }),
  })

  return (
    <div>
      <PageHeader
        title="Your projects"
        subtitle={data ? `${data.total} project${data.total === 1 ? '' : 's'}` : undefined}
        actions={
          canCreate && (
            <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden /> New project
            </button>
          )
        }
      />
      {creating && <CreateProjectPanel onClose={() => setCreating(false)} />}
      <div className="p-6">
        {isPending ? (
          <p className="text-muted">Loading projects…</p>
        ) : error ? (
          <p role="alert" className="text-danger">
            Could not load projects: {error.message}
          </p>
        ) : data.projects.length === 0 ? (
          <p className="text-muted">
            {canCreate
              ? 'No projects yet. Create your first one with “New project”.'
              : 'You are not in any project yet. Ask a project owner to add you, then reload this page.'}
          </p>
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
                      <ListTodo size={14} aria-hidden /> {project._count.tasks} task{project._count.tasks === 1 ? '' : 's'}
                    </span>
                    <span className="flex items-center gap-1">
                      <Users size={14} aria-hidden /> {project._count.members} member{project._count.members === 1 ? '' : 's'}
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
