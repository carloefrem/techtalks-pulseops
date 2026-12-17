import { AlertTriangle, ArrowLeft, Play } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import { getMonitor, listChecks, runCheck } from '../api/monitors'
import type { CheckResult, Monitor } from '../api/types'
import { FormAlert } from '../components/forms/FormAlert'
import { LoadError } from '../components/LoadError'
import { MonitorStatusBadge } from '../components/MonitorStatusBadge'
import { StatusBadge } from '../components/StatusBadge'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { PageTitle } from '../components/ui/PageTitle'
import { apiErrorMessage } from '../lib/apiErrorMessage'
import { formatDateTime, formatInterval, formatResponseTime } from '../lib/format'

// Recharts is large, so it loads in its own chunk only when a monitor page opens.
const ResponseTimeChart = lazy(() => import('../components/ResponseTimeChart'))

export const CHECKS_PAGE_SIZE = 50

type LoadState =
  | { state: 'loading' }
  | { state: 'error'; message: string; notFound: boolean }
  | { state: 'ready'; monitor: Monitor; checks: CheckResult[]; nextBefore: string | null }

/**
 * /monitors/:id (PULSE-93): status, latest response time, response-time chart, paged check history
 * and a "Run check now" button. API: GET /api/monitors/:id, GET and POST /api/monitors/:id/checks.
 */
export function MonitorDetailPage() {
  const { id = '' } = useParams()
  // key={id}: moving to another monitor starts from a clean state instead of showing the previous one.
  return <MonitorDetail key={id} id={id} />
}

function MonitorDetail({ id }: { id: string }) {
  const [data, setData] = useState<LoadState>({ state: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [checkMessage, setCheckMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  // Bumped on every (re)load, so a "Load older" response that arrives after a reload is dropped
  // instead of being appended to the fresh first page.
  const generation = useRef(0)

  const reload = useCallback(() => {
    generation.current += 1
    setReloadKey((key) => key + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    Promise.all([getMonitor(id, { signal }), listChecks(id, { limit: CHECKS_PAGE_SIZE }, { signal })])
      .then(([monitor, page]) => {
        setData({ state: 'ready', monitor, checks: page.checks, nextBefore: page.nextBefore })
        setMoreError(null)
      })
      .catch((error: unknown) => {
        if (signal.aborted) return
        const notFound = error instanceof ApiError && error.code === 'NOT_FOUND'
        setData({ state: 'error', notFound, message: apiErrorMessage(error, 'This monitor does not exist or is not yours.') })
      })
    return () => controller.abort()
  }, [id, reloadKey])

  async function handleLoadMore() {
    if (data.state !== 'ready' || !data.nextBefore) return
    const startedIn = generation.current
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await listChecks(id, { limit: CHECKS_PAGE_SIZE, before: data.nextBefore })
      if (generation.current !== startedIn) return
      setData((current) =>
        current.state === 'ready'
          ? { ...current, checks: [...current.checks, ...page.checks], nextBefore: page.nextBefore }
          : current,
      )
    } catch (error) {
      if (generation.current === startedIn) setMoreError(apiErrorMessage(error))
    } finally {
      setLoadingMore(false)
    }
  }

  async function handleRunCheck() {
    setChecking(true)
    setCheckMessage(null)
    try {
      const { check } = await runCheck(id)
      setCheckMessage({
        tone: check.isUp ? 'ok' : 'error',
        text: check.isUp
          ? `Check finished: up, ${formatResponseTime(check)}.`
          : `Check finished: down${check.httpStatus !== null ? ` (HTTP ${check.httpStatus})` : ''}, ${formatResponseTime(check)}.`,
      })
      // Refresh status, history and chart from the API so everything on the page agrees.
      reload()
    } catch (error) {
      setCheckMessage({ tone: 'error', text: apiErrorMessage(error, 'This monitor does not exist or is not yours.') })
    } finally {
      setChecking(false)
    }
  }

  const backLink = (
    <Link to="/monitors" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
      <ArrowLeft aria-hidden="true" className="h-4 w-4" />
      All monitors
    </Link>
  )

  if (data.state === 'loading') {
    return (
      <>
        {backLink}
        <p className="mt-4 text-slate-600" role="status">
          Loading monitor…
        </p>
      </>
    )
  }

  if (data.state === 'error') {
    return (
      <>
        {backLink}
        <PageTitle title={data.notFound ? 'Monitor not found' : 'Monitor'} />
        <LoadError message={data.message} onRetry={data.notFound ? undefined : reload} />
      </>
    )
  }

  const { monitor, checks, nextBefore } = data
  const latest = monitor.latestCheck

  return (
    <>
      {backLink}
      <div className="mt-2">
        <PageTitle
          title={monitor.name}
          description={
            <span className="break-all">
              {monitor.httpMethod} {monitor.url}
            </span>
          }
          actions={
            <Button onClick={handleRunCheck} disabled={checking}>
              <Play aria-hidden="true" className="h-4 w-4" />
              {checking ? 'Checking…' : 'Run check now'}
            </Button>
          }
        />
      </div>

      {checkMessage && (
        <div className="mt-4">
          {checkMessage.tone === 'error' ? (
            <FormAlert>{checkMessage.text}</FormAlert>
          ) : (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              {checkMessage.text}
            </p>
          )}
        </div>
      )}

      {monitor.openIncidentId && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>
            This monitor has an open incident.{' '}
            <Link to={`/incidents/${encodeURIComponent(monitor.openIncidentId)}`} className="font-medium underline">
              View incident
            </Link>
          </span>
        </div>
      )}

      <Card className="mt-6">
        <dl className="grid gap-4 sm:grid-cols-4">
          <div>
            <dt className="text-sm text-slate-500">Status</dt>
            <dd className="mt-1">
              <MonitorStatusBadge status={monitor.currentStatus} />
              {!monitor.isActive && <span className="ml-2 text-sm text-slate-500">(paused)</span>}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-slate-500">Latest response time</dt>
            <dd className="mt-1 font-medium text-slate-900" data-testid="latest-response-time">
              {latest ? formatResponseTime(latest) : 'Not yet checked'}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-slate-500">Last checked</dt>
            <dd className="mt-1 text-slate-900">{formatDateTime(monitor.lastCheckedAt)}</dd>
          </div>
          <div>
            <dt className="text-sm text-slate-500">Schedule</dt>
            <dd className="mt-1 text-slate-900">{monitor.isActive ? formatInterval(monitor.intervalSeconds) : 'Paused'}</dd>
          </div>
        </dl>
      </Card>

      <Card className="mt-6">
        <h2 className="text-lg font-semibold text-slate-900">Response time</h2>
        <div className="mt-4">
          <Suspense fallback={<p className="text-sm text-slate-500">Loading chart…</p>}>
            <ResponseTimeChart checks={checks} />
          </Suspense>
        </div>
      </Card>

      <Card className="mt-6">
        <h2 className="text-lg font-semibold text-slate-900">Check history</h2>
        {checks.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No checks yet. Run a check now or wait for the next scheduled one.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Time
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Result
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    HTTP status
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Response time
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Error
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {checks.map((check) => (
                  <tr key={check.id} data-testid="check-row">
                    <td className="py-2 pr-4 whitespace-nowrap text-slate-700">{formatDateTime(check.checkedAt)}</td>
                    <td className="py-2 pr-4">
                      <StatusBadge tone={check.isUp ? 'up' : 'down'}>{check.isUp ? 'Up' : 'Down'}</StatusBadge>
                    </td>
                    <td className="py-2 pr-4 text-slate-700">{check.httpStatus ?? '–'}</td>
                    <td className="py-2 pr-4 whitespace-nowrap text-slate-700">{formatResponseTime(check)}</td>
                    <td className="py-2 text-slate-700">{check.errorMessage ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {moreError && (
          <div className="mt-4">
            <FormAlert>{moreError}</FormAlert>
          </div>
        )}
        {nextBefore && (
          <div className="mt-4">
            <Button variant="secondary" size="sm" onClick={handleLoadMore} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load older checks'}
            </Button>
          </div>
        )}
      </Card>
    </>
  )
}
