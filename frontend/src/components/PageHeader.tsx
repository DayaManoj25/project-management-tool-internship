import type { ReactNode } from 'react'

// The bar at the top of every page: title (+ subtitle) on the left, actions on the right
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
      <div className="min-w-0">
        <h1 className="truncate text-lg font-semibold text-ink">{title}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

// Shared button looks
export const primaryButton =
  'inline-flex items-center gap-2 rounded-xl bg-accent-bg px-4 py-2 text-sm font-medium text-white hover:bg-accent-bg-hover disabled:opacity-60'
export const ghostButton = 'inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-ink'
