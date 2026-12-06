import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { toChartPoints } from '../lib/chartPoints'
import { errorResponse, fakeApi, jsonResponse, testUser } from '../test/fakeApi'
import { makeCheck, makeMonitor } from '../test/fixtures'
import { renderApp } from '../test/renderApp'

const me = { 'GET /auth/me': jsonResponse(200, { user: testUser }) }

const upCheck = makeCheck({ id: '102', checkedAt: '2026-11-30T09:10:00.000Z', responseTimeMs: 182 })
const timeoutCheck = makeCheck({
  id: '101',
  checkedAt: '2026-11-30T09:05:00.000Z',
  isUp: false,
  httpStatus: null,
  responseTimeMs: null,
  durationMs: 10_000,
  errorMessage: 'Timed out after 10000 ms',
})
const serverErrorCheck = makeCheck({ id: '100', checkedAt: '2026-11-30T09:00:00.000Z', isUp: false, httpStatus: 503, responseTimeMs: 40, durationMs: 45 })

function monitorRoutes(overrides: Record<string, Response> = {}) {
  return {
    ...me,
    'GET /monitors/7': jsonResponse(200, { monitor: makeMonitor({ latestCheck: upCheck }) }),
    'GET /monitors/7/checks?limit=50': jsonResponse(200, { checks: [upCheck, timeoutCheck, serverErrorCheck], nextBefore: null }),
    ...overrides,
  }
}

describe('MonitorDetailPage (PULSE-93)', () => {
  it('shows the monitor status, latest response time and the check history newest first', async () => {
    fakeApi(monitorRoutes())
    renderApp('/monitors/7')

    expect(await screen.findByRole('heading', { level: 1, name: 'Payments API' })).toBeInTheDocument()
    expect(screen.getByText('GET https://api.example.com/health')).toBeInTheDocument()
    expect(screen.getAllByText('Up')[0]).toBeInTheDocument()
    expect(screen.getByTestId('latest-response-time')).toHaveTextContent('182 ms')
    expect(screen.getByText('every 5 min')).toBeInTheDocument()

    const rows = screen.getAllByTestId('check-row')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByText('182 ms')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Down')).toBeInTheDocument()
    expect(within(rows[1]).getByText('no response after 10000 ms')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Timed out after 10000 ms')).toBeInTheDocument()
    expect(within(rows[2]).getByText('503')).toBeInTheDocument()
  })

  it('never shows a check without a response as 0 ms', async () => {
    fakeApi(monitorRoutes())
    renderApp('/monitors/7')
    await screen.findByRole('heading', { level: 1, name: 'Payments API' })
    expect(screen.queryByText(/^0 ms$/)).not.toBeInTheDocument()
    expect(await screen.findByText(/1 check got no response and is shown as a gap/)).toBeInTheDocument()
  })

  it('shows "Not yet checked" for a monitor without checks', async () => {
    fakeApi(
      monitorRoutes({
        'GET /monitors/7': jsonResponse(200, { monitor: makeMonitor({ currentStatus: 'unknown', latestCheck: null, lastCheckedAt: null }) }),
        'GET /monitors/7/checks?limit=50': jsonResponse(200, { checks: [], nextBefore: null }),
      }),
    )
    renderApp('/monitors/7')
    await screen.findByRole('heading', { level: 1, name: 'Payments API' })
    expect(screen.getAllByText('Not yet checked')).toHaveLength(2)
    expect(screen.getByText(/No checks yet\. Run a check now/)).toBeInTheDocument()
  })

  it('"Run check now" calls the manual check endpoint, shows the result and reloads the page data', async () => {
    const newCheck = makeCheck({ id: '103', checkedAt: '2026-11-30T09:12:00.000Z', responseTimeMs: 95, durationMs: 99 })
    let monitorCalls = 0
    const fetchMock = fakeApi({
      ...me,
      'GET /monitors/7': () => {
        monitorCalls += 1
        const latest = monitorCalls === 1 ? upCheck : newCheck
        return jsonResponse(200, { monitor: makeMonitor({ latestCheck: latest }) })
      },
      'GET /monitors/7/checks?limit=50': () =>
        jsonResponse(200, { checks: monitorCalls === 1 ? [upCheck] : [newCheck, upCheck], nextBefore: null }),
      'POST /monitors/7/checks': jsonResponse(201, { check: newCheck, monitor: makeMonitor({ latestCheck: newCheck }) }),
    })
    const { user } = renderApp('/monitors/7')
    await screen.findByRole('heading', { level: 1, name: 'Payments API' })
    expect(screen.getAllByTestId('check-row')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Run check now' }))

    expect(await screen.findByText('Check finished: up, 95 ms.')).toBeInTheDocument()
    expect(await screen.findByText('95 ms', { selector: '[data-testid="latest-response-time"]' })).toBeInTheDocument()
    expect(screen.getAllByTestId('check-row')).toHaveLength(2)
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(String(posts[0][0])).toMatch(/\/api\/monitors\/7\/checks$/)
  })

  it('reports a failed manual check as down without inventing a response time', async () => {
    fakeApi({
      ...monitorRoutes(),
      'POST /monitors/7/checks': jsonResponse(201, { check: timeoutCheck, monitor: makeMonitor({ currentStatus: 'down' }) }),
    })
    const { user } = renderApp('/monitors/7')
    await user.click(await screen.findByRole('button', { name: 'Run check now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Check finished: down, no response after 10000 ms.')
  })

  it('disables the button while the check runs', async () => {
    fakeApi({ ...monitorRoutes(), 'POST /monitors/7/checks': () => new Promise<Response>(() => {}) })
    const { user } = renderApp('/monitors/7')
    await user.click(await screen.findByRole('button', { name: 'Run check now' }))
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  })

  it('shows the Retry-After wait when manual checks are rate limited', async () => {
    fakeApi({
      ...monitorRoutes(),
      'POST /monitors/7/checks': new Response(
        JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many requests', details: [] } }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '42' } },
      ),
    })
    const { user } = renderApp('/monitors/7')
    await user.click(await screen.findByRole('button', { name: 'Run check now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests. Try again in 42 seconds.')
  })

  it('links to the open incident when there is one', async () => {
    fakeApi(monitorRoutes({ 'GET /monitors/7': jsonResponse(200, { monitor: makeMonitor({ currentStatus: 'down', openIncidentId: '12' }) }) }))
    renderApp('/monitors/7')
    expect(await screen.findByRole('link', { name: 'View incident' })).toHaveAttribute('href', '/incidents/12')
  })

  it('does not show the incident link without an open incident', async () => {
    fakeApi(monitorRoutes())
    renderApp('/monitors/7')
    await screen.findByRole('heading', { level: 1, name: 'Payments API' })
    expect(screen.queryByRole('link', { name: 'View incident' })).not.toBeInTheDocument()
  })

  it('loads older checks with the nextBefore cursor', async () => {
    const older = makeCheck({ id: '50', checkedAt: '2026-11-29T09:00:00.000Z', responseTimeMs: 300 })
    fakeApi(
      monitorRoutes({
        'GET /monitors/7/checks?limit=50': jsonResponse(200, { checks: [upCheck], nextBefore: '2026-11-30T09:10:00.000Z' }),
        'GET /monitors/7/checks?limit=50&before=2026-11-30T09%3A10%3A00.000Z': jsonResponse(200, { checks: [older], nextBefore: null }),
      }),
    )
    const { user } = renderApp('/monitors/7')
    await user.click(await screen.findByRole('button', { name: 'Load older checks' }))
    expect(await screen.findByText('300 ms')).toBeInTheDocument()
    expect(screen.getAllByTestId('check-row')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Load older checks' })).not.toBeInTheDocument()
  })

  it('shows "Monitor not found" for a 404 (missing or someone else\'s monitor)', async () => {
    fakeApi({ ...me, 'GET /monitors/7': errorResponse(404, 'NOT_FOUND'), 'GET /monitors/7/checks?limit=50': errorResponse(404, 'NOT_FOUND') })
    renderApp('/monitors/7')
    expect(await screen.findByRole('heading', { level: 1, name: 'Monitor not found' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('offers Retry when the API is unavailable', async () => {
    fakeApi({ ...me, 'GET /monitors/7': new TypeError('Failed to fetch'), 'GET /monitors/7/checks?limit=50': new TypeError('Failed to fetch') })
    renderApp('/monitors/7')
    expect(await screen.findByRole('alert')).toHaveTextContent('The API is unavailable')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})

describe('MonitorDetailPage review fixes (PR #23)', () => {
  it('does not show the previous monitor while the next one loads', async () => {
    fakeApi({
      ...monitorRoutes(),
      'GET /monitors/8': () => new Promise<Response>(() => {}),
      'GET /monitors/8/checks?limit=50': () => new Promise<Response>(() => {}),
    })
    const { user } = renderApp('/monitors/7', ['/monitors/8'])
    await screen.findByRole('heading', { level: 1, name: 'Payments API' })

    await user.click(screen.getByRole('button', { name: 'go /monitors/8' }))

    expect(screen.getByText('Loading monitor…')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'Payments API' })).not.toBeInTheDocument()
  })

  it('drops an older page that arrives after "Run check now" reloaded the history', async () => {
    const older = makeCheck({ id: '50', checkedAt: '2026-11-29T09:00:00.000Z', responseTimeMs: 300 })
    const newCheck = makeCheck({ id: '103', checkedAt: '2026-11-30T09:12:00.000Z', responseTimeMs: 95, durationMs: 99 })
    let releaseOlder: (r: Response) => void = () => {}
    let checksCalls = 0
    fakeApi({
      ...me,
      'GET /monitors/7': jsonResponse(200, { monitor: makeMonitor() }),
      'GET /monitors/7/checks?limit=50': () => {
        checksCalls += 1
        return checksCalls === 1
          ? jsonResponse(200, { checks: [upCheck], nextBefore: '2026-11-30T09:10:00.000Z' })
          : jsonResponse(200, { checks: [newCheck, upCheck], nextBefore: null })
      },
      'GET /monitors/7/checks?limit=50&before=2026-11-30T09%3A10%3A00.000Z': () =>
        new Promise<Response>((resolve) => {
          releaseOlder = resolve
        }),
      'POST /monitors/7/checks': jsonResponse(201, { check: newCheck, monitor: makeMonitor({ latestCheck: newCheck }) }),
    })
    const { user } = renderApp('/monitors/7')

    await user.click(await screen.findByRole('button', { name: 'Load older checks' }))
    await user.click(screen.getByRole('button', { name: 'Run check now' }))
    await screen.findByText('Check finished: up, 95 ms.')
    await screen.findByText('95 ms', { selector: 'td' })

    releaseOlder(jsonResponse(200, { checks: [older], nextBefore: null }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(screen.getAllByTestId('check-row')).toHaveLength(2)
    expect(screen.queryByText('300 ms')).not.toBeInTheDocument()
  })
})

describe('toChartPoints (PULSE-93)', () => {
  it('orders points oldest first and keeps a missing response as null (a gap), never 0', () => {
    const points = toChartPoints([upCheck, timeoutCheck, serverErrorCheck])
    expect(points.map((p) => p.checkedAt)).toEqual([serverErrorCheck.checkedAt, timeoutCheck.checkedAt, upCheck.checkedAt])
    expect(points.map((p) => p.responseTimeMs)).toEqual([40, null, 182])
  })
})
