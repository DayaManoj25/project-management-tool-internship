import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBackend, json } from '../test/fake-backend'
import { ApiError, api, login, setAccessToken, setSessionExpiredHandler } from './api'

// The API client's token handling: attach the token, refresh once on 401,
// share ONE refresh between parallel requests, give up cleanly.

beforeEach(() => {
  setAccessToken(null)
  setSessionExpiredHandler(null)
})

const authHeaderOf = (init: RequestInit) => (init.headers as Record<string, string>).Authorization

describe('api()', () => {
  it('sends the access token and returns the parsed JSON', async () => {
    const backend = fakeBackend({ 'GET /projects': () => json(200, { projects: [] }) })
    setAccessToken('token-1')

    await expect(api('/projects')).resolves.toEqual({ projects: [] })
    expect(authHeaderOf(backend.calls[0]!.init)).toBe('Bearer token-1')
  })

  it('on 401: refreshes the token once and repeats the request', async () => {
    const backend = fakeBackend({
      'GET /projects': (init) => (authHeaderOf(init) === 'Bearer fresh' ? json(200, { ok: true }) : json(401, {})),
      'POST /auth/refresh': () => json(200, { accessToken: 'fresh' }),
    })
    setAccessToken('expired')

    await expect(api('/projects')).resolves.toEqual({ ok: true })
    expect(backend.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /projects', 'POST /auth/refresh', 'GET /projects'])
  })

  it('shares ONE refresh between parallel requests (the backend rotates refresh tokens)', async () => {
    const backend = fakeBackend({
      'GET /a': (init) => (authHeaderOf(init) === 'Bearer fresh' ? json(200, 'a') : json(401, {})),
      'GET /b': (init) => (authHeaderOf(init) === 'Bearer fresh' ? json(200, 'b') : json(401, {})),
      'POST /auth/refresh': async () => {
        await new Promise((resolve) => setTimeout(resolve, 10)) // slow, so both 401s happen first
        return json(200, { accessToken: 'fresh' })
      },
    })

    await expect(Promise.all([api('/a'), api('/b')])).resolves.toEqual(['a', 'b'])
    expect(backend.count('POST', '/auth/refresh')).toBe(1)
  })

  it('when the refresh fails: reports the expired session and throws the 401', async () => {
    fakeBackend({
      'GET /projects': () => json(401, { error: { code: 'INVALID_ACCESS_TOKEN', message: 'Invalid or expired access token' } }),
      'POST /auth/refresh': () => json(401, { error: { code: 'INVALID_REFRESH_TOKEN', message: 'nope' } }),
    })
    const expired = vi.fn()
    setSessionExpiredHandler(expired)

    await expect(api('/projects')).rejects.toMatchObject({ status: 401, code: 'INVALID_ACCESS_TOKEN' })
    expect(expired).toHaveBeenCalledOnce()
  })

  it('turns error responses into ApiError and 204 into undefined', async () => {
    fakeBackend({
      'GET /tasks/1': () => json(403, { error: { code: 'FORBIDDEN', message: 'Not allowed' } }),
      'DELETE /tasks/1': () => json(204, null),
    })
    const err = await api('/tasks/1').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 403, code: 'FORBIDDEN', message: 'Not allowed' })
    await expect(api('/tasks/1', { method: 'DELETE' })).resolves.toBeUndefined()
  })

  it('does not try to refresh when the login itself is rejected', async () => {
    const backend = fakeBackend({
      'POST /auth/login': () => json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }),
    })
    await expect(login('a@b.c', 'wrong')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
    expect(backend.count('POST', '/auth/refresh')).toBe(0)
  })
})
