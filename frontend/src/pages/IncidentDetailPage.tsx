import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import { addIncidentNote, getIncident, NOTE_MAX, resolveIncident } from '../api/incidents'
import type { Incident } from '../api/types'
import { FormAlert } from '../components/forms/FormAlert'
import { IncidentStatusBadge, SeverityBadge } from '../components/IncidentBadges'
import { LoadError } from '../components/LoadError'
import { MonitorStatusBadge } from '../components/MonitorStatusBadge'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { PageTitle } from '../components/ui/PageTitle'
import { apiErrorMessage } from '../lib/apiErrorMessage'
import { formatDateTime } from '../lib/format'

/** Shown next to a disabled Resolve button and for 409 MONITOR_STILL_DOWN (docs/frontend/README.md section 5). */
export const MONITOR_STILL_DOWN_MESSAGE = 'The endpoint is still failing. Resolve the incident after it recovers.'

type LoadState =
  | { state: 'loading' }
  | { state: 'error'; message: string; notFound: boolean }
  | { state: 'ready'; incident: Incident }

function oldestFirst(incident: Incident): Incident {
  return { ...incident, notes: [...incident.notes].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)) }
}

/**
 * /incidents/:id (PULSE-95): incident details, notes oldest first, "Add note" and "Resolve".
 * Resolve is enabled only when the monitor is `up` again (BR-04); checks never resolve an incident.
 * Notes are rendered as plain text, never as HTML.
 */
export function IncidentDetailPage() {
  const { id = '' } = useParams()
  // key={id}: moving to another incident clears the data, the note draft and any errors.
  return <IncidentDetail key={id} id={id} />
}

function IncidentDetail({ id }: { id: string }) {
  const noteFieldId = useId()
  const [data, setData] = useState<LoadState>({ state: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [savingNote, setSavingNote] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [resolveError, setResolveError] = useState<string | null>(null)

  const reload = useCallback(() => setReloadKey((key) => key + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    getIncident(id, { signal: controller.signal })
      .then((incident) => setData({ state: 'ready', incident: oldestFirst(incident) }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const notFound = error instanceof ApiError && error.code === 'NOT_FOUND'
        setData({ state: 'error', notFound, message: apiErrorMessage(error, 'This incident does not exist or is not yours.') })
      })
    return () => controller.abort()
  }, [id, reloadKey])

  async function handleAddNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = note.trim()
    if (!body) {
      setNoteError('Write a note first.')
      return
    }
    if (body.length > NOTE_MAX) {
      setNoteError(`Notes can be at most ${NOTE_MAX} characters.`)
      return
    }
    setSavingNote(true)
    setNoteError(null)
    try {
      const saved = await addIncidentNote(id, body)
      setData((current) =>
        current.state === 'ready'
          ? { state: 'ready', incident: oldestFirst({ ...current.incident, notes: [...current.incident.notes, saved] }) }
          : current,
      )
      setNote('')
    } catch (error) {
      setNoteError(apiErrorMessage(error, 'This incident does not exist or is not yours.'))
    } finally {
      setSavingNote(false)
    }
  }

  async function handleResolve() {
    setResolving(true)
    setResolveError(null)
    try {
      const incident = await resolveIncident(id)
      setData({ state: 'ready', incident: oldestFirst(incident) })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'MONITOR_STILL_DOWN') {
        setResolveError(MONITOR_STILL_DOWN_MESSAGE)
        // The page showed the monitor as up, but it went down again: refresh what we show.
        reload()
      } else if (error instanceof ApiError && error.code === 'INCIDENT_ALREADY_RESOLVED') {
        reload()
      } else {
        setResolveError(apiErrorMessage(error, 'This incident does not exist or is not yours.'))
      }
    } finally {
      setResolving(false)
    }
  }

  const backLink = (
    <Link to="/incidents" className="inline-flex items-center gap-1 text-sm text-slate-300 hover:text-white">
      <ArrowLeft aria-hidden="true" className="h-4 w-4" />
      All incidents
    </Link>
  )

  if (data.state === 'loading') {
    return (
      <>
        {backLink}
        <p className="mt-4 text-slate-300" role="status">
          Loading incident…
        </p>
      </>
    )
  }

  if (data.state === 'error') {
    return (
      <>
        {backLink}
        <PageTitle title={data.notFound ? 'Incident not found' : 'Incident'} />
        <LoadError message={data.message} onRetry={data.notFound ? undefined : reload} />
      </>
    )
  }

  const { incident } = data
  const isOpen = incident.status === 'open'
  const canResolve = isOpen && incident.monitorCurrentStatus === 'up'

  return (
    <>
      {backLink}
      <div className="mt-2">
        <PageTitle
          title={`Incident: ${incident.monitorName}`}
          description={incident.cause ?? undefined}
          actions={
            isOpen && (
              <Button onClick={handleResolve} disabled={!canResolve || resolving} aria-describedby={canResolve ? undefined : 'resolve-hint'}>
                <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                {resolving ? 'Resolving…' : 'Resolve'}
              </Button>
            )
          }
        />
      </div>

      {isOpen && !canResolve && !resolveError && (
        <p id="resolve-hint" className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-200">
          {incident.monitorCurrentStatus === 'down'
            ? MONITOR_STILL_DOWN_MESSAGE
            : 'The monitor has not been checked since this incident started. Resolve it after a check shows it is up.'}
        </p>
      )}
      {resolveError && (
        <div className="mt-4" id="resolve-hint">
          <FormAlert>{resolveError}</FormAlert>
        </div>
      )}

      <Card className="mt-6">
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-slate-400">Status</dt>
            <dd className="mt-1">
              <IncidentStatusBadge status={incident.status} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-slate-400">Severity</dt>
            <dd className="mt-1">
              <SeverityBadge severity={incident.severity} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-slate-400">Monitor now</dt>
            <dd className="mt-1 flex items-center gap-2">
              <MonitorStatusBadge status={incident.monitorCurrentStatus} />
              <Link to={`/monitors/${encodeURIComponent(incident.monitorId)}`} className="text-sm text-slate-300 underline">
                View monitor
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-slate-400">Started</dt>
            <dd className="mt-1 text-white">{formatDateTime(incident.startedAt)}</dd>
          </div>
          <div>
            <dt className="text-sm text-slate-400">Resolved</dt>
            <dd className="mt-1 text-white">{isOpen ? 'Not yet' : formatDateTime(incident.resolvedAt)}</dd>
          </div>
        </dl>
      </Card>

      <Card className="mt-6">
        <h2 className="text-lg font-semibold text-white">Notes</h2>
        {incident.notes.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">No notes yet.</p>
        ) : (
          <ol className="mt-4 space-y-4" aria-label="Notes, oldest first">
            {incident.notes.map((item) => (
              <li key={item.id} data-testid="incident-note" className="border-l-2 border-emerald-400 pl-4">
                <p className="text-xs text-slate-400">{formatDateTime(item.createdAt)}</p>
                {/* Plain text only: React escapes it, and pre-wrap keeps the author's line breaks. */}
                <p className="mt-1 whitespace-pre-wrap break-words text-white">{item.body}</p>
              </li>
            ))}
          </ol>
        )}

        <form onSubmit={handleAddNote} className="mt-6 space-y-3" noValidate>
          <label htmlFor={noteFieldId} className="block text-sm font-medium text-slate-200">
            Add note
          </label>
          <textarea
            id={noteFieldId}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            maxLength={NOTE_MAX}
            aria-invalid={noteError ? true : undefined}
            className="block w-full rounded-lg border border-white/15 px-3 py-2 text-white shadow-sm focus:outline-2 focus:outline-offset-1 focus:outline-emerald-400"
            placeholder="What happened, what you tried, who you contacted…"
          />
          {noteError && <FormAlert>{noteError}</FormAlert>}
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">
              {note.trim().length}/{NOTE_MAX}
            </span>
            <Button type="submit" variant="secondary" size="sm" disabled={savingNote}>
              {savingNote ? 'Saving…' : 'Add note'}
            </Button>
          </div>
        </form>
      </Card>
    </>
  )
}
