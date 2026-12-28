import { SearchX } from 'lucide-react'
import { Link } from 'react-router'

export function NotFoundPage({ what = 'page' }: { what?: string }) {
  return (
    <div className="flex flex-col items-center py-24 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-2 text-muted">
        <SearchX size={22} aria-hidden />
      </span>
      <h1 className="mt-4 text-lg font-semibold">This {what} was not found</h1>
      <p className="mt-1 text-sm text-muted">It may not exist, or you may not have access to it.</p>
      <Link to="/projects" className="mt-4 text-sm text-accent hover:underline">
        Back to your projects
      </Link>
    </div>
  )
}
