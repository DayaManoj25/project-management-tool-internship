// Runs before every test file (see `test.setupFiles` in vite.config.ts).
import '@testing-library/jest-dom/vitest' // adds matchers like toBeInTheDocument()
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { createFakeSocket, sockets } from './fake-socket'

// No real live-update connections in tests: every io() call gets a fake
// socket that the test controls (see fake-socket.ts)
vi.mock('socket.io-client', () => ({ io: (options?: object) => createFakeSocket(options) }))

afterEach(() => {
  cleanup() // unmount what the test rendered
  vi.unstubAllGlobals() // undo fake fetch etc.
  vi.restoreAllMocks()
  sockets.length = 0
})
