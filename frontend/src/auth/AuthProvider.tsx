import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import * as authApi from '../lib/api'
import { AuthContext, type AuthState } from './auth-context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' })
  const queryClient = useQueryClient()

  useEffect(() => {
    let cancelled = false

    // If a refresh fails later (session revoked or expired), go to the login page
    // and forget all cached data from the previous user.
    authApi.setSessionExpiredHandler(() => {
      queryClient.clear()
      setState({ status: 'anonymous' })
    })

    // STARTUP: the access token lived in memory, so a page reload lost it.
    // The httpOnly refresh cookie (if any) gets us a new one.
    void (async () => {
      const token = await authApi.refreshAccessToken()
      if (!token) {
        if (!cancelled) setState({ status: 'anonymous' })
        return
      }
      try {
        const user = await authApi.fetchMe()
        if (!cancelled) setState({ status: 'authenticated', user })
      } catch {
        if (!cancelled) setState({ status: 'anonymous' })
      }
    })()

    // In development React runs effects twice (StrictMode) to expose bugs.
    // `cancelled` ignores the first run's result; the single-flight refresh in
    // api.ts makes sure both runs share ONE refresh request.
    return () => {
      cancelled = true
      authApi.setSessionExpiredHandler(null)
    }
  }, [queryClient])

  const login = useCallback(async (email: string, password: string) => {
    const user = await authApi.login(email, password)
    setState({ status: 'authenticated', user })
  }, [])

  const register = useCallback(async (name: string, email: string, password: string) => {
    const user = await authApi.register(name, email, password)
    setState({ status: 'authenticated', user })
  }, [])

  const logout = useCallback(async () => {
    try {
      await authApi.logout()
    } finally {
      queryClient.clear() // the next user must not see this user's cached projects
      setState({ status: 'anonymous' })
    }
  }, [queryClient])

  // useMemo: same object between renders unless something changed, so
  // components using the context don't re-render for nothing
  const value = useMemo(() => ({ state, login, register, logout }), [state, login, register, logout])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
