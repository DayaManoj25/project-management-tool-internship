/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // tailwindcss(): generates only the utility classes our components use
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Dev-only proxy: plays the role Nginx plays in production.
    // The browser calls /api/... on the Vite server (same origin, no CORS),
    // and Vite forwards it to the backend.
    //  - Running in Docker:  API_PROXY_TARGET=http://backend:4000 (set in docker-compose.dev.yml)
    //  - Running on your PC: falls back to http://localhost:4000
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:4000',
        // Append the real client IP to X-Forwarded-For, like Nginx does in
        // production. Without it the backend (trust proxy = 1) would take a
        // client-supplied X-Forwarded-For as the IP -> rate limit bypassable.
        xfwd: true,
      },
      // Live updates (Socket.IO). ws: true also forwards the WebSocket
      // "upgrade", the switch from a normal request to an open connection.
      '/socket.io': {
        target: process.env.API_PROXY_TARGET ?? 'http://localhost:4000',
        ws: true,
        xfwd: true,
      },
    },
    watch: {
      // Files bind-mounted from Windows into a Linux container often don't send
      // "file changed" events. Polling = check files for changes every interval.
      // Slightly more CPU, but hot reload works reliably. Enabled only in Docker.
      usePolling: process.env.WATCH_POLLING === 'true',
      interval: 300,
    },
  },
  // Vitest (unit + component tests) reuses this Vite config.
  // jsdom = a fake browser (DOM) inside Node, so components can render in tests.
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    testTimeout: 20_000, // room for several of the waits in setup.ts
  },
})
