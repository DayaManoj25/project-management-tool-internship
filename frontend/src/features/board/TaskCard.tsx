import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ListChecks, MessageSquare, Paperclip, UserRound } from 'lucide-react'
import { Avatar } from '../../components/Avatar'
import { PRIORITY_STYLES, dueLabel } from '../../lib/format'
import type { Task } from '../../lib/types'

// What a card shows. Used both on the board and in the floating "drag overlay".
//   [labels]                  [due date]
//   Title
//   Description preview (3 lines max)
//   (avatar) [priority]       [💬 2] [☑ 3]
export function TaskCard({ task, dragging = false, onOpen }: { task: Task; dragging?: boolean; onOpen?: () => void }) {
  const due = task.dueDate ? dueLabel(task.dueDate, task.status) : null
  return (
    <div
      className={`rounded-2xl border border-line bg-surface p-4 text-sm ${
        dragging ? 'rotate-2 shadow-2xl ring-1 ring-accent' : 'shadow-sm'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {task.labels.map((label) => (
            <span
              key={label.id}
              className="label-chip rounded-md px-2 py-0.5 text-[11px] font-medium"
              style={{ '--label': label.color } as React.CSSProperties}
            >
              {label.name}
            </span>
          ))}
        </div>
        {due && (
          <span className={`shrink-0 text-[11px] ${due.overdue ? 'font-medium text-danger' : 'text-muted'}`}>
            {due.overdue && '⚠ '}
            {due.text}
          </span>
        )}
      </div>

      {onOpen ? (
        // A real button: Tab + Enter opens it. stopPropagation keeps Enter/Space
        // from ALSO starting a keyboard drag on the card around it.
        <button
          type="button"
          onClick={onOpen}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}
          className="mt-3 block text-left font-semibold leading-snug text-ink hover:text-accent"
        >
          {task.title}
        </button>
      ) : (
        <p className="mt-3 font-semibold leading-snug text-ink">{task.title}</p>
      )}
      {task.description && <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-muted">{task.description}</p>}

      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {task.assignee ? (
            <Avatar user={task.assignee} size="sm" />
          ) : (
            <span
              title="Unassigned"
              aria-label="Unassigned"
              className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-line text-faint"
            >
              <UserRound size={12} aria-hidden />
            </span>
          )}
          <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${PRIORITY_STYLES[task.priority]}`}>
            {task.priority.toLowerCase()}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-muted">
          {task._count.comments > 0 && (
            <span title="Comments" className="flex items-center gap-1 rounded-lg border border-line px-1.5 py-1">
              <MessageSquare size={12} aria-hidden /> {task._count.comments}
            </span>
          )}
          {task._count.attachments > 0 && (
            <span title="Attachments" className="flex items-center gap-1 rounded-lg border border-line px-1.5 py-1">
              <Paperclip size={12} aria-hidden /> {task._count.attachments}
            </span>
          )}
          {task._count.subtasks > 0 && (
            <span title="Subtasks" className="flex items-center gap-1 rounded-lg border border-line px-1.5 py-1">
              <ListChecks size={12} aria-hidden /> {task._count.subtasks}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

// A card that can be dragged (dnd-kit). The placeholder left behind while
// dragging is faded; the moving copy is drawn by <DragOverlay> in KanbanBoard.
export function SortableTaskCard({ task, disabled, onOpen }: { task: Task; disabled: boolean; onOpen?: () => void }) {
  // dnd-kit marks a draggable as role="button" by default. ARIA treats a
  // button's content as decoration ("presentational children"), which HID the
  // title button inside from screen readers (found with a real browser's
  // accessibility tree; jsdom doesn't model this). A focusable "group",
  // announced as a draggable card, keeps keyboard dragging AND the inner button.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled,
    attributes: { role: 'group', roleDescription: 'draggable card' },
  })
  return (
    <li
      ref={setNodeRef}
      aria-label={task.title}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${isDragging ? 'opacity-30' : ''} ${disabled ? '' : 'cursor-grab active:cursor-grabbing'}`}
      // attributes = accessibility (role, aria-*), listeners = mouse/touch/keyboard handlers
      {...attributes}
      {...listeners}
    >
      <TaskCard task={task} onOpen={onOpen} />
    </li>
  )
}
