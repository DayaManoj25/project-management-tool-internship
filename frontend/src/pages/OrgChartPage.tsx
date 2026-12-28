import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { Avatar } from '../components/Avatar'
import { PageHeader } from '../components/PageHeader'
import { api } from '../lib/api'
import type { OrgNode } from '../lib/types'

// The reporting tree from GET /org-chart (one recursive SQL query on the server).
// Drawn as nested lists: each level is indented, with a line showing who
// belongs under whom. Nested <ul>s also read correctly with a screen reader.
export function OrgChartPage() {
  const { data, isPending, error } = useQuery({
    queryKey: ['org-chart'],
    queryFn: ({ signal }) => api<{ roots: OrgNode[] }>('/org-chart', { signal }),
  })

  return (
    <div>
      <PageHeader title="Org chart" subtitle="Who reports to whom, across all teams" />
      <div className="p-6">
        {isPending ? (
          <p className="text-muted">Loading org chart…</p>
        ) : error ? (
          <p role="alert" className="text-danger">
            Could not load the org chart: {error.message}
          </p>
        ) : data.roots.length === 0 ? (
          <p className="text-muted">No teams yet.</p>
        ) : (
          <OrgList nodes={data.roots} label="Org chart" />
        )}
      </div>
    </div>
  )
}

function OrgList({ nodes, label }: { nodes: OrgNode[]; label?: string }) {
  return (
    <ul aria-label={label} className="space-y-3">
      {nodes.map((node) => (
        <li key={node.userId}>
          <OrgCard node={node} />
          {node.reports.length > 0 && (
            <div className="mt-3 ml-5 border-l border-line pl-6">
              <OrgList nodes={node.reports} label={`Reports to ${node.name}`} />
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

function OrgCard({ node }: { node: OrgNode }) {
  return (
    <div className="inline-flex min-w-72 items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
      <Avatar user={node} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{node.name}</div>
        <div className="truncate text-xs text-muted">{node.designation}</div>
      </div>
      <Link to={`/teams/${node.team.id}`} className="shrink-0 rounded-md bg-surface-2 px-2 py-0.5 text-xs text-muted hover:text-ink">
        {node.team.name}
      </Link>
      {node.reports.length > 0 && (
        <span className="shrink-0 text-xs text-faint" title="Direct reports">
          {node.reports.length} ↓
        </span>
      )}
    </div>
  )
}
