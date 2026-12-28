import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Avatar } from '../components/Avatar'
import { STATUSES } from '../features/board/board-logic'
import { api } from '../lib/api'
import { STATUS_LABELS, formatDueDate } from '../lib/format'
import type { Dashboard } from '../lib/types'

// Chart colours (validated with the dataviz palette checker on the white surface):
// one hue for one series, so there is no legend; values are printed in text colour.
const BAR_COLOR = '#257de0'
const METER_TRACK = '#cce3fd' // lighter step of the same blue ramp
const CRITICAL = '#dc3c3d' // reserved for "overdue", always with an icon + label

export function DashboardPage() {
  const { data, isPending, error } = useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) => api<Dashboard>('/dashboard', { signal }),
  })

  if (isPending) return <p className="text-slate-500">Loading dashboard…</p>
  if (error) return <p role="alert" className="text-red-700">Could not load the dashboard: {error.message}</p>

  const statusRows = STATUSES.map((status) => ({ status: STATUS_LABELS[status], count: data.tasksByStatus[status] }))

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Dashboard</h1>

      {/* KPI row: headline numbers are stat tiles, not charts */}
      <section aria-label="Totals" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Open tasks" value={data.totals.open} />
        <StatTile label="Overdue" value={data.totals.overdue} critical={data.totals.overdue > 0} />
        <StatTile label="Assigned to you" value={data.totals.myOpen} hint="open" />
        <StatTile label="Done" value={data.totals.done} />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Magnitude per stage, in workflow order: horizontal bars, one hue */}
        <section aria-labelledby="by-status" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 id="by-status" className="mb-2 text-sm font-semibold text-slate-700">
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
                  tick={{ fill: '#475569', fontSize: 13 }}
                />
                {/* Tooltip text in text colours, never the bar colour */}
                <Tooltip
                  cursor={{ fill: '#f1f5f9' }}
                  formatter={(value) => [value, 'Tasks']}
                  separator=": "
                  itemStyle={{ color: '#334155' }}
                  labelStyle={{ color: '#0f172a', fontWeight: 600 }}
                  contentStyle={{ borderRadius: 8, borderColor: '#e2e8f0' }}
                />
                {/* 4px rounded data-end, anchored at the baseline on the left */}
                <Bar dataKey="count" fill={BAR_COLOR} radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
                  <LabelList dataKey="count" position="right" fill="#334155" fontSize={13} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          {/* Table view: the same numbers without the chart (accessibility, exact values) */}
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-slate-500">View as table</summary>
            <table className="mt-2 w-full text-left">
              <thead>
                <tr className="text-slate-500">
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
        <section aria-labelledby="progress" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 id="progress" className="mb-3 text-sm font-semibold text-slate-700">
            Progress by project
          </h2>
          {data.projects.length === 0 ? (
            <p className="text-sm text-slate-500">No active projects.</p>
          ) : (
            <ul className="space-y-3">
              {data.projects.map((p) => (
                <li key={p.id}>
                  <div className="flex items-baseline justify-between text-sm">
                    <Link to={`/projects/${p.id}`} className="font-medium hover:underline">
                      {p.name}
                    </Link>
                    <span className="text-slate-600 tabular-nums">
                      {p.done}/{p.total} done · {p.percentDone}%
                    </span>
                  </div>
                  <div
                    role="meter"
                    aria-label={`${p.name} progress`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={p.percentDone}
                    className="mt-1 h-2 overflow-hidden rounded"
                    style={{ backgroundColor: METER_TRACK }}
                  >
                    <div className="h-full rounded" style={{ width: `${p.percentDone}%`, backgroundColor: BAR_COLOR }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="overdue" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 id="overdue" className="mb-3 text-sm font-semibold text-slate-700">
          Overdue tasks
        </h2>
        {data.overdueTasks.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing overdue. Nice!</p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {data.overdueTasks.map((t) => (
                <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="font-medium tabular-nums" style={{ color: CRITICAL }} title="Overdue">
                    ⚠ {formatDueDate(t.dueDate)}
                  </span>
                  <span className="flex-1">{t.title}</span>
                  <Link to={`/projects/${t.project.id}`} className="text-slate-500 hover:underline">
                    {t.project.name}
                  </Link>
                  {t.assignee ? <Avatar user={t.assignee} size="sm" /> : <span className="text-xs text-slate-400">unassigned</span>}
                </li>
              ))}
            </ul>
            {data.totals.overdue > data.overdueTasks.length && (
              <p className="mt-2 text-xs text-slate-500">
                Showing the {data.overdueTasks.length} most overdue of {data.totals.overdue}.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  )
}

function StatTile({ label, value, critical = false, hint }: { label: string; value: number; critical?: boolean; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-sm text-slate-500">
        {critical && (
          <span aria-hidden style={{ color: CRITICAL }}>
            ⚠{' '}
          </span>
        )}
        {label}
        {hint && <span className="text-slate-400"> ({hint})</span>}
      </div>
      <div className="mt-1 text-3xl font-semibold tabular-nums" style={critical ? { color: CRITICAL } : undefined}>
        {value}
      </div>
    </div>
  )
}
