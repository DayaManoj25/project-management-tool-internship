import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { refreshActivity } from '../lib/activity'
import { useRealtime, type ProjectChangedEvent } from './realtime-context'

// The board's mutation key for drag and drop (KanbanBoard uses it too)
export const moveTaskKey = (projectId: number) => ['move-task', projectId]

// Live updates for ONE project's board: join its channel while the board is
// open, and re-fetch what a change affects when someone changes something.
//
// "Re-fetch" instead of "apply the change from the message": the message has
// ids only, the API decides what this user may see, and the cache can never
// drift from the server (a re-fetch always gives the real current state).
export function useProjectChannel(projectId: number | null) {
  const { socket } = useRealtime()
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!socket || !projectId) return
    const invalidate = (queryKey: unknown[]) => void queryClient.invalidateQueries({ queryKey })

    function refresh(event: Pick<ProjectChangedEvent, 'kind' | 'taskId'> | null) {
      // While one of OUR card moves is still being saved, a re-fetch could
      // return the board WITHOUT it and make the card jump back for a moment.
      // Skip: the move re-fetches the board itself when it finishes, and that
      // fetch includes this change too.
      if (queryClient.isMutating({ mutationKey: moveTaskKey(projectId!) }) === 0) invalidate(['tasks', projectId])
      // A deleted task's own history would answer 404: skip it. (The message
      // reaches the deleter's tab before the HTTP reply does, while its task
      // panel is still open; the board re-fetch then closes the panel.)
      void refreshActivity(queryClient, { deletedTaskId: event?.kind === 'task.deleted' ? event.taskId : null })
      invalidate(['dashboard'])
      const kind = event?.kind
      if (!kind || kind.startsWith('member.') || kind === 'project.updated') {
        invalidate(['project', projectId])
        invalidate(['projects'])
      }
      if (!kind || kind.startsWith('comment.')) invalidate(event?.taskId ? ['comments', event.taskId] : ['comments'])
      if (!kind || kind.startsWith('attachment.')) invalidate(event?.taskId ? ['attachments', event.taskId] : ['attachments'])
    }

    // The server forgets our channels when the connection drops, so join
    // again after every reconnect, and catch up on what we missed meanwhile.
    let joinedBefore = false
    function join() {
      socket!.emit('project:join', projectId!, (result) => {
        if (!result.ok) return // no access (any more): the board's own fetch shows "not found"
        if (joinedBefore) refresh(null)
        joinedBefore = true
      })
    }
    function onChanged(event: ProjectChangedEvent) {
      if (event.projectId === projectId) refresh(event)
    }

    if (socket.connected) join()
    socket.on('connect', join)
    socket.on('project:changed', onChanged)
    return () => {
      socket.off('connect', join)
      socket.off('project:changed', onChanged)
      if (socket.connected) socket.emit('project:leave', projectId)
    }
  }, [socket, projectId, queryClient])
}
