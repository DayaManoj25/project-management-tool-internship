import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import App from './App'
import { AuthProvider } from './auth/AuthProvider'
import { setAccessToken } from './lib/api'
import type { Dashboard, ProjectDetail, ProjectListItem, Task, User } from './lib/types'
import { fakeBackend, json } from './test/fake-backend'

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
  status,
  position: id * 1000,
  priority: 'HIGH',
  dueDate: null,
  parentTaskId: null,
  assignee: { id: 4, name: 'Leo Martins', avatarUrl: null },
  labels: [{ id: 1, name: 'bug', color: '#d73a4a' }],
  _count: { subtasks: 0, comments: 2 },
})

function renderApp(path = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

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
}
const dashboardRoutes = { 'GET /dashboard': () => json(200, dashboard) }

// The dashboard is lazy-loaded (code splitting). Its first import compiles the
// chart library, which can take longer than findBy's 1 s default, so load it
// once up front: the tests then don't depend on that timing.
beforeAll(async () => {
  await import('./pages/DashboardPage')
})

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
    expect(screen.getByText('Website Redesign')).toBeInTheDocument()
    expect(screen.getByText('Leo Martins')).toBeInTheDocument() // top bar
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
    expect(screen.getAllByRole('button', { name: '+ Add task' })).toHaveLength(4)
  })

  it('makes an archived project read-only', async () => {
    fakeBackend(boardRoutes('ARCHIVED'))
    renderApp('/projects/1')

    expect(await screen.findByText(/archived: the board is read-only/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ Add task' })).not.toBeInTheDocument()
  })

  it('adds a task to a column', async () => {
    const user = userEvent.setup()
    const backend = fakeBackend({
      ...boardRoutes('ACTIVE'),
      'POST /projects/1/tasks': () => json(201, { task: card(3, 'New one', 'IN_REVIEW') }),
    })
    renderApp('/projects/1')

    const review = await screen.findByRole('region', { name: 'In review' })
    await user.click(within(review).getByRole('button', { name: '+ Add task' }))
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
  }

  it('shows the totals, progress per project and the overdue list', async () => {
    fakeBackend(routes)
    renderApp('/')

    const totals = await screen.findByRole('region', { name: 'Totals' })
    expect(within(totals).getByText('Open tasks').parentElement).toHaveTextContent('11')
    expect(within(totals).getByText('Overdue').parentElement).toHaveTextContent('12')
    expect(within(totals).getByText('Assigned to you').parentElement).toHaveTextContent('4')

    expect(screen.getByRole('meter', { name: 'Website Redesign progress' })).toHaveAttribute('aria-valuenow', '21')
    expect(screen.getByText('3/14 done · 21%')).toBeInTheDocument()

    const overdue = screen.getByRole('region', { name: 'Overdue tasks' })
    expect(within(overdue).getByText('Fix navbar overflow')).toBeInTheDocument()
    expect(within(overdue).getByText('Showing the 1 most overdue of 12.')).toBeInTheDocument()
  })

  it('offers the status chart as a table with the exact numbers', async () => {
    const user = userEvent.setup()
    fakeBackend(routes)
    renderApp('/')

    await user.click(await screen.findByText('View as table'))
    const rows = within(screen.getByRole('table')).getAllByRole('row').map((r) => r.textContent)
    expect(rows).toEqual(['StatusTasks', 'To do7', 'In progress1', 'In review3', 'Done3'])
    // the chart also describes itself for screen readers
    expect(screen.getByRole('img', { name: 'To do: 7, In progress: 1, In review: 3, Done: 3' })).toBeInTheDocument()
  })
})
