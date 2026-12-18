import { Activity, BellRing, Gauge, NotebookPen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { ApiStatus } from '../components/ApiStatus'
import { buttonClasses } from '../components/ui/buttonStyles'

const features = [
  { icon: Gauge, title: 'Check your endpoints', text: 'On a schedule or on demand, with status and response time recorded every time.' },
  { icon: BellRing, title: 'Incidents open themselves', text: 'A failing endpoint opens one incident, never a pile of duplicates.' },
  { icon: NotebookPen, title: 'Track it to resolution', text: 'Add notes while you investigate and resolve it once the endpoint recovers.' },
]

/**
 * How long `/` waits for the session check before showing the start page anyway. Short enough that a
 * signed-out visitor barely notices, long enough that a normal GET /api/auth/me answers first, so a
 * signed-in user goes straight to the dashboard without the start page flashing (PULSE-130).
 */
export const START_PAGE_GRACE_MS = 800

/**
 * Public start page (PULSE-129, replaces the PULSE-65 starter page). Signed-in users go straight to
 * the dashboard; everyone else sees what PulseOps does and the way in. If the session check is slow
 * (the free API waking up can take a minute) or fails, the links still appear after the grace period
 * instead of leaving the visitor on a loading state.
 */
export function HomePage() {
  const auth = useAuth()
  const loading = auth.status === 'loading'
  const [graceOver, setGraceOver] = useState(false)

  useEffect(() => {
    if (!loading) return
    const timer = setTimeout(() => setGraceOver(true), START_PAGE_GRACE_MS)
    return () => clearTimeout(timer)
  }, [loading])

  if (auth.status === 'authenticated') return <Navigate to="/dashboard" replace />

  if (loading && !graceOver) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16">
        <p role="status" className="sr-only">
          Loading…
        </p>
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <header className="flex items-center gap-3">
        <Activity aria-hidden="true" className="h-8 w-8 text-emerald-600" />
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">PulseOps</h1>
      </header>
      <p className="mt-3 text-lg text-slate-600">
        API monitoring and incident tracking for small teams. Know when an endpoint fails, and keep a clear record until
        it's fixed.
      </p>

      <div className="mt-6 flex flex-wrap gap-3">
        <Link to="/register" className={buttonClasses('primary')}>
          Create account
        </Link>
        <Link to="/login" className={buttonClasses('secondary')}>
          Sign in
        </Link>
      </div>

      <ul className="mt-10 grid gap-4 sm:grid-cols-3">
        {features.map(({ icon: Icon, title, text }) => (
          <li key={title} className="rounded-xl border border-slate-200 bg-white p-4">
            <Icon aria-hidden="true" className="h-5 w-5 text-emerald-600" />
            <h2 className="mt-2 font-semibold text-slate-900">{title}</h2>
            <p className="mt-1 text-sm text-slate-600">{text}</p>
          </li>
        ))}
      </ul>

      <div className="mt-10">
        <ApiStatus />
      </div>
    </main>
  )
}
