import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ActivityList } from '../../components/ActivityList'
import { SidePanel } from '../../components/SidePanel'
import { api } from '../../lib/api'
import type { ActivityPage } from '../../lib/types'

// The project's history in a side panel, 20 entries at a time
export function ProjectActivityPanel({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const [pageSize, setPageSize] = useState(20)
  const { data, isPending, error } = useQuery({
    queryKey: ['activity', 'project', projectId, pageSize],
    queryFn: ({ signal }) => api<ActivityPage>(`/projects/${projectId}/activity?pageSize=${pageSize}`, { signal }),
    placeholderData: (previous) => previous, // keep showing the list while "Show more" loads
  })
  return (
    <SidePanel title="Project activity" onClose={onClose}>
      {isPending ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : error ? (
        <p role="alert" className="text-sm text-danger">
          {error.message}
        </p>
      ) : (
        <>
          <ActivityList entries={data.activity} />
          {data.total > data.activity.length && pageSize < 100 && (
            <button
              type="button"
              onClick={() => setPageSize((n) => Math.min(n + 20, 100))}
              className="mt-4 w-full rounded-xl border border-line py-2 text-sm text-muted hover:text-ink"
            >
              Show more ({data.total - data.activity.length} older)
            </button>
          )}
        </>
      )}
    </SidePanel>
  )
}
