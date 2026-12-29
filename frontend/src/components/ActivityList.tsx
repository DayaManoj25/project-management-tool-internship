import type { ActivityEntry } from '../lib/types'
import { describeActivity, timeAgo } from '../lib/activity'
import { Avatar } from './Avatar'

// A history feed: "(avatar) Maya moved “Fix login” from To do to Done · 5 minutes ago"
export function ActivityList({ entries, showProject = false }: { entries: ActivityEntry[]; showProject?: boolean }) {
  if (entries.length === 0) return <p className="text-sm text-muted">No activity yet.</p>
  return (
    <ol className="space-y-3">
      {entries.map((entry) => (
        <li key={entry.id} className="flex gap-3 text-sm">
          {entry.actor ? (
            <Avatar user={entry.actor} size="sm" />
          ) : (
            <span className="h-6 w-6 shrink-0 rounded-full bg-surface-2" aria-hidden />
          )}
          <div className="min-w-0">
            <p className="leading-snug">
              <span className="font-medium">{entry.actor?.name ?? 'Someone'}</span>{' '}
              <span className="text-muted">{describeActivity(entry)}</span>
            </p>
            <p className="mt-0.5 text-xs text-faint">
              <time dateTime={entry.createdAt} title={new Date(entry.createdAt).toLocaleString()}>
                {timeAgo(entry.createdAt)}
              </time>
              {showProject && ` · ${entry.project.name}`}
            </p>
          </div>
        </li>
      ))}
    </ol>
  )
}
