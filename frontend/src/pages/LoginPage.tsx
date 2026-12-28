import { useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { Logo } from '../components/Logo'
import { ApiError } from '../lib/api'
import { ThemeToggle } from '../theme/ThemeToggle'

const input =
  'mt-1.5 w-full rounded-xl border border-line bg-canvas px-3 py-2.5 text-ink placeholder:text-faint focus:border-accent focus:outline-none'

export function LoginPage() {
  const { state, login } = useAuth()
  const location = useLocation()
  // Where to go after login: the page that sent us here, or the dashboard
  const from = (location.state as { from?: string } | null)?.from ?? '/'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (state.status === 'authenticated') {
    return <Navigate to={from} replace />
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault() // stop the browser's default full-page form submit
    setError(null)
    setSubmitting(true)
    try {
      await login(email, password)
    } catch (err) {
      // Show the backend's message ("Invalid email or password", "Too many attempts...")
      setError(err instanceof ApiError ? err.message : 'Could not reach the server. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-5 rounded-3xl border border-line bg-surface p-8 shadow-xl">
        <div className="flex items-center gap-3">
          <Logo size={40} />
          <div>
            <h1 className="text-xl font-semibold">TeamFlow</h1>
            <p className="text-sm text-muted">Log in to your workspace</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <label className="block text-sm">
          <span className="font-medium">Email</span>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@teamflow.example"
            className={input}
          />
        </label>

        <label className="block text-sm">
          <span className="font-medium">Password</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={input}
          />
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-accent-bg px-3 py-2.5 font-medium text-white hover:bg-accent-bg-hover disabled:opacity-60"
        >
          {submitting ? 'Logging in…' : 'Log in'}
        </button>

        {/* Seeded fake demo accounts (see README), to make trying the app easy */}
        <p className="text-center text-xs text-muted">
          Demo: <code className="text-ink">leo@teamflow.example</code> / <code className="text-ink">Password123!</code>
        </p>
      </form>
    </div>
  )
}
