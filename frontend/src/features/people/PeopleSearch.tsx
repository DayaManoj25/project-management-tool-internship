import { useQuery } from '@tanstack/react-query'
import { Search, UserPlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Avatar } from '../../components/Avatar'
import { ghostButton } from '../../components/PageHeader'
import { api, formError } from '../../lib/api'
import type { User } from '../../lib/types'

// Find a person by name or email and pick them with a button
export function PeopleSearch({
  listLabel,
  action,
  onPick,
  nobodyLeft,
  exceptIds = [],
  withoutTeam = false,
  busy = false,
  autoFocus = false,
}: {
  listLabel: string
  action: string // the button's text, e.g. "Add"
  onPick: (user: User) => void
  nobodyLeft: string // shown when there is nobody (else) to pick
  exceptIds?: number[]
  withoutTeam?: boolean // only people who are in no team yet
  busy?: boolean
  autoFocus?: boolean
}) {
  const [text, setText] = useState('')
  // Search when typing pauses, not on every key
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])

  const { data, error, isPending, refetch } = useQuery({
    queryKey: ['users', { withoutTeam, search }],
    queryFn: ({ signal }) =>
      api<{ users: User[]; total: number }>(
        `/users?pageSize=50${withoutTeam ? '&team=none' : ''}${search ? `&search=${encodeURIComponent(search)}` : ''}`,
        { signal },
      ),
  })
  const people = (data?.users ?? []).filter((u) => !exceptIds.includes(u.id))

  return (
    <div>
      {/* For screen readers: what the search found */}
      <p role="status" className="sr-only">
        {search && data ? `Search results: ${people.length}` : ''}
      </p>
      <label className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2 text-muted focus-within:border-accent">
        <Search size={16} aria-hidden />
        <input
          type="search"
          autoFocus={autoFocus}
          maxLength={100}
          value={text}
          onChange={(e) => setText(e.target.value)}
          // Inside a form, Enter would send the whole form
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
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
            ? withoutTeam
              ? `Nobody without a team found for “${search}”. Someone who is in another team must be removed from it first.`
              : `Nobody else found for “${search}”.`
            : data.total > data.users.length
              ? 'Type a name to find more people.'
              : nobodyLeft}
        </p>
      ) : (
        <ul aria-label={listLabel} className="mt-3 space-y-2">
          {people.map((u) => (
            <li key={u.id} className="flex items-center gap-3">
              <Avatar user={u} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate">{u.name}</p>
                <p className="truncate text-xs text-muted">{u.email}</p>
              </div>
              <button type="button" className={ghostButton} disabled={busy} onClick={() => onPick(u)} aria-label={`${action} ${u.name}`}>
                <UserPlus size={15} aria-hidden /> {action}
              </button>
            </li>
          ))}
          {data.total > data.users.length && (
            <li className="text-xs text-muted">Only the first {data.users.length} are shown. Search to find others.</li>
          )}
        </ul>
      )}
    </div>
  )
}
