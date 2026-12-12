import { apiRequest } from './client'
import { queryString } from './query'
import type {
  ChecksPage,
  Monitor,
  MonitorInput,
  MonitorResponse,
  MonitorsResponse,
  MonitorUpdate,
  RunCheckResponse,
} from './types'

/**
 * Monitor and check routes: the monitor screens (PULSE-91) and the monitor detail page (PULSE-93).
 * Backend: PULSE-89 (monitors) and PULSE-92 (checks). Contract: docs/api/openapi.yaml.
 * IDs stay strings and are URL-encoded, never converted to numbers.
 */

type CallOptions = { signal?: AbortSignal }

/** My monitors, ordered by name. */
export async function listMonitors(options: CallOptions = {}): Promise<Monitor[]> {
  const body = await apiRequest<MonitorsResponse>('/monitors', options)
  return body.monitors
}

/** Can fail with 400 VALIDATION_ERROR / UNSAFE_URL, or 409 DUPLICATE_MONITOR_NAME / DUPLICATE_MONITOR_URL. */
export async function createMonitor(input: MonitorInput, options: CallOptions = {}): Promise<Monitor> {
  const body = await apiRequest<MonitorResponse>('/monitors', { ...options, method: 'POST', body: input })
  return body.monitor
}

/** Sends only the fields to change. Same errors as createMonitor, plus 404 NOT_FOUND. */
export async function updateMonitor(id: string, changes: MonitorUpdate, options: CallOptions = {}): Promise<Monitor> {
  const body = await apiRequest<MonitorResponse>(`/monitors/${encodeURIComponent(id)}`, {
    ...options,
    method: 'PATCH',
    body: changes,
  })
  return body.monitor
}

/** 204 on success. The backend also deletes the monitor's checks, incidents and notes. */
export async function deleteMonitor(id: string, options: CallOptions = {}): Promise<void> {
  await apiRequest<undefined>(`/monitors/${encodeURIComponent(id)}`, { ...options, method: 'DELETE' })
}

export async function getMonitor(id: string, options: CallOptions = {}): Promise<Monitor> {
  const body = await apiRequest<MonitorResponse>(`/monitors/${encodeURIComponent(id)}`, options)
  return body.monitor
}

/** One page of checks, newest first. Pass the previous page's `nextBefore` as `before` for older ones. */
export async function listChecks(
  id: string,
  params: { limit?: number; before?: string | null } = {},
  options: CallOptions = {},
): Promise<ChecksPage> {
  const query = queryString({ limit: params.limit, before: params.before })
  return apiRequest<ChecksPage>(`/monitors/${encodeURIComponent(id)}/checks${query}`, options)
}

/**
 * Runs a manual check now and waits for the result (up to the monitor's timeoutMs).
 * Can fail with 429 RATE_LIMITED (6 per minute per user, PULSE-111).
 */
export async function runCheck(id: string, options: CallOptions = {}): Promise<RunCheckResponse> {
  // The backend waits for the check itself, which can take up to 30 s (timeoutMs maximum).
  return apiRequest<RunCheckResponse>(`/monitors/${encodeURIComponent(id)}/checks`, {
    ...options,
    method: 'POST',
    timeoutMs: 45_000,
  })
}
