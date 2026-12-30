import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil } from 'lucide-react'
import { useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'
import { useNavigate } from 'react-router'
import { Avatar } from '../../components/Avatar'
import { ghostButton, primaryButton } from '../../components/PageHeader'
import { PanelMessages } from '../../components/PanelMessages'
import { SidePanel } from '../../components/SidePanel'
import { api, formError } from '../../lib/api'
import { panelInput } from '../../lib/form-styles'
import type { OrgNode, TeamBoard, UserSummary } from '../../lib/types'
import { useKeepFocus } from '../../lib/useKeepFocus'
import { PeopleSearch } from '../people/PeopleSearch'

type Member = TeamBoard['members'][number]
interface Position {
  designation: string
  reportsToUserId: number | null
}
type Change =
  | { type: 'rename'; name: string }
  | ({ type: 'add'; person: UserSummary } & Position)
  | { type: 'edit'; person: UserSummary; changed: Partial<Position> }
  | { type: 'lead'; person: UserSummary }
  | { type: 'remove'; person: UserSummary }
  | { type: 'delete' }

// Everyone in the chart, without one person and everybody below them: a
// manager who reports to you can't also be your boss
function possibleManagers(nodes: OrgNode[], exceptId?: number): OrgNode[] {
  return nodes.flatMap((n) => (n.userId === exceptId ? [] : [n, ...possibleManagers(n.reports, exceptId)]))
}

function send(teamId: number, c: Change) {
  const team = `/teams/${teamId}`
  switch (c.type) {
    case 'rename':
      return api(team, { method: 'PATCH', body: { name: c.name } })
    case 'lead':
      return api(team, { method: 'PATCH', body: { leadId: c.person.id } })
    case 'delete':
      return api(team, { method: 'DELETE' })
    case 'add':
      return api(`${team}/members`, {
        method: 'POST',
        body: { userId: c.person.id, designation: c.designation, reportsToUserId: c.reportsToUserId },
      })
    case 'edit':
      return api(`${team}/members/${c.person.id}`, { method: 'PATCH', body: c.changed })
    case 'remove':
      return api(`${team}/members/${c.person.id}`, { method: 'DELETE' })
  }
}

function doneText(c: Change) {
  switch (c.type) {
    case 'rename':
      return `The team is now called ${c.name}`
    case 'lead':
      return `${c.person.name} is now the team lead`
    case 'add':
      return `${c.person.name} was added`
    case 'edit':
      return `${c.person.name} was updated`
    case 'remove':
      return `${c.person.name} was removed`
    case 'delete':
      return ''
  }
}

// Admins only (the server checks it again): rename the team, add people with
// their job title and manager, change both later, pick another lead, remove
// people, delete the team.
export function ManageTeamPanel({
  board,
  onClose,
  ref,
}: {
  board: TeamBoard
  onClose: () => void
  ref?: Ref<{ mayClose: () => boolean }> // for the page: may something else take this panel's place?
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // Only what was typed, so a rename by someone else still shows up here
  const [typedName, setTypedName] = useState<string | null>(null)
  const name = typedName ?? board.name
  const [editingId, setEditingId] = useState<number | null>(null)
  const [adding, setAdding] = useState<UserSummary | null>(null)
  const [done, setDone] = useState('')
  const messages = useRef<HTMLDivElement>(null)
  const addHeading = useRef<HTMLHeadingElement>(null)
  const editButton = useRef<HTMLButtonElement>(null) // the one that opened the form
  const editTouched = useRef(false)

  // Whom someone can report to: anyone who is in a team
  const chart = useQuery({
    queryKey: ['org-chart'],
    queryFn: ({ signal }) => api<{ roots: OrgNode[] }>('/org-chart', { signal }),
  })
  const lead = board.members.find((m) => m.isLead)

  const refresh = () =>
    // All team pages: people in other teams can report to someone in this one
    Promise.all(['team-board', 'teams', 'org-chart', 'users'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))

  const change = useMutation({
    mutationFn: (c: Change) => send(board.id, c),
    onSuccess: async (_result, c) => {
      if (c.type === 'delete') {
        // Not fetched again: this team would answer "not found"
        void queryClient.invalidateQueries({ queryKey: ['team-board'], refetchType: 'none' })
        for (const key of ['teams', 'org-chart', 'users']) void queryClient.invalidateQueries({ queryKey: [key] })
        return
      }
      // Waited for: the forms close and the buttons work again with the new data on screen
      await refresh()
      if (c.type === 'add') setAdding(null)
      if (c.type === 'rename') setTypedName(null)
      // Not after 'lead': a job title that was typed but not saved yet stays there
      if (c.type === 'edit' || c.type === 'remove') openEditor(null)
      setDone(doneText(c))
    },
    // A refusal often means this list is outdated (someone else changed it)
    onError: () => void refresh(),
  })

  const last = change.variables?.type
  const rememberFocus = useKeepFocus(
    change.isPending,
    last === 'add' ? addHeading : last === 'edit' || last === 'lead' ? editButton : messages,
  )

  function start(c: Change) {
    if (change.isPending) return
    setDone('')
    rememberFocus()
    change.mutate(c, {
      // Here, not above: if you have already left for another page, you stay there
      onSuccess: () => {
        if (c.type === 'delete') void navigate('/teams')
      },
    })
  }

  function rename(event: FormEvent) {
    event.preventDefault()
    if (name.trim() && name.trim() !== board.name) start({ type: 'rename', name: name.trim() })
  }

  // Moving on to something else: the old message would seem to be about that
  function clearMessages() {
    setDone('')
    change.reset()
  }

  function openEditor(id: number | null) {
    editTouched.current = false
    setEditingId(id)
  }

  function closeEditor() {
    clearMessages()
    openEditor(null)
    editButton.current?.focus()
  }

  // Not while saving: you would not see the result, and after deleting the team
  // the page behind this panel is about to disappear
  function mayClose() {
    if (change.isPending) return false
    const typed = adding !== null || name.trim() !== board.name || editTouched.current
    return !typed || window.confirm('Discard your changes?')
  }
  useImperativeHandle(ref, () => ({ mayClose }))

  function remove(m: Member) {
    const reports = chart.data && (possibleManagers(chart.data.roots).find((n) => n.userId === m.user.id)?.reports.length ?? 0)
    const effect =
      reports === undefined
        ? ' Anyone who reports to them will report to nobody.' // the chart isn't loaded
        : reports === 0
          ? ''
          : ` ${reports === 1 ? 'One person reports' : `${reports} people report`} to them and will report to nobody.`
    if (window.confirm(`Remove ${m.user.name} from “${board.name}”?${effect}`)) start({ type: 'remove', person: m.user })
  }

  function deleteTeam() {
    const question = `Delete the team “${board.name}”? Its members will be in no team, and people who report to them will report to nobody. This can't be undone.`
    if (window.confirm(question)) start({ type: 'delete' })
  }

  const chartNotice = chart.data ? null : chart.error ? (
    <div>
      <p role="alert" className="text-danger">
        Could not load the possible managers: {formError(chart.error)}
      </p>
      <button type="button" className={ghostButton} onClick={() => void chart.refetch()}>
        Try again
      </button>
    </div>
  ) : (
    <p className="text-muted">Loading…</p>
  )

  return (
    <SidePanel
      title="Manage team"
      onClose={() => {
        if (mayClose()) onClose()
      }}
    >
      <div className="space-y-6 text-sm">
        <PanelMessages ref={messages} error={change.error && formError(change.error)} done={done} />

        <form onSubmit={rename} aria-label="Rename team" className="flex items-end gap-2">
          <label className="block min-w-0 flex-1">
            <span className="font-medium">Team name</span>
            <input required maxLength={100} value={name} onChange={(e) => setTypedName(e.target.value)} className={panelInput} />
          </label>
          <button
            type="submit"
            disabled={change.isPending || !name.trim() || name.trim() === board.name}
            className={`${ghostButton} disabled:opacity-60`}
          >
            Rename
          </button>
        </form>

        <section aria-labelledby="team-people">
          <h3 id="team-people" className="mb-3 font-semibold">
            Members
          </h3>
          <ul aria-label="People in this team" className="space-y-3">
            {board.members.map((m) => (
              <li key={m.user.id}>
                <div className="flex items-center gap-3">
                  <Avatar user={m.user} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {m.user.name} {m.isLead && <span className="font-normal text-warn">(team lead)</span>}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {m.designation} · {m.reportsTo ? `reports to ${m.reportsTo.name}` : 'reports to nobody'}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Edit ${m.user.name}`}
                    aria-expanded={editingId === m.user.id}
                    title="Edit"
                    disabled={change.isPending}
                    onClick={(e) => {
                      if (editTouched.current && !window.confirm('Discard your changes?')) return
                      editButton.current = e.currentTarget
                      clearMessages()
                      openEditor(editingId === m.user.id ? null : m.user.id)
                    }}
                    className="rounded-lg p-1.5 text-faint hover:text-ink disabled:opacity-60"
                  >
                    <Pencil size={16} aria-hidden />
                  </button>
                </div>
                {editingId === m.user.id && (
                  <div className="mt-3 rounded-xl border border-line p-4">
                    {chartNotice ?? (
                      <PositionForm
                        label={`Edit ${m.user.name}`}
                        managers={possibleManagers(chart.data!.roots, m.user.id)}
                        start={{ designation: m.designation, reportsToUserId: m.reportsTo?.id ?? null }}
                        submitLabel="Save"
                        busy={change.isPending}
                        onTouched={() => (editTouched.current = true)}
                        onSubmit={(_position, changed) => {
                          if (Object.keys(changed).length === 0) closeEditor()
                          else start({ type: 'edit', person: m.user, changed })
                        }}
                        onCancel={closeEditor}
                      />
                    )}
                    {m.isLead ? (
                      <p className="mt-4 text-xs text-muted">To remove the team lead, make someone else the lead first.</p>
                    ) : (
                      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4">
                        <button
                          type="button"
                          disabled={change.isPending}
                          onClick={() => start({ type: 'lead', person: m.user })}
                          className="text-accent hover:underline disabled:opacity-60"
                        >
                          Make team lead
                        </button>
                        <button
                          type="button"
                          disabled={change.isPending}
                          onClick={() => remove(m)}
                          className="text-danger hover:underline disabled:opacity-60"
                        >
                          Remove from team
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="add-to-team" className="border-t border-line pt-5">
          <h3 id="add-to-team" ref={addHeading} tabIndex={-1} className="mb-3 font-semibold">
            {adding ? `Add ${adding.name}` : 'Add people'}
          </h3>
          {!adding ? (
            <PeopleSearch
              listLabel="People without a team"
              action="Add"
              withoutTeam
              exceptIds={board.members.map((m) => m.user.id)}
              busy={change.isPending}
              nobodyLeft="Everyone is already in a team. Remove someone from their team first."
              onPick={(user) => {
                clearMessages()
                setAdding(user)
              }}
            />
          ) : (
            (chartNotice ?? (
              <PositionForm
                label={`Add ${adding.name}`}
                managers={possibleManagers(chart.data!.roots)}
                start={{ designation: '', reportsToUserId: lead?.user.id ?? null }}
                submitLabel="Add to team"
                busy={change.isPending}
                onSubmit={(position) => start({ type: 'add', person: adding, ...position })}
                onCancel={() => {
                  clearMessages()
                  setAdding(null)
                  addHeading.current?.focus()
                }}
              />
            ))
          )}
        </section>

        <button type="button" disabled={change.isPending} onClick={deleteTeam} className="text-danger hover:underline disabled:opacity-60">
          Delete team
        </button>
      </div>
    </SidePanel>
  )
}

// Job title and manager of one person. Reports the full position and, for
// editing, only what differs from the values the form was OPENED with: another
// admin may have changed the rest meanwhile, and that must survive.
function PositionForm({
  label,
  managers,
  start,
  submitLabel,
  busy,
  onTouched,
  onSubmit,
  onCancel,
}: {
  label: string
  managers: OrgNode[]
  start: Position
  submitLabel: string
  busy: boolean
  onTouched?: () => void
  onSubmit: (position: Position, changed: Partial<Position>) => void
  onCancel: () => void
}) {
  const [opened] = useState(start)
  const [designation, setDesignation] = useState(opened.designation)
  const [chosenId, setChosenId] = useState(opened.reportsToUserId)
  // Someone who has left all teams meanwhile can't be a manager any more. The
  // list would show "Nobody" then, so that is also what must be sent.
  const managerId = managers.some((n) => n.userId === chosenId) ? chosenId : null
  const options = managers.toSorted((a, b) => a.name.localeCompare(b.name))

  return (
    <form
      aria-label={label}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        const title = designation.trim()
        if (busy || !title) return
        const changed: Partial<Position> = {}
        if (title !== opened.designation) changed.designation = title
        if (chosenId !== opened.reportsToUserId) changed.reportsToUserId = managerId
        onSubmit({ designation: title, reportsToUserId: managerId }, changed)
      }}
      onChange={onTouched}
      onKeyDown={(e) => {
        // Escape leaves this form, not the whole panel
        if (e.key !== 'Escape') return
        e.stopPropagation()
        if (!busy) onCancel()
      }}
    >
      <label className="block">
        <span className="font-medium">Job title</span>
        <input
          required
          autoFocus
          maxLength={100}
          value={designation}
          onChange={(e) => setDesignation(e.target.value)}
          placeholder="e.g. Backend Engineer"
          className={panelInput}
        />
      </label>
      <label className="block">
        <span className="font-medium">Reports to</span>
        <select value={managerId ?? ''} onChange={(e) => setChosenId(Number(e.target.value) || null)} className={panelInput}>
          <option value="">Nobody (top of the org chart)</option>
          {options.map((n) => (
            <option key={n.userId} value={n.userId}>
              {n.name} ({n.team.name})
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted">
        {managerId
          ? 'This person (or an admin) approves their leave requests.'
          : 'Without a manager, only an admin can approve their leave requests.'}
      </p>
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={ghostButton}>
          Cancel
        </button>
      </div>
    </form>
  )
}
