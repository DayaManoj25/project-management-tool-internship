import { CalendarDays, FolderKanban, LayoutDashboard, LogOut, Network, Timer, Users } from 'lucide-react'
import { NavLink, Outlet } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { NotificationsBell } from '../features/notifications/NotificationsBell'
import { ThemeToggle } from '../theme/ThemeToggle'
import { Avatar } from './Avatar'
import { Logo } from './Logo'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/teams', label: 'Teams', icon: Users },
  { to: '/org-chart', label: 'Org chart', icon: Network },
  { to: '/leave', label: 'Leave', icon: CalendarDays },
]
// Only admins see this one (the API checks too: it answers 403 to anyone else)
const ADMIN_NAV = [{ to: '/admin/jobs', label: 'Background jobs', icon: Timer }]

// The frame around every logged-in page: a slim icon rail on the left
// (navigation on top, theme / log out / you at the bottom) and the page.
export function AppLayout() {
  const { state, logout } = useAuth()
  const user = state.status === 'authenticated' ? state.user : null

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-16 shrink-0 flex-col items-center gap-2 border-r border-line bg-sidebar py-4">
        <div className="mb-4">
          <Logo />
        </div>
        <nav aria-label="Main" className="flex flex-col items-center gap-2">
          {(user?.role === 'ADMIN' ? [...NAV, ...ADMIN_NAV] : NAV).map(({ to, label, icon: Icon }) => (
            // NavLink knows whether its page is the current one (isActive).
            // Icon-only buttons need a text name for screen readers: aria-label.
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              aria-label={label}
              title={label}
              className={({ isActive }) =>
                `flex h-10 w-10 items-center justify-center rounded-xl transition ${
                  isActive ? 'bg-ink text-canvas' : 'text-muted hover:bg-surface-2 hover:text-ink'
                }`
              }
            >
              <Icon size={18} aria-hidden />
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto flex flex-col items-center gap-2">
          <NotificationsBell />
          <ThemeToggle />
          <button
            type="button"
            onClick={() => void logout()}
            aria-label="Log out"
            title="Log out"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-ink"
          >
            <LogOut size={18} aria-hidden />
          </button>
          {user && (
            <div className="mt-2" title={`${user.name} · ${user.role.toLowerCase()}`}>
              <Avatar user={user} />
            </div>
          )}
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  )
}
