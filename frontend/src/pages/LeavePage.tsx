import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, Check, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Avatar } from '../components/Avatar'
import { PageHeader, primaryButton } from '../components/PageHeader'
import { api } from '../lib/api'
import { LEAVE_STATUS, countWorkingDays, formatDateRange, todayIso } from '../lib/format'
import type { LeaveBalance, LeaveRequest, LeaveType } from '../lib/types'

type Tab = 'mine' | 'approvals'

const card = 'rounded-2xl border border-line bg-surface p-5'
const field =
  'mt-1.5 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none'

// Everything about time off: balances, requesting, my requests, and (for
// managers) the requests waiting for a decision.
export function LeavePage() {
  // /leave?tab=approvals (e.g. from a "leave requested" notification)
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<Tab>(searchParams.get('tab') === 'approvals' ? 'approvals' : 'mine')
  const [formOpen, setFormOpen] = useState(false)

  // Shown as a count on the "Approvals" tab
  const inbox = useQuery({
    queryKey: ['leave-requests', 'team', 'PENDING'],
    queryFn: ({ signal }) =>
      api<{ requests: LeaveRequest[]; total: number }>('/leave-requests?view=team&status=PENDING&pageSize=100', { signal }),
  })

  return (
    <div>
      <PageHeader
        title="Leave"
        subtitle="Your time off, and requests waiting for your decision"
        actions={
          <button
            type="button"
            className={primaryButton}
            onClick={() => {
              setTab('mine')
              setFormOpen(true)
            }}
          >
            <CalendarPlus size={16} aria-hidden /> Request leave
          </button>
        }
      />
      <div className="px-6 pt-4">
        <div role="tablist" aria-label="Leave views" className="inline-flex gap-1 rounded-xl bg-surface-2 p-1">
          {(
            [
              ['mine', 'My leave'],
              ['approvals', 'Approvals'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-lg px-4 py-1.5 text-sm ${tab === id ? 'bg-surface font-medium text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
            >
              {label}
              {id === 'approvals' && (inbox.data?.total ?? 0) > 0 && (
                <span className="ml-2 rounded-full bg-accent-bg px-1.5 text-xs text-white">{inbox.data!.total}</span>
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-5 p-6">
        {tab === 'mine' ? (
          <>
            {formOpen && <RequestForm onDone={() => setFormOpen(false)} />}
            <Balances />
            <MyRequests />
          </>
        ) : (
          <Approvals requests={inbox.data?.requests} loading={inbox.isPending} />
        )}
      </div>
    </div>
  )
}

function Balances() {
  // Balances are per calendar year; near New Year, next year's matters too
  // Read the clock ONCE (lazy initial state), not on every render
  const [thisYear] = useState(() => new Date().getFullYear())
  const [year, setYear] = useState(thisYear)
  const { data } = useQuery({
    queryKey: ['leave-balances', year],
    queryFn: ({ signal }) => api<{ balances: LeaveBalance[] }>(`/leave-balances?year=${year}`, { signal }),
  })
  if (!data) return null
  return (
    <section aria-label="Leave balances">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Balances</h2>
        <div role="group" aria-label="Balance year" className="inline-flex gap-1 rounded-lg bg-surface-2 p-0.5">
          {[thisYear, thisYear + 1].map((y) => (
            <button
              key={y}
              type="button"
              aria-pressed={year === y}
              onClick={() => setYear(y)}
              className={`rounded-md px-3 py-1 text-xs ${year === y ? 'bg-surface font-medium text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
            >
              {y}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {data.balances.map((b) => (
          <div key={b.leaveType.id} role="group" aria-label={`${b.leaveType.name} balance`} className={card}>
            <div className="text-sm text-muted">
              {b.leaveType.name} · {b.year}
            </div>
            <div className="mt-2 text-3xl font-semibold tabular-nums">
              {b.available} <span className="text-base font-normal text-muted">days left</span>
            </div>
            {/* used (solid) + pending (light) out of the total */}
            <div
              role="meter"
              aria-label={`${b.leaveType.name}: ${b.used} used and ${b.pending} pending of ${b.total}`}
              aria-valuemin={0}
              aria-valuemax={b.total}
              aria-valuenow={b.used + b.pending}
              className="mt-3 flex h-2 overflow-hidden rounded-full bg-surface-2"
            >
              <div className="h-full bg-accent-bg" style={{ width: `${(b.used / Math.max(b.total, 1)) * 100}%` }} />
              <div className="h-full bg-accent-bg/40" style={{ width: `${(b.pending / Math.max(b.total, 1)) * 100}%` }} />
            </div>
            <div className="mt-2 text-xs text-muted">
              {b.used} used · {b.pending} pending · {b.total} total
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function RequestForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const types = useQuery({
    queryKey: ['leave-types'],
    queryFn: ({ signal }) => api<{ leaveTypes: LeaveType[] }>('/leave-types', { signal }),
  })
  const [leaveTypeId, setLeaveTypeId] = useState('')
  const [startDate, setStartDate] = useState(todayIso())
  const [endDate, setEndDate] = useState(todayIso())
  const [reason, setReason] = useState('')

  const apply = useMutation({
    mutationFn: () =>
      api('/leave-requests', {
        method: 'POST',
        body: { leaveTypeId: Number(leaveTypeId), startDate, endDate, reason: reason || undefined },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['leave-requests'] })
      void queryClient.invalidateQueries({ queryKey: ['leave-balances'] })
      onDone()
    },
  })

  // Live preview with the same rule as the server (which has the final say)
  const days = endDate >= startDate ? countWorkingDays(startDate, endDate) : 0

  function submit(event: FormEvent) {
    event.preventDefault()
    apply.mutate()
  }

  return (
    <form onSubmit={submit} aria-label="Request leave" className={`${card} space-y-4`}>
      <h2 className="font-semibold">Request leave</h2>
      {apply.error && (
        <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
          {apply.error.message}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-sm">
          <span className="font-medium">Type</span>
          <select required value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)} className={field}>
            <option value="">Choose…</option>
            {types.data?.leaveTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="font-medium">From</span>
          <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className={field} />
        </label>
        <label className="text-sm">
          <span className="font-medium">To</span>
          <input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} className={field} />
        </label>
      </div>
      <label className="block text-sm">
        <span className="font-medium">Reason (optional)</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          placeholder="e.g. Family trip"
          className={field}
        />
      </label>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted" aria-live="polite">
          {days === 1 ? '1 working day' : `${days} working days`} (weekends don't count)
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={onDone} className="rounded-xl px-3 py-2 text-sm text-muted hover:text-ink">
            Cancel
          </button>
          <button type="submit" disabled={apply.isPending} className={primaryButton}>
            Send request
          </button>
        </div>
      </div>
    </form>
  )
}

function StatusPill({ status }: { status: LeaveRequest['status'] }) {
  const s = LEAVE_STATUS[status]
  return <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${s.className}`}>{s.label}</span>
}

function MyRequests() {
  const queryClient = useQueryClient()
  const { data, isPending } = useQuery({
    queryKey: ['leave-requests', 'mine'],
    queryFn: ({ signal }) => api<{ requests: LeaveRequest[] }>('/leave-requests?view=mine&pageSize=100', { signal }),
  })
  const cancel = useMutation({
    mutationFn: (id: number) => api(`/leave-requests/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['leave-requests'] })
      void queryClient.invalidateQueries({ queryKey: ['leave-balances'] })
    },
  })
  const today = todayIso()

  return (
    <section aria-labelledby="my-requests" className={card}>
      <h2 id="my-requests" className="mb-3 text-sm font-semibold">
        My requests
      </h2>
      {cancel.error && <p className="mb-2 text-sm text-danger">{cancel.error.message}</p>}
      {isPending ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : !data || data.requests.length === 0 ? (
        <p className="text-sm text-muted">No leave requested yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {data.requests.map((r) => {
            // Same rule as the server: pending, or approved and not started yet
            const cancellable = r.status === 'PENDING' || (r.status === 'APPROVED' && r.startDate.slice(0, 10) > today)
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="w-28 shrink-0 font-medium">{r.leaveType.name}</span>
                <span className="w-40 shrink-0 tabular-nums">{formatDateRange(r.startDate, r.endDate)}</span>
                <span className="w-16 shrink-0 text-muted">{r.days === 1 ? '1 day' : `${r.days} days`}</span>
                <StatusPill status={r.status} />
                <span className="min-w-0 flex-1 truncate text-xs text-muted">
                  {r.decidedBy && `by ${r.decidedBy.name}`}
                  {r.decisionNote && ` · "${r.decisionNote}"`}
                </span>
                {cancellable && (
                  <button
                    type="button"
                    onClick={() => cancel.mutate(r.id)}
                    className="rounded-lg border border-line px-2.5 py-1 text-xs text-muted hover:text-ink"
                    aria-label={`Cancel ${r.leaveType.name} ${formatDateRange(r.startDate, r.endDate)}`}
                  >
                    Cancel
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Approvals({ requests, loading }: { requests?: LeaveRequest[]; loading: boolean }) {
  const queryClient = useQueryClient()
  const [notes, setNotes] = useState<Record<number, string>>({})
  const decide = useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'approve' | 'reject' }) =>
      api(`/leave-requests/${id}/${action}`, { method: 'POST', body: { note: notes[id] || undefined } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['leave-requests'] }),
  })

  return (
    <section aria-labelledby="approvals" className={card}>
      <h2 id="approvals" className="mb-1 text-sm font-semibold">
        Waiting for your decision
      </h2>
      <p className="mb-3 text-xs text-muted">Requests from people who report directly to you.</p>
      {decide.error && <p className="mb-2 text-sm text-danger">{decide.error.message}</p>}
      {loading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : !requests || requests.length === 0 ? (
        <p className="text-sm text-muted">Nothing to decide right now.</p>
      ) : (
        <ul className="space-y-3">
          {requests.map((r) => (
            <li key={r.id} className="rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Avatar user={r.user} />
                <span className="font-medium">{r.user.name}</span>
                <span className="text-muted">
                  {r.leaveType.name} · {formatDateRange(r.startDate, r.endDate)} · {r.days === 1 ? '1 day' : `${r.days} days`}
                </span>
              </div>
              {r.reason && <p className="mt-2 text-sm text-muted">"{r.reason}"</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  aria-label={`Note for ${r.user.name}`}
                  placeholder="Note (optional)"
                  value={notes[r.id] ?? ''}
                  onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                  className="min-w-48 flex-1 rounded-lg border border-line bg-canvas px-3 py-1.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: r.id, action: 'approve' })}
                  aria-label={`Approve ${r.user.name}'s leave`}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  <Check size={14} aria-hidden /> Approve
                </button>
                <button
                  type="button"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ id: r.id, action: 'reject' })}
                  aria-label={`Reject ${r.user.name}'s leave`}
                  className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm text-muted hover:text-ink disabled:opacity-60"
                >
                  <X size={14} aria-hidden /> Reject
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
