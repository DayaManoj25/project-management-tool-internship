import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api'
import type { TaskStatus } from '../../lib/types'

// "+ Add task" at the bottom of a column: title only, the rest can be edited later.
export function AddTaskForm({ projectId, status }: { projectId: number; status: TaskStatus }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const queryClient = useQueryClient()

  const create = useMutation({
    mutationFn: (newTitle: string) => api(`/projects/${projectId}/tasks`, { method: 'POST', body: { title: newTitle, status } }),
    onSuccess: () => {
      setTitle('')
      // Mark the board's data as outdated -> TanStack Query refetches it
      void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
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
        onClick={() => setOpen(true)}
        className="w-full rounded-md px-2 py-1.5 text-left text-sm text-slate-500 hover:bg-slate-200/60"
      >
        + Add task
      </button>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <input
        autoFocus
        aria-label="New task title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder="Task title"
        maxLength={200}
        className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
      />
      {create.error && <p className="text-xs text-red-700">{create.error.message}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={create.isPending}
          className="rounded-md bg-indigo-600 px-3 py-1 text-sm text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          Add
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-slate-500 hover:underline">
          Cancel
        </button>
      </div>
    </form>
  )
}
