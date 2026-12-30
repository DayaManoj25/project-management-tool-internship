import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAccessToken } from './lib/api'
// Expected dates are built with the app's own helpers: the display follows the
// machine's locale ("Dec 29" in en-US, "29 Dec" in en-IN), so tests must not hard-code it.
import { formatDateRange, formatDueDate, formatFullDate, todayIso } from './lib/format'
import type {
  Attachment,
  Dashboard,
  JobsOverview,
  LeaveRequest,
  OrgNode,
  ProjectDetail,
  ProjectListItem,
  Task,
  TeamBoard,
  User,
} from './lib/types'
import { fakeBackend, json } from './test/fake-backend'
import { lastSocket } from './test/fake-socket'
import { renderApp } from './test/render-app'

// COMPONENT/FLOW tests: render the real app (router, auth, data cache) against
// a fake backend and use it like a person would: read text, type, click.

const leo: User = {
  id: 4,
  name: 'Leo Martins',
  email: 'leo@teamflow.example',
  role: 'MEMBER',
  avatarUrl: null,
  status: 'AVAILABLE',
  createdAt: '2027-01-01T00:00:00.000Z',
}

const website: ProjectListItem = {
  id: 1,
  name: 'Website Redesign',
  description: 'New marketing site.',
  status: 'ACTIVE',
  workspace: { id: 1, name: 'Engineering' },
  myRole: 'MEMBER',
  _count: { members: 5, tasks: 2 },
}

const card = (id: number, title: string, status: Task['status']): Task => ({
  id,
  title,
  description: `About ${title}`,
  status,
  position: id * 1000,
  priority: 'HIGH',
  dueDate: null,
  parentTaskId: null,
  assignee: { id: 4, name: 'Leo Martins', avatarUrl: null },
  labels: [{ id: 1, name: 'bug', color: '#d73a4a' }],
  _count: { subtasks: 0, comments: 2, attachments: 0 },
})

const projectRoutes = {
  'GET /projects?pageSize=100': () => json(200, { projects: [website], page: 1, pageSize: 100, total: 1 }),
}

const dashboard: Dashboard = {
  tasksByStatus: { TODO: 7, IN_PROGRESS: 1, IN_REVIEW: 3, DONE: 3 },
  totals: { open: 11, done: 3, overdue: 12, myOpen: 4 },
  projects: [{ id: 1, name: 'Website Redesign', total: 14, done: 3, percentDone: 21 }],
  overdueTasks: [
    {
      id: 7,
      title: 'Fix navbar overflow',
      status: 'TODO',
      priority: 'URGENT',
      dueDate: '2026-12-12T00:00:00.000Z',
      project: { id: 1, name: 'Website Redesign' },
      assignee: { id: 4, name: 'Leo Martins', avatarUrl: null },
    },
  ],
  week: { start: '2026-12-28T00:00:00.000Z', end: '2027-01-03T00:00:00.000Z' },
  outThisWeek: [
    { startDate: '2026-12-29T00:00:00.000Z', endDate: '2026-12-29T00:00:00.000Z', user: { id: 9, name: 'Sam Okafor', avatarUrl: null } },
  ],
}
const emptyActivity = { activity: [], page: 1, pageSize: 20, total: 0 }
const dashboardRoutes = {
  'GET /dashboard': () => json(200, dashboard),
  'GET /activity?pageSize=8': () => json(200, emptyActivity),
}

// The dashboard is lazy-loaded (code splitting). Its first import compiles the
// chart library, which can take longer than findBy's 1 s default, so load it
// once up front: the tests then don't depend on that timing.
// It's a one-time WARM-UP (about 2 s normally), not a check, so it gets a
// generous limit: on a heavily loaded machine it once exceeded Vitest's 10 s
// default for hooks. The assertions keep their normal timeouts.
beforeAll(async () => {
  await import('./pages/DashboardPage')
}, 60_000)

beforeEach(() => setAccessToken(null))

describe('login', () => {
  it('sends logged-out visitors to the login page, then back to the page they wanted', async () => {
    const user = userEvent.setup()
    fakeBackend({
      'POST /auth/refresh': () => json(401, {}), // no session cookie
      'POST /auth/login': () => json(200, { user: leo, accessToken: 'token' }),
      ...projectRoutes,
    })
    renderApp('/projects')

    await user.type(await screen.findByLabelText('Email'), 'leo@teamflow.example')
    await user.type(screen.getByLabelText('Password'), 'Password123!')
    await user.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('heading', { name: 'Your projects' })).toBeInTheDocument()
    expect(await screen.findByText('Website Redesign')).toBeInTheDocument() // the list loads after the header
    expect(screen.getByTitle('Leo Martins · member')).toBeInTheDocument() // sidebar avatar
  })

  it("shows the backend's message when the login is rejected", async () => {
    const user = userEvent.setup()
    fakeBackend({
      'POST /auth/refresh': () => json(401, {}),
      'POST /auth/login': () => json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }),
    })
    renderApp('/login')

    await user.type(await screen.findByLabelText('Email'), 'leo@teamflow.example')
    await user.type(screen.getByLabelText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password')
  })

  it('restores the session on page load from the refresh cookie (no login form)', async () => {
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      ...dashboardRoutes,
      'GET /users/4/tasks': () => json(200, { tasks: [] }),
    })
    renderApp('/')

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    expect(backend.count('POST', '/auth/refresh')).toBe(1)
  })

  it('logs out: revokes the session and returns to the login page', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'POST /auth/logout': () => json(204, null),
      ...projectRoutes,
    })
    renderApp('/projects')

    await user.click(await screen.findByRole('button', { name: 'Log out' }))
    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    expect(backend.count('POST', '/auth/logout')).toBe(1)
  })
})

describe('board', () => {
  const sessionRoutes = {
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user: leo }),
  }

  function boardRoutes(status: ProjectDetail['status']) {
    const project: ProjectDetail = {
      ...website,
      status,
      members: [{ userId: 4, projectRole: 'MEMBER', user: { id: 4, name: 'Leo Martins', avatarUrl: null, email: 'leo@teamflow.example' } }],
      _count: { tasks: 2 },
    }
    return {
      ...sessionRoutes,
      'GET /projects/1': () => json(200, { project }),
      'GET /projects/1/tasks': () => json(200, { tasks: [card(1, 'Fix login bug', 'TODO'), card(2, 'Write docs', 'DONE')] }),
    }
  }

  it('shows the four columns with their cards', async () => {
    fakeBackend(boardRoutes('ACTIVE'))
    renderApp('/projects/1')

    const todo = await screen.findByRole('region', { name: 'To do' })
    expect(within(todo).getByText('Fix login bug')).toBeInTheDocument()
    expect(within(todo).getByText('bug')).toBeInTheDocument() // label
    expect(within(screen.getByRole('region', { name: 'Done' })).getByText('Write docs')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'In progress' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Add task to / })).toHaveLength(4)
  })

  it('makes an archived project read-only', async () => {
    fakeBackend(boardRoutes('ARCHIVED'))
    renderApp('/projects/1')

    expect(await screen.findByText(/archived: the board is read-only/)).toBeInTheDocument()
    expect(screen.queryAllByRole('button', { name: /add task/i })).toHaveLength(0)
  })

  it('adds a task to a column', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      ...boardRoutes('ACTIVE'),
      'POST /projects/1/tasks': () => json(201, { task: card(3, 'New one', 'IN_REVIEW') }),
    })
    renderApp('/projects/1')

    const review = await screen.findByRole('region', { name: 'In review' })
    await user.click(within(review).getByRole('button', { name: 'Add task to In review' }))
    await user.type(within(review).getByLabelText('New task title'), 'New one{Enter}')

    const create = backend.calls.find((c) => c.method === 'POST' && c.path === '/projects/1/tasks')
    expect(JSON.parse(String(create?.init.body))).toEqual({ title: 'New one', status: 'IN_REVIEW' })
  })

  it('shows "not found" for a project the user cannot see (404)', async () => {
    fakeBackend({
      ...sessionRoutes,
      'GET /projects/9': () => json(404, { error: { code: 'NOT_FOUND', message: 'Project not found' } }),
      'GET /projects/9/tasks': () => json(404, { error: { code: 'NOT_FOUND', message: 'Project not found' } }),
    })
    renderApp('/projects/9')
    expect(await screen.findByText('This project was not found')).toBeInTheDocument()
  })
})

describe('dashboard', () => {
  const routes = {
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user: leo }),
    ...dashboardRoutes,
    'GET /users/4/tasks': () => json(200, { tasks: [] }),
  }

  it('shows the totals, progress per project and the overdue list', async () => {
    fakeBackend(routes)
    renderApp('/')

    const totals = await screen.findByRole('region', { name: 'Totals' })
    expect(within(totals).getByRole('group', { name: 'Open tasks' })).toHaveTextContent('11')
    expect(within(totals).getByRole('group', { name: 'Overdue' })).toHaveTextContent('12')
    expect(within(totals).getByRole('group', { name: 'Assigned to you' })).toHaveTextContent('4')

    expect(screen.getByRole('meter', { name: 'Website Redesign progress' })).toHaveAttribute('aria-valuenow', '21')
    expect(screen.getByText('3/14 done · 21%')).toBeInTheDocument()

    const out = screen.getByRole('region', { name: 'Out this week' })
    expect(within(out).getByText('Sam Okafor')).toBeInTheDocument()
    expect(within(out).getByText(formatDueDate('2026-12-29T00:00:00.000Z'))).toBeInTheDocument()

    const overdue = screen.getByRole('region', { name: 'Overdue tasks' })
    expect(within(overdue).getByText('Fix navbar overflow')).toBeInTheDocument()
    expect(within(overdue).getByText('Showing the 1 most overdue of 12.')).toBeInTheDocument()
  })

  it('offers the status chart as a table with the exact numbers', async () => {
    const user = userEvent.setup()
    fakeBackend(routes)
    renderApp('/')

    await user.click(await screen.findByText('View as table'))
    const rows = within(screen.getByRole('table'))
      .getAllByRole('row')
      .map((r) => r.textContent)
    expect(rows).toEqual(['StatusTasks', 'To do7', 'In progress1', 'In review3', 'Done3'])
    // the chart also describes itself for screen readers
    expect(screen.getByRole('img', { name: 'To do: 7, In progress: 1, In review: 3, Done: 3' })).toBeInTheDocument()
  })
})

describe('board toolbar', () => {
  it('filters cards by search text and "Me", and turns dragging off while filtering', async () => {
    const user = userEvent.setup()
    const project: ProjectDetail = { ...website, members: [], _count: { tasks: 2 } }
    const other = { ...card(2, 'Write docs', 'TODO'), assignee: { id: 9, name: 'Someone Else', avatarUrl: null } }
    fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'GET /projects/1': () => json(200, { project }),
      'GET /projects/1/tasks': () => json(200, { tasks: [card(1, 'Fix login bug', 'TODO'), other] }),
    })
    renderApp('/projects/1')

    const todo = await screen.findByRole('region', { name: 'To do' })
    await user.type(screen.getByLabelText('Search tasks'), 'docs')
    expect(within(todo).queryByText('Fix login bug')).not.toBeInTheDocument()
    expect(within(todo).getByText('Write docs')).toBeInTheDocument()
    expect(screen.getByText(/Showing 1 of 2 tasks/)).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Search tasks'))
    await user.click(screen.getByRole('button', { name: 'Me' })) // only Leo's cards
    expect(within(todo).getByText('Fix login bug')).toBeInTheDocument()
    expect(within(todo).queryByText('Write docs')).not.toBeInTheDocument()
  })
})

describe('teams', () => {
  const session = {
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user: leo }),
  }
  const hana = { id: 7, name: 'Hana Kimura', avatarUrl: null }
  const board: TeamBoard = {
    id: 2,
    name: 'Engineering',
    members: [
      {
        user: { ...hana, status: 'AVAILABLE' },
        designation: 'Engineering Team Lead',
        isLead: true,
        reportsTo: { id: 2, name: 'Maya Fernandes', avatarUrl: null },
        tasks: { assigned: 0, inProgress: 0, done: 0, overdue: 0 },
      },
      {
        user: { id: 4, name: 'Leo Martins', avatarUrl: null, status: 'BUSY' },
        designation: 'Frontend Engineer',
        isLead: false,
        reportsTo: hana,
        tasks: { assigned: 5, inProgress: 2, done: 1, overdue: 3 },
      },
    ],
  }

  it('shows a card per member with status and workload, and opens their tasks', async () => {
    const user = userEvent.setup()
    fakeBackend({
      ...session,
      'GET /teams/2/board': () => json(200, { board }),
      'GET /users/4/tasks': () =>
        json(200, {
          tasks: [
            {
              id: 1,
              title: 'Fix login bug',
              status: 'IN_PROGRESS',
              priority: 'HIGH',
              dueDate: null,
              parentTaskId: null,
              project: { id: 1, name: 'Website Redesign' },
            },
          ],
        }),
    })
    renderApp('/teams/2')

    const leoCard = await screen.findByRole('button', { name: 'Leo Martins: open tasks and workload' })
    expect(leoCard).toHaveTextContent('Frontend Engineer')
    expect(leoCard).toHaveTextContent('Busy') // presence: text, not only a colour
    expect(leoCard).toHaveTextContent('Reports to')
    expect(within(leoCard).getByText('Overdue').previousSibling).toHaveTextContent('3')
    expect(screen.getByLabelText('Team lead')).toBeInTheDocument() // Hana's crown

    await user.click(leoCard)
    const panel = await screen.findByRole('dialog', { name: "Leo Martins's tasks" })
    expect(await within(panel).findByText('Fix login bug')).toBeInTheDocument()
    expect(within(panel).getByText('Website Redesign')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('draws the org chart as nested levels', async () => {
    const node = (userId: number, name: string, designation: string, reports: OrgNode[] = [], depth = 0): OrgNode => ({
      userId,
      name,
      avatarUrl: null,
      designation,
      team: { id: 1, name: 'Leadership' },
      depth,
      reports,
    })
    const roots = [
      node(1, 'Ava Admin', 'Head of Operations', [node(2, 'Maya Fernandes', 'Engineering Manager', [node(7, 'Hana Kimura', 'Team Lead')])]),
    ]
    fakeBackend({ ...session, 'GET /org-chart': () => json(200, { roots }) })
    renderApp('/org-chart')

    const underAva = await screen.findByRole('list', { name: 'Reports to Ava Admin' })
    expect(within(underAva).getByText('Maya Fernandes')).toBeInTheDocument()
    const underMaya = within(underAva).getByRole('list', { name: 'Reports to Maya Fernandes' })
    expect(within(underMaya).getByText('Hana Kimura')).toBeInTheDocument()
    expect(screen.getByText('Head of Operations')).toBeInTheDocument()
  })
})

describe('theme', () => {
  it('switches between dark and light and remembers the choice', async () => {
    const user = userEvent.setup()
    document.documentElement.classList.add('dark') // what index.html does by default
    fakeBackend({ 'POST /auth/refresh': () => json(401, {}) })
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Switch to light theme' }))
    expect(document.documentElement).not.toHaveClass('dark')
    expect(localStorage.getItem('teamflow-theme')).toBe('light')

    await user.click(screen.getByRole('button', { name: 'Switch to dark theme' }))
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('teamflow-theme')).toBe('dark')
  })
})

describe('leave', () => {
  const session = {
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user: leo }),
  }
  const hana = { id: 7, name: 'Hana Kimura', avatarUrl: null }
  const request = (overrides: Partial<LeaveRequest>): LeaveRequest => ({
    id: 1,
    startDate: '2030-03-04T00:00:00.000Z',
    endDate: '2030-03-06T00:00:00.000Z',
    days: 3,
    reason: null,
    status: 'PENDING',
    createdAt: '2026-12-01T00:00:00.000Z',
    decidedAt: null,
    decisionNote: null,
    user: { id: 4, name: 'Leo Martins', avatarUrl: null },
    leaveType: { id: 1, name: 'Vacation' },
    decidedBy: null,
    ...overrides,
  })
  const leaveRoutes = (inbox: LeaveRequest[] = []) => ({
    ...session,
    [`GET /leave-balances?year=${new Date().getFullYear()}`]: () =>
      json(200, { balances: [{ leaveType: { id: 1, name: 'Vacation' }, year: 2030, total: 20, used: 3, pending: 3, available: 14 }] }),
    'GET /leave-requests?view=mine&pageSize=100': () =>
      json(200, {
        requests: [
          request({ id: 1 }), // pending, future: can cancel
          request({
            id: 2,
            status: 'APPROVED',
            startDate: '2020-03-02T00:00:00.000Z',
            endDate: '2020-03-02T00:00:00.000Z',
            days: 1,
            decidedBy: hana,
            decisionNote: 'Enjoy',
          }), // already happened
        ],
      }),
    'GET /leave-requests?view=team&status=PENDING&pageSize=100': () => json(200, { requests: inbox, total: inbox.length }),
    'GET /leave-types': () => json(200, { leaveTypes: [{ id: 1, name: 'Vacation', yearlyAllowance: 20 }] }),
  })

  it('shows balances and my requests; only pending or future leave can be cancelled', async () => {
    fakeBackend(leaveRoutes())
    renderApp('/leave')

    const balance = await screen.findByRole('group', { name: 'Vacation balance' })
    expect(balance).toHaveTextContent('14 days left')
    expect(balance).toHaveTextContent('3 used · 3 pending · 20 total')

    const mine = await screen.findByRole('region', { name: 'My requests' })
    await within(mine).findByText('Pending')
    expect(within(mine).getByText('Approved')).toBeInTheDocument()
    expect(within(mine).getByText(/by Hana Kimura/)).toBeInTheDocument()
    expect(within(mine).getAllByRole('button', { name: /^Cancel / })).toHaveLength(1) // not the leave in 2020
  })

  it('requests leave with a live working-day count', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({ ...leaveRoutes(), 'POST /leave-requests': () => json(201, { request: request({ id: 3 }) }) })
    renderApp('/leave')

    await user.click(await screen.findByRole('button', { name: 'Request leave' }))
    const form = screen.getByRole('form', { name: 'Request leave' })
    await within(form).findByRole('option', { name: 'Vacation' })
    await user.selectOptions(within(form).getByLabelText('Type'), '1')
    fireEvent.change(within(form).getByLabelText('From'), { target: { value: '2030-03-08' } }) // a Friday
    fireEvent.change(within(form).getByLabelText('To'), { target: { value: '2030-03-11' } }) // the Monday after
    expect(within(form).getByText(/2 working days/)).toBeInTheDocument() // weekend skipped

    await user.click(within(form).getByRole('button', { name: 'Send request' }))
    const sent = backend.calls.find((c) => c.method === 'POST' && c.path === '/leave-requests')
    expect(JSON.parse(String(sent?.init.body))).toEqual({ leaveTypeId: 1, startDate: '2030-03-08', endDate: '2030-03-11' })
  })

  it('lets a manager approve from the Approvals tab', async () => {
    const user = userEvent.setup()
    const priya = request({ id: 5, user: { id: 8, name: 'Priya Nair', avatarUrl: null }, reason: 'Family visit' })
    const backend = fakeBackend({
      ...leaveRoutes([priya]),
      'POST /leave-requests/5/approve': () => json(200, { request: { ...priya, status: 'APPROVED' } }),
    })
    renderApp('/leave')

    const tab = await screen.findByRole('tab', { name: /Approvals/ })
    await within(tab).findByText('1') // count badge
    await user.click(tab)
    expect(screen.getByText('"Family visit"')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Note for Priya Nair'), 'Have fun')
    await user.click(screen.getByRole('button', { name: "Approve Priya Nair's leave" }))

    const call = backend.calls.find((c) => c.path === '/leave-requests/5/approve')
    expect(JSON.parse(String(call?.init.body))).toEqual({ note: 'Have fun' })
  })
})

describe('task panel', () => {
  it('warns before saving when the chosen assignee is on leave before the due date', async () => {
    const user = userEvent.setup()
    const hana = { id: 7, name: 'Hana Kimura', avatarUrl: null, email: 'hana@teamflow.example' }
    const project: ProjectDetail = {
      ...website,
      members: [
        { userId: 4, projectRole: 'MEMBER', user: { ...leo, avatarUrl: null } },
        { userId: 7, projectRole: 'OWNER', user: hana },
      ],
      _count: { tasks: 1 },
    }
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'GET /projects/1': () => json(200, { project }),
      'GET /projects/1/tasks': () => json(200, { tasks: [{ ...card(1, 'Fix login bug', 'TODO'), assignee: null }] }),
      [`GET /users/7/availability?from=${todayIso()}&to=2030-03-15`]: () =>
        json(200, { leave: [{ startDate: '2030-03-04T00:00:00.000Z', endDate: '2030-03-06T00:00:00.000Z' }] }),
      'PATCH /tasks/1': () => json(200, { task: card(1, 'Fix login bug', 'TODO'), warnings: [] }),
      'GET /tasks/1/activity?pageSize=20': () => json(200, emptyActivity),
    })
    renderApp('/projects/1')

    await user.click(await screen.findByRole('button', { name: 'Fix login bug' })) // the card's title
    const panel = screen.getByRole('dialog', { name: 'Task details' })
    await user.selectOptions(within(panel).getByLabelText('Assignee'), '7')
    fireEvent.change(within(panel).getByLabelText('Due date'), { target: { value: '2030-03-15' } })

    await waitFor(() =>
      expect(within(panel).getByRole('status')).toHaveTextContent(
        `Hana Kimura is on leave ${formatDateRange('2030-03-04T00:00:00.000Z', '2030-03-06T00:00:00.000Z')}, before the due date`,
      ),
    )

    await user.click(within(panel).getByRole('button', { name: 'Save changes' }))
    const patch = backend.calls.find((c) => c.method === 'PATCH')
    expect(JSON.parse(String(patch?.init.body))).toEqual({ assigneeId: 7, dueDate: '2030-03-15' }) // only what changed
    // Saving is async (request -> response -> close): WAIT for it, don't check on the same tick
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument()) // closes after saving
  })

  it("deletes a task without re-asking for the deleted task's history (it would answer 404)", async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true) // "Delete this task?" -> OK
    let tasks = [card(1, 'Fix login bug', 'TODO')]
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'GET /projects/1': () => json(200, { project: { ...website, members: [], _count: { tasks: 1 } } }),
      'GET /projects/1/tasks': () => json(200, { tasks }),
      'GET /tasks/1/activity?pageSize=20': () => json(200, emptyActivity),
      'GET /tasks/1/comments': () => json(200, { comments: [] }),
      'DELETE /tasks/1': () => {
        tasks = []
        return json(204, null)
      },
    })
    renderApp('/projects/1?task=1')

    const panel = await screen.findByRole('dialog', { name: 'Task details' })
    await within(panel).findByText('No activity yet.')
    await user.click(within(panel).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText('Fix login bug')).not.toBeInTheDocument()
    expect(backend.count('GET', '/tasks/1/activity?pageSize=20')).toBe(1) // only when the panel opened
  })
})

// The panel stays open while other people keep working on the same task
describe('task panel while someone else changes the same task', () => {
  const start: Task = { ...card(1, 'Fix login bug', 'TODO'), dueDate: '2030-03-15T00:00:00.000Z' }

  async function openPanel(patchAnswer: () => Response | Promise<Response> = () => json(200, { task: start, warnings: [] })) {
    let task = start
    let members: ProjectDetail['members'] = [
      { userId: 4, projectRole: 'MEMBER', user: { ...leo, avatarUrl: null } },
      { userId: 7, projectRole: 'OWNER', user: { id: 7, name: 'Hana Kimura', avatarUrl: null, email: 'hana@teamflow.example' } },
    ]
    const backend = fakeBackend({
      ...projectRoutes,
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'GET /projects/1': () => json(200, { project: { ...website, members, _count: { tasks: 1 } } }),
      'GET /projects/1/tasks': () => json(200, { tasks: [task] }),
      'GET /tasks/1/activity?pageSize=20': () => json(200, emptyActivity),
      'GET /tasks/1/comments': () => json(200, { comments: [] }),
      'GET /tasks/1/attachments': () => json(200, { attachments: [] }),
      'PATCH /tasks/1': patchAnswer,
    })
    renderApp('/projects/1?task=1')
    const panel = within(await screen.findByRole('dialog', { name: 'Task details' }))
    act(() => lastSocket().serverConnect())
    return {
      panel,
      patches: () => backend.calls.filter((c) => c.method === 'PATCH').map((c) => JSON.parse(String(c.init.body)) as unknown),
      // A colleague saves something: the server has it, and tells this browser
      async colleagueSaves(changed: Partial<Task>) {
        task = { ...task, ...changed }
        const before = backend.count('GET', '/projects/1/tasks')
        act(() => lastSocket().serverSend('project:changed', { projectId: 1, taskId: 1, kind: 'task.updated', actorId: 7 }))
        await waitFor(() => expect(backend.count('GET', '/projects/1/tasks')).toBe(before + 1))
        await act(async () => {}) // the new cards are on screen
      },
      hanaIsRemoved() {
        members = members.filter((m) => m.userId !== 7)
        act(() => lastSocket().serverSend('project:changed', { projectId: 1, taskId: null, kind: 'member.removed', actorId: 7 }))
      },
      quietly: (changed: Partial<Task>) => (task = { ...task, ...changed }), // saved, but this browser isn't told
    }
  }
  const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  it('shows their changes in the fields I did not touch, and never sends those fields', async () => {
    const user = userEvent.setup()
    const { panel, patches, colleagueSaves } = await openPanel()
    type(panel.getByLabelText('Title'), 'Fix login bug on phones')
    await colleagueSaves({
      description: 'Only on Safari',
      dueDate: '2030-04-01T00:00:00.000Z',
      priority: 'URGENT',
      assignee: { id: 7, name: 'Hana Kimura', avatarUrl: null },
    })

    await waitFor(() => expect(panel.getByLabelText('Due date')).toHaveValue('2030-04-01'))
    expect(panel.getByLabelText('Description')).toHaveValue('Only on Safari')
    expect(panel.getByLabelText('Priority')).toHaveValue('URGENT')
    expect(panel.getByLabelText('Assignee')).toHaveValue('7')
    expect(panel.getByLabelText('Title')).toHaveValue('Fix login bug on phones') // what I typed stays
    expect(panel.queryByText(/while you were editing/)).not.toBeInTheDocument() // different fields: no problem

    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    await closed()
    expect(patches()).toEqual([{ title: 'Fix login bug on phones' }])
  })

  it('sends nothing when only the colleague changed something', async () => {
    const user = userEvent.setup()
    const { panel, patches, colleagueSaves } = await openPanel()
    await colleagueSaves({ title: 'Fix login', description: null, dueDate: null, assignee: null })
    await waitFor(() => expect(panel.getByLabelText('Title')).toHaveValue('Fix login'))
    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    await closed()
    expect(patches()).toEqual([])
  })

  it('says so before I replace a change to the same field, and can take theirs instead', async () => {
    const user = userEvent.setup()
    const { panel, patches, colleagueSaves } = await openPanel()
    type(panel.getByLabelText('Title'), 'My title')
    type(panel.getByLabelText('Due date'), '2030-05-05')
    await colleagueSaves({ title: 'Their title', dueDate: '2030-04-01T00:00:00.000Z' })

    expect(await panel.findByText(/The title was changed to “Their title” while you were editing/)).toBeInTheDocument()
    expect(panel.getByText(/The due date was changed to/)).toHaveTextContent(formatFullDate('2030-04-01'))
    expect(panel.getByLabelText('Title')).toHaveValue('My title')
    type(panel.getByLabelText('Due date'), '2030-05-06') // typing on doesn't hide the notice
    expect(panel.getByText(/The due date was changed to/)).toBeInTheDocument()

    await user.click(panel.getByRole('button', { name: 'Use the new title' }))
    expect(panel.getByLabelText('Title')).toHaveValue('Their title')
    expect(panel.getByLabelText('Title')).toHaveFocus() // the button is gone: the focus moves to its field
    expect(panel.queryByText(/The title was changed/)).not.toBeInTheDocument()

    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    await closed()
    expect(patches()).toEqual([{ dueDate: '2030-05-06' }]) // mine, knowingly
  })

  it('sends emptied fields as null', async () => {
    const user = userEvent.setup()
    const { panel, patches } = await openPanel()
    type(panel.getByLabelText('Description'), '  ')
    type(panel.getByLabelText('Due date'), '')
    await user.selectOptions(panel.getByLabelText('Assignee'), '')
    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    await closed()
    expect(patches()).toEqual([{ description: null, dueDate: null, assigneeId: null }])
  })

  it('forgets a chosen assignee who leaves the project, so the rest can still be saved', async () => {
    const user = userEvent.setup()
    const { panel, patches, hanaIsRemoved } = await openPanel()
    type(panel.getByLabelText('Title'), 'New title')
    await user.selectOptions(panel.getByLabelText('Assignee'), '7')
    hanaIsRemoved()
    await waitFor(() => expect(panel.queryByRole('option', { name: 'Hana Kimura' })).not.toBeInTheDocument())
    expect(panel.getByLabelText('Assignee')).toHaveValue('4') // as saved
    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    await closed()
    expect(patches()).toEqual([{ title: 'New title' }])
  })

  it('does not report my own save as a change by someone else', async () => {
    const user = userEvent.setup()
    let answer: (response: Response) => void = () => {}
    const { panel, colleagueSaves } = await openPanel(() => new Promise<Response>((resolve) => (answer = resolve)))
    type(panel.getByLabelText('Title'), 'Mine')
    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    type(panel.getByLabelText('Title'), 'Mine and more') // typing on while it is being saved
    await colleagueSaves({ title: 'Mine' }) // the live message about MY save comes before its answer
    expect(panel.queryByText(/while you were editing/)).not.toBeInTheDocument()
    answer(json(200, { task: start, warnings: [] }))
    await closed()
  })

  it('loads the cards again when I come back to the board, where no message could reach me', async () => {
    const user = userEvent.setup()
    const { panel, quietly } = await openPanel()
    await user.click(panel.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('link', { name: 'Projects' }))
    quietly({ title: 'Renamed meanwhile' })
    await user.click(await screen.findByRole('link', { name: /Website Redesign/ }))
    expect(await screen.findByRole('button', { name: 'Renamed meanwhile' })).toBeInTheDocument()
  })

  it('has no conflict when both chose the same value, or when I went back to the saved one', async () => {
    const user = userEvent.setup()
    const { panel, patches, colleagueSaves } = await openPanel()
    type(panel.getByLabelText('Priority'), 'URGENT')
    type(panel.getByLabelText('Title'), 'Something else')
    type(panel.getByLabelText('Title'), 'Fix login bug') // changed my mind
    await colleagueSaves({ priority: 'URGENT', title: 'Their title' })
    await waitFor(() => expect(panel.getByLabelText('Title')).toHaveValue('Their title'))
    expect(panel.queryByText(/while you were editing/)).not.toBeInTheDocument()
    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    await closed()
    expect(patches()).toEqual([])
  })

  it('keeps what I typed when saving fails, and says when a text was emptied', async () => {
    const user = userEvent.setup()
    let fail = true
    const { panel, patches, colleagueSaves } = await openPanel(() => {
      if (!fail) return json(200, { task: start, warnings: [] })
      fail = false
      return json(500, { error: { code: 'INTERNAL', message: 'Something went wrong' } })
    })
    type(panel.getByLabelText('Description'), 'My description')
    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    expect(await panel.findByRole('alert')).toHaveTextContent('Something went wrong')
    await colleagueSaves({ description: null })
    expect(await panel.findByText(/The description was removed while you were editing/)).toBeInTheDocument()
    expect(panel.getByLabelText('Description')).toHaveValue('My description')
    await user.click(panel.getByRole('button', { name: 'Save changes' }))
    await closed()
    expect(patches()).toEqual([{ description: 'My description' }, { description: 'My description' }])
  })
})

describe('activity', () => {
  it('shows the project history in a side panel from the board', async () => {
    const user = userEvent.setup()
    const project: ProjectDetail = { ...website, members: [], _count: { tasks: 0 } }
    fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'GET /projects/1': () => json(200, { project }),
      'GET /projects/1/tasks': () => json(200, { tasks: [] }),
      'GET /projects/1/activity?pageSize=20': () =>
        json(200, {
          activity: [
            {
              id: 2,
              action: 'task.moved',
              entityType: 'task',
              entityId: 9,
              projectId: 1,
              taskId: 9,
              metadata: { title: 'Fix login bug', from: 'TODO', to: 'DONE' },
              createdAt: new Date().toISOString(),
              actor: { id: 7, name: 'Hana Kimura', avatarUrl: null },
              project: { id: 1, name: 'Website Redesign' },
            },
          ],
          page: 1,
          pageSize: 20,
          total: 1,
        }),
    })
    renderApp('/projects/1')

    await user.click(await screen.findByRole('button', { name: 'Activity' }))
    const panel = screen.getByRole('dialog', { name: 'Project activity' })
    expect(await within(panel).findByText('Hana Kimura')).toBeInTheDocument()
    expect(within(panel).getByText('moved “Fix login bug” from To do to Done')).toBeInTheDocument()
  })
})

describe('notifications', () => {
  const session = {
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user: leo }),
    ...dashboardRoutes,
    'GET /users/4/tasks': () => json(200, { tasks: [] }),
  }
  const notification = (id: number, type: string, payload: object, read = false) => ({
    id,
    type,
    payload,
    read,
    createdAt: new Date().toISOString(),
  })

  it('shows the unread count, lists notifications and marks them all as read', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      ...session,
      'GET /notifications?pageSize=30': () =>
        json(200, {
          notifications: [
            notification(2, 'task.assigned', { taskId: 9, projectId: 1, title: 'Fix login', actor: { id: 2, name: 'Maya Fernandes' } }),
            notification(
              1,
              'comment.mention',
              { taskId: 9, projectId: 1, title: 'Fix login', excerpt: '@leo hi', actor: { id: 7, name: 'Hana Kimura' } },
              true,
            ),
          ],
          unreadCount: 1,
          page: 1,
          pageSize: 30,
          total: 2,
        }),
      'POST /notifications/read-all': () => json(200, { updated: 1 }),
    })
    renderApp('/')

    const bell = await screen.findByRole('button', { name: 'Notifications (1 unread)' })
    await user.click(bell)
    const panel = screen.getByRole('dialog', { name: 'Notifications' })
    expect(within(panel).getByText('Maya Fernandes assigned you to “Fix login”')).toBeInTheDocument()
    expect(within(panel).getAllByLabelText('Unread')).toHaveLength(1)

    await user.click(within(panel).getByRole('button', { name: 'Mark all as read' }))
    expect(backend.count('POST', '/notifications/read-all')).toBe(1)
  })

  it('opens the right page and marks the notification as read', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      ...session,
      'GET /notifications?pageSize=30': () =>
        json(200, {
          notifications: [
            notification(5, 'leave.requested', {
              requestId: 3,
              leaveType: 'Vacation',
              startDate: '2030-03-04T00:00:00.000Z',
              endDate: '2030-03-05T00:00:00.000Z',
              days: 2,
              actor: { id: 8, name: 'Priya Nair' },
            }),
          ],
          unreadCount: 1,
          page: 1,
          pageSize: 30,
          total: 1,
        }),
      'POST /notifications/5/read': () => json(204, null),
      [`GET /leave-balances?year=${new Date().getFullYear()}`]: () => json(200, { balances: [] }),
      'GET /leave-requests?view=team&status=PENDING&pageSize=100': () => json(200, { requests: [], total: 0 }),
    })
    renderApp('/')

    await user.click(await screen.findByRole('button', { name: 'Notifications (1 unread)' }))
    await user.click(screen.getByRole('button', { name: /Priya Nair requested Vacation/ }))

    expect(await screen.findByRole('tab', { name: /Approvals/, selected: true })).toBeInTheDocument() // /leave?tab=approvals
    expect(backend.count('POST', '/notifications/5/read')).toBe(1)
  })
})

describe('comments', () => {
  it('lists comments and posts one with an @mention', async () => {
    const user = userEvent.setup()
    const project: ProjectDetail = {
      ...website,
      members: [
        { userId: 4, projectRole: 'MEMBER', user: { ...leo, avatarUrl: null } },
        { userId: 8, projectRole: 'MEMBER', user: { id: 8, name: 'Priya Nair', avatarUrl: null, email: 'priya@teamflow.example' } },
      ],
      _count: { tasks: 1 },
    }
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'GET /projects/1': () => json(200, { project }),
      'GET /projects/1/tasks': () => json(200, { tasks: [card(1, 'Fix login bug', 'TODO')] }),
      'GET /tasks/1/activity?pageSize=20': () => json(200, emptyActivity),
      'GET /tasks/1/comments': () =>
        json(200, {
          comments: [
            {
              id: 1,
              taskId: 1,
              body: 'Looks good @leo',
              createdAt: new Date().toISOString(),
              user: { id: 8, name: 'Priya Nair', avatarUrl: null },
            },
          ],
        }),
      'POST /tasks/1/comments': () => json(201, { comment: { id: 2 } }),
    })
    renderApp('/projects/1?task=1') // deep link opens the task panel directly

    const panel = await screen.findByRole('dialog', { name: 'Task details' })
    expect(await within(panel).findByText('@leo')).toBeInTheDocument() // highlighted mention
    await user.click(within(panel).getByRole('button', { name: '@priya' })) // mention chip (not myself)
    await user.type(within(panel).getByLabelText('New comment'), 'can you review?')
    await user.click(within(panel).getByRole('button', { name: 'Comment' }))

    const post = backend.calls.find((c) => c.method === 'POST' && c.path === '/tasks/1/comments')
    expect(JSON.parse(String(post?.init.body))).toEqual({ body: '@priya can you review?' })
  })
})

describe('live updates', () => {
  const session = {
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user: leo }),
  }
  const project: ProjectDetail = {
    ...website,
    members: [{ userId: 4, projectRole: 'MEMBER', user: { id: 4, name: 'Leo Martins', avatarUrl: null, email: 'leo@teamflow.example' } }],
    _count: { tasks: 1 },
  }

  // The board's tasks come from a variable, so a test can change "the server"
  function liveBoard() {
    let tasks = [card(1, 'Fix login bug', 'TODO')]
    const backend = fakeBackend({
      ...session,
      ...projectRoutes,
      'GET /projects/1': () => json(200, { project }),
      'GET /projects/1/tasks': () => json(200, { tasks }),
    })
    return { backend, setTasks: (next: Task[]) => (tasks = next) }
  }

  it("joins the board's channel and shows other people's changes without a reload", async () => {
    const { backend, setTasks } = liveBoard()
    renderApp('/projects/1')
    await screen.findByText('Fix login bug')
    const socket = lastSocket()
    expect(screen.getByText('Connecting…')).toBeInTheDocument()

    act(() => socket.serverConnect())
    expect(screen.getByText('Live')).toBeInTheDocument()
    expect(socket.joins()).toEqual([1])

    // Maya adds a card somewhere else
    setTasks([card(1, 'Fix login bug', 'TODO'), card(3, 'Added by Maya', 'IN_PROGRESS')])
    act(() => socket.serverSend('project:changed', { projectId: 2, taskId: 3, kind: 'task.created', actorId: 2 }))
    expect(backend.count('GET', '/projects/1/tasks')).toBe(1) // another project: ignored
    act(() => socket.serverSend('project:changed', { projectId: 1, taskId: 3, kind: 'task.created', actorId: 2 }))
    expect(await within(screen.getByRole('region', { name: 'In progress' })).findByText('Added by Maya')).toBeInTheDocument()
  })

  it('after a lost connection: shows it, joins again and catches up on missed changes', async () => {
    const { setTasks } = liveBoard()
    renderApp('/projects/1')
    await screen.findByText('Fix login bug')
    const socket = lastSocket()
    act(() => socket.serverConnect())

    act(() => socket.serverDisconnect('transport close'))
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument()
    setTasks([card(1, 'Fix login bug', 'DONE')]) // moved while we were offline: that message is lost

    act(() => socket.serverConnect())
    expect(socket.joins()).toEqual([1, 1]) // the server forgot our channel: join again
    expect(await within(screen.getByRole('region', { name: 'Done' })).findByText('Fix login bug')).toBeInTheDocument()
  })

  it('leaves the channel when leaving the board', async () => {
    const user = userEvent.setup()
    liveBoard()
    renderApp('/projects/1')
    await screen.findByText('Fix login bug')
    const socket = lastSocket()
    act(() => socket.serverConnect())

    await user.click(screen.getByRole('link', { name: /All projects/ }))
    await screen.findByRole('heading', { name: 'Your projects' })
    expect(socket.emitted.filter((e) => e.event === 'project:leave').map((e) => e.args[0])).toEqual([1])
  })

  it('updates the bell the moment a notification arrives (no polling)', async () => {
    let unreadCount = 0
    const backend = fakeBackend({
      ...session,
      ...projectRoutes,
      'GET /notifications?pageSize=30': () => json(200, { notifications: [], unreadCount, page: 1, pageSize: 30, total: unreadCount }),
    })
    renderApp('/projects')
    await screen.findByRole('button', { name: 'Notifications' })
    const socket = lastSocket()
    act(() => socket.serverConnect())

    unreadCount = 2
    act(() => socket.serverSend('notifications:changed'))
    expect(await screen.findByRole('button', { name: 'Notifications (2 unread)' })).toBeInTheDocument()
    expect(backend.count('GET', '/notifications?pageSize=30')).toBe(2)
  })

  it('gets a fresh token and reconnects when the server hangs up on an expired one, without looping', async () => {
    let refreshes = 0
    const backend = fakeBackend({
      ...session,
      ...projectRoutes,
      'POST /auth/refresh': () => json(200, { accessToken: `token-${++refreshes}` }),
    })
    renderApp('/projects')
    await screen.findByText('Website Redesign')
    const socket = lastSocket()
    act(() => socket.serverConnect())
    expect(backend.count('POST', '/auth/refresh')).toBe(1) // at page load
    expect(socket.connectCalls).toBe(1)

    // The token expired: the server hangs up -> refresh, then connect again
    act(() => socket.serverDisconnect('io server disconnect'))
    await waitFor(() => expect(socket.connectCalls).toBe(2))
    expect(backend.count('POST', '/auth/refresh')).toBe(2)
    expect(socket.sentTokens).toEqual(['token-1', 'token-2']) // the NEW token, not the expired one

    // Refused again and again even with fresh tokens: give up after 2 tries
    act(() => socket.serverRefuse('INVALID_ACCESS_TOKEN'))
    await waitFor(() => expect(socket.connectCalls).toBe(3))
    act(() => socket.serverRefuse('INVALID_ACCESS_TOKEN'))
    await new Promise((r) => setTimeout(r, 50))
    expect(socket.connectCalls).toBe(3)
    expect(backend.count('POST', '/auth/refresh')).toBe(3)
  })
})

describe('attachments', () => {
  const doc: Attachment = {
    id: 5,
    filename: 'Design spec.pdf',
    mimeType: 'application/pdf',
    size: 245_760,
    createdAt: new Date().toISOString(),
    uploadedBy: { id: 4, name: 'Leo Martins', avatarUrl: null },
  }
  function routes(attachments: Attachment[] = [doc]) {
    return {
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      'GET /projects/1': () =>
        json(200, {
          project: {
            ...website,
            members: [
              { userId: 4, projectRole: 'MEMBER', user: { id: 4, name: 'Leo Martins', avatarUrl: null, email: 'leo@teamflow.example' } },
            ],
            _count: { tasks: 1 },
          },
        }),
      'GET /projects/1/tasks': () =>
        json(200, {
          tasks: [{ ...card(1, 'Fix login bug', 'TODO'), _count: { subtasks: 0, comments: 0, attachments: attachments.length } }],
        }),
      'GET /tasks/1/activity?pageSize=20': () => json(200, emptyActivity),
      'GET /tasks/1/comments': () => json(200, { comments: [] }),
      'GET /tasks/1/attachments': () => json(200, { attachments }),
    }
  }

  it('lists files, uploads one as a form, downloads with the token and deletes your own', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    // jsdom has no object URLs: provide them so the download can run
    const createObjectURL = vi.fn(() => 'blob:fake')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
    const backend = fakeBackend({
      ...routes(),
      'POST /tasks/1/attachments': () => json(201, { attachment: { ...doc, id: 6, filename: 'notes.txt' } }),
      'GET /tasks/1/attachments/5': () => new Response('%PDF-1.7', { status: 200 }),
      'DELETE /tasks/1/attachments/5': () => json(204, null),
    })
    renderApp('/projects/1?task=1')

    const panel = await screen.findByRole('dialog', { name: 'Task details' })
    expect(await within(panel).findByText('Design spec.pdf')).toBeInTheDocument()
    expect(within(panel).getByText(/240 KB · Leo Martins/)).toBeInTheDocument()
    expect(screen.getByTitle('Attachments')).toHaveTextContent('1') // paperclip count on the card

    await user.upload(within(panel).getByLabelText('Choose a file to attach'), new File(['hello'], 'notes.txt', { type: 'text/plain' }))
    const post = backend.calls.find((c) => c.method === 'POST' && c.path === '/tasks/1/attachments')!
    expect(post.init.body).toBeInstanceOf(FormData)
    expect(((post.init.body as FormData).get('file') as File).name).toBe('notes.txt')
    expect(new Headers(post.init.headers).get('Content-Type')).toBeNull() // the browser adds the multipart boundary

    await user.click(within(panel).getByRole('button', { name: 'Download Design spec.pdf' }))
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled())
    const get = backend.calls.find((c) => c.path === '/tasks/1/attachments/5' && c.method === 'GET')!
    expect(new Headers(get.init.headers).get('Authorization')).toBe('Bearer token')

    await user.click(within(panel).getByRole('button', { name: 'Delete Design spec.pdf' }))
    await waitFor(() => expect(backend.count('DELETE', '/tasks/1/attachments/5')).toBe(1))
  })

  it('refuses files that are too big or of a type the server does not take, before uploading', async () => {
    const user = userEvent.setup({ applyAccept: false }) // let the test pick any file, like drag and drop could
    const backend = fakeBackend(routes([]))
    renderApp('/projects/1?task=1')
    const panel = await screen.findByRole('dialog', { name: 'Task details' })
    const input = await within(panel).findByLabelText('Choose a file to attach')

    await user.upload(input, new File(['<script>'], 'page.html', { type: 'text/html' }))
    expect(within(panel).getByRole('alert')).toHaveTextContent("“page.html” can't be attached")

    const big = new File(['x'], 'video.zip', { type: 'application/zip' })
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 })
    await user.upload(input, big)
    expect(within(panel).getByRole('alert')).toHaveTextContent('“video.zip” is 11 MB; the limit is 10 MB.')
    expect(backend.count('POST', '/tasks/1/attachments')).toBe(0)
  })
})

describe('background jobs page', () => {
  const admin: User = { ...leo, id: 1, name: 'Ada Admin', email: 'admin@teamflow.example', role: 'ADMIN' }
  const overview: JobsOverview = {
    schedules: [
      { name: 'overdue-alerts', pattern: '0 8 * * *', timezone: 'UTC', nextRunAt: '2026-12-30T08:00:00.000Z' },
      { name: 'leave-balance-reset', pattern: '5 0 1 1 *', timezone: 'UTC', nextRunAt: '2027-01-01T00:05:00.000Z' },
    ],
    counts: { waiting: 0, active: 0, delayed: 0, completed: 1, failed: 0 },
    recent: [
      {
        id: '7',
        name: 'overdue-alerts',
        state: 'completed',
        attempts: 1,
        createdAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        result: { overdueTasks: 3, notified: 2 },
        error: null,
      },
    ],
  }

  it('shows admins the schedules and latest runs, and runs a job on request', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: admin }),
      ...projectRoutes,
      'GET /admin/jobs': () => json(200, overview),
      'POST /admin/jobs/overdue-alerts/run': () => json(202, { job: { id: '8', name: 'overdue-alerts' } }),
    })
    renderApp('/projects')
    await user.click(await screen.findByRole('link', { name: 'Background jobs' }))

    expect(await screen.findByText('Every day at 08:00')).toBeInTheDocument()
    expect(screen.getByText('Every year on 1 January at 00:05')).toBeInTheDocument()
    expect(screen.getByText('overdue tasks 3 · notified 2')).toBeInTheDocument()
    expect(screen.getByText('Done')).toBeInTheDocument() // state in words, not only a colour

    await user.click(screen.getByRole('button', { name: 'Run Overdue alerts now' }))
    await waitFor(() => expect(backend.count('POST', '/admin/jobs/overdue-alerts/run')).toBe(1))
  })

  it('does not show the link to members', async () => {
    fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: leo }),
      ...projectRoutes,
    })
    renderApp('/projects')
    await screen.findByText('Website Redesign')
    expect(screen.queryByRole('link', { name: 'Background jobs' })).not.toBeInTheDocument()
  })
})

describe('sign up', () => {
  const fill = async (user: ReturnType<typeof userEvent.setup>, password = 'long-enough-1') => {
    await user.type(await screen.findByLabelText('Name'), 'Nia New')
    await user.type(screen.getByLabelText('Email'), 'nia@example.com')
    await user.type(screen.getByLabelText('Password'), password)
    await user.click(screen.getByRole('button', { name: 'Sign up' }))
  }

  it('is reachable from the login page, creates the account and logs you in', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(401, {}),
      'POST /auth/register': () => json(201, { user: { ...leo, id: 20, name: 'Nia New', email: 'nia@example.com' }, accessToken: 'token' }),
      'GET /projects?pageSize=100': () => json(200, { projects: [], page: 1, pageSize: 100, total: 0 }),
    })
    renderApp('/projects')
    await user.click(await screen.findByRole('link', { name: 'Create an account' }))
    await fill(user)

    expect(await screen.findByRole('heading', { name: 'Your projects' })).toBeInTheDocument()
    expect(await screen.findByText(/Ask a project owner to add you/)).toBeInTheDocument()
    const sent = backend.calls.find((c) => c.path === '/auth/register')
    expect(JSON.parse(String(sent?.init.body))).toEqual({ name: 'Nia New', email: 'nia@example.com', password: 'long-enough-1' })
    // logged in with the new session: the next request carries its token
    const next = backend.calls.find((c) => c.path === '/projects?pageSize=100')
    expect(new Headers(next?.init.headers).get('Authorization')).toBe('Bearer token')
  })

  it('never sends a new account to a board remembered from someone else (it would be "not found")', async () => {
    const user = userEvent.setup()
    fakeBackend({
      'POST /auth/refresh': () => json(401, {}),
      'POST /auth/register': () => json(201, { user: { ...leo, id: 20 }, accessToken: 'token' }),
      'GET /projects?pageSize=100': () => json(200, { projects: [], page: 1, pageSize: 100, total: 0 }),
    })
    renderApp('/projects/1') // not logged in: login page, remembering the board
    await user.click(await screen.findByRole('link', { name: 'Create an account' }))
    await fill(user)
    expect(await screen.findByRole('heading', { name: 'Your projects' })).toBeInTheDocument()
  })

  it('shows why the server refused: email taken, or every invalid field', async () => {
    const user = userEvent.setup()
    let answer = json(409, { error: { code: 'EMAIL_TAKEN', message: 'An account with this email already exists' } })
    fakeBackend({ 'POST /auth/refresh': () => json(401, {}), 'POST /auth/register': () => answer })
    renderApp('/register')
    await fill(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('An account with this email already exists')

    answer = json(400, {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: [{ message: 'Name is required' }, { message: 'Password must be at most 72 bytes' }],
      },
    })
    await user.click(screen.getByRole('button', { name: 'Sign up' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Name is required. Password must be at most 72 bytes'))
  })
})

describe('creating a project', () => {
  const maya: User = { ...leo, id: 2, name: 'Maya Fernandes', email: 'maya@teamflow.example', role: 'MANAGER' }
  const session = (user: User) => ({
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user }),
    ...projectRoutes,
  })
  const workspaces = [
    { id: 7, name: 'Marketing', owner: { id: 3, name: 'Omar Haddad' } }, // she only works in this one
    { id: 5, name: 'Engineering', owner: { id: 2, name: 'Maya Fernandes' } },
  ]
  const board = {
    'GET /projects/30': () => json(200, { project: { ...website, id: 30, name: 'Billing', members: [], _count: { tasks: 0 } } }),
    'GET /projects/30/tasks': () => json(200, { tasks: [] }),
  }

  it('offers only your own workspaces, then opens the new board', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      ...session(maya),
      ...board,
      'GET /workspaces': () => json(200, { workspaces }),
      'POST /projects': () => json(201, { project: { id: 30 } }),
    })
    renderApp('/projects')
    await user.click(await screen.findByRole('button', { name: 'New project' }))
    const panel = await screen.findByRole('dialog', { name: 'New project' })
    const select = await within(panel).findByLabelText('Workspace')
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Engineering', 'New workspace…'])
    await user.type(within(panel).getByLabelText('Project name'), 'Billing')
    await user.click(within(panel).getByRole('button', { name: 'Create project' }))

    expect(await screen.findByRole('heading', { name: 'Billing' })).toBeInTheDocument()
    const sent = backend.calls.find((c) => c.method === 'POST' && c.path === '/projects')
    expect(JSON.parse(String(sent?.init.body))).toEqual({ workspaceId: 5, name: 'Billing' })
  })

  it('creates a new workspace on the way, and only once when the project is refused first', async () => {
    const user = userEvent.setup()
    let existing = [workspaces[1]!]
    let refuse = true
    const backend = fakeBackend({
      ...session(maya),
      ...board,
      'GET /workspaces': () => json(200, { workspaces: existing }),
      'POST /workspaces': () => {
        const finance = { id: 9, name: 'Finance', owner: { id: 2, name: 'Maya Fernandes' } }
        existing = [...existing, finance]
        return json(201, { workspace: finance })
      },
      'POST /projects': () =>
        refuse ? json(500, { error: { code: 'INTERNAL', message: 'Something went wrong' } }) : json(201, { project: { id: 30 } }),
    })
    renderApp('/projects')
    await user.click(await screen.findByRole('button', { name: 'New project' }))
    await user.selectOptions(await screen.findByLabelText('Workspace'), 'New workspace…')
    await user.type(screen.getByLabelText('Workspace name'), 'Finance')
    await user.type(screen.getByLabelText('Project name'), 'Billing')
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')

    refuse = false
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    expect(await screen.findByRole('heading', { name: 'Billing' })).toBeInTheDocument()
    expect(backend.count('POST', '/workspaces')).toBe(1)
    const sent = backend.calls.filter((c) => c.method === 'POST' && c.path === '/projects').at(-1)
    expect(JSON.parse(String(sent?.init.body))).toEqual({ workspaceId: 9, name: 'Billing' })
  })

  it('sends nothing for a name of only spaces, and asks before throwing away what you typed', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({ ...session(maya), 'GET /workspaces': () => json(200, { workspaces: [] }) })
    renderApp('/projects')
    const button = await screen.findByRole('button', { name: 'New project' })
    await user.click(button)
    const name = await screen.findByLabelText('Project name')
    expect(name).toHaveFocus()
    await user.type(name, '   ')
    await user.type(screen.getByLabelText('Workspace name'), 'Finance')
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a project name')
    expect(backend.count('POST', '/workspaces')).toBe(0)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument() // "no": still there
    confirm.mockReturnValue(true)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(button).toHaveFocus() // keyboard users continue where they were
  })

  it('stays open while saving, so one project cannot become two', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true) // even "yes, discard" must not close it now
    let finish: (response: Response) => void = () => {}
    const backend = fakeBackend({
      ...session(maya),
      ...board,
      'GET /workspaces': () => json(200, { workspaces }),
      'POST /projects': () => new Promise<Response>((resolve) => (finish = resolve)),
    })
    renderApp('/projects')
    await user.click(await screen.findByRole('button', { name: 'New project' }))
    await user.type(await screen.findByLabelText('Project name'), 'Billing{Enter}')
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'New project' })).toBeInTheDocument()
    finish(json(201, { project: { id: 30 } }))
    expect(await screen.findByRole('heading', { name: 'Billing' })).toBeInTheDocument()
    expect(backend.count('POST', '/projects')).toBe(1)
  })

  it('offers a retry instead of the form when the workspaces cannot be loaded', async () => {
    const user = userEvent.setup()
    let down = true
    fakeBackend({
      ...session(maya),
      'GET /workspaces': () =>
        down ? json(500, { error: { code: 'INTERNAL', message: 'Something went wrong' } }) : json(200, { workspaces }),
    })
    renderApp('/projects')
    await user.click(await screen.findByRole('button', { name: 'New project' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your workspaces')
    expect(screen.queryByLabelText('Workspace name')).not.toBeInTheDocument()
    down = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Workspace')).toHaveDisplayValue('Engineering')
  })

  it('has no button for members', async () => {
    fakeBackend(session(leo))
    renderApp('/projects')
    await screen.findByText('Website Redesign')
    expect(screen.queryByRole('button', { name: 'New project' })).not.toBeInTheDocument()
  })
})

describe('project members', () => {
  const person = (id: number, name: string): User => ({ ...leo, id, name, email: `${name.split(' ')[0]!.toLowerCase()}@teamflow.example` })
  const member = (u: User, projectRole: 'OWNER' | 'MEMBER') => ({ userId: u.id, projectRole, user: u })
  const maya: User = { ...person(2, 'Maya Fernandes'), role: 'MANAGER' }
  const hana = person(7, 'Hana Kimura')

  function setup(me: User, status: ProjectDetail['status'] = 'ACTIVE', extra: Parameters<typeof fakeBackend>[0] = {}) {
    let members = [member(maya, 'OWNER'), member(leo, 'MEMBER')]
    const backend = fakeBackend({
      'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
      'GET /auth/me': () => json(200, { user: me }),
      ...projectRoutes,
      'GET /projects/1': () => json(200, { project: { ...website, status, members, _count: { tasks: 0 } } }),
      'GET /projects/1/tasks': () => json(200, { tasks: [] }),
      'GET /users?pageSize=50': () => json(200, { users: [hana, leo, maya], page: 1, pageSize: 50, total: 3 }),
      'GET /users?pageSize=50&search=zz': () => json(200, { users: [], page: 1, pageSize: 50, total: 0 }),
      'POST /projects/1/members': () => {
        members = [...members, member(hana, 'MEMBER')]
        return json(201, { member: members.at(-1) })
      },
      'DELETE /projects/1/members/4': () => {
        members = members.filter((m) => m.userId !== 4)
        return json(204, null)
      },
      ...extra,
    })
    return backend
  }
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    renderApp('/projects/1')
    await user.click(await screen.findByRole('button', { name: 'Members (2)' }))
    return screen.findByRole('dialog', { name: 'Members' })
  }

  it('lets an owner find someone and add them; people already in the project are not offered', async () => {
    const user = userEvent.setup()
    const backend = setup(maya)
    const panel = await open(user)
    const candidates = await within(panel).findByRole('list', { name: 'People you can add' })
    expect(
      within(candidates)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Add Hana Kimura'])

    await user.click(within(candidates).getByRole('button', { name: 'Add Hana Kimura' }))
    expect(await within(panel).findByText('Hana Kimura was added')).toBeInTheDocument()
    const sent = backend.calls.find((c) => c.method === 'POST' && c.path === '/projects/1/members')
    expect(JSON.parse(String(sent?.init.body))).toEqual({ userId: 7, projectRole: 'MEMBER' })
    expect(await within(panel).findByRole('combobox', { name: 'Role of Hana Kimura' })).toHaveValue('MEMBER')
    expect(screen.getByRole('button', { name: 'Members (3)' })).toBeInTheDocument()
    // Her Add button is gone; the keyboard focus stays close by, not at the top of the page
    await waitFor(() => expect(within(panel).getByRole('heading', { name: 'Add people' })).toHaveFocus())

    await user.type(within(panel).getByRole('searchbox', { name: 'Find people' }), 'zz')
    expect(await within(panel).findByText('Nobody else found for “zz”.')).toBeInTheDocument()
    expect(within(panel).getByText('Search results: 0')).toBeInTheDocument()
  })

  it('removes someone after asking, and does nothing when you say no', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const backend = setup(maya)
    const panel = await open(user)
    await user.click(within(panel).getByRole('button', { name: 'Remove Leo Martins' }))
    expect(backend.count('DELETE', '/projects/1/members/4')).toBe(0)
    confirm.mockReturnValue(true)
    await user.click(within(panel).getByRole('button', { name: 'Remove Leo Martins' }))
    expect(await within(panel).findByText('Leo Martins was removed')).toBeInTheDocument()
    await waitFor(() => expect(backend.count('GET', '/projects/1/tasks')).toBe(2)) // their tasks are unassigned now
  })

  it('keeps the buttons disabled until the new list has arrived', async () => {
    const user = userEvent.setup()
    let release = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    let members = [member(maya, 'OWNER'), member(leo, 'MEMBER')]
    let first = true
    setup(maya, 'ACTIVE', {
      'GET /projects/1': async () => {
        if (!first) await slow
        first = false
        return json(200, { project: { ...website, status: 'ACTIVE', members, _count: { tasks: 0 } } })
      },
      'PATCH /projects/1/members/4': () => {
        members = [member(maya, 'OWNER'), member(leo, 'OWNER')]
        return json(200, { member: members[1] })
      },
    })
    const panel = await open(user)
    const role = within(panel).getByRole('combobox', { name: 'Role of Leo Martins' })
    await user.selectOptions(role, 'OWNER')
    expect(await within(panel).findByText('Leo Martins is now an owner')).toBeInTheDocument()
    expect(role).toBeDisabled()
    expect(role).toHaveValue('OWNER') // the chosen role, not the old one
    release()
    await waitFor(() => expect(role).toBeEnabled())
    expect(role).toHaveValue('OWNER')
  })

  it('asks before you give up your own owner role, but not when you change someone else', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    let leosRole: 'OWNER' | 'MEMBER' = 'OWNER'
    const backend = setup(maya, 'ACTIVE', {
      'GET /projects/1': () =>
        json(200, {
          project: { ...website, status: 'ACTIVE', members: [member(maya, 'OWNER'), member(leo, leosRole)], _count: { tasks: 0 } },
        }),
      'PATCH /projects/1/members/4': () => {
        leosRole = 'MEMBER'
        return json(200, { member: member(leo, leosRole) })
      },
    })
    const panel = await open(user)
    const own = within(panel).getByRole('combobox', { name: 'Role of Maya Fernandes' })
    await user.selectOptions(own, 'MEMBER')
    expect(confirm).toHaveBeenCalledOnce()
    expect(backend.count('PATCH', '/projects/1/members/2')).toBe(0)
    expect(own).toHaveValue('OWNER')

    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Role of Leo Martins' }), 'MEMBER')
    expect(await within(panel).findByText('Leo Martins is now a member')).toBeInTheDocument()
    expect(confirm).toHaveBeenCalledOnce()
  })

  it('moves the keyboard focus into the panel and back to the button afterwards', async () => {
    const user = userEvent.setup()
    setup(leo)
    const panel = await open(user)
    expect(panel).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Members (2)' })).toHaveFocus()
  })

  it("shows the server's reason when the last owner would lose the role, and loads the list again", async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const backend = setup(maya, 'ACTIVE', {
      'PATCH /projects/1/members/2': () => json(409, { error: { code: 'LAST_OWNER', message: 'A project must keep at least one owner' } }),
    })
    const panel = await open(user)
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Role of Maya Fernandes' }), 'MEMBER')
    expect(await within(panel).findByRole('alert')).toHaveTextContent('A project must keep at least one owner')
    expect(within(panel).getByRole('combobox', { name: 'Role of Maya Fernandes' })).toHaveValue('OWNER')
    await waitFor(() => expect(backend.count('GET', '/projects/1')).toBe(2))
  })

  it('keeps the board and the panel when a refresh fails', async () => {
    const user = userEvent.setup()
    let loads = 0
    const members = [member(maya, 'OWNER'), member(leo, 'MEMBER')]
    const broken = () => json(500, { error: { code: 'INTERNAL', message: 'Something went wrong' } })
    setup(maya, 'ACTIVE', {
      'GET /projects/1': () =>
        ++loads === 1 ? json(200, { project: { ...website, status: 'ACTIVE', members, _count: { tasks: 0 } } }) : broken(),
      'PATCH /projects/1/members/4': broken,
    })
    const panel = await open(user)
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Role of Leo Martins' }), 'OWNER')
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Something went wrong')
    await waitFor(() => expect(loads).toBe(2))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50))) // time for the failed refresh to reach the screen
    expect(screen.getByRole('dialog', { name: 'Members' })).toBeInTheDocument()
    expect(screen.queryByText(/Could not load the board/)).not.toBeInTheDocument()
  })

  it('a plain member can only look and leave, which leads back to the projects page', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const backend = setup(leo)
    const panel = await open(user)
    expect(within(panel).queryByRole('combobox')).not.toBeInTheDocument()
    expect(within(panel).queryByText('Add people')).not.toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Leave project' }))
    expect(await screen.findByRole('heading', { name: 'Your projects' })).toBeInTheDocument()
    expect(backend.count('DELETE', '/projects/1/members/4')).toBe(1)
    expect(backend.count('GET', '/projects/1')).toBe(1) // no request for a project they can't see any more
  })

  it('is read-only in an archived project, even for its owner', async () => {
    const user = userEvent.setup()
    setup(maya, 'ARCHIVED')
    const panel = await open(user)
    expect(within(panel).getByText('Maya Fernandes')).toBeInTheDocument()
    expect(within(panel).queryByRole('combobox')).not.toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: 'Leave project' })).not.toBeInTheDocument()
  })
})
