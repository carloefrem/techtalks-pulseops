import { Activity, BellRing, Gauge, NotebookPen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { ApiStatus } from '../components/ApiStatus'
import { DashboardPreview } from '../components/DashboardPreview'
import { HowItWorks } from '../components/HowItWorks'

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
    <main>
      {/* Hero (PULSE-131): dark, with the product preview. */}
      <div className="relative isolate overflow-hidden bg-slate-950 text-white">
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgb(255_255_255/0.04)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/0.04)_1px,transparent_1px)] bg-[size:48px_48px]"
        />
        <div aria-hidden="true" className="absolute -top-40 left-1/2 -z-10 h-[32rem] w-[48rem] -translate-x-1/2 rounded-full bg-emerald-500/20 blur-3xl" />

        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <header className="flex items-center justify-between py-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-400/30">
                <Activity aria-hidden="true" className="h-5 w-5 text-emerald-400" />
              </span>
              <h1 className="text-xl font-bold tracking-tight">PulseOps</h1>
            </div>
            <Link
              to="/login"
              className="inline-flex items-center justify-center rounded-lg border border-white/20 bg-white/5 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              Sign in
            </Link>
          </header>

          <div className="grid items-center gap-12 pb-20 pt-10 lg:grid-cols-2 lg:pb-28 lg:pt-16">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full bg-white/5 px-3 py-1 text-xs font-medium text-emerald-300 ring-1 ring-inset ring-white/10">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                API monitoring and incident tracking
              </p>
              <h2 className="mt-6 text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
                Know the moment{' '}
                <span className="bg-gradient-to-r from-emerald-300 to-teal-200 bg-clip-text text-transparent">your API breaks</span>
                .
              </h2>
              <p className="mt-5 max-w-xl text-lg text-slate-300">
                PulseOps checks your endpoints as often as every minute, opens an incident the moment one fails, and keeps a clear record
                until it's fixed. Built for developers and small teams.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <Link
                  to="/register"
                  className="inline-flex items-center justify-center rounded-lg bg-emerald-500 px-5 py-2.5 font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                >
                  Create account
                </Link>
                <a href="#features" className="rounded text-sm font-semibold text-slate-300 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400">
                  See what it does →
                </a>
              </div>
            </div>

            <DashboardPreview />
          </div>
        </div>
      </div>

      {/* Features */}
      <section id="features" aria-labelledby="features-heading" className="mx-auto max-w-6xl scroll-mt-8 px-4 py-20 sm:px-6">
        <h2 id="features-heading" className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          Everything you need when an endpoint fails
        </h2>
        <p className="mt-3 max-w-2xl text-slate-600">One place for health, history and incidents, instead of scattered logs and scripts.</p>
        <ul className="mt-10 grid gap-6 md:grid-cols-3">
          {features.map(({ icon: Icon, title, text }, i) => (
            <li
              key={title}
              className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-shadow hover:shadow-md"
            >
              <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${featureColors[i % featureColors.length]}`}>
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-lg font-semibold text-slate-900">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <div className="border-y border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <HowItWorks />
        </div>
      </div>

      {/* Final call to action + live API status */}
      <section aria-labelledby="cta-heading" className="mx-auto grid max-w-6xl gap-8 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:items-center">
        <div className="rounded-2xl bg-slate-950 p-8 text-white">
          <h2 id="cta-heading" className="text-2xl font-bold tracking-tight">
            Start monitoring in a minute
          </h2>
          <p className="mt-3 text-slate-300">Free for the internship demo. Add your first endpoint right after signing up.</p>
          <Link
            to="/register"
            className="mt-6 inline-flex items-center justify-center rounded-lg bg-emerald-500 px-5 py-2.5 font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            Get started
          </Link>
        </div>
        <ApiStatus />
      </section>

      <footer className="border-t border-slate-200 py-8 text-center text-sm text-slate-500">
        PulseOps · API monitoring and incident tracking · TechTalks internship 2026
      </footer>
    </main>
  )
}

const featureColors = ['bg-emerald-50 text-emerald-700', 'bg-rose-50 text-rose-700', 'bg-sky-50 text-sky-700']
