import { createContext, useContext } from 'react'
import type { User } from '../lib/types'

// React CONTEXT: makes the login state available to every component without
// passing it down through props at each level.

export type AuthState =
  | { status: 'loading' } // checking the refresh cookie on startup
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: User }

export interface AuthContextValue {
  state: AuthState
  login: (email: string, password: string) => Promise<void>
  register: (name: string, email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
