import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { createMonitor, getMonitor, updateMonitor } from '../api/monitors'
import type { Monitor } from '../api/types'
import { FormAlert } from '../components/forms/FormAlert'
import { TextField } from '../components/forms/TextField'
import { LoadError } from '../components/LoadError'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { PageTitle } from '../components/ui/PageTitle'
import { apiErrorMessage } from '../lib/apiErrorMessage'
import {
  EMPTY_MONITOR_FORM,
  formValuesFromMonitor,
  hasErrors,
  INTERVAL_MAX,
  INTERVAL_MIN,
  NAME_MAX,
  TIMEOUT_MAX,
  TIMEOUT_MIN,
  toChanges,
  toCreateInput,
  toMonitorFormError,
  URL_MAX,
  validateMonitorForm,
  type MonitorFieldErrors,
  type MonitorFormError,
  type MonitorFormValues,
} from '../lib/monitorForm'

type SubmitResult = { ok: true; monitor: Monitor } | { ok: false; error: MonitorFormError }

/**
 * The add / edit form (PULSE-91). It checks the §6.2 rules first, then shows the API's
 * errors next to the field they belong to (UNSAFE_URL, DUPLICATE_MONITOR_URL, ...).
 */
function MonitorForm({
  initial,
  mode,
  cancelTo,
  onSubmit,
}: {
  initial: MonitorFormValues
  mode: 'create' | 'edit'
  cancelTo: string
  onSubmit: (values: MonitorFormValues) => Promise<SubmitResult>
}) {
  const [values, setValues] = useState(initial)
  const [fieldErrors, setFieldErrors] = useState<MonitorFieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const methodId = useId()
  const activeId = useId()

  function set<K extends keyof MonitorFormValues>(key: K, value: MonitorFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const errors = validateMonitorForm(values)
    setFieldErrors(errors)
    setFormError(null)
    if (hasErrors(errors)) return

    setSubmitting(true)
    const result = await onSubmit(values)
    if (!result.ok) {
      setFieldErrors(result.error.fields)
      setFormError(result.error.message)
      setSubmitting(false)
    }
  }

  return (
    <Card className="mt-6 max-w-2xl">
      <form noValidate onSubmit={handleSubmit} className="space-y-4" aria-label={mode === 'create' ? 'Add monitor' : 'Edit monitor'}>
        {formError && <FormAlert>{formError}</FormAlert>}

        <TextField
          label="Name"
          value={values.name}
          onChange={(event) => set('name', event.target.value)}
          maxLength={NAME_MAX}
          error={fieldErrors.name}
          autoComplete="off"
        />
        <TextField
          label="URL"
          type="url"
          value={values.url}
          onChange={(event) => set('url', event.target.value)}
          maxLength={URL_MAX}
          error={fieldErrors.url}
          hint="A public http:// or https:// address, for example https://api.example.com/health."
          autoComplete="off"
          spellCheck={false}
        />

        <div>
          <label htmlFor={methodId} className="block text-sm font-medium text-slate-200">
            HTTP method
          </label>
          <select
            id={methodId}
            value={values.httpMethod}
            onChange={(event) => set('httpMethod', event.target.value === 'HEAD' ? 'HEAD' : 'GET')}
            className="mt-1 block w-full rounded-lg border border-white/15 bg-slate-900/70 px-3 py-2 text-white shadow-sm focus:outline-2 focus:outline-offset-1 focus:outline-emerald-400"
          >
            <option value="GET">GET</option>
            <option value="HEAD">HEAD</option>
          </select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Check every (seconds)"
            inputMode="numeric"
            value={values.intervalSeconds}
            onChange={(event) => set('intervalSeconds', event.target.value)}
            error={fieldErrors.intervalSeconds}
            hint={`${INTERVAL_MIN}–${INTERVAL_MAX}. 300 is every 5 minutes.`}
          />
          <TextField
            label="Timeout (ms)"
            inputMode="numeric"
            value={values.timeoutMs}
            onChange={(event) => set('timeoutMs', event.target.value)}
            error={fieldErrors.timeoutMs}
            hint={`${TIMEOUT_MIN}–${TIMEOUT_MAX}.`}
          />
        </div>

        <TextField
          label="Expected status (optional)"
          inputMode="numeric"
          value={values.expectedStatus}
          onChange={(event) => set('expectedStatus', event.target.value)}
          error={fieldErrors.expectedStatus}
          hint="Leave empty to count any 2xx or 3xx response as up."
        />

        {mode === 'edit' && (
          <div className="flex items-center gap-2">
            <input
              id={activeId}
              type="checkbox"
              checked={values.isActive}
              onChange={(event) => set('isActive', event.target.checked)}
              className="h-4 w-4 rounded border-white/15 accent-emerald-500"
            />
            <label htmlFor={activeId} className="text-sm text-slate-200">
              Active (unchecked pauses the scheduled checks)
            </label>
          </div>
        )}

        <div className="flex items-center gap-3 pt-2">
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Saving…' : mode === 'create' ? 'Add monitor' : 'Save changes'}
          </Button>
          <Link to={cancelTo} className="text-sm font-medium text-slate-300 underline-offset-2 hover:underline">
            Cancel
          </Link>
        </div>
      </form>
    </Card>
  )
}

/** /monitors/new (PULSE-91): POST /api/monitors, then the new monitor's page. */
export function MonitorNewPage() {
  const navigate = useNavigate()

  async function handleSubmit(values: MonitorFormValues): Promise<SubmitResult> {
    try {
      const monitor = await createMonitor(toCreateInput(values))
      navigate(`/monitors/${encodeURIComponent(monitor.id)}`)
      return { ok: true, monitor }
    } catch (error) {
      return { ok: false, error: toMonitorFormError(error) }
    }
  }

  return (
    <>
      <PageTitle title="Add monitor" description="PulseOps checks this URL on a schedule and opens an incident when it fails." />
      <MonitorForm initial={EMPTY_MONITOR_FORM} mode="create" cancelTo="/monitors" onSubmit={handleSubmit} />
    </>
  )
}

type EditLoad = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; monitor: Monitor }

/** /monitors/:id/edit (PULSE-91): GET the monitor, PATCH only the changed fields. */
export function MonitorEditPage() {
  const { id = '' } = useParams()
  // A new :id remounts the form, so a half-edited monitor never leaks into another one.
  return <MonitorEdit key={id} id={id} />
}

function MonitorEdit({ id }: { id: string }) {
  const navigate = useNavigate()
  const [load, setLoad] = useState<EditLoad>({ state: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getMonitor(id, { signal: controller.signal })
      .then((monitor) => setLoad({ state: 'ready', monitor }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoad({ state: 'error', message: apiErrorMessage(error, 'This monitor does not exist, or it is not yours.') })
        }
      })
    return () => controller.abort()
  }, [id, reloadKey])

  const detailPath = `/monitors/${encodeURIComponent(id)}`

  async function handleSubmit(monitor: Monitor, values: MonitorFormValues): Promise<SubmitResult> {
    const changes = toChanges(monitor, values)
    if (Object.keys(changes).length === 0) {
      navigate(detailPath)
      return { ok: true, monitor }
    }
    try {
      const updated = await updateMonitor(id, changes)
      navigate(detailPath)
      return { ok: true, monitor: updated }
    } catch (error) {
      return { ok: false, error: toMonitorFormError(error) }
    }
  }

  return (
    <>
      <PageTitle title="Edit monitor" />
      {load.state === 'loading' && (
        <p className="mt-6 text-slate-300" role="status">
          Loading monitor…
        </p>
      )}
      {load.state === 'error' && (
        <LoadError
          message={load.message}
          onRetry={() => {
            setLoad({ state: 'loading' })
            setReloadKey((key) => key + 1)
          }}
        />
      )}
      {load.state === 'ready' && (
        <MonitorForm
          initial={formValuesFromMonitor(load.monitor)}
          mode="edit"
          cancelTo={detailPath}
          onSubmit={(values) => handleSubmit(load.monitor, values)}
        />
      )}
    </>
  )
}
