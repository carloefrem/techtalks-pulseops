import { Activity, BellRing, Gauge, NotebookPen } from 'lucide-react'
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
 * Public start page (PULSE-129, replaces the PULSE-65 starter page). Signed-in users go straight to
 * the dashboard; everyone else sees what PulseOps does and the way in. While the session check is
 * still running, or the API can't be reached, the links stay visible instead of blocking the page.
 */
export function HomePage() {
  const auth = useAuth()

  if (auth.status === 'authenticated') return <Navigate to="/dashboard" replace />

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
