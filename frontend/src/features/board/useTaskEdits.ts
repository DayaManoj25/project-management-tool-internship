import { useState } from 'react'
import type { ProjectMember, Task, TaskPriority } from '../../lib/types'

// What the task form edits, as plain text (the form's inputs work with strings)
export interface TaskFields {
  title: string
  description: string
  assigneeId: string // '' = unassigned
  dueDate: string // yyyy-mm-dd, '' = none
  priority: TaskPriority
}
export type FieldName = keyof TaskFields
const FIELDS: FieldName[] = ['title', 'description', 'assigneeId', 'dueDate', 'priority']

const fieldsOf = (task: Task): TaskFields => ({
  title: task.title,
  description: task.description ?? '',
  assigneeId: task.assignee ? String(task.assignee.id) : '',
  dueDate: task.dueDate?.slice(0, 10) ?? '',
  priority: task.priority,
})

// Spaces around a text don't count: the server removes them
const same = (a: string, b: string) => a.trim() === b.trim()

// The form's state while OTHER people may change the same task.
//
// Only the fields you touched are remembered. All others show the live task,
// so a colleague's change appears in the form. (A copy of the whole task, made
// when the form opened, would be out of date after that change, look like an
// edit of yours, and undo the change when you save.)
export function useTaskEdits(task: Task, members: ProjectMember[]) {
  const saved = fieldsOf(task)
  // `was` = the saved value at the moment you started editing that field
  const [typed, setEdits] = useState<Partial<Record<FieldName, { value: string; was: string }>>>({})
  // You chose someone who has left the project since then: that choice is void
  const chosen = typed.assigneeId?.value
  const gone = chosen && !members.some((m) => String(m.userId) === chosen)
  const edits = gone ? { ...typed, assigneeId: undefined } : typed

  function forget(name: FieldName) {
    setEdits(({ [name]: _dropped, ...rest }) => rest)
  }

  function edit(name: FieldName, value: string) {
    // Back to what is saved = not an edit any more
    if (value === saved[name]) forget(name)
    else setEdits({ ...edits, [name]: { value, was: edits[name]?.was ?? saved[name] } })
  }

  // What differs from the saved task because YOU changed it
  const changed = FIELDS.filter((name) => {
    const mine = edits[name]
    return mine !== undefined && !same(mine.value, saved[name])
  })

  return {
    values: Object.fromEntries(FIELDS.map((name) => [name, edits[name]?.value ?? saved[name]])) as unknown as TaskFields,
    saved,
    changed,
    // Of those, the fields someone else saved a new value for in the meantime
    conflicts: changed.filter((name) => !same(edits[name]!.was, saved[name])),
    edit,
    forget,
  }
}

// The body of PATCH /tasks/:id: only the changed fields; empty = clear (null)
export function patchBody(values: TaskFields, changed: FieldName[]) {
  const body: Record<string, unknown> = {}
  for (const name of changed) {
    const value = values[name].trim()
    if (name === 'title') body.title = value
    else if (name === 'assigneeId') body.assigneeId = value ? Number(value) : null
    else body[name] = value || null
  }
  return body
}
