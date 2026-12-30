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
  status: PresenceStatus
  createdAt: string
}

export type PresenceStatus = 'AVAILABLE' | 'BUSY' | 'ON_LEAVE'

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

export interface Workspace {
  id: number
  name: string
  owner: { id: number; name: string }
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
  description: string | null
  status: TaskStatus
  priority: TaskPriority
  position: number
  dueDate: string | null // "2027-01-31T00:00:00.000Z" (a calendar date)
  parentTaskId: number | null
  assignee: UserSummary | null
  labels: Label[]
  _count: { subtasks: number; comments: number; attachments: number }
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
  week: { start: string; end: string }
  outThisWeek: { startDate: string; endDate: string; user: UserSummary }[] // dates only, never the leave type
}

// ---- Teams (Phase 2) ----

export interface TeamListItem {
  id: number
  name: string
  lead: UserSummary
  _count: { members: number }
}

// GET /teams/:id/board: one card per member with workload counts
export interface TeamBoard {
  id: number
  name: string
  members: {
    user: UserSummary & { status: PresenceStatus }
    designation: string
    isLead: boolean
    reportsTo: UserSummary | null
    tasks: { assigned: number; inProgress: number; done: number; overdue: number }
  }[]
}

// GET /users/:id/tasks (only tasks in projects the viewer can see)
export interface UserTask {
  id: number
  title: string
  status: TaskStatus
  priority: TaskPriority
  dueDate: string | null
  parentTaskId: number | null
  project: { id: number; name: string }
}

// GET /org-chart
export interface OrgNode {
  userId: number
  name: string
  avatarUrl: string | null
  designation: string
  team: { id: number; name: string }
  depth: number
  reports: OrgNode[]
}

// ---- Leave (Phase 2) ----

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'

export interface LeaveType {
  id: number
  name: string
  yearlyAllowance: number
}

export interface LeaveRequest {
  id: number
  startDate: string
  endDate: string
  days: number
  reason: string | null
  status: LeaveStatus
  createdAt: string
  decidedAt: string | null
  decisionNote: string | null
  user: UserSummary
  leaveType: { id: number; name: string }
  decidedBy: UserSummary | null
}

export interface LeaveBalance {
  leaveType: { id: number; name: string }
  year: number
  total: number
  used: number
  pending: number
  available: number
}

// A non-blocking warning returned with a saved task
export interface TaskWarning {
  code: 'ASSIGNEE_ON_LEAVE'
  message: string
  leave: { startDate: string; endDate: string }[]
}

// ---- Activity log (Phase 3) ----

export interface ActivityEntry {
  id: number
  action: string // "task.created", "task.moved", "comment.added", "member.added"...
  entityType: 'project' | 'member' | 'task' | 'comment'
  entityId: number
  projectId: number
  taskId: number | null
  metadata: Record<string, unknown> // details with name snapshots, see activity.ts
  createdAt: string
  actor: UserSummary | null // null if that user was deleted later
  project: { id: number; name: string }
}

export interface ActivityPage {
  activity: ActivityEntry[]
  page: number
  pageSize: number
  total: number
}

// ---- Notifications & comments (Phase 3) ----

export interface AppNotification {
  id: number
  type: string // "task.assigned", "comment.mention", "comment.on_your_task", "leave.requested", "leave.approved", "leave.rejected", "task.overdue", "digest.daily", "leave.balances_ready"
  payload: Record<string, unknown>
  read: boolean
  createdAt: string
}

export interface NotificationPage {
  notifications: AppNotification[]
  unreadCount: number
  page: number
  pageSize: number
  total: number
}

export interface TaskComment {
  id: number
  taskId: number
  body: string
  createdAt: string
  user: UserSummary
}

// ---- Background jobs (admins) ----
export interface JobsOverview {
  schedules: { name: string; pattern: string | null; timezone: string | null; nextRunAt: string | null }[]
  counts: Record<'waiting' | 'active' | 'delayed' | 'completed' | 'failed', number>
  recent: {
    id: string
    name: string
    state: 'completed' | 'failed' | 'active' | 'waiting' | 'delayed' | 'prioritized' | 'waiting-children' | 'unknown'
    attempts: number
    createdAt: string
    finishedAt: string | null
    result: Record<string, unknown> | null
    error: string | null
  }[]
}

export interface Attachment {
  id: number
  filename: string
  mimeType: string
  size: number
  createdAt: string
  uploadedBy: { id: number; name: string; avatarUrl: string | null } | null
}
