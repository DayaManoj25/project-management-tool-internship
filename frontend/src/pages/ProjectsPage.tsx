import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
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

  if (isPending) return <p className="text-slate-500">Loading projects…</p>
  if (error) return <p role="alert" className="text-red-700">Could not load projects: {error.message}</p>

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">Your projects</h1>
      {data.projects.length === 0 ? (
        <p className="text-slate-500">You are not a member of any project yet.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.projects.map((project) => (
            <li key={project.id}>
              <Link
                to={`/projects/${project.id}`}
                className="block h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-indigo-300 hover:shadow"
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold">{project.name}</h2>
                  {project.status === 'ARCHIVED' && (
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Archived</span>
                  )}
                </div>
                <p className="text-xs text-slate-500">{project.workspace.name}</p>
                {project.description && <p className="mt-2 line-clamp-2 text-sm text-slate-600">{project.description}</p>}
                <p className="mt-3 text-xs text-slate-500">
                  {project._count.tasks} tasks · {project._count.members} members
                  {project.myRole && ` · you: ${project.myRole.toLowerCase()}`}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
