import { Link } from 'react-router'

export function NotFoundPage({ what = 'page' }: { what?: string }) {
  return (
    <div className="py-16 text-center">
      <h1 className="text-xl font-semibold">This {what} was not found</h1>
      <p className="mt-1 text-sm text-slate-500">It may not exist, or you may not have access to it.</p>
      <Link to="/projects" className="mt-4 inline-block text-indigo-700 hover:underline">
        Back to your projects
      </Link>
    </div>
  )
}
