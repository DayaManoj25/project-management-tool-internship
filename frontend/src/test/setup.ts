// Runs before every test file (see `test.setupFiles` in vite.config.ts).
import '@testing-library/jest-dom/vitest' // adds matchers like toBeInTheDocument()
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { createFakeSocket, sockets } from './fake-socket'

// How long findBy.../waitFor keep looking. The default (1 second) is too short on
// a busy machine; passing tests don't get slower, they stop at the first match.
configure({ asyncUtilTimeout: 5000 })

// No real live-update connections in tests: every io() call gets a fake
// socket that the test controls (see fake-socket.ts)
vi.mock('socket.io-client', () => ({ io: (options?: object) => createFakeSocket(options) }))

afterEach(() => {
  cleanup() // unmount what the test rendered
  vi.unstubAllGlobals() // undo fake fetch etc.
  vi.restoreAllMocks()
  sockets.length = 0
})
