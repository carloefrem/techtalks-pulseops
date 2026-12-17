import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '../api/client'
import { deleteMonitor, listMonitors } from '../api/monitors'
import type { Monitor } from '../api/types'
import { FormAlert } from '../components/forms/FormAlert'
import { LoadError } from '../components/LoadError'
import { MonitorStatusBadge } from '../components/MonitorStatusBadge'
import { Button } from '../components/ui/Button'
import { buttonClasses } from '../components/ui/buttonStyles'
import { Card } from '../components/ui/Card'
import { PageTitle } from '../components/ui/PageTitle'
import { apiErrorMessage } from '../lib/apiErrorMessage'
import { formatDateTime, formatInterval } from '../lib/format'

type LoadState = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; monitors: Monitor[] }

/**
 * /monitors (PULSE-91): my monitors, ordered by name, with add, edit and delete.
 * API: GET /api/monitors and DELETE /api/monitors/{id} (docs/api/README.md §5.3).
 * URLs are shown as text, never as links, so a click can't open an address someone typed in.
 */
export function MonitorsPage() {
  const [data, setData] = useState<LoadState>({ state: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const reload = useCallback(() => {
    setData({ state: 'loading' })
    setReloadKey((key) => key + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    listMonitors({ signal: controller.signal })
      .then((monitors) => setData({ state: 'ready', monitors }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setData({ state: 'error', message: apiErrorMessage(error) })
      })
    return () => controller.abort()
  }, [reloadKey])

  async function handleDelete(monitor: Monitor) {
    setDeletingId(monitor.id)
    setDeleteError(null)
    const removeFromList = () => {
      setData((current) =>
        current.state === 'ready' ? { state: 'ready', monitors: current.monitors.filter((m) => m.id !== monitor.id) } : current,
      )
      setConfirmingId(null)
    }
    try {
      await deleteMonitor(monitor.id)
      removeFromList()
    } catch (error) {
      // Already gone (deleted in another tab): drop it from the list as well.
      if (error instanceof ApiError && error.code === 'NOT_FOUND') {
        removeFromList()
      } else {
        setDeleteError(`Could not delete ${monitor.name}. ${apiErrorMessage(error)}`)
      }
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <>
      <PageTitle
        title="Monitors"
        description="The endpoints you check."
        actions={
          <Link to="/monitors/new" className={buttonClasses('primary', 'md')}>
            Add monitor
          </Link>
        }
      />

      {data.state === 'loading' && (
        <p className="mt-6 text-slate-600" role="status">
          Loading monitors…
        </p>
      )}

      {data.state === 'error' && <LoadError message={data.message} onRetry={reload} />}

      {data.state === 'ready' && data.monitors.length === 0 && (
        <Card className="mt-6 text-center">
          <p className="text-slate-700">You have no monitors yet.</p>
          <p className="mt-1 text-sm text-slate-500">Add the URL of an API you want PulseOps to check.</p>
          <Link to="/monitors/new" className={`mt-4 ${buttonClasses('primary', 'md')}`}>
            Add your first monitor
          </Link>
        </Card>
      )}

      {data.state === 'ready' && data.monitors.length > 0 && (
        <Card className="mt-6">
          {deleteError && (
            <div className="mb-4">
              <FormAlert>{deleteError}</FormAlert>
            </div>
          )}
          <ul className="divide-y divide-slate-100">
            {data.monitors.map((monitor) => (
              <li key={monitor.id} data-testid="monitor-row" className="flex flex-wrap items-center justify-between gap-4 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/monitors/${encodeURIComponent(monitor.id)}`}
                      className="font-medium text-slate-900 underline-offset-2 hover:underline"
                    >
                      {monitor.name}
                    </Link>
                    <MonitorStatusBadge status={monitor.currentStatus} />
                    {!monitor.isActive && <span className="text-xs font-medium text-slate-500">Paused</span>}
                  </div>
                  <p className="mt-1 text-sm break-all text-slate-600">
                    <span className="font-mono text-xs text-slate-500">{monitor.httpMethod}</span> {monitor.url}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Checked {formatInterval(monitor.intervalSeconds)} · Last checked {formatDateTime(monitor.lastCheckedAt)}
                  </p>
                </div>

                {/* Distinct keys, so React replaces the buttons instead of reusing them: otherwise the
                    focused Delete button becomes "Yes, delete" and a second Enter deletes the monitor. */}
                {confirmingId === monitor.id ? (
                  <div key="confirm" role="group" aria-label={`Confirm delete ${monitor.name}`} className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-slate-700">Delete it with all its checks, incidents and notes?</span>
                    <Button variant="danger" size="sm" onClick={() => handleDelete(monitor)} disabled={deletingId === monitor.id}>
                      {deletingId === monitor.id ? 'Deleting…' : 'Yes, delete'}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setConfirmingId(null)} disabled={deletingId === monitor.id}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div key="actions" className="flex items-center gap-2">
                    <Link
                      to={`/monitors/${encodeURIComponent(monitor.id)}/edit`}
                      className={buttonClasses('secondary', 'sm')}
                      aria-label={`Edit ${monitor.name}`}
                    >
                      Edit
                    </Link>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Delete ${monitor.name}`}
                      onClick={() => {
                        setDeleteError(null)
                        setConfirmingId(monitor.id)
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}
