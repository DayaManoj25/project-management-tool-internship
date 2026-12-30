import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { AuthCard } from '../components/AuthCard'
import { formError } from '../lib/api'
import { authInput } from '../lib/form-styles'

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
      setError(formError(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthCard
      subtitle="Log in to your workspace"
      error={error}
      submitLabel={submitting ? 'Logging in…' : 'Log in'}
      submitting={submitting}
      onSubmit={(e) => void handleSubmit(e)}
      footer={
        <>
          <p>
            New here?{' '}
            <Link to="/register" state={location.state} className="font-medium text-accent hover:underline">
              Create an account
            </Link>
          </p>
          {/* Seeded fake demo accounts (see README), to make trying the app easy */}
          <p>
            Demo: <code className="text-ink">leo@teamflow.example</code> / <code className="text-ink">Password123!</code>
          </p>
        </>
      }
    >
      <label className="block text-sm">
        <span className="font-medium">Email</span>
        <input
          type="email"
          required
          autoFocus
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@teamflow.example"
          className={authInput}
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
          className={authInput}
        />
      </label>
    </AuthCard>
  )
}
