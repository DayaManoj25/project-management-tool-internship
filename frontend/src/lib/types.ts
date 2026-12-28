// Shapes of the JSON the backend returns (see the API table in the README).
// Kept by hand: small enough, and it documents what the UI relies on.

export type Role = 'ADMIN' | 'MANAGER' | 'MEMBER'
export type ProjectRole = 'OWNER' | 'MEMBER'
export type ProjectStatus = 'ACTIVE' | 'ARCHIVED'
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE'
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'

export interface User {
  id: number
  name: string
  email: string
  role: Role
  avatarUrl: string | null
  status: 'AVAILABLE' | 'BUSY' | 'ON_LEAVE'
  createdAt: string
}

// A person shown on a card (assignee, reporter)
export interface UserSummary {
  id: number
  name: string
  avatarUrl: string | null
}

export interface Label {
  id: number
  name: string
  color: string
}

export interface ProjectListItem {
  id: number
  name: string
  description: string | null
  status: ProjectStatus
  workspace: { id: number; name: string }
  myRole: ProjectRole | null
  _count: { members: number; tasks: number }
}

export interface ProjectList {
  projects: ProjectListItem[]
  page: number
  pageSize: number
  total: number
}

export interface ProjectMember {
  userId: number
  projectRole: ProjectRole
  user: UserSummary & { email: string }
}

export interface ProjectDetail extends Omit<ProjectListItem, '_count'> {
  members: ProjectMember[]
  _count: { tasks: number }
}

// One card on the board
export interface Task {
  id: number
  title: string
  status: TaskStatus
  priority: TaskPriority
  position: number
  dueDate: string | null // "2027-01-31T00:00:00.000Z" (a calendar date)
  parentTaskId: number | null
  assignee: UserSummary | null
  labels: Label[]
  _count: { subtasks: number; comments: number }
}

// GET /dashboard (active projects you belong to; board cards only, no subtasks)
export interface Dashboard {
  tasksByStatus: Record<TaskStatus, number>
  totals: { open: number; done: number; overdue: number; myOpen: number }
  projects: { id: number; name: string; total: number; done: number; percentDone: number }[]
  overdueTasks: {
    id: number
    title: string
    status: TaskStatus
    priority: TaskPriority
    dueDate: string
    project: { id: number; name: string }
    assignee: UserSummary | null
  }[]
}
