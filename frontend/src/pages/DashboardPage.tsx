import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CircleDot, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useAuth } from '../auth/auth-context'
import { ActivityList } from '../components/ActivityList'
import { Avatar } from '../components/Avatar'
import { PageHeader } from '../components/PageHeader'
import { STATUSES } from '../features/board/board-logic'
import { api } from '../lib/api'
import { STATUS_DOTS, STATUS_LABELS, dueLabel, formatDateRange, formatDueDate } from '../lib/format'
import type { ActivityPage, Dashboard, UserTask } from '../lib/types'
import { useTheme } from '../theme/theme-context'

// Chart colours, validated with the dataviz palette checker against each
// theme's card colour. Dark mode has its OWN steps (not an automatic inversion).
// One series = one hue, no legend; values are printed in TEXT colours.
// "Overdue" uses the theme's danger text colour and always has a ⚠ icon.
const CHART = {
  light: {
    bar: '#257de0',
    track: '#cce3fd', // lighter step of the same blue ramp
    tick: '#6b6b74',
    value: '#3f3f46',
    cursor: '#f0f0f2',
    tooltip: { bg: '#ffffff', border: '#e4e4e7', text: '#3f3f46', title: '#18181b' },
  },
  dark: {
    bar: '#338ced',
    track: '#0e3d7e', // darker step of the same ramp, visible on the dark card
    tick: '#8f8f98',
    value: '#d4d4d8',
    cursor: '#1f1f22',
    tooltip: { bg: '#161618', border: '#2a2a2e', text: '#d4d4d8', title: '#ececee' },
  },
} as const

const card = 'rounded-2xl border border-line bg-surface p-5'

export function DashboardPage() {
  const colors = CHART[useTheme().theme]
  const { state } = useAuth()
  const me = state.status === 'authenticated' ? state.user : null

  const { data, isPending, error } = useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) => api<Dashboard>('/dashboard', { signal }),
  })
  const myTasks = useQuery({
    queryKey: ['user-tasks', me?.id],
    queryFn: ({ signal }) => api<{ tasks: UserTask[] }>(`/users/${me!.id}/tasks`, { signal }),
    enabled: me !== null,
  })

  // Latest changes across my projects (GET /activity)
  const recent = useQuery({
    queryKey: ['activity', 'mine'],
    queryFn: ({ signal }) => api<ActivityPage>('/activity?pageSize=8', { signal }),
  })

  if (isPending) return <p className="p-6 text-muted">Loading dashboard…</p>
  if (error)
    return (
      <p role="alert" className="p-6 text-danger">
        Could not load the dashboard: {error.message}
      </p>
    )

  const statusRows = STATUSES.map((status) => ({ status: STATUS_LABELS[status], count: data.tasksByStatus[status] }))
  const openTasks = (myTasks.data?.tasks ?? []).filter((t) => t.status !== 'DONE').slice(0, 8)

  return (
    <div>
      <PageHeader title="Dashboard" subtitle={me ? `Welcome back, ${me.name.split(' ')[0]}` : undefined} />

      <div className="space-y-5 p-6">
        {/* KPI row: headline numbers are stat tiles, not charts */}
        <section aria-label="Totals" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatTile icon={<CircleDot size={16} aria-hidden />} label="Open tasks" value={data.totals.open} />
          <StatTile
            icon={<AlertTriangle size={16} aria-hidden />}
            label="Overdue"
            value={data.totals.overdue}
            critical={data.totals.overdue > 0}
          />
          <StatTile icon={<UserRound size={16} aria-hidden />} label="Assigned to you" value={data.totals.myOpen} hint="open" />
          <StatTile icon={<CheckCircle2 size={16} aria-hidden />} label="Done" value={data.totals.done} />
        </section>

        <div className="grid gap-5 xl:grid-cols-3">
          {/* Magnitude per stage, in workflow order: horizontal bars, one hue */}
          <section aria-labelledby="by-status" className={card}>
            <h2 id="by-status" className="mb-3 text-sm font-semibold">
              Tasks by status
            </h2>
            <div role="img" aria-label={statusRows.map((r) => `${r.status}: ${r.count}`).join(', ')}>
              <ResponsiveContainer width="100%" height={180} initialDimension={{ width: 400, height: 180 }}>
                <BarChart data={statusRows} layout="vertical" margin={{ top: 0, right: 32, bottom: 0, left: 0 }} barCategoryGap={8}>
                  <XAxis type="number" hide allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="status"
                    width={90}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: colors.tick, fontSize: 13 }}
                  />
                  {/* Tooltip text in text colours, never the bar colour */}
                  <Tooltip
                    cursor={{ fill: colors.cursor }}
                    formatter={(value) => [value, 'Tasks']}
                    separator=": "
                    itemStyle={{ color: colors.tooltip.text }}
                    labelStyle={{ color: colors.tooltip.title, fontWeight: 600 }}
                    contentStyle={{ borderRadius: 10, borderColor: colors.tooltip.border, backgroundColor: colors.tooltip.bg }}
                  />
                  {/* 4px rounded data-end, anchored at the baseline on the left */}
                  <Bar dataKey="count" fill={colors.bar} radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
                    <LabelList dataKey="count" position="right" fill={colors.value} fontSize={13} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            {/* Table view: the same numbers without the chart (accessibility, exact values) */}
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-muted hover:text-ink">View as table</summary>
              <table className="mt-2 w-full text-left">
                <thead>
                  <tr className="text-muted">
                    <th className="font-medium">Status</th>
                    <th className="text-right font-medium">Tasks</th>
                  </tr>
                </thead>
                <tbody>
                  {statusRows.map((row) => (
                    <tr key={row.status}>
                      <td>{row.status}</td>
                      <td className="text-right tabular-nums">{row.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </section>

          {/* One ratio per project: a meter list (name, bar, figure) */}
          <section aria-labelledby="progress" className={card}>
            <h2 id="progress" className="mb-4 text-sm font-semibold">
              Progress by project
            </h2>
            {data.projects.length === 0 ? (
              <p className="text-sm text-muted">No active projects.</p>
            ) : (
              <ul className="space-y-4">
                {data.projects.map((p) => (
                  <li key={p.id}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <Link to={`/projects/${p.id}`} className="font-medium hover:text-accent">
                        {p.name}
                      </Link>
                      <span className="shrink-0 text-muted tabular-nums">
                        {p.done}/{p.total} done · {p.percentDone}%
                      </span>
                    </div>
                    <div
                      role="meter"
                      aria-label={`${p.name} progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={p.percentDone}
                      className="mt-2 h-2 overflow-hidden rounded-full"
                      style={{ backgroundColor: colors.track }}
                    >
                      <div className="h-full rounded-full" style={{ width: `${p.percentDone}%`, backgroundColor: colors.bar }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex flex-col gap-5 xl:row-span-2">
            {/* Your own open work, from GET /users/:id/tasks */}
            <section aria-labelledby="my-tasks" className={card}>
              <h2 id="my-tasks" className="mb-3 text-sm font-semibold">
                Your open tasks
              </h2>
              {myTasks.isPending ? (
                <p className="text-sm text-muted">Loading…</p>
              ) : openTasks.length === 0 ? (
                <p className="text-sm text-muted">Nothing assigned to you right now.</p>
              ) : (
                <ul className="space-y-1">
                  {openTasks.map((t) => {
                    const due = t.dueDate ? dueLabel(t.dueDate, t.status) : null
                    return (
                      <li key={t.id}>
                        <Link to={`/projects/${t.project.id}`} className="flex items-start gap-3 rounded-xl px-2 py-2 hover:bg-surface-2">
                          <span
                            className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[t.status]}`}
                            title={STATUS_LABELS[t.status]}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{t.title}</span>
                            <span className="block text-xs text-muted">
                              {t.project.name} · {STATUS_LABELS[t.status]}
                            </span>
                          </span>
                          {due && <span className={`shrink-0 text-xs ${due.overdue ? 'text-danger' : 'text-muted'}`}>{due.text}</span>}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            {/* Approved leave this week: dates only, never the leave type (it can be private) */}
            <section aria-labelledby="out-this-week" className={card}>
              <h2 id="out-this-week" className="mb-3 text-sm font-semibold">
                Out this week
              </h2>
              {data.outThisWeek.length === 0 ? (
                <p className="text-sm text-muted">Everyone is in this week.</p>
              ) : (
                <ul className="space-y-2">
                  {data.outThisWeek.map((o) => (
                    <li key={`${o.user.id}-${o.startDate}`} className="flex items-center gap-3 text-sm">
                      <Avatar user={o.user} size="sm" />
                      <span className="flex-1">{o.user.name}</span>
                      <span className="text-xs text-muted tabular-nums">{formatDateRange(o.startDate, o.endDate)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="recent-activity" className={card}>
              <h2 id="recent-activity" className="mb-3 text-sm font-semibold">
                Recent activity
              </h2>
              {recent.data ? <ActivityList entries={recent.data.activity} showProject /> : <p className="text-sm text-muted">Loading…</p>}
            </section>
          </div>

          <section aria-labelledby="overdue" className={`${card} xl:col-span-2`}>
            <h2 id="overdue" className="mb-3 text-sm font-semibold">
              Overdue tasks
            </h2>
            {data.overdueTasks.length === 0 ? (
              <p className="text-sm text-muted">Nothing overdue. Nice!</p>
            ) : (
              <>
                <ul className="divide-y divide-line">
                  {data.overdueTasks.map((t) => (
                    <li key={t.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <span className="w-20 shrink-0 font-medium tabular-nums text-danger" title="Overdue">
                        ⚠ {formatDueDate(t.dueDate)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <Link to={`/projects/${t.project.id}`} className="shrink-0 text-muted hover:text-accent">
                        {t.project.name}
                      </Link>
                      {t.assignee ? <Avatar user={t.assignee} size="sm" /> : <span className="text-xs text-faint">unassigned</span>}
                    </li>
                  ))}
                </ul>
                {data.totals.overdue > data.overdueTasks.length && (
                  <p className="mt-2 text-xs text-muted">
                    Showing the {data.overdueTasks.length} most overdue of {data.totals.overdue}.
                  </p>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

function StatTile({
  icon,
  label,
  value,
  critical = false,
  hint,
}: {
  icon: ReactNode
  label: string
  value: number
  critical?: boolean
  hint?: string
}) {
  // role="group" + aria-label: a screen reader announces "Overdue, 12" as one unit
  return (
    <div role="group" aria-label={label} className={card}>
      <div className={`flex items-center gap-2 text-sm ${critical ? 'text-danger' : 'text-muted'}`}>
        {icon}
        <span>
          {label}
          {hint && <span className="text-faint"> ({hint})</span>}
        </span>
      </div>
      <div className={`mt-2 text-3xl font-semibold tabular-nums ${critical ? 'text-danger' : ''}`}>{value}</div>
    </div>
  )
}
