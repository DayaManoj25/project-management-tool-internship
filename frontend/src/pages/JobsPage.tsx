import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock, Loader2, Play, XCircle } from 'lucide-react'
import { PageHeader, ghostButton } from '../components/PageHeader'
import { timeAgo } from '../lib/activity'
import { ApiError, api } from '../lib/api'
import { describeCron } from '../lib/format'
import type { JobsOverview } from '../lib/types'

const JOB_INFO: Record<string, { label: string; about: string }> = {
  'overdue-alerts': { label: 'Overdue alerts', about: 'Tells assignees about tasks past their due date (once per task and due date).' },
  'daily-digest': { label: 'Daily digest', about: "Each person's overdue, due-today and due-soon tasks in one notification." },
  'leave-balance-reset': { label: 'Leave balance reset', about: "Creates everyone's balances for the new year." },
  'attachment-cleanup': { label: 'Attachment cleanup', about: 'Deletes stored files no task refers to any more.' },
}
const label = (name: string) => JOB_INFO[name]?.label ?? name

// Result summaries like { notified: 3, overdueTasks: 5 } -> "notified 3 · overdue tasks 5"
const summary = (result: Record<string, unknown>) =>
  Object.entries(result)
    .map(([key, value]) => `${key.replace(/([A-Z])/g, ' $1').toLowerCase()} ${String(value)}`)
    .join(' · ')

const STATE = {
  completed: { icon: CheckCircle2, text: 'Done', className: 'text-emerald-400' },
  failed: { icon: XCircle, text: 'Failed', className: 'text-danger' },
  active: { icon: Loader2, text: 'Running', className: 'text-accent' },
} as const

// ADMINS: the background worker's schedules, a "Run now" button per job, and
// the latest runs. The page only ADDS a job to the queue; the worker runs it.
export function JobsPage() {
  const queryClient = useQueryClient()
  const { data, error } = useQuery({
    queryKey: ['admin-jobs'],
    queryFn: ({ signal }) => api<JobsOverview>('/admin/jobs', { signal }),
    // While something is queued or running, check again every second
    refetchInterval: (query) => (query.state.data?.recent.some((j) => j.state !== 'completed' && j.state !== 'failed') ? 1000 : false),
  })
  const run = useMutation({
    mutationFn: (name: string) => api(`/admin/jobs/${name}/run`, { method: 'POST', body: {} }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin-jobs'] }),
  })

  if (error) {
    const message =
      error instanceof ApiError && error.status === 403
        ? 'Only admins can see background jobs.'
        : `Could not load background jobs: ${error.message}`
    return (
      <p role="alert" className="p-6 text-danger">
        {message}
      </p>
    )
  }

  return (
    <div>
      <PageHeader title="Background jobs" subtitle="Scheduled work done by the worker process. Times are in UTC." />
      {!data ? (
        <p className="p-6 text-muted">Loading…</p>
      ) : (
        <div className="space-y-6 p-6">
          <section aria-labelledby="schedules-heading" className="rounded-2xl border border-line bg-surface">
            <h2 id="schedules-heading" className="border-b border-line px-5 py-3 font-semibold">
              Schedules
            </h2>
            <ul className="divide-y divide-line">
              {data.schedules.map((s) => (
                <li key={s.name} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <div className="min-w-64 flex-1">
                    <p className="font-medium">{label(s.name)}</p>
                    <p className="text-sm text-muted">{JOB_INFO[s.name]?.about}</p>
                  </div>
                  <div className="w-64 text-sm">
                    <p>{s.pattern ? describeCron(s.pattern) : 'Not scheduled (worker not started yet)'}</p>
                    {s.nextRunAt && (
                      <p className="text-muted">
                        Next:{' '}
                        {new Date(s.nextRunAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className={ghostButton}
                    disabled={run.isPending}
                    onClick={() => run.mutate(s.name)}
                    aria-label={`Run ${label(s.name)} now`}
                  >
                    <Play size={15} aria-hidden /> Run now
                  </button>
                </li>
              ))}
            </ul>
            {run.error && (
              <p role="alert" className="border-t border-line px-5 py-3 text-sm text-danger">
                {run.error.message}
              </p>
            )}
          </section>

          <section aria-labelledby="runs-heading" className="rounded-2xl border border-line bg-surface">
            <h2 id="runs-heading" className="border-b border-line px-5 py-3 font-semibold">
              Latest runs
            </h2>
            {data.recent.length === 0 ? (
              <p className="px-5 py-4 text-sm text-muted">No runs yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {data.recent.map((job) => {
                  const state = STATE[job.state as keyof typeof STATE] ?? { icon: Clock, text: 'Queued', className: 'text-muted' }
                  const Icon = state.icon
                  return (
                    <li key={job.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                      {/* Icon PLUS word: the state is never shown by colour alone */}
                      <span className={`inline-flex w-24 items-center gap-1.5 ${state.className}`}>
                        <Icon size={15} aria-hidden className={job.state === 'active' ? 'animate-spin' : undefined} /> {state.text}
                      </span>
                      <span className="w-44 font-medium">{label(job.name)}</span>
                      <span className="flex-1 text-muted">{job.error ?? (job.result ? summary(job.result) : '')}</span>
                      <span className="text-faint">{timeAgo(job.finishedAt ?? job.createdAt)}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
