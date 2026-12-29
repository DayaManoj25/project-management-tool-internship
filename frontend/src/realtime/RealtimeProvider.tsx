import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { io } from 'socket.io-client'
import { getAccessToken, refreshAccessToken } from '../lib/api'
import { RealtimeContext, type AppSocket, type RealtimeStatus } from './realtime-context'

// ONE live-update connection (Socket.IO) per logged-in tab, shared by every
// page through React context. Mounted only for logged-in pages, so logging
// out unmounts it and closes the connection.
//
// What it does by itself:
//  - "notifications:changed" -> re-fetch the bell (replaces the old 30 s polling)
//  - after a reconnect -> re-fetch the bell too: messages sent while we were
//    offline are lost, so catch up by asking once
// Pages add their own channels (see useProjectChannel).
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<RealtimeStatus>('connecting')

  // Created once per mount, NOT connected yet (autoConnect: false): the
  // effect below connects it, and disconnects it on unmount/logout.
  // Same origin as the page: the Vite proxy (dev) or Nginx (prod) forwards
  // /socket.io/ to the backend.
  const [socket] = useState<AppSocket>(() =>
    io({
      autoConnect: false,
      // A FUNCTION, so every (re)connect sends the CURRENT access token
      // (it changes every 15 minutes), not the one we had at first.
      auth: (send) => send({ token: getAccessToken() }),
    }),
  )

  useEffect(() => {
    let connectedBefore = false
    let tokenRetries = 0

    // The server refuses an expired token, and hangs up when the token we
    // connected with expires. Both times: get a fresh token and reconnect.
    // (Socket.IO doesn't retry by itself after a refusal or a server hang-up.)
    async function reconnectWithFreshToken() {
      if (tokenRetries >= 2) return // still refused with a fresh token: stop, don't loop
      tokenRetries += 1
      if (await refreshAccessToken()) socket.connect()
    }

    const onConnect = () => {
      setStatus('live')
      tokenRetries = 0
      if (connectedBefore) void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      connectedBefore = true
    }
    const onDisconnect = (reason: string) => {
      setStatus('offline')
      if (reason === 'io server disconnect') void reconnectWithFreshToken()
      // other reasons (network lost, server restarting): Socket.IO retries by itself
    }
    const onConnectError = (err: Error) => {
      setStatus('offline')
      const code = (err as Error & { data?: { code?: string } }).data?.code
      if (code === 'INVALID_ACCESS_TOKEN') void reconnectWithFreshToken()
    }
    const onNotifications = () => void queryClient.invalidateQueries({ queryKey: ['notifications'] })

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    socket.on('connect_error', onConnectError)
    socket.on('notifications:changed', onNotifications)
    socket.connect()
    return () => {
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      socket.off('connect_error', onConnectError)
      socket.off('notifications:changed', onNotifications)
      socket.disconnect()
    }
  }, [socket, queryClient])

  const value = useMemo(() => ({ socket, status }), [socket, status])
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
}
