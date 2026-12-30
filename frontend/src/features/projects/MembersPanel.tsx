import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, UserMinus, UserPlus } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../auth/auth-context'
import { Avatar } from '../../components/Avatar'
import { ghostButton } from '../../components/PageHeader'
import { SidePanel } from '../../components/SidePanel'
import { api, formError } from '../../lib/api'
import type { ProjectDetail, ProjectMember, ProjectRole, User } from '../../lib/types'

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
  const usedControl = useRef<Element | null>(null)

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

  // The used button was disabled or is gone, and with it the keyboard focus.
  // Give it back to the same control, or to the closest place that still exists.
  const justAdded = change.isSuccess && change.variables.type === 'add'
  useEffect(() => {
    const control = usedControl.current
    // Still focused: keep watching, it can disappear when the new list arrives
    if (change.isPending || !control || (control === document.activeElement && control !== document.body)) return
    usedControl.current = null
    if (document.activeElement !== document.body) return
    const target =
      control instanceof HTMLElement && control !== document.body && control.isConnected
        ? control
        : justAdded
          ? addHeading.current
          : messages.current
    target?.focus({ preventScroll: true })
  }, [change.isPending, justAdded, project.members])

  function start(c: Change) {
    setDone('')
    // Now, not in onMutate: by then the button can be disabled and without focus
    usedControl.current = document.activeElement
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
        {/* Sticky: visible even when you clicked something far down the list */}
        <div
          ref={messages}
          tabIndex={-1}
          className={`sticky -top-5 z-10 -mx-5 bg-sidebar px-5 focus:outline-none ${done || change.error ? 'py-3' : ''}`}
        >
          {change.error && (
            <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-danger">
              {formError(change.error)}
            </p>
          )}
          {/* Always there, so screen readers announce the text when it appears */}
          <p role="status" className={done ? 'rounded-xl bg-accent-soft px-3 py-2 text-ink' : 'sr-only'}>
            {done}
          </p>
        </div>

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
          <AddPeople
            headingRef={addHeading}
            memberIds={project.members.map((m) => m.userId)}
            busy={change.isPending}
            onAdd={(user) => start({ type: 'add', userId: user.id, name: user.name })}
          />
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

function AddPeople({
  headingRef,
  memberIds,
  busy,
  onAdd,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>
  memberIds: number[]
  busy: boolean
  onAdd: (user: User) => void
}) {
  const [text, setText] = useState('')
  // Search when typing pauses, not on every key
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])

  const { data, error, isPending, refetch } = useQuery({
    queryKey: ['users', search],
    queryFn: ({ signal }) =>
      api<{ users: User[]; total: number }>(`/users?pageSize=50${search ? `&search=${encodeURIComponent(search)}` : ''}`, { signal }),
  })
  const people = (data?.users ?? []).filter((u) => !memberIds.includes(u.id))

  return (
    <section aria-labelledby="add-people" className="border-t border-line pt-5">
      <h3 id="add-people" ref={headingRef} tabIndex={-1} className="mb-3 font-semibold">
        Add people
      </h3>
      {/* For screen readers: what the search found */}
      <p role="status" className="sr-only">
        {search && data ? `Search results: ${people.length}` : ''}
      </p>
      <label className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2 text-muted focus-within:border-accent">
        <Search size={16} aria-hidden />
        <input
          type="search"
          maxLength={100}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Name or email"
          aria-label="Find people"
          className="w-full bg-transparent text-ink placeholder:text-faint focus:outline-none"
        />
      </label>
      {error ? (
        <div className="mt-3">
          <p role="alert" className="text-danger">
            Could not load people: {formError(error)}
          </p>
          <button type="button" className={ghostButton} onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : isPending ? (
        <p className="mt-3 text-muted">Loading…</p>
      ) : people.length === 0 ? (
        <p className="mt-3 text-muted">
          {search
            ? `Nobody else found for “${search}”.`
            : data.total > data.users.length
              ? 'Type a name to find more people.'
              : 'Everyone is already in this project.'}
        </p>
      ) : (
        <ul aria-label="People you can add" className="mt-3 space-y-2">
          {people.map((u) => (
            <li key={u.id} className="flex items-center gap-3">
              <Avatar user={u} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate">{u.name}</p>
                <p className="truncate text-xs text-muted">{u.email}</p>
              </div>
              <button type="button" className={ghostButton} disabled={busy} onClick={() => onAdd(u)} aria-label={`Add ${u.name}`}>
                <UserPlus size={15} aria-hidden /> Add
              </button>
            </li>
          ))}
          {data && data.total > data.users.length && (
            <li className="text-xs text-muted">Only the first {data.users.length} are shown. Search to find others.</li>
          )}
        </ul>
      )}
    </section>
  )
}
