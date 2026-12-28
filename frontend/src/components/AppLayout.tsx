import { Link, NavLink, Outlet } from 'react-router'
import { useAuth } from '../auth/auth-context'
import { Avatar } from './Avatar'

// The frame around every logged-in page: top bar + the current page (<Outlet />)
export function AppLayout() {
  const { state, logout } = useAuth()
  const user = state.status === 'authenticated' ? state.user : null

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <nav className="flex items-center gap-6">
            <Link to="/" className="text-lg font-bold text-indigo-700">
              TeamFlow
            </Link>
            {/* NavLink knows whether its page is the current one (isActive) */}
            {[
              { to: '/', label: 'Dashboard' },
              { to: '/projects', label: 'Projects' },
            ].map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  `text-sm ${isActive ? 'font-semibold text-slate-900' : 'text-slate-500 hover:text-slate-800'}`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          {user && (
            <div className="flex items-center gap-3">
              <Avatar user={user} />
              <div className="text-sm leading-tight">
                <div className="font-medium">{user.name}</div>
                <div className="text-xs text-slate-500">{user.role.toLowerCase()}</div>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50"
              >
                Log out
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  )
}
