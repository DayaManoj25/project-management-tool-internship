import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { STATUS_DOTS, STATUS_LABELS } from '../../lib/format'
import type { Task, TaskStatus } from '../../lib/types'
import { moveTaskKey } from '../../realtime/useProjectChannel'
import { AddTaskForm } from './AddTaskForm'
import { STATUSES, applyColumnsToTasks, findColumn, groupIntoColumns, moveCard, moveRequestFor, type Columns } from './board-logic'
import { SortableTaskCard, TaskCard } from './TaskCard'

// DRAG AND DROP (dnd-kit):
//  - While dragging, we keep a LOCAL copy of the columns (dragColumns) and
//    update it as the card passes over other cards/columns, so the board shows
//    a live preview.
//  - On drop we (1) update the cached server data immediately (OPTIMISTIC
//    UPDATE: the card stays where it was dropped), (2) send
//    PATCH /tasks/:id/position { status, afterTaskId }, (3) refetch the real
//    order afterwards. If the server refuses, we roll back and show the error.

const columnDropId = (status: TaskStatus) => `column-${status}`

interface Props {
  projectId: number
  tasks: Task[]
  readOnly: boolean // archived project: look, don't touch
  // Filters are active: the board shows only SOME cards, so dragging is off
  // (a position "after card X" among hidden cards would surprise the user)
  dragDisabled?: boolean
  addFormStatus: TaskStatus | null // which column's "Add task" form is open
  onAddFormStatusChange: (status: TaskStatus | null) => void
  onOpenTask?: (task: Task) => void // click a card's title -> task panel
}

export function KanbanBoard({ projectId, tasks, readOnly, dragDisabled = false, addFormStatus, onAddFormStatusChange, onOpenTask }: Props) {
  const queryClient = useQueryClient()
  const tasksKey = ['tasks', projectId]

  const serverColumns = useMemo(() => groupIntoColumns(tasks), [tasks])
  const [dragColumns, setDragColumns] = useState<Columns | null>(null)
  const [activeId, setActiveId] = useState<number | null>(null)
  const [moveError, setMoveError] = useState<string | null>(null)
  const columns = dragColumns ?? serverColumns
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])

  // Mouse/touch: start dragging only after moving 5px (so a click is still a click).
  // Keyboard: Space to pick up, arrows to move, Space to drop (accessibility).
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const move = useMutation({
    // Named, so live updates can see a move is still being saved (useProjectChannel)
    mutationKey: moveTaskKey(projectId),
    mutationFn: (vars: { id: number; status: TaskStatus; afterTaskId: number | null }) =>
      api(`/tasks/${vars.id}/position`, { method: 'PATCH', body: { status: vars.status, afterTaskId: vars.afterTaskId } }),
  })

  // Which column an id belongs to: a column's own drop zone, or a card in it
  function columnOf(id: UniqueIdentifier, cols: Columns): TaskStatus | undefined {
    if (typeof id === 'string' && id.startsWith('column-')) return id.slice('column-'.length) as TaskStatus
    return findColumn(cols, Number(id))
  }

  function handleDragStart({ active }: DragStartEvent) {
    setMoveError(null)
    setActiveId(Number(active.id))
    setDragColumns(serverColumns)
  }

  // Card dragged over ANOTHER column: move it there in the preview
  function handleDragOver({ active, over }: DragOverEvent) {
    if (!over) return
    setDragColumns((cols) => {
      if (!cols) return cols
      const from = columnOf(active.id, cols)
      const to = columnOf(over.id, cols)
      if (!from || !to || from === to) return cols
      const overIndex = typeof over.id === 'number' ? cols[to].indexOf(over.id) : cols[to].length
      return moveCard(cols, Number(active.id), to, overIndex >= 0 ? overIndex : cols[to].length)
    })
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    const id = Number(active.id)
    let finalColumns = dragColumns
    setActiveId(null)
    setDragColumns(null)
    if (!over || !finalColumns) return

    // Dropped on a card in the SAME column: reorder within it
    const to = columnOf(over.id, finalColumns)
    if (to && typeof over.id === 'number' && findColumn(finalColumns, id) === to) {
      const oldIndex = finalColumns[to].indexOf(id)
      const newIndex = finalColumns[to].indexOf(over.id)
      if (oldIndex !== newIndex) finalColumns = { ...finalColumns, [to]: arrayMove(finalColumns[to], oldIndex, newIndex) }
    }

    const request = moveRequestFor(finalColumns, id)
    const before = moveRequestFor(serverColumns, id)
    if (request.status === before.status && request.afterTaskId === before.afterTaskId) return // dropped where it was

    // Optimistic update: write the new order into the cache NOW (synchronously,
    // so the card doesn't jump back for a frame), keep the old data for rollback.
    void queryClient.cancelQueries({ queryKey: tasksKey }) // a refetch in flight must not overwrite it
    const previous = queryClient.getQueryData<{ tasks: Task[] }>(tasksKey)
    queryClient.setQueryData<{ tasks: Task[] }>(tasksKey, (old) => old && { tasks: applyColumnsToTasks(old.tasks, finalColumns) })

    move.mutate(
      { id, ...request },
      {
        onError: (err) => {
          queryClient.setQueryData(tasksKey, previous) // roll back
          setMoveError(`Could not move the card: ${err.message}`)
        },
        // success or not: fetch the real positions from the server
        onSettled: () => {
          void queryClient.invalidateQueries({ queryKey: tasksKey })
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] }) // its counts changed too
          void queryClient.invalidateQueries({ queryKey: ['activity'] }) // a new history entry
        },
      },
    )
  }

  function handleDragCancel() {
    setActiveId(null)
    setDragColumns(null)
  }

  const activeTask = activeId !== null ? byId.get(activeId) : undefined

  return (
    <div>
      {moveError && (
        <p role="alert" className="mb-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {moveError}
        </p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {STATUSES.map((status) => (
            <BoardColumn
              key={status}
              status={status}
              tasks={columns[status].flatMap((id) => byId.get(id) ?? [])}
              projectId={projectId}
              readOnly={readOnly}
              dragDisabled={readOnly || dragDisabled}
              addFormOpen={addFormStatus === status}
              onAddFormOpenChange={(open) => onAddFormStatusChange(open ? status : null)}
              onOpenTask={onOpenTask}
            />
          ))}
        </div>
        {/* The card that follows the pointer while dragging */}
        <DragOverlay>{activeTask && <TaskCard task={activeTask} dragging />}</DragOverlay>
      </DndContext>
    </div>
  )
}

function BoardColumn({
  status,
  tasks,
  projectId,
  readOnly,
  dragDisabled,
  addFormOpen,
  onAddFormOpenChange,
  onOpenTask,
}: {
  status: TaskStatus
  tasks: Task[]
  projectId: number
  readOnly: boolean
  dragDisabled: boolean
  addFormOpen: boolean
  onAddFormOpenChange: (open: boolean) => void
  onOpenTask?: (task: Task) => void
}) {
  // The whole column is a drop zone, so cards can be dropped into an EMPTY column
  const { setNodeRef, isOver } = useDroppable({ id: columnDropId(status), disabled: dragDisabled })
  return (
    <section aria-label={STATUS_LABELS[status]} className="flex flex-col">
      {/* Header pill: coloured dot (helper) + name + count */}
      <h2 className="mb-3 inline-flex w-fit items-center gap-2 rounded-lg bg-surface-2 px-3 py-1.5 text-sm font-medium text-ink">
        <span className={`h-2 w-2 rounded-full ${STATUS_DOTS[status]}`} aria-hidden />
        {STATUS_LABELS[status]}
        <span className="text-muted">({tasks.length})</span>
      </h2>
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul
          ref={setNodeRef}
          className={`flex min-h-24 flex-1 flex-col gap-3 rounded-2xl transition ${
            isOver ? 'bg-surface-2/60 outline-2 outline-dashed outline-accent/50' : ''
          }`}
        >
          {tasks.map((task) => (
            <SortableTaskCard key={task.id} task={task} disabled={dragDisabled} onOpen={onOpenTask && (() => onOpenTask(task))} />
          ))}
        </ul>
      </SortableContext>
      {!readOnly && (
        <div className="mt-3">
          <AddTaskForm projectId={projectId} status={status} open={addFormOpen} onOpenChange={onAddFormOpenChange} />
        </div>
      )}
    </section>
  )
}
