import { vi } from 'vitest'

// A tiny fake backend for tests: replaces the browser's fetch() with a
// function that answers from a table of routes, and records every call.
//   const backend = fakeBackend({ 'POST /auth/login': () => json(200, {...}) })

type Handler = (init: RequestInit) => Response | Promise<Response>

export const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

export function fakeBackend(routes: Record<string, Handler>) {
  const calls: { method: string; path: string; init: RequestInit }[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const path = String(input).replace(/^\/api\/v1/, '')
    calls.push({ method, path, init })
    const handler = routes[`${method} ${path}`]
    return handler ? handler(init) : json(404, { error: { code: 'NOT_FOUND', message: `No fake route for ${method} ${path}` } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return {
    calls,
    count: (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path).length,
  }
}
