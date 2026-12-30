import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { ghostButton, primaryButton } from '../../components/PageHeader'
import { PanelMessages } from '../../components/PanelMessages'
import { SidePanel } from '../../components/SidePanel'
import { api, formError } from '../../lib/api'
import { panelInput } from '../../lib/form-styles'
import type { User } from '../../lib/types'
import { PeopleSearch } from '../people/PeopleSearch'

// New team (admins). It starts with its lead, who becomes the first member;
// afterwards the team's page opens, where "Manage team" adds the others.
export function CreateTeamPanel({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [lead, setLead] = useState<User | null>(null)
  const [leadTitle, setLeadTitle] = useState('Team Lead')
  const [changedLead, setChangedLead] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: (body: { name: string; leadId: number; leadDesignation: string }) =>
      api<{ team: { id: number } }>('/teams', { method: 'POST', body }),
    // Also after a refusal: the lead may have joined another team meanwhile
    onSettled: () => {
      for (const key of ['teams', 'org-chart', 'users']) void queryClient.invalidateQueries({ queryKey: [key] })
    },
  })

  function close() {
    // Closing now could lead to a second try and two teams
    if (create.isPending) return
    if ((name || lead) && !window.confirm('Discard this team?')) return
    onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (create.isPending) return
    // Only spaces passes "required", and the lead isn't a form field at all
    const missing = !name.trim() ? 'Enter a team name' : !lead ? 'Choose a team lead' : !leadTitle.trim() ? 'Enter a job title' : null
    setProblem(missing)
    if (missing || !lead) return
    create.mutate(
      { name: name.trim(), leadId: lead.id, leadDesignation: leadTitle.trim() },
      { onSuccess: ({ team }) => void navigate(`/teams/${team.id}`) },
    )
  }

  const error = problem ?? (create.error && formError(create.error))
  return (
    <SidePanel title="New team" onClose={close}>
      <form onSubmit={submit} aria-label="New team" className="space-y-5 text-sm">
        <PanelMessages error={error} done="" />
        <label className="block">
          <span className="font-medium">Team name</span>
          <input required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={panelInput} />
        </label>

        <section aria-labelledby="team-lead">
          <h3 id="team-lead" className="mb-1.5 font-medium">
            Team lead
          </h3>
          {lead ? (
            <div className="flex items-center gap-3">
              <Avatar user={lead} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{lead.name}</p>
                <p className="truncate text-xs text-muted">{lead.email}</p>
              </div>
              <button
                type="button"
                autoFocus
                disabled={create.isPending}
                className={ghostButton}
                aria-label={`Change team lead (now ${lead.name})`}
                onClick={() => {
                  setLead(null)
                  setChangedLead(true)
                }}
              >
                Change
              </button>
            </div>
          ) : (
            <PeopleSearch
              listLabel="People who can lead the team"
              action="Choose"
              withoutTeam
              autoFocus={changedLead}
              nobodyLeft="Everyone is already in a team. Remove someone from their team first."
              onPick={(user) => {
                setLead(user)
                // The old message was about the previous choice
                setProblem(null)
                create.reset()
              }}
            />
          )}
        </section>

        {lead && (
          <label className="block">
            <span className="font-medium">Their job title</span>
            <input required maxLength={100} value={leadTitle} onChange={(e) => setLeadTitle(e.target.value)} className={panelInput} />
          </label>
        )}
        <p className="text-muted">
          A person can be in only one team, so people who already have one are not listed. You add the other members next.
        </p>
        <button type="submit" disabled={create.isPending} className={primaryButton}>
          {create.isPending ? 'Creating…' : 'Create team'}
        </button>
      </form>
    </SidePanel>
  )
}
