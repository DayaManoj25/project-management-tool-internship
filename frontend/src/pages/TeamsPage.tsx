import { useQuery } from '@tanstack/react-query'
import { Users } from 'lucide-react'
import { Link } from 'react-router'
import { Avatar } from '../components/Avatar'
import { PageHeader } from '../components/PageHeader'
import { api } from '../lib/api'
import type { TeamListItem } from '../lib/types'

export function TeamsPage() {
  const { data, isPending, error } = useQuery({
    queryKey: ['teams'],
    queryFn: ({ signal }) => api<{ teams: TeamListItem[] }>('/teams', { signal }),
  })

  return (
    <div>
      <PageHeader title="Teams" subtitle="Open a team to see its board: who is who, and everyone's workload" />
      <div className="p-6">
        {isPending ? (
          <p className="text-muted">Loading teams…</p>
        ) : error ? (
          <p role="alert" className="text-danger">
            Could not load teams: {error.message}
          </p>
        ) : data.teams.length === 0 ? (
          <p className="text-muted">No teams yet. An admin can create them.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.teams.map((team) => (
              <li key={team.id}>
                <Link
                  to={`/teams/${team.id}`}
                  className="block rounded-2xl border border-line bg-surface p-5 transition hover:border-accent"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-semibold">{team.name}</h2>
                    <span className="flex items-center gap-1 text-xs text-muted">
                      <Users size={14} aria-hidden /> {team._count.members} members
                    </span>
                  </div>
                  <div className="mt-4 flex items-center gap-2 text-sm">
                    <Avatar user={team.lead} size="sm" />
                    <span className="text-muted">
                      Lead: <span className="text-ink">{team.lead.name}</span>
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
