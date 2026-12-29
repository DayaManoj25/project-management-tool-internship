import type { User } from './types'

// THE API CLIENT: every request to the backend goes through api().
//
// How login state works (matches the backend design from Step 7):
//  - ACCESS TOKEN (15 min): kept in a JavaScript variable, in MEMORY only.
//    Not in localStorage: any injected script (XSS) could read localStorage.
//    Sent as "Authorization: Bearer ...".
//  - REFRESH TOKEN (7 days): an httpOnly cookie. JavaScript can't read it at
//    all; the browser sends it automatically, only to /api/v1/auth.
//
// A page reload wipes the memory, so on startup we call /auth/refresh: the
// cookie proves who we are and we get a fresh access token.
// When the access token expires, the API answers 401: we refresh once and
// repeat the request, so the user never notices.

// Error with the backend's { error: { code, message, details } } information
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

let accessToken: string | null = null
let onSessionExpired: (() => void) | null = null
let refreshInFlight: Promise<string | null> | null = null

export function setAccessToken(token: string | null) {
  accessToken = token
}

// Live updates (Socket.IO) send the same token when they connect
export function getAccessToken(): string | null {
  return accessToken
}

// The auth provider registers this to show the login page when refreshing fails
export function setSessionExpiredHandler(handler: (() => void) | null) {
  onSessionExpired = handler
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: { error?: { code?: string; message?: string; details?: unknown } } | null = null
  try {
    body = await res.json()
  } catch {
    // not JSON (e.g. an Nginx error page)
  }
  return new ApiError(
    res.status,
    body?.error?.code ?? 'HTTP_ERROR',
    body?.error?.message ?? `Request failed (${res.status})`,
    body?.error?.details,
  )
}

// SINGLE-FLIGHT refresh: if several requests get a 401 at the same time (or
// React runs the startup effect twice in development), they all wait for ONE
// refresh call. This matters: the backend ROTATES the refresh token and treats
// a second use of an old token as theft, logging the user out everywhere.
export function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' })
      accessToken = res.ok ? ((await res.json()) as { accessToken: string }).accessToken : null
      return accessToken
    } catch {
      return null // network error
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

// api<T>('/projects') -> parsed JSON typed as T. Throws ApiError on failure.
export async function api<T>(path: string, { method = 'GET', body, signal }: RequestOptions = {}): Promise<T> {
  const send = () =>
    fetch(`/api/v1${path}`, {
      method,
      signal,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  let res = await send()

  // Expired or missing access token: refresh once, then repeat the request.
  // (Not for /auth/* itself: a wrong password is a real 401, not an expired token.)
  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (await refreshAccessToken()) {
      res = await send()
    } else {
      onSessionExpired?.()
    }
  }

  if (!res.ok) throw await toApiError(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

// ---- Auth calls ----

export async function login(email: string, password: string): Promise<User> {
  const data = await api<{ user: User; accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email, password },
  })
  accessToken = data.accessToken
  return data.user
}

export async function logout(): Promise<void> {
  try {
    await api('/auth/logout', { method: 'POST' }) // revokes the refresh token, clears the cookie
  } finally {
    accessToken = null
  }
}

export async function fetchMe(): Promise<User> {
  return (await api<{ user: User }>('/auth/me')).user
}
