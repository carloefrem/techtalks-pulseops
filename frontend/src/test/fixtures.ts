import type { CheckResult, Incident, IncidentSummary, Monitor } from '../api/types'

/** Contract-shaped test data (docs/api/openapi.yaml). Override only what a test cares about. */

export function makeCheck(overrides: Partial<CheckResult> = {}): CheckResult {
  return {
    id: '100',
    monitorId: '7',
    checkedAt: '2026-11-30T09:00:00.000Z',
    isUp: true,
    httpStatus: 200,
    responseTimeMs: 182,
    durationMs: 190,
    errorMessage: null,
    ...overrides,
  }
}

export function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: '7',
    name: 'Payments API',
    url: 'https://api.example.com/health',
    httpMethod: 'GET',
    intervalSeconds: 300,
    timeoutMs: 10_000,
    expectedStatus: null,
    isActive: true,
    currentStatus: 'up',
    lastCheckedAt: '2026-11-30T09:00:00.000Z',
    nextCheckAt: '2026-11-30T09:05:00.000Z',
    latestCheck: makeCheck(),
    openIncidentId: null,
    createdAt: '2026-11-20T09:00:00.000Z',
    updatedAt: '2026-11-20T09:00:00.000Z',
    ...overrides,
  }
}

export function makeIncidentSummary(overrides: Partial<IncidentSummary> = {}): IncidentSummary {
  return {
    id: '12',
    monitorId: '7',
    monitorName: 'Payments API',
    monitorCurrentStatus: 'down',
    status: 'open',
    severity: 'critical',
    startedAt: '2026-11-30T08:40:00.000Z',
    resolvedAt: null,
    cause: 'HTTP 503',
    createdAt: '2026-11-30T08:40:00.000Z',
    ...overrides,
  }
}

export function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return { ...makeIncidentSummary(), notes: [], ...overrides }
}
