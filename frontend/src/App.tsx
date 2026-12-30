import { Suspense, lazy } from 'react'
import { Route, Routes } from 'react-router'
import { RequireAuth } from './auth/RequireAuth'
import { AppLayout } from './components/AppLayout'
import { BoardPage } from './pages/BoardPage'
import { JobsPage } from './pages/JobsPage'
import { LeavePage } from './pages/LeavePage'
import { LoginPage } from './pages/LoginPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OrgChartPage } from './pages/OrgChartPage'
import { ProjectsPage } from './pages/ProjectsPage'
import { RegisterPage } from './pages/RegisterPage'
import { TeamBoardPage } from './pages/TeamBoardPage'
import { TeamsPage } from './pages/TeamsPage'
import { RealtimeProvider } from './realtime/RealtimeProvider'

// CODE SPLITTING: the dashboard needs the chart library (Recharts + d3), about
// half of all our JavaScript. lazy() moves it into a separate file that is
// downloaded only when the dashboard is first shown, so the login page and
// the board load faster.
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })))

// CLIENT-SIDE ROUTING: the URL decides which page component is shown, without
// asking the server for a new HTML page (Nginx serves index.html for any path).
export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      {/* Everything inside needs a logged-in user, shares the sidebar, and
          gets live updates (one Socket.IO connection, closed on logout) */}
      <Route
        element={
          <RequireAuth>
            <RealtimeProvider>
              <AppLayout />
            </RealtimeProvider>
          </RequireAuth>
        }
      >
        <Route
          path="/"
          element={
            <Suspense fallback={<p className="p-6 text-muted">Loading dashboard…</p>}>
              <DashboardPage />
            </Suspense>
          }
        />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<BoardPage />} />
        <Route path="/teams" element={<TeamsPage />} />
        <Route path="/teams/:teamId" element={<TeamBoardPage />} />
        <Route path="/org-chart" element={<OrgChartPage />} />
        <Route path="/leave" element={<LeavePage />} />
        <Route path="/admin/jobs" element={<JobsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
