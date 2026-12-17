import { ApiError } from '../api/client'
import type { Monitor, MonitorInput, MonitorUpdate } from '../api/types'
import { apiErrorMessage } from './apiErrorMessage'

/**
 * Form state and rules for the add / edit monitor form (PULSE-91). The rules mirror
 * docs/api/README.md §6.2 so most mistakes are caught before a request; the backend still
 * decides (URL safety, duplicates), and its errors are mapped back to fields by `code`.
 */

export const NAME_MAX = 100
export const URL_MAX = 2048
export const INTERVAL_MIN = 60
export const INTERVAL_MAX = 86_400
export const TIMEOUT_MIN = 1000
export const TIMEOUT_MAX = 30_000

export type MonitorField = 'name' | 'url' | 'httpMethod' | 'intervalSeconds' | 'timeoutMs' | 'expectedStatus' | 'isActive'

/** What the inputs hold. Numbers stay strings until submit, so a half-typed value is never lost. */
export interface MonitorFormValues {
  name: string
  url: string
  httpMethod: 'GET' | 'HEAD'
  intervalSeconds: string
  timeoutMs: string
  /** Empty means "any 2xx or 3xx counts as up" (null in the API). */
  expectedStatus: string
  isActive: boolean
}

export type MonitorFieldErrors = Partial<Record<MonitorField, string>>

export interface MonitorFormError {
  code: string
  message: string
  fields: MonitorFieldErrors
}

/** The backend defaults for a new monitor (§6.2). */
export const EMPTY_MONITOR_FORM: MonitorFormValues = {
  name: '',
  url: '',
  httpMethod: 'GET',
  intervalSeconds: '300',
  timeoutMs: '10000',
  expectedStatus: '',
  isActive: true,
}

export function formValuesFromMonitor(monitor: Monitor): MonitorFormValues {
  return {
    name: monitor.name,
    url: monitor.url,
    httpMethod: monitor.httpMethod,
    intervalSeconds: String(monitor.intervalSeconds),
    timeoutMs: String(monitor.timeoutMs),
    expectedStatus: monitor.expectedStatus === null ? '' : String(monitor.expectedStatus),
    isActive: monitor.isActive,
  }
}

function parseWholeNumber(value: string): number | null {
  const trimmed = value.trim()
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null
}

function rangeError(value: string, min: number, max: number): string | undefined {
  const number = parseWholeNumber(value)
  if (number === null) return 'Enter a whole number.'
  if (number < min || number > max) return `Enter a number from ${min} to ${max}.`
  return undefined
}

function urlError(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return 'Enter the URL to check.'
  if (trimmed.length > URL_MAX) return `Use at most ${URL_MAX} characters.`
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return 'Enter a full URL, starting with http:// or https://.'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Only http:// and https:// URLs can be monitored.'
  if (parsed.username || parsed.password) return 'Remove the username and password from the URL.'
  return undefined
}

/** Client-side checks from §6.2. Returns an empty object when the form can be sent. */
export function validateMonitorForm(values: MonitorFormValues): MonitorFieldErrors {
  const errors: MonitorFieldErrors = {}
  const name = values.name.trim()
  if (!name) errors.name = 'Enter a name.'
  else if (name.length > NAME_MAX) errors.name = `Use at most ${NAME_MAX} characters.`

  const url = urlError(values.url)
  if (url) errors.url = url

  const interval = rangeError(values.intervalSeconds, INTERVAL_MIN, INTERVAL_MAX)
  if (interval) errors.intervalSeconds = interval

  const timeout = rangeError(values.timeoutMs, TIMEOUT_MIN, TIMEOUT_MAX)
  if (timeout) errors.timeoutMs = timeout

  if (values.expectedStatus.trim()) {
    const status = rangeError(values.expectedStatus, 100, 599)
    if (status) errors.expectedStatus = status
  }
  return errors
}

export function hasErrors(errors: MonitorFieldErrors): boolean {
  return Object.values(errors).some(Boolean)
}

/** POST body. Call only after validateMonitorForm returned no errors. */
export function toCreateInput(values: MonitorFormValues): MonitorInput {
  const expected = values.expectedStatus.trim()
  return {
    name: values.name.trim(),
    url: values.url.trim(),
    httpMethod: values.httpMethod,
    intervalSeconds: Number(values.intervalSeconds.trim()),
    timeoutMs: Number(values.timeoutMs.trim()),
    expectedStatus: expected ? Number(expected) : null,
  }
}

/**
 * PATCH body with only the fields that changed. An unchanged URL is never sent, so saving a
 * new name doesn't re-run the URL checks or touch the monitor's status.
 */
export function toChanges(monitor: Monitor, values: MonitorFormValues): MonitorUpdate {
  const next = toCreateInput(values)
  const changes: MonitorUpdate = {}
  if (next.name !== monitor.name) changes.name = next.name
  if (next.url !== monitor.url) changes.url = next.url
  if (next.httpMethod !== monitor.httpMethod) changes.httpMethod = next.httpMethod
  if (next.intervalSeconds !== monitor.intervalSeconds) changes.intervalSeconds = next.intervalSeconds
  if (next.timeoutMs !== monitor.timeoutMs) changes.timeoutMs = next.timeoutMs
  if (next.expectedStatus !== monitor.expectedStatus) changes.expectedStatus = next.expectedStatus
  if (values.isActive !== monitor.isActive) changes.isActive = values.isActive
  return changes
}

const FIELDS: readonly MonitorField[] = ['name', 'url', 'httpMethod', 'intervalSeconds', 'timeoutMs', 'expectedStatus', 'isActive']

function isMonitorField(value: string | undefined): value is MonitorField {
  return value !== undefined && (FIELDS as readonly string[]).includes(value)
}

/** Maps an error from POST / PATCH /api/monitors to a form message and field errors, by `code` (never by message text). */
export function toMonitorFormError(error: unknown): MonitorFormError {
  if (!(error instanceof ApiError)) return { code: 'UNKNOWN', message: apiErrorMessage(error), fields: {} }

  switch (error.code) {
    case 'UNSAFE_URL':
      return {
        code: error.code,
        message: 'PulseOps can only check public addresses.',
        fields: { url: 'This URL is not allowed: it points to a private, local or internal address.' },
      }
    case 'DUPLICATE_MONITOR_URL':
      return { code: error.code, message: 'You already monitor this URL.', fields: { url: 'You already monitor this URL.' } }
    case 'DUPLICATE_MONITOR_NAME':
      return {
        code: error.code,
        message: 'You already have a monitor with this name.',
        fields: { name: 'You already have a monitor with this name.' },
      }
    case 'VALIDATION_ERROR': {
      const fields: MonitorFieldErrors = {}
      for (const detail of error.details) {
        if (isMonitorField(detail.field) && !fields[detail.field]) fields[detail.field] = `This value ${detail.message}.`
      }
      return { code: error.code, message: 'Some values were not accepted. Check the highlighted fields.', fields }
    }
    default:
      return { code: error.code, message: apiErrorMessage(error, 'This monitor no longer exists.'), fields: {} }
  }
}
