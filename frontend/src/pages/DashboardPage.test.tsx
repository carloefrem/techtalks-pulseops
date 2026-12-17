import { act, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { errorResponse, fakeApi, jsonResponse, testUser } from '../test/fakeApi'
import { makeCheck, makeMonitor } from '../test/fixtures'
import { renderApp } from '../test/renderApp'
import { DASHBOARD_POLL_MS } from './DashboardPage'

const me = { 'GET /auth/me': jsonResponse(200, { user: testUser }) }

const upMonitor = makeMonitor({ id: '1', name: 'Payments API', currentStatus: 'up', latestCheck: makeCheck({ responseTimeMs: 182 }) })
const downMonitor = makeMonitor({
  id: '2',
  name: 'Search API',
  currentStatus: 'down',
  latestCheck: makeCheck({ isUp: false, httpStatus: null, responseTimeMs: null, durationMs: 10_000 }),
  openIncidentId: '12',
})
const newMonitor = makeMonitor({ id: '3', name: 'Status page', currentStatus: 'unknown', lastCheckedAt: null, latestCheck: null })

function card(name: string) {
  return screen.getAllByTestId('monitor-card').find((el) => within(el).queryByRole('link', { name })) as HTMLElement
}

function summary(label: string) {
  return within(screen.getByLabelText('Summary')).getByText(label).nextElementSibling?.textContent
}

describe('DashboardPage (PULSE-96)', () => {
  it('shows one card per monitor with status, latest response time, last check and the open incident', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [upMonitor, downMonitor, newMonitor] }) })
    renderApp('/dashboard')
    await screen.findAllByTestId('monitor-card')

    const up = card('Payments API')
    expect(within(up).getByText('Up')).toBeInTheDocument()
    expect(within(up).getByText('182 ms')).toBeInTheDocument()
    expect(within(up).queryByRole('link', { name: 'Open incident' })).not.toBeInTheDocument()

    const down = card('Search API')
    expect(within(down).getByText('Down')).toBeInTheDocument()
    // A check without a response is never shown as 0 ms.
    expect(within(down).getByText('no response after 10000 ms')).toBeInTheDocument()
    expect(within(down).getByRole('link', { name: 'Open incident' })).toHaveAttribute('href', '/incidents/12')

    const fresh = card('Status page')
    expect(within(fresh).getByText('Not yet checked')).toBeInTheDocument()
    expect(within(fresh).getByText('–')).toBeInTheDocument()
    expect(within(fresh).getByText('Not yet')).toBeInTheDocument()
    expect(within(fresh).getByRole('link', { name: 'Status page' })).toHaveAttribute('href', '/monitors/3')
  })

  it('counts monitors, up, down and open incidents in the summary row', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [upMonitor, downMonitor, newMonitor] }) })
    renderApp('/dashboard')
    await screen.findAllByTestId('monitor-card')
    expect(summary('Monitors')).toBe('3')
    expect(summary('Up')).toBe('1')
    expect(summary('Down')).toBe('1')
    expect(summary('Open incidents')).toBe('1')
  })

  it('leaves paused monitors out of Up and Down, and says how many are paused', async () => {
    const pausedUp = makeMonitor({ id: '4', name: 'Old API', currentStatus: 'up', isActive: false })
    const pausedDown = makeMonitor({ id: '5', name: 'Legacy API', currentStatus: 'down', isActive: false })
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [upMonitor, downMonitor, pausedUp, pausedDown] }) })
    renderApp('/dashboard')
    await screen.findAllByTestId('monitor-card')
    expect(summary('Monitors')).toBe('4')
    expect(summary('Up')).toBe('1')
    expect(summary('Down')).toBe('1')
    expect(within(screen.getByLabelText('Summary')).getByText('2 paused')).toBeInTheDocument()
  })

  it('shows no paused note when every monitor is active', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [upMonitor, downMonitor] }) })
    renderApp('/dashboard')
    await screen.findAllByTestId('monitor-card')
    expect(within(screen.getByLabelText('Summary')).queryByText(/paused/)).not.toBeInTheDocument()
  })

  it('marks paused monitors', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [makeMonitor({ isActive: false })] }) })
    renderApp('/dashboard')
    expect(await screen.findByText('Paused')).toBeInTheDocument()
  })

  it('shows an empty state with a link to add a monitor', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [] }) })
    renderApp('/dashboard')
    expect(await screen.findByText('You have no monitors yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add a monitor' })).toHaveAttribute('href', '/monitors/new')
    expect(screen.queryByLabelText('Summary')).not.toBeInTheDocument()
  })

  it('offers Retry when the first load fails', async () => {
    let calls = 0
    fakeApi({
      ...me,
      'GET /monitors': () => (++calls === 1 ? new TypeError('Failed to fetch') : jsonResponse(200, { monitors: [upMonitor] })),
    })
    const { user } = renderApp('/dashboard')
    expect(await screen.findByRole('alert')).toHaveTextContent('The API is unavailable')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('link', { name: 'Payments API' })).toBeInTheDocument()
  })
})

describe('DashboardPage polling (PULSE-96)', () => {
  let visibility: DocumentVisibilityState = 'visible'

  beforeEach(() => {
    visibility = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** Lets pending fetches resolve and moves the clock, inside act so React applies the updates. */
  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  }

  function setVisibility(next: DocumentVisibilityState) {
    visibility = next
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  const monitorCalls = (fetchMock: ReturnType<typeof fakeApi>) =>
    fetchMock.mock.calls.filter(([url]) => String(url) === '/api/monitors').length

  it('refreshes every 30 s and shows the new status', async () => {
    let calls = 0
    const fetchMock = fakeApi({
      ...me,
      'GET /monitors': () =>
        jsonResponse(200, { monitors: [++calls === 1 ? upMonitor : { ...upMonitor, currentStatus: 'down', openIncidentId: '5' }] }),
    })
    renderApp('/dashboard')
    await advance(0)
    expect(within(card('Payments API')).getByText('Up')).toBeInTheDocument()

    await advance(DASHBOARD_POLL_MS - 1)
    expect(monitorCalls(fetchMock)).toBe(1)

    await advance(1)
    expect(monitorCalls(fetchMock)).toBe(2)
    expect(within(card('Payments API')).getByText('Down')).toBeInTheDocument()
    expect(within(card('Payments API')).getByRole('link', { name: 'Open incident' })).toHaveAttribute('href', '/incidents/5')
  })

  it('stops while the tab is hidden and refreshes as soon as it is visible again', async () => {
    const fetchMock = fakeApi({ ...me, 'GET /monitors': () => jsonResponse(200, { monitors: [upMonitor] }) })
    renderApp('/dashboard')
    await advance(0)
    expect(monitorCalls(fetchMock)).toBe(1)

    setVisibility('hidden')
    await advance(DASHBOARD_POLL_MS * 5)
    expect(monitorCalls(fetchMock)).toBe(1)

    setVisibility('visible')
    await advance(0)
    expect(monitorCalls(fetchMock)).toBe(2)

    await advance(DASHBOARD_POLL_MS)
    expect(monitorCalls(fetchMock)).toBe(3)
  })

  it('does not schedule another refresh when one finishes while the tab is hidden', async () => {
    let release: (() => void) | undefined
    const fetchMock = fakeApi({
      ...me,
      'GET /monitors': () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse(200, { monitors: [upMonitor] }))
        }),
    })
    renderApp('/dashboard')
    await advance(0)
    expect(monitorCalls(fetchMock)).toBe(1)

    setVisibility('hidden')
    await act(async () => release?.())
    await advance(DASHBOARD_POLL_MS * 3)
    expect(monitorCalls(fetchMock)).toBe(1)
    expect(screen.getByRole('link', { name: 'Payments API' })).toBeInTheDocument()
  })

  it('keeps the last data on screen when a refresh fails, and recovers on the next one', async () => {
    let calls = 0
    fakeApi({
      ...me,
      'GET /monitors': () =>
        ++calls === 2 ? errorResponse(500, 'INTERNAL_ERROR', 'boom') : jsonResponse(200, { monitors: [upMonitor] }),
    })
    renderApp('/dashboard')
    await advance(0)

    await advance(DASHBOARD_POLL_MS)
    const alert = screen.getByRole('alert')
    // Heading, reason and "showing older data" are separate lines, not one run-on sentence.
    const lines = Array.from(alert.querySelectorAll('p'), (line) => line.textContent)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe("Couldn't refresh the dashboard.")
    expect(lines[1]).toBe('Something went wrong. Please try again.')
    expect(lines[2]).toMatch(/^Showing the data from .+\.$/)
    expect(screen.getByRole('link', { name: 'Payments API' })).toBeInTheDocument()

    await advance(DASHBOARD_POLL_MS)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('stops polling when you leave the page', async () => {
    const fetchMock = fakeApi({ ...me, 'GET /monitors': () => jsonResponse(200, { monitors: [upMonitor] }) })
    const { unmount } = renderApp('/dashboard')
    await advance(0)
    unmount()
    await advance(DASHBOARD_POLL_MS * 3)
    expect(monitorCalls(fetchMock)).toBe(1)
  })
})
