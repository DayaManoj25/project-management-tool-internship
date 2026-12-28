import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Avatar } from '../../components/Avatar'
import { PRIORITY_STYLES, formatDueDate, isOverdue } from '../../lib/format'
import type { Task } from '../../lib/types'

// What a card shows. Used both on the board and in the floating "drag overlay".
export function TaskCard({ task, dragging = false }: { task: Task; dragging?: boolean }) {
  const overdue = isOverdue(task.dueDate, task.status)
  return (
    <div
      className={`rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-sm ${dragging ? 'rotate-2 shadow-lg ring-2 ring-indigo-400' : ''}`}
    >
      {task.labels.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {task.labels.map((label) => (
            <span
              key={label.id}
              className="rounded px-1.5 py-0.5 text-[10px] font-medium text-white"
              style={{ backgroundColor: label.color }}
            >
              {label.name}
            </span>
          ))}
        </div>
      )}
      <p className="font-medium text-slate-800">{task.title}</p>
      <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
        <span className={`rounded px-1.5 py-0.5 font-medium ${PRIORITY_STYLES[task.priority]}`}>
          {task.priority.toLowerCase()}
        </span>
        {task.dueDate && (
          <span className={overdue ? 'font-medium text-red-600' : ''} title={overdue ? 'Overdue' : 'Due date'}>
            {overdue && '⚠ '}
            {formatDueDate(task.dueDate)}
          </span>
        )}
        {task._count.subtasks > 0 && <span title="Subtasks">☑ {task._count.subtasks}</span>}
        {task._count.comments > 0 && <span title="Comments">💬 {task._count.comments}</span>}
        <span className="ml-auto">{task.assignee && <Avatar user={task.assignee} size="sm" />}</span>
      </div>
    </div>
  )
}

// A card that can be dragged (dnd-kit). The placeholder left behind while
// dragging is faded; the moving copy is drawn by <DragOverlay> in KanbanBoard.
export function SortableTaskCard({ task, disabled }: { task: Task; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${isDragging ? 'opacity-40' : ''} ${disabled ? '' : 'cursor-grab active:cursor-grabbing'}`}
      // attributes = accessibility (role, aria-*), listeners = mouse/touch/keyboard handlers
      {...attributes}
      {...listeners}
    >
      <TaskCard task={task} />
    </li>
  )
}
