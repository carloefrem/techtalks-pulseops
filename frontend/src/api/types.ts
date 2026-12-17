/**
 * Types from docs/api/openapi.yaml. Add new ones here as routes are implemented.
 */

/** GET /api/health → 200 */
export interface HealthResponse {
  status: 'ok'
}

/** Shared error body (docs/api/README.md section 1). */
export interface ApiErrorBody {
  error: {
    code: string
    message: string
    details: Array<{ field?: string; message: string }>
  }
}

/**
 * Frontend-only codes, never sent by the backend:
 * - NETWORK_ERROR: no HTTP response at all (backend not running, connection refused)
 * - TIMEOUT: no response before the client timeout
 * - UNEXPECTED_RESPONSE: a response that is not our JSON shape (e.g. a proxy error page)
 */
export type ClientErrorCode = 'NETWORK_ERROR' | 'TIMEOUT' | 'UNEXPECTED_RESPONSE'

/** The signed-in user (docs/api/README.md section 5.2). Never contains password_hash. IDs are strings. */
export interface AuthUser {
  id: string
  email: string
  displayName: string | null
  createdAt: string
}

/** POST /api/auth/register → 201, POST /api/auth/login → 200, GET /api/auth/me → 200 */
export interface AuthResponse {
  user: AuthUser
}

/** POST /api/auth/register body. Unknown fields are rejected by the backend (Zod .strict()). */
export interface RegisterInput {
  email: string
  password: string
  displayName?: string
}

/** POST /api/auth/login body. */
export interface LoginInput {
  email: string
  password: string
}

/** Health state of a monitor from its checks. `unknown` until the first check ("not yet checked"). */
export type MonitorStatus = 'unknown' | 'up' | 'down'

/**
 * One check attempt (docs/api/openapi.yaml CheckResult).
 * `httpStatus` and `responseTimeMs` are null when there was no HTTP response (timeout, DNS, TLS…).
 * `durationMs` is always present.
 */
export interface CheckResult {
  id: string
  monitorId: string
  checkedAt: string
  isUp: boolean
  httpStatus: number | null
  responseTimeMs: number | null
  durationMs: number
  errorMessage: string | null
}

/** docs/api/openapi.yaml Monitor */
export interface Monitor {
  id: string
  name: string
  url: string
  httpMethod: 'GET' | 'HEAD'
  intervalSeconds: number
  timeoutMs: number
  expectedStatus: number | null
  isActive: boolean
  currentStatus: MonitorStatus
  lastCheckedAt: string | null
  nextCheckAt: string
  latestCheck: CheckResult | null
  openIncidentId: string | null
  createdAt: string
  updatedAt: string
}

/** GET /api/monitors/{id}, POST /api/monitors → 201, PATCH /api/monitors/{id} → 200 */
export interface MonitorResponse {
  monitor: Monitor
}

/** GET /api/monitors → 200, ordered by name (no pagination in the MVP). */
export interface MonitorsResponse {
  monitors: Monitor[]
}

/**
 * POST /api/monitors body (docs/api/README.md §5.3, §6.2). Only `name` and `url` are required;
 * the backend fills in the defaults. Unknown fields are rejected (Zod .strict()).
 */
export interface MonitorInput {
  name: string
  url: string
  httpMethod?: 'GET' | 'HEAD'
  intervalSeconds?: number
  timeoutMs?: number
  expectedStatus?: number | null
}

/** PATCH /api/monitors/{id} body: any subset of the create fields, plus `isActive`. */
export type MonitorUpdate = Partial<MonitorInput> & { isActive?: boolean }

/** GET /api/monitors/{id}/checks → 200 (newest first) */
export interface ChecksPage {
  checks: CheckResult[]
  nextBefore: string | null
}

/** POST /api/monitors/{id}/checks → 201 */
export interface RunCheckResponse {
  check: CheckResult
  monitor: Monitor
}

export type IncidentStatus = 'open' | 'resolved'

/**
 * Set once from the first failing check (PULSE-112): `critical` = no HTTP response,
 * `major` = unexpected HTTP status.
 */
export type IncidentSeverity = 'critical' | 'major'

/** docs/api/openapi.yaml IncidentSummary. */
export interface IncidentSummary {
  id: string
  monitorId: string
  monitorName: string
  monitorCurrentStatus: MonitorStatus
  status: IncidentStatus
  severity: IncidentSeverity
  startedAt: string
  resolvedAt: string | null
  cause: string | null
  createdAt: string
}

export interface IncidentNote {
  id: string
  body: string
  createdAt: string
}

/** One incident with its notes, oldest first. */
export interface Incident extends IncidentSummary {
  notes: IncidentNote[]
}

/** GET /api/incidents → 200 (newest first, without notes) */
export interface IncidentsPage {
  incidents: IncidentSummary[]
  nextBefore: string | null
}

/** GET /api/incidents/{id}, POST /api/incidents/{id}/resolve → 200 */
export interface IncidentResponse {
  incident: Incident
}

/** POST /api/incidents/{id}/notes → 201 */
export interface IncidentNoteResponse {
  note: IncidentNote
}
