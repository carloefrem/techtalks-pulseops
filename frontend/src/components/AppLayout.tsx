import { LogOut } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { NAV_ITEMS } from './navigation'
import { BrandMark } from './ui/BrandMark'
import { Button } from './ui/Button'
import { DarkBackdrop } from './ui/DarkBackdrop'

/**
 * App shell for signed-in pages (PULSE-101): header with the app name, main navigation and the
 * logout button (PULSE-110), then the page in <main>. Dark background, header and footer match the start page (PULSE-132, PULSE-133).
 */
export function AppLayout() {
  const auth = useAuth()
  const navigate = useNavigate()
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutFailed, setLogoutFailed] = useState(false)

  async function handleLogout() {
    setLoggingOut(true)
    setLogoutFailed(false)
    try {
      await auth.logout()
      navigate('/login', { replace: true })
    } catch {
      // The cookie may still be valid, so stay signed in and say so.
      setLogoutFailed(true)
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <div className="relative isolate flex min-h-screen flex-col overflow-hidden bg-slate-950">
      <DarkBackdrop />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-20 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-slate-900 focus:shadow"
      >
        Skip to content
      </a>
      {/* Dark header in the start page's style (PULSE-132). */}
      <header className="border-b border-white/10 bg-slate-950/60 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-3 px-4 py-4 sm:px-6">
          <Link
            to="/dashboard"
            className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400"
          >
            <BrandMark size="sm" />
          </Link>

          <nav aria-label="Main" className="order-last w-full sm:order-none sm:w-auto">
            <ul className="flex gap-1">
              {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                        isActive
                          ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-400/30'
                          : 'text-slate-300 hover:bg-white/5 hover:text-white'
                      }`
                    }
                  >
                    <Icon aria-hidden="true" className="h-4 w-4" />
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>

          {auth.user && (
            <div className="ml-auto flex items-center gap-3 text-sm">
              <span className="hidden text-slate-400 md:inline">{auth.user.email}</span>
              <Button variant="dark" size="sm" onClick={handleLogout} disabled={loggingOut}>
                <LogOut aria-hidden="true" className="h-4 w-4" />
                {loggingOut ? 'Logging out…' : 'Log out'}
              </Button>
            </div>
          )}
        </div>
        {logoutFailed && (
          <p role="alert" className="mx-auto max-w-6xl px-4 pb-3 text-sm text-rose-300 sm:px-6">
            Could not log out because the API is unavailable. Please try again.
          </p>
        )}
      </header>
      <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
        <Outlet />
      </main>
      <footer className="border-t border-white/10 py-6 text-center text-sm text-slate-400">
        PulseOps · API monitoring and incident tracking
      </footer>
    </div>
  )
}
