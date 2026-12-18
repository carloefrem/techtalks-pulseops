import { CheckCircle2, Server, Siren, XCircle, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listMonitors } from '../api/monitors'
import type { Monitor } from '../api/types'
import { useAuth } from '../auth/useAuth'
import { FormAlert } from '../components/forms/FormAlert'
import { LoadError } from '../components/LoadError'
import { MonitorStatusBadge } from '../components/MonitorStatusBadge'
import { buttonClasses } from '../components/ui/buttonStyles'
import { Card } from '../components/ui/Card'
import { PageTitle } from '../components/ui/PageTitle'
import { apiErrorMessage } from '../lib/apiErrorMessage'
import { formatDateTime, formatResponseTime } from '../lib/format'

/** docs/frontend/README.md §5 and §10 Q6: refresh every 30 s, paused while the tab is hidden. */
export const DASHBOARD_POLL_MS = 30_000

interface DashboardState {
  monitors: Monitor[] | null
  /** The last refresh failed. With `monitors` still set, the older data stays on screen. */
  error: string | null
  updatedAt: Date | null
}

/**
 * Loads GET /api/monitors now, then again 30 s after each answer while the tab is visible.
 * Hiding the tab stops the timer; showing it again refreshes at once and restarts it.
 */
function useMonitorsPolling(reloadKey: number): DashboardState {
  const [state, setState] = useState<DashboardState>({ monitors: null, error: null, updatedAt: null })

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined

    function schedule() {
      clearTimeout(timer)
      if (!stopped && document.visibilityState !== 'hidden') timer = setTimeout(load, DASHBOARD_POLL_MS)
    }

    async function load() {
      clearTimeout(timer)
      controller?.abort()
      const current = new AbortController()
      controller = current
      try {
        const monitors = await listMonitors({ signal: current.signal })
        if (!stopped) setState({ monitors, error: null, updatedAt: new Date() })
      } catch (error) {
        if (!stopped && !current.signal.aborted) setState((previous) => ({ ...previous, error: apiErrorMessage(error) }))
      } finally {
        if (!current.signal.aborted) schedule()
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') clearTimeout(timer)
      else void load()
    }

    void load()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      stopped = true
      clearTimeout(timer)
      controller?.abort()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [reloadKey])

  return state
}

/** Icon badge colours, like the start page's feature cards (PULSE-132). */
const tileBadge = {
  slate: 'bg-white/10 text-slate-200',
  emerald: 'bg-emerald-400/10 text-emerald-300',
  rose: 'bg-rose-500/10 text-rose-300',
} as const

function SummaryTile({
  label,
  value,
  icon: Icon,
  badge = 'slate',
  tone = 'text-white',
  note,
}: {
  label: string
  value: number
  icon: LucideIcon
  badge?: keyof typeof tileBadge
  tone?: string
  note?: string
}) {
  return (
    // The Card is the <dl>'s group <div>, so it may only hold <dt>/<dd> directly. The icon sits inside
    // the <dt> and is positioned into the left gutter, which keeps the label/value pairing intact.
    <Card className="relative p-5 pl-[4.75rem]">
      <dt className="text-sm text-slate-400">
        <span
          aria-hidden="true"
          className={`absolute left-5 top-5 flex h-10 w-10 items-center justify-center rounded-xl ${tileBadge[badge]}`}
        >
          <Icon className="h-5 w-5" />
        </span>
        {label}
      </dt>
      <dd className={`mt-0.5 text-2xl font-bold ${tone}`}>{value}</dd>
      {note && <dd className="mt-1 text-xs text-slate-400">{note}</dd>}
    </Card>
  )
}

function MonitorCard({ monitor }: { monitor: Monitor }) {
  return (
    <li data-testid="monitor-card">
      <Card className="h-full p-5 transition-colors hover:border-emerald-400/30">
        <div className="flex items-start justify-between gap-2">
          <Link
            to={`/monitors/${encodeURIComponent(monitor.id)}`}
            className="min-w-0 font-medium break-words text-white underline-offset-2 hover:underline"
          >
            {monitor.name}
          </Link>
          <MonitorStatusBadge status={monitor.currentStatus} />
        </div>
        <dl className="mt-3 space-y-1 text-sm">
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">Latest response</dt>
            <dd className="text-right text-slate-100">{monitor.latestCheck ? formatResponseTime(monitor.latestCheck) : '–'}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-400">Last checked</dt>
            <dd className="text-right text-slate-100">{monitor.lastCheckedAt ? formatDateTime(monitor.lastCheckedAt) : 'Not yet'}</dd>
          </div>
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          {monitor.openIncidentId && (
            <Link
              to={`/incidents/${encodeURIComponent(monitor.openIncidentId)}`}
              className="font-medium text-rose-300 underline-offset-2 hover:underline"
            >
              Open incident
            </Link>
          )}
          {!monitor.isActive && <span className="font-medium text-slate-400">Paused</span>}
        </div>
      </Card>
    </li>
  )
}

/** /dashboard (PULSE-96, R4): one card per monitor and a summary row, refreshed every 30 s. */
export function DashboardPage() {
  const { user } = useAuth()
  const [reloadKey, setReloadKey] = useState(0)
  const { monitors, error, updatedAt } = useMonitorsPolling(reloadKey)

  // A paused monitor keeps its last status, but it is no longer checked, so it counts in neither Up nor Down.
  const active = monitors?.filter((m) => m.isActive) ?? []
  const paused = (monitors?.length ?? 0) - active.length
  const up = active.filter((m) => m.currentStatus === 'up').length
  const down = active.filter((m) => m.currentStatus === 'down').length
  const openIncidents = monitors?.filter((m) => m.openIncidentId !== null).length ?? 0

  return (
    <>
      <PageTitle
        title="Dashboard"
        description={
          <>
            Signed in as <span className="font-medium text-white">{user?.displayName ?? user?.email}</span>.
          </>
        }
      />

      {monitors === null && !error && (
        <p className="mt-6 text-slate-300" role="status">
          Loading monitors…
        </p>
      )}

      {monitors === null && error && <LoadError message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

      {monitors !== null && monitors.length === 0 && (
        <Card className="mt-6 text-center">
          <p className="text-slate-200">You have no monitors yet.</p>
          <p className="mt-1 text-sm text-slate-400">Add an API endpoint and PulseOps starts checking it.</p>
          <Link to="/monitors/new" className={`mt-4 ${buttonClasses('primary', 'md')}`}>
            Add a monitor
          </Link>
        </Card>
      )}

      {monitors !== null && monitors.length > 0 && (
        <>
          {error && (
            <div className="mt-6">
              <FormAlert>
                <p className="font-medium">Couldn't refresh the dashboard.</p>
                <p>{error}</p>
                <p>Showing the data from {updatedAt ? formatDateTime(updatedAt.toISOString()) : 'earlier'}.</p>
              </FormAlert>
            </div>
          )}
          <dl aria-label="Summary" className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <SummaryTile label="Monitors" value={monitors.length} icon={Server} note={paused > 0 ? `${paused} paused` : undefined} />
            <SummaryTile label="Up" value={up} icon={CheckCircle2} badge="emerald" tone="text-emerald-300" />
            <SummaryTile label="Down" value={down} icon={XCircle} badge={down > 0 ? 'rose' : 'slate'} tone={down > 0 ? 'text-rose-300' : 'text-white'} />
            <SummaryTile label="Open incidents" value={openIncidents} icon={Siren} badge={openIncidents > 0 ? 'rose' : 'slate'} tone={openIncidents > 0 ? 'text-rose-300' : 'text-white'} />
          </dl>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {monitors.map((monitor) => (
              <MonitorCard key={monitor.id} monitor={monitor} />
            ))}
          </ul>
          {updatedAt && (
            <p className="mt-4 text-xs text-slate-400">
              Updated {formatDateTime(updatedAt.toISOString())}. Refreshes every 30 seconds while this tab is open.
            </p>
          )}
        </>
      )}
    </>
  )
}
