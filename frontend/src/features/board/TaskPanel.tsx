import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { useRef, type FormEvent } from 'react'
import { ActivityList } from '../../components/ActivityList'
import { AttachmentsSection } from './AttachmentsSection'
import { CommentsSection } from './CommentsSection'
import { primaryButton } from '../../components/PageHeader'
import { SidePanel } from '../../components/SidePanel'
import { refreshActivity } from '../../lib/activity'
import { api } from '../../lib/api'
import { formatDateRange, formatFullDate, todayIso } from '../../lib/format'
import type { ActivityPage, ProjectMember, Task, TaskPriority } from '../../lib/types'
import { patchBody, useTaskEdits, type FieldName } from './useTaskEdits'

const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
const FIELD_NAMES: Record<FieldName, string> = {
  title: 'title',
  description: 'description',
  assigneeId: 'assignee',
  dueDate: 'due date',
  priority: 'priority',
}
const priorityLabel = (p: string) => p.charAt(0) + p.slice(1).toLowerCase()
const field =
  'mt-1.5 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none disabled:opacity-60'

// Edit one task: title, description, assignee, due date, priority. Delete it.
// If the chosen assignee has approved leave between today and the due date,
// a WARNING appears before saving (the server returns the same warning on save).
// If someone else saves the task meanwhile, their changes show up in the form;
// where both changed the same field, a notice says so before you replace theirs.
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
  const { values, saved, changed, conflicts, edit, forget } = useTaskEdits(task, members)
  const { assigneeId, dueDate } = values
  const form = useRef<HTMLFormElement>(null)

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
      if (changed.length === 0) return Promise.resolve(null)
      return api(`/tasks/${task.id}`, { method: 'PATCH', body: patchBody(values, changed) })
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

  // The saved value of a field, in words
  function savedText(name: FieldName) {
    if (name === 'assigneeId') return task.assignee?.name ?? ''
    if (name === 'dueDate') return saved.dueDate && formatFullDate(saved.dueDate)
    return name === 'priority' ? priorityLabel(saved.priority) : saved[name]
  }

  function takeSaved(name: FieldName) {
    forget(name)
    // The button you pressed disappears: go on in the field it was about
    const input = form.current?.elements.namedItem(name)
    if (input instanceof HTMLElement) input.focus()
  }

  return (
    <SidePanel title="Task details" onClose={onClose}>
      <form ref={form} onSubmit={submit} className="space-y-4" aria-label="Edit task">
        {(save.error || remove.error) && (
          <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
            {(save.error ?? remove.error)!.message}
          </p>
        )}
        <label className="block text-sm">
          <span className="font-medium">Title</span>
          <input
            name="title"
            required
            maxLength={200}
            value={values.title}
            onChange={(e) => edit('title', e.target.value)}
            disabled={readOnly}
            className={field}
          />
        </label>
        <label className="block text-sm">
          <span className="font-medium">Description</span>
          <textarea
            name="description"
            rows={5}
            maxLength={10_000}
            value={values.description}
            onChange={(e) => edit('description', e.target.value)}
            disabled={readOnly}
            className={field}
          />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="text-sm">
            <span className="font-medium">Assignee</span>
            <select
              name="assigneeId"
              value={assigneeId}
              onChange={(e) => edit('assigneeId', e.target.value)}
              disabled={readOnly}
              className={field}
            >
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
            <input
              name="dueDate"
              type="date"
              value={dueDate}
              onChange={(e) => edit('dueDate', e.target.value)}
              disabled={readOnly}
              className={field}
            />
          </label>
        </div>
        <label className="block text-sm">
          <span className="font-medium">Priority</span>
          <select
            name="priority"
            value={values.priority}
            onChange={(e) => edit('priority', e.target.value)}
            disabled={readOnly}
            className={field}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {priorityLabel(p)}
              </option>
            ))}
          </select>
        </label>

        {/* Always there, so screen readers announce a warning when it appears */}
        <div role="status" className={leave.length > 0 || conflicts.length > 0 ? 'space-y-2' : 'sr-only'}>
          {leave.length > 0 && (
            <div className="flex gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-sm text-warn">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                {assigneeName ?? 'This person'} is on leave {leave.map((l) => formatDateRange(l.startDate, l.endDate)).join(', ')}, before
                the due date. You can still assign the task.
              </span>
            </div>
          )}
          {/* Not while saving: the new value on the server is then your own */}
          {!readOnly &&
            !save.isPending &&
            conflicts.map((name) => (
              <div key={name} className="rounded-xl bg-warn-soft px-3 py-2.5 text-sm text-warn">
                <p className="max-h-40 overflow-y-auto break-words whitespace-pre-wrap">
                  The {FIELD_NAMES[name]} was {savedText(name) ? `changed to “${savedText(name)}”` : 'removed'} while you were editing.
                  Saving replaces it with yours.
                </p>
                <button type="button" onClick={() => takeSaved(name)} className="mt-1 font-medium underline">
                  Use the new {FIELD_NAMES[name]}
                </button>
              </div>
            ))}
        </div>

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
