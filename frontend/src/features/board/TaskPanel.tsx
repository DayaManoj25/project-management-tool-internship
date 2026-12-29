import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { ActivityList } from '../../components/ActivityList'
import { AttachmentsSection } from './AttachmentsSection'
import { CommentsSection } from './CommentsSection'
import { primaryButton } from '../../components/PageHeader'
import { SidePanel } from '../../components/SidePanel'
import { refreshActivity } from '../../lib/activity'
import { api } from '../../lib/api'
import { formatDateRange, todayIso } from '../../lib/format'
import type { ActivityPage, ProjectMember, Task, TaskPriority } from '../../lib/types'

const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
const field =
  'mt-1.5 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none disabled:opacity-60'

// Edit one task: title, description, assignee, due date, priority. Delete it.
// If the chosen assignee has approved leave between today and the due date,
// a WARNING appears before saving (the server returns the same warning on save).
export function TaskPanel({
  task,
  members,
  projectId,
  readOnly,
  onClose,
}: {
  task: Task
  members: ProjectMember[]
  projectId: number
  readOnly: boolean
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description ?? '')
  const [assigneeId, setAssigneeId] = useState(task.assignee ? String(task.assignee.id) : '')
  const [dueDate, setDueDate] = useState(task.dueDate ? task.dueDate.slice(0, 10) : '')
  const [priority, setPriority] = useState<TaskPriority>(task.priority)

  // Live leave check for the chosen person and deadline
  const today = todayIso()
  const checkLeave = assigneeId !== '' && dueDate !== '' && dueDate >= today
  const availability = useQuery({
    queryKey: ['availability', assigneeId, today, dueDate],
    queryFn: ({ signal }) =>
      api<{ leave: { startDate: string; endDate: string }[] }>(`/users/${assigneeId}/availability?from=${today}&to=${dueDate}`, { signal }),
    enabled: checkLeave,
  })
  const assigneeName = members.find((m) => String(m.userId) === assigneeId)?.user.name
  const leave = checkLeave ? (availability.data?.leave ?? []) : []

  // This task's history (newest first)
  const history = useQuery({
    queryKey: ['activity', 'task', task.id],
    queryFn: ({ signal }) => api<ActivityPage>(`/tasks/${task.id}/activity?pageSize=20`, { signal }),
  })

  const refresh = ({ deleted = false } = {}) => {
    void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] })
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    // After a delete, this panel is still open for a moment: don't re-fetch
    // the deleted task's own history (404)
    void refreshActivity(queryClient, { deletedTaskId: deleted ? task.id : null })
  }

  const save = useMutation({
    mutationFn: () => {
      // Send only what changed (PATCH semantics); empty = clear (null)
      const body: Record<string, unknown> = {}
      if (title.trim() !== task.title) body.title = title.trim()
      if ((description.trim() || null) !== (task.description ?? null)) body.description = description.trim() || null
      if (assigneeId !== (task.assignee ? String(task.assignee.id) : '')) body.assigneeId = assigneeId ? Number(assigneeId) : null
      if (dueDate !== (task.dueDate ? task.dueDate.slice(0, 10) : '')) body.dueDate = dueDate || null
      if (priority !== task.priority) body.priority = priority
      return Object.keys(body).length > 0 ? api(`/tasks/${task.id}`, { method: 'PATCH', body }) : Promise.resolve(null)
    },
    onSuccess: () => {
      refresh()
      onClose()
    },
  })

  const remove = useMutation({
    mutationFn: () => api(`/tasks/${task.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh({ deleted: true })
      onClose()
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <SidePanel title="Task details" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" aria-label="Edit task">
        {(save.error || remove.error) && (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
            {(save.error ?? remove.error)!.message}
          </p>
        )}
        <label className="block text-sm">
          <span className="font-medium">Title</span>
          <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} disabled={readOnly} className={field} />
        </label>
        <label className="block text-sm">
          <span className="font-medium">Description</span>
          <textarea
            rows={5}
            maxLength={10_000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={readOnly}
            className={field}
          />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="text-sm">
            <span className="font-medium">Assignee</span>
            <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} disabled={readOnly} className={field}>
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="font-medium">Due date</span>
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={readOnly} className={field} />
          </label>
        </div>
        <label className="block text-sm">
          <span className="font-medium">Priority</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)} disabled={readOnly} className={field}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p.charAt(0) + p.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </label>

        {leave.length > 0 && (
          <div role="status" className="flex gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-sm text-warn">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              {assigneeName ?? 'This person'} is on leave {leave.map((l) => formatDateRange(l.startDate, l.endDate)).join(', ')}, before the
              due date. You can still assign the task.
            </span>
          </div>
        )}

        {!readOnly && (
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => window.confirm('Delete this task and its subtasks and comments?') && remove.mutate()}
              disabled={remove.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm text-danger hover:bg-danger-soft"
            >
              <Trash2 size={15} aria-hidden /> Delete
            </button>
            <button type="submit" disabled={save.isPending} className={primaryButton}>
              Save changes
            </button>
          </div>
        )}
      </form>

      <AttachmentsSection taskId={task.id} projectId={projectId} members={members} readOnly={readOnly} />

      <CommentsSection taskId={task.id} projectId={projectId} members={members} readOnly={readOnly} />

      <section aria-labelledby="task-history" className="mt-8 border-t border-line pt-5">
        <h3 id="task-history" className="mb-3 text-sm font-semibold">
          History
        </h3>
        {history.data ? <ActivityList entries={history.data.activity} /> : <p className="text-sm text-muted">Loading…</p>}
      </section>
    </SidePanel>
  )
}
