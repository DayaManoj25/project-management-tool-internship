import { createContext, useContext } from 'react'
import type { Socket } from 'socket.io-client'

// The messages of the live-update connection (the backend's
// src/realtime/realtime.ts defines the same ones).

export type ProjectChangeKind =
  | 'task.created'
  | 'task.updated'
  | 'task.moved'
  | 'task.deleted'
  | 'comment.added'
  | 'comment.updated'
  | 'comment.deleted'
  | 'attachment.added'
  | 'attachment.deleted'
  | 'project.updated'
  | 'member.added'
  | 'member.updated'
  | 'member.removed'

// IDs only: the page re-fetches the data through the normal API
export interface ProjectChangedEvent {
  projectId: number
  taskId: number | null
  kind: ProjectChangeKind
  actorId: number
}

export type JoinResult = { ok: true } | { ok: false; error: string }

interface ServerToClientEvents {
  'project:changed': (event: ProjectChangedEvent) => void
  'notifications:changed': () => void
}

interface ClientToServerEvents {
  'project:join': (projectId: number, ack: (result: JoinResult) => void) => void
  'project:leave': (projectId: number) => void
}

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>

// live = connected; connecting = first attempt; offline = lost, retrying
export type RealtimeStatus = 'connecting' | 'live' | 'offline'

export interface RealtimeValue {
  socket: AppSocket | null
  status: RealtimeStatus
}

export const RealtimeContext = createContext<RealtimeValue>({ socket: null, status: 'offline' })

export function useRealtime(): RealtimeValue {
  return useContext(RealtimeContext)
}
