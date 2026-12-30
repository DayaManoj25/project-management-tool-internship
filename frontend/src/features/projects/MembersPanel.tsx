import { useMutation, useQueryClient } from '@tanstack/react-query'
import { UserMinus } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../auth/auth-context'
import { Avatar } from '../../components/Avatar'
import { PanelMessages } from '../../components/PanelMessages'
import { SidePanel } from '../../components/SidePanel'
import { api, formError } from '../../lib/api'
import type { ProjectDetail, ProjectMember, ProjectRole } from '../../lib/types'
import { useKeepFocus } from '../../lib/useKeepFocus'
import { PeopleSearch } from '../people/PeopleSearch'

type Change =
  | { type: 'add'; userId: number; name: string }
  | { type: 'role'; userId: number; name: string; projectRole: ProjectRole }
  | { type: 'remove'; userId: number; name: string }

// Who is in this project. Everyone can look and leave; project owners and
// admins also add people, change roles and remove them. The server checks all
// of it again, and refuses to leave a project without an owner.
export function MembersPanel({ project, onClose }: { project: ProjectDetail; onClose: () => void }) {
  const { state } = useAuth()
  const me = state.status === 'authenticated' ? state.user : null
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [done, setDone] = useState('')
  const messages = useRef<HTMLDivElement>(null)
  const addHeading = useRef<HTMLHeadingElement>(null)

  const writable = project.status !== 'ARCHIVED'
  const iAmIn = project.members.some((m) => m.userId === me?.id)
  const canManage = writable && (me?.role === 'ADMIN' || project.members.some((m) => m.userId === me?.id && m.projectRole === 'OWNER'))

  const change = useMutation({
    mutationFn: (c: Change) => {
      const url = `/projects/${project.id}/members`
      if (c.type === 'add') return api(url, { method: 'POST', body: { userId: c.userId, projectRole: 'MEMBER' } })
      if (c.type === 'role') return api(`${url}/${c.userId}`, { method: 'PATCH', body: { projectRole: c.projectRole } })
      return api(`${url}/${c.userId}`, { method: 'DELETE' })
    },
    // Here, not at the call: when you leave, the live update can close this
    // panel before the reply arrives, and only these callbacks still run then
    onSuccess: (_result, c) => {
      const left = c.type === 'remove' && c.userId === me?.id
      if (left) void navigate('/projects')
      // Tasks too: a removed person's tasks become unassigned
      for (const key of [['projects'], ['dashboard'], ['activity'], ['user-tasks']]) void queryClient.invalidateQueries({ queryKey: key })
      // After leaving, only mark this project as outdated: fetching it would answer "not found"
      const refetchType = left ? 'none' : 'active'
      void queryClient.invalidateQueries({ queryKey: ['tasks', project.id], refetchType })
      setDone(
        c.type === 'add'
          ? `${c.name} was added`
          : c.type === 'remove'
            ? `${c.name} was removed`
            : `${c.name} is now ${c.projectRole === 'OWNER' ? 'an owner' : 'a member'}`,
      )
      // Returned, so the buttons stay disabled until the new list is here
      return queryClient.invalidateQueries({ queryKey: ['project', project.id], refetchType })
    },
    // A refusal often means this list is outdated (someone else changed it)
    onError: () => void queryClient.invalidateQueries({ queryKey: ['project', project.id] }),
  })
  const changingRole = change.isPending && change.variables.type === 'role' ? change.variables : null

  const justAdded = change.variables?.type === 'add'
  const rememberFocus = useKeepFocus(change.isPending, justAdded ? addHeading : messages)

  function start(c: Change) {
    setDone('')
    rememberFocus()
    change.mutate(c)
  }

  function setRole(m: ProjectMember, projectRole: ProjectRole) {
    // The only change you can't take back yourself
    const givingUp = m.userId === me?.id && me.role !== 'ADMIN' && projectRole === 'MEMBER'
    if (givingUp && !window.confirm('Stop being an owner? Only another owner or an admin can undo this.')) return
    start({ type: 'role', userId: m.userId, name: m.user.name, projectRole })
  }

  function remove(m: ProjectMember) {
    const question =
      m.userId === me?.id
        ? `Leave “${project.name}”? Your tasks in it become unassigned, and only an owner can add you again.`
        : `Remove ${m.user.name}? Their tasks in this project become unassigned.`
    if (window.confirm(question)) start({ type: 'remove', userId: m.userId, name: m.user.name })
  }

  return (
    <SidePanel title="Members" onClose={onClose}>
      <div className="space-y-6 text-sm">
        <PanelMessages ref={messages} error={change.error && formError(change.error)} done={done} />

        <ul aria-label="People in this project" className="space-y-3">
          {project.members.map((m) => (
            <li key={m.userId} className="flex items-center gap-3">
              <Avatar user={m.user} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {m.user.name} {m.userId === me?.id && <span className="font-normal text-muted">(you)</span>}
                </p>
                <p className="truncate text-xs text-muted">{m.user.email}</p>
              </div>
              {canManage ? (
                <>
                  <select
                    aria-label={`Role of ${m.user.name}`}
                    value={changingRole?.userId === m.userId ? changingRole.projectRole : m.projectRole}
                    disabled={change.isPending}
                    onChange={(e) => setRole(m, e.target.value as ProjectRole)}
                    className="rounded-lg border border-line bg-canvas px-2 py-1.5 text-ink"
                  >
                    <option value="OWNER">Owner</option>
                    <option value="MEMBER">Member</option>
                  </select>
                  {m.userId !== me?.id && (
                    <button
                      type="button"
                      onClick={() => remove(m)}
                      disabled={change.isPending}
                      aria-label={`Remove ${m.user.name}`}
                      title="Remove from project"
                      className="rounded-lg p-1.5 text-faint hover:text-danger disabled:opacity-60"
                    >
                      <UserMinus size={16} aria-hidden />
                    </button>
                  )}
                </>
              ) : (
                <span className="text-xs text-muted">{m.projectRole === 'OWNER' ? 'Owner' : 'Member'}</span>
              )}
            </li>
          ))}
        </ul>

        {!canManage && writable && <p className="text-xs text-muted">Only project owners and admins can add or remove people.</p>}
        {canManage && (
          <section aria-labelledby="add-people" className="border-t border-line pt-5">
            <h3 id="add-people" ref={addHeading} tabIndex={-1} className="mb-3 font-semibold">
              Add people
            </h3>
            <PeopleSearch
              listLabel="People you can add"
              action="Add"
              exceptIds={project.members.map((m) => m.userId)}
              busy={change.isPending}
              nobodyLeft="Everyone is already in this project."
              onPick={(user) => start({ type: 'add', userId: user.id, name: user.name })}
            />
          </section>
        )}
        {iAmIn && writable && (
          <button
            type="button"
            disabled={change.isPending}
            onClick={() => remove(project.members.find((m) => m.userId === me?.id)!)}
            className="text-danger hover:underline disabled:opacity-60"
          >
            Leave project
          </button>
        )}
      </div>
    </SidePanel>
  )
}
