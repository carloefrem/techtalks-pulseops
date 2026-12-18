import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { listIncidents } from '../api/incidents'
import type { IncidentStatus, IncidentSummary } from '../api/types'
import { FormAlert } from '../components/forms/FormAlert'
import { IncidentStatusBadge, SeverityBadge } from '../components/IncidentBadges'
import { LoadError } from '../components/LoadError'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { PageTitle } from '../components/ui/PageTitle'
import { apiErrorMessage } from '../lib/apiErrorMessage'
import { formatDateTime } from '../lib/format'

export const INCIDENTS_PAGE_SIZE = 50

type Filter = 'all' | IncidentStatus

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'All' },
]

function readFilter(value: string | null): Filter {
  return value === 'resolved' || value === 'all' ? value : 'open'
}

type LoadState =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; incidents: IncidentSummary[]; nextBefore: string | null }

/** Which request a result belongs to, so a new filter shows "Loading…" without resetting state in the effect. */
type Loaded = { key: string; data: LoadState }

/**
 * /incidents (PULSE-95): my incidents, newest first, filtered by open/resolved (kept in the URL as
 * ?status=), with monitor name, severity and start time. API: GET /api/incidents.
 */
export function IncidentsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const filter = readFilter(searchParams.get('status'))
  const [loaded, setLoaded] = useState<Loaded>({ key: '', data: { state: 'loading' } })
  const [reloadKey, setReloadKey] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)

  const status = filter === 'all' ? undefined : filter
  const requestKey = `${filter}#${reloadKey}`
  const data: LoadState = loaded.key === requestKey ? loaded.data : { state: 'loading' }

  const reload = useCallback(() => {
    setMoreError(null)
    setReloadKey((key) => key + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    listIncidents({ status, limit: INCIDENTS_PAGE_SIZE }, { signal: controller.signal })
      .then((page) =>
        setLoaded({ key: requestKey, data: { state: 'ready', incidents: page.incidents, nextBefore: page.nextBefore } }),
      )
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoaded({ key: requestKey, data: { state: 'error', message: apiErrorMessage(error) } })
      })
    return () => controller.abort()
  }, [status, requestKey])

  async function handleLoadMore() {
    if (data.state !== 'ready' || !data.nextBefore) return
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await listIncidents({ status, limit: INCIDENTS_PAGE_SIZE, before: data.nextBefore })
      setLoaded((current) =>
        current.key === requestKey && current.data.state === 'ready'
          ? {
              key: requestKey,
              data: { state: 'ready', incidents: [...current.data.incidents, ...page.incidents], nextBefore: page.nextBefore },
            }
          : current,
      )
    } catch (error) {
      setMoreError(apiErrorMessage(error))
    } finally {
      setLoadingMore(false)
    }
  }

  function selectFilter(value: Filter) {
    setMoreError(null)
    setSearchParams(value === 'open' ? {} : { status: value }, { replace: true })
  }

  return (
    <>
      <PageTitle title="Incidents" description="Outages detected on your monitors, newest first." />

      <div role="group" aria-label="Filter incidents" className="mt-6 inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={filter === option.value}
            onClick={() => selectFilter(option.value)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${
              filter === option.value ? 'bg-emerald-500 text-slate-950' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {data.state === 'loading' && (
        <p className="mt-6 text-slate-600" role="status">
          Loading incidents…
        </p>
      )}

      {data.state === 'error' && <LoadError message={data.message} onRetry={reload} />}

      {data.state === 'ready' && (
        <Card className="mt-6">
          {data.incidents.length === 0 ? (
            <p className="text-sm text-slate-500">
              {filter === 'open' ? 'No open incidents. Everything is up.' : filter === 'resolved' ? 'No resolved incidents yet.' : 'No incidents yet.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Monitor
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Severity
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Status
                    </th>
                    <th scope="col" className="py-2 pr-4 font-medium">
                      Started
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Resolved
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.incidents.map((incident) => (
                    <tr key={incident.id} data-testid="incident-row">
                      <td className="py-2 pr-4">
                        <Link
                          to={`/incidents/${encodeURIComponent(incident.id)}`}
                          className="font-medium text-slate-900 underline-offset-2 hover:underline"
                        >
                          {incident.monitorName}
                        </Link>
                      </td>
                      <td className="py-2 pr-4">
                        <SeverityBadge severity={incident.severity} />
                      </td>
                      <td className="py-2 pr-4">
                        <IncidentStatusBadge status={incident.status} />
                      </td>
                      <td className="py-2 pr-4 whitespace-nowrap text-slate-700">{formatDateTime(incident.startedAt)}</td>
                      <td className="py-2 whitespace-nowrap text-slate-700">{formatDateTime(incident.resolvedAt)}</td>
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
          {data.nextBefore && (
            <div className="mt-4">
              <Button variant="secondary" size="sm" onClick={handleLoadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load older incidents'}
              </Button>
            </div>
          )}
        </Card>
      )}
    </>
  )
}
