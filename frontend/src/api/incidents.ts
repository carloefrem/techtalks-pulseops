import { apiRequest } from './client'
import { queryString } from './query'
import type { Incident, IncidentNote, IncidentNoteResponse, IncidentResponse, IncidentsPage, IncidentStatus } from './types'

/**
 * Incident routes used by the incident screens (PULSE-95).
 * Backend: PULSE-94. Contract: docs/api/openapi.yaml and docs/api/README.md section 5.5.
 */

type CallOptions = { signal?: AbortSignal }

export const NOTE_MAX = 2000

export async function listIncidents(
  params: { status?: IncidentStatus; monitorId?: string; limit?: number; before?: string | null } = {},
  options: CallOptions = {},
): Promise<IncidentsPage> {
  const query = queryString({ status: params.status, monitorId: params.monitorId, limit: params.limit, before: params.before })
  return apiRequest<IncidentsPage>(`/incidents${query}`, options)
}

export async function getIncident(id: string, options: CallOptions = {}): Promise<Incident> {
  const body = await apiRequest<IncidentResponse>(`/incidents/${encodeURIComponent(id)}`, options)
  return body.incident
}

export async function addIncidentNote(id: string, body: string, options: CallOptions = {}): Promise<IncidentNote> {
  const response = await apiRequest<IncidentNoteResponse>(`/incidents/${encodeURIComponent(id)}/notes`, {
    ...options,
    method: 'POST',
    body: { body },
  })
  return response.note
}

/** Fails with 409 MONITOR_STILL_DOWN while the monitor is not `up`, or 409 INCIDENT_ALREADY_RESOLVED. */
export async function resolveIncident(id: string, options: CallOptions = {}): Promise<Incident> {
  const body = await apiRequest<IncidentResponse>(`/incidents/${encodeURIComponent(id)}/resolve`, { ...options, method: 'POST' })
  return body.incident
}
