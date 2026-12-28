import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useAuth } from './auth-context'

// Wraps pages that need a logged-in user. Not logged in -> /login, remembering
// where the user wanted to go so we can send them back after login.
// (This is for user experience only: the BACKEND enforces every permission.)
export function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useAuth()
  const location = useLocation()

  if (state.status === 'loading') {
    return <p className="p-8 text-slate-500">Loading…</p>
  }
  if (state.status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  return children
}
