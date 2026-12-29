import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/auth-context'
import { Avatar } from '../../components/Avatar'
import { timeAgo } from '../../lib/activity'
import { api } from '../../lib/api'
import type { ProjectMember, TaskComment } from '../../lib/types'

// Comments on a task, oldest first. "@leo" mentions a project member (the
// first part of their email) and sends them a notification.
export function CommentsSection({
  taskId,
  projectId,
  members,
  readOnly,
}: {
  taskId: number
  projectId: number
  members: ProjectMember[]
  readOnly: boolean
}) {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const me = state.status === 'authenticated' ? state.user : null
  const [body, setBody] = useState('')

  const { data } = useQuery({
    queryKey: ['comments', taskId],
    queryFn: ({ signal }) => api<{ comments: TaskComment[] }>(`/tasks/${taskId}/comments`, { signal }),
  })
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['comments', taskId] })
    void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] }) // comment counts on cards
    void queryClient.invalidateQueries({ queryKey: ['activity'] })
  }
  const add = useMutation({
    mutationFn: () => api(`/tasks/${taskId}/comments`, { method: 'POST', body: { body: body.trim() } }),
    onSuccess: () => {
      setBody('')
      refresh()
    },
  })
  const remove = useMutation({
    mutationFn: (id: number) => api(`/tasks/${taskId}/comments/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (body.trim()) add.mutate()
  }

  const handles = members.filter((m) => m.userId !== me?.id).map((m) => m.user.email.split('@')[0]!)

  return (
    <section aria-labelledby="task-comments" className="mt-8 border-t border-line pt-5">
      <h3 id="task-comments" className="mb-3 text-sm font-semibold">
        Comments {data && data.comments.length > 0 && <span className="font-normal text-muted">({data.comments.length})</span>}
      </h3>
      {(add.error || remove.error) && <p className="mb-2 text-sm text-danger">{(add.error ?? remove.error)!.message}</p>}
      <ul className="space-y-3">
        {data?.comments.map((c) => (
          <li key={c.id} className="flex gap-3 text-sm">
            <Avatar user={c.user} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted">
                <span className="font-medium text-ink">{c.user.name}</span> · {timeAgo(c.createdAt)}
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words">
                {/* highlight @mentions */}
                {c.body.split(/(@[a-z0-9][a-z0-9._-]*)/gi).map((part, i) =>
                  part.startsWith('@') ? (
                    <span key={i} className="font-medium text-accent">
                      {part}
                    </span>
                  ) : (
                    part
                  ),
                )}
              </p>
            </div>
            {c.user.id === me?.id && !readOnly && (
              <button
                type="button"
                onClick={() => remove.mutate(c.id)}
                aria-label="Delete comment"
                className="self-start rounded-lg p-1 text-faint hover:text-danger"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <form onSubmit={submit} className="mt-4 space-y-2">
          <textarea
            aria-label="New comment"
            rows={3}
            maxLength={5000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a comment… use @name to mention someone"
            className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1" aria-label="Mention someone">
              {handles.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setBody((b) => `${b}${b && !b.endsWith(' ') ? ' ' : ''}@${h} `)}
                  className="rounded-md bg-surface-2 px-1.5 py-0.5 text-xs text-muted hover:text-ink"
                >
                  @{h}
                </button>
              ))}
            </div>
            <button
              type="submit"
              disabled={add.isPending || !body.trim()}
              className="shrink-0 rounded-lg bg-accent-bg px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-bg-hover disabled:opacity-50"
            >
              Comment
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
