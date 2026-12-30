import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { AuthCard } from '../components/AuthCard'
import { formError } from '../lib/api'
import { authInput } from '../lib/form-styles'

// Sign up, then straight into the app: the server answers with a session, so
// there is no second login. New accounts are always plain MEMBERs; the role is
// decided by the server and never sent from here.
export function RegisterPage() {
  const { state, register } = useAuth()
  const location = useLocation()

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Always to the projects page, not to a remembered one: a new account can't
  // open any board yet, so an old link would greet it with "not found"
  if (state.status === 'authenticated') return <Navigate to="/projects" replace />

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      await register(name, email, password)
    } catch (err) {
      setError(formError(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthCard
      subtitle="Create your account"
      error={error}
      submitLabel={submitting ? 'Creating account…' : 'Sign up'}
      submitting={submitting}
      onSubmit={(e) => void handleSubmit(e)}
      footer={
        <p>
          Already have an account?{' '}
          <Link to="/login" state={location.state} className="font-medium text-accent hover:underline">
            Log in
          </Link>
        </p>
      }
    >
      <label className="block text-sm">
        <span className="font-medium">Name</span>
        <input
          required
          autoFocus
          maxLength={100}
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your full name"
          className={authInput}
        />
      </label>
      <label className="block text-sm">
        <span className="font-medium">Email</span>
        <input
          type="email"
          required
          autoComplete="off"
          aria-describedby="email-hint"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className={authInput}
        />
      </label>
      {/* The people list shows every email to everyone who is logged in */}
      <p id="email-hint" className="-mt-3 text-xs text-muted">
        This is a public demo: everyone who logs in can see this, so use a made-up email. Accounts are deleted regularly.
      </p>
      <label className="block text-sm">
        <span className="font-medium">Password</span>
        {/* new-password: password managers offer to create a strong one */}
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          aria-describedby="password-hint"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={authInput}
        />
      </label>
      <p id="password-hint" className="-mt-3 text-xs text-muted">
        8 to 72 characters
      </p>
    </AuthCard>
  )
}
