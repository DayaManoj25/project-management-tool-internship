import { useQuery } from '@tanstack/react-query'
import { Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { Avatar } from '../components/Avatar'
import { PageHeader, primaryButton } from '../components/PageHeader'
import { CreateTeamPanel } from '../features/teams/CreateTeamPanel'
import { api } from '../lib/api'
import type { TeamListItem } from '../lib/types'

export function TeamsPage() {
  const { state } = useAuth()
  const isAdmin = state.status === 'authenticated' && state.user.role === 'ADMIN'
  const [creating, setCreating] = useState(false)
  const { data, isPending, error } = useQuery({
    queryKey: ['teams'],
    queryFn: ({ signal }) => api<{ teams: TeamListItem[] }>('/teams', { signal }),
  })

  return (
    <div>
      <PageHeader
        title="Teams"
        subtitle="Open a team to see its board: who is who, and everyone's workload"
        actions={
          isAdmin && (
            <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden /> New team
            </button>
          )
        }
      />
      <div className="p-6">
        {isPending ? (
          <p className="text-muted">Loading teams…</p>
        ) : error ? (
          <p role="alert" className="text-danger">
            Could not load teams: {error.message}
          </p>
        ) : data.teams.length === 0 ? (
          <p className="text-muted">
            {isAdmin ? 'No teams yet. Create the first one with “New team”.' : 'No teams yet. An admin can create them.'}
          </p>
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
                      <Users size={14} aria-hidden /> {team._count.members} {team._count.members === 1 ? 'member' : 'members'}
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
      {creating && <CreateTeamPanel onClose={() => setCreating(false)} />}
    </div>
  )
}
