import { QueryClient, QueryClientProvider, matchQuery, useMutation } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FakeSocket } from '../test/fake-socket'
import { RealtimeContext, type AppSocket, type ProjectChangedEvent } from './realtime-context'
import { moveTaskKey, useProjectChannel } from './useProjectChannel'

// Which cached data a live "project changed" message refreshes.

function Board() {
  useProjectChannel(1)
  // stands in for the board's drag and drop: a move that is still being saved
  const move = useMutation({ mutationKey: moveTaskKey(1), mutationFn: () => new Promise(() => {}) })
  return (
    <button type="button" onClick={() => move.mutate()}>
      move
    </button>
  )
}

function setup() {
  const queryClient = new QueryClient()
  const invalidated = vi.spyOn(queryClient, 'invalidateQueries')
  const socket = new FakeSocket()
  socket.connected = true
  render(
    <QueryClientProvider client={queryClient}>
      <RealtimeContext.Provider value={{ socket: socket as unknown as AppSocket, status: 'live' }}>
        <Board />
      </RealtimeContext.Provider>
    </QueryClientProvider>,
  )
  const keys = () => invalidated.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey))
  const send = (event: Partial<ProjectChangedEvent>) => {
    invalidated.mockClear()
    act(() => socket.serverSend('project:changed', { projectId: 1, taskId: null, actorId: 2, kind: 'task.created', ...event }))
  }
  // Would the last refresh re-fetch a query with this key? (applies the
  // filters the hook passed: key prefix + predicate)
  const invalidatedQueries = (queryKey: unknown[]) => {
    queryClient.getQueryCache().build(queryClient, { queryKey, queryFn: () => null })
    const query = queryClient.getQueryCache().find({ queryKey, exact: true })!
    return invalidated.mock.calls.some(([filters]) => filters && matchQuery(filters, query))
  }
  return { socket, keys, send, invalidatedQueries }
}

describe('useProjectChannel', () => {
  it('joins right away when already connected', () => {
    const { socket } = setup()
    expect(socket.joins()).toEqual([1])
  })

  it('refreshes the cards for task changes, and only the affected comments for comment changes', () => {
    const { keys, send } = setup()

    send({ kind: 'task.moved', taskId: 5 })
    expect(keys()).toContain('["tasks",1]')
    expect(keys()).not.toContain('["project",1]')

    send({ kind: 'comment.added', taskId: 5 })
    expect(keys()).toContain('["comments",5]')

    send({ kind: 'attachment.added', taskId: 5 })
    expect(keys()).toContain('["attachments",5]')
    expect(keys()).not.toContain('["comments",5]')

    send({ kind: 'member.removed' }) // members and roles live in the project data
    expect(keys()).toContain('["project",1]')
  })

  it("doesn't re-fetch a deleted task's own history (it would answer 404)", () => {
    const { keys, send, invalidatedQueries } = setup()
    send({ kind: 'task.deleted', taskId: 5 })
    expect(keys()).toContain('["tasks",1]')
    expect(invalidatedQueries(['activity', 'task', 5])).toBe(false)
    expect(invalidatedQueries(['activity', 'task', 6])).toBe(true)
    expect(invalidatedQueries(['activity', 'project', 1, 20])).toBe(true)
  })

  it("doesn't refresh the cards while my own card move is still being saved", async () => {
    const user = userEvent.setup()
    const { keys, send } = setup()
    await user.click(screen.getByRole('button', { name: 'move' }))

    send({ kind: 'task.moved', taskId: 5 })
    expect(keys()).not.toContain('["tasks",1]') // the move refreshes them when it finishes
    expect(keys()).toContain('["activity"]')
  })
})
