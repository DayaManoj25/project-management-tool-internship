import type { FormEvent, ReactNode } from 'react'
import { ThemeToggle } from '../theme/ThemeToggle'
import { Logo } from './Logo'

// The centred card of the "log in" and "sign up" pages: logo, error message,
// the page's own fields, one button and a footer.
export function AuthCard({
  subtitle,
  error,
  submitLabel,
  submitting,
  onSubmit,
  children,
  footer,
}: {
  subtitle: string
  error: string | null
  submitLabel: string
  submitting: boolean
  onSubmit: (event: FormEvent) => void
  children: ReactNode
  footer: ReactNode
}) {
  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 py-10">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <form
        onSubmit={onSubmit}
        aria-label={subtitle}
        className="w-full max-w-sm space-y-5 rounded-3xl border border-line bg-surface p-8 shadow-xl"
      >
        <div className="flex items-center gap-3">
          <Logo size={40} />
          <div>
            <h1 className="text-xl font-semibold">TeamFlow</h1>
            <p className="text-sm text-muted">{subtitle}</p>
          </div>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        {children}
        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-accent-bg px-3 py-2.5 font-medium text-white hover:bg-accent-bg-hover disabled:opacity-60"
        >
          {submitLabel}
        </button>
        <div className="space-y-3 text-center text-xs text-muted">{footer}</div>
      </form>
    </div>
  )
}
