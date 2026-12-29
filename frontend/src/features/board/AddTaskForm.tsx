import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api'
import { STATUS_LABELS } from '../../lib/format'
import type { TaskStatus } from '../../lib/types'

// "Add task" at the bottom of a column: title only, the rest can be edited later.
// `open` is controlled by the board, so the page header's "Add task" button can open it too.
export function AddTaskForm({
  projectId,
  status,
  open,
  onOpenChange,
}: {
  projectId: number
  status: TaskStatus
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [title, setTitle] = useState('')
  const queryClient = useQueryClient()

  const create = useMutation({
    mutationFn: (newTitle: string) => api(`/projects/${projectId}/tasks`, { method: 'POST', body: { title: newTitle, status } }),
    onSuccess: () => {
      setTitle('')
      // Mark the board's data (and the dashboard's counts) as outdated -> refetched
      void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['activity'] })
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (title.trim()) create.mutate(title.trim())
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        aria-label={`Add task to ${STATUS_LABELS[status]}`}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-muted hover:bg-surface-2 hover:text-ink"
      >
        <Plus size={16} aria-hidden /> Add task
      </button>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2 rounded-2xl border border-line bg-surface p-3">
      <input
        autoFocus
        aria-label="New task title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onOpenChange(false)}
        placeholder="Task title"
        maxLength={200}
        className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
      />
      {create.error && <p className="text-xs text-danger">{create.error.message}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={create.isPending}
          className="rounded-lg bg-accent-bg px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-bg-hover disabled:opacity-60"
        >
          Add
        </button>
        <button type="button" onClick={() => onOpenChange(false)} className="text-sm text-muted hover:text-ink">
          Cancel
        </button>
      </div>
    </form>
  )
}
