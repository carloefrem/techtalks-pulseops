import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { errorResponse, fakeApi, jsonResponse, sentBody, testUser } from '../test/fakeApi'
import { makeMonitor } from '../test/fixtures'
import { renderApp } from '../test/renderApp'

/** The page waits for GET /auth/me and its own GET first; the default 1 s is tight when the whole suite runs. */
const PAGE_LOAD = { timeout: 5000 }

const me = { 'GET /auth/me': jsonResponse(200, { user: testUser }) }
const created = makeMonitor({ id: '42', currentStatus: 'unknown', latestCheck: null, lastCheckedAt: null })
/** The detail page the form sends you to after a save (PULSE-93); only its heading matters here. */
const detailRoutes = {
  'GET /monitors/42': jsonResponse(200, { monitor: created }),
  'GET /monitors/42/checks?limit=50': jsonResponse(200, { checks: [], nextBefore: null }),
}

describe('MonitorNewPage (PULSE-91)', { timeout: 15_000 }, () => {
  it('creates a monitor with the trimmed values and opens its page', async () => {
    const fetchMock = fakeApi({ ...me, ...detailRoutes, 'POST /monitors': jsonResponse(201, { monitor: created }) })
    const { user } = renderApp('/monitors/new')

    await user.type(await screen.findByLabelText('Name', undefined, PAGE_LOAD), '  Payments API ')
    await user.type(screen.getByLabelText('URL'), ' https://api.example.com/health ')
    await user.selectOptions(screen.getByLabelText('HTTP method'), 'HEAD')
    await user.clear(screen.getByLabelText('Check every (seconds)'))
    await user.type(screen.getByLabelText('Check every (seconds)'), '60')
    await user.type(screen.getByLabelText('Expected status (optional)'), '204')
    await user.click(screen.getByRole('button', { name: 'Add monitor' }))

    await waitFor(() => expect(screen.getByTestId('current-path')).toHaveTextContent(/^\/monitors\/42$/))
    expect(sentBody(fetchMock, 'POST /monitors')).toEqual({
      name: 'Payments API',
      url: 'https://api.example.com/health',
      httpMethod: 'HEAD',
      intervalSeconds: 60,
      timeoutMs: 10000,
      expectedStatus: 204,
    })
  })

  it('checks the fields before sending anything', async () => {
    const fetchMock = fakeApi(me)
    const { user } = renderApp('/monitors/new')

    await user.type(await screen.findByLabelText('URL', undefined, PAGE_LOAD), 'ftp://files.example.com')
    await user.clear(screen.getByLabelText('Check every (seconds)'))
    await user.type(screen.getByLabelText('Check every (seconds)'), '30')
    await user.clear(screen.getByLabelText('Timeout (ms)'))
    await user.type(screen.getByLabelText('Timeout (ms)'), 'ten')
    await user.type(screen.getByLabelText('Expected status (optional)'), '700')
    await user.click(screen.getByRole('button', { name: 'Add monitor' }))

    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription('Enter a name.')
    expect(screen.getByLabelText('URL')).toHaveAccessibleDescription('Only http:// and https:// URLs can be monitored.')
    expect(screen.getByLabelText('Check every (seconds)')).toHaveAccessibleDescription('Enter a number from 60 to 86400.')
    expect(screen.getByLabelText('Timeout (ms)')).toHaveAccessibleDescription('Enter a whole number.')
    expect(screen.getByLabelText('Expected status (optional)')).toHaveAccessibleDescription('Enter a number from 100 to 599.')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })

  it('rejects a URL with a username and password', async () => {
    fakeApi(me)
    const { user } = renderApp('/monitors/new')
    await user.type(await screen.findByLabelText('Name', undefined, PAGE_LOAD), 'x')
    await user.type(screen.getByLabelText('URL'), 'https://user:pw@api.example.com/')
    await user.click(screen.getByRole('button', { name: 'Add monitor' }))
    expect(screen.getByLabelText('URL')).toHaveAccessibleDescription('Remove the username and password from the URL.')
  })

  it.each([
    ['UNSAFE_URL', 400, 'URL', 'This URL is not allowed: it points to a private, local or internal address.'],
    ['DUPLICATE_MONITOR_URL', 409, 'URL', 'You already monitor this URL.'],
    ['DUPLICATE_MONITOR_NAME', 409, 'Name', 'You already have a monitor with this name.'],
  ])('shows %s from the API on the %s field', async (code, status, label, message) => {
    fakeApi({ ...me, 'POST /monitors': errorResponse(status as number, code as string, 'backend text') })
    const { user } = renderApp('/monitors/new')
    await user.type(await screen.findByLabelText('Name', undefined, PAGE_LOAD), 'Payments API')
    await user.type(screen.getByLabelText('URL'), 'https://api.example.com/health')
    await user.click(screen.getByRole('button', { name: 'Add monitor' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByLabelText(label as string)).toHaveAccessibleDescription(message as string)
    expect(screen.getByLabelText(label as string)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText('backend text')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add monitor' })).toBeEnabled()
  })

  it('puts VALIDATION_ERROR details on their fields', async () => {
    fakeApi({
      ...me,
      'POST /monitors': errorResponse(400, 'VALIDATION_ERROR', 'timeoutMs: must be at most 30000', [
        { field: 'timeoutMs', message: 'must be at most 30000' },
      ]),
    })
    const { user } = renderApp('/monitors/new')
    await user.type(await screen.findByLabelText('Name', undefined, PAGE_LOAD), 'Payments API')
    await user.type(screen.getByLabelText('URL'), 'https://api.example.com/health')
    await user.click(screen.getByRole('button', { name: 'Add monitor' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Check the highlighted fields.')
    expect(screen.getByLabelText('Timeout (ms)')).toHaveAccessibleDescription('This value must be at most 30000.')
  })

  it('says the API is unavailable when it cannot be reached', async () => {
    fakeApi({ ...me, 'POST /monitors': new TypeError('Failed to fetch') })
    const { user } = renderApp('/monitors/new')
    await user.type(await screen.findByLabelText('Name', undefined, PAGE_LOAD), 'Payments API')
    await user.type(screen.getByLabelText('URL'), 'https://api.example.com/health')
    await user.click(screen.getByRole('button', { name: 'Add monitor' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The API is unavailable')
  })
})

describe('MonitorEditPage (PULSE-91)', { timeout: 15_000 }, () => {
  const existing = makeMonitor({ id: '42', name: 'Payments API', url: 'https://api.example.com/health', expectedStatus: null })

  it('loads the monitor and sends only the fields that changed', async () => {
    const fetchMock = fakeApi({
      ...me,
      ...detailRoutes,
      'GET /monitors/42': jsonResponse(200, { monitor: existing }),
      'PATCH /monitors/42': jsonResponse(200, { monitor: { ...existing, name: 'Payments v2', isActive: false } }),
    })
    const { user } = renderApp('/monitors/42/edit')

    const name = await screen.findByLabelText('Name', undefined, PAGE_LOAD)
    expect(name).toHaveValue('Payments API')
    expect(screen.getByLabelText('URL')).toHaveValue('https://api.example.com/health')
    await user.clear(name)
    await user.type(name, 'Payments v2')
    await user.click(screen.getByLabelText(/Active/))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(screen.getByTestId('current-path')).toHaveTextContent(/^\/monitors\/42$/))
    // The URL didn't change, so it isn't sent (no new URL check, status kept).
    expect(sentBody(fetchMock, 'PATCH /monitors/42')).toEqual({ name: 'Payments v2', isActive: false })
  })

  it('goes back without a request when nothing changed', async () => {
    const fetchMock = fakeApi({ ...me, ...detailRoutes, 'GET /monitors/42': jsonResponse(200, { monitor: existing }) })
    const { user } = renderApp('/monitors/42/edit')
    await user.click(await screen.findByRole('button', { name: 'Save changes' }, PAGE_LOAD))
    await waitFor(() => expect(screen.getByTestId('current-path')).toHaveTextContent(/^\/monitors\/42$/))
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
  })

  it('shows DUPLICATE_MONITOR_URL when the new URL is already monitored', async () => {
    fakeApi({
      ...me,
      'GET /monitors/42': jsonResponse(200, { monitor: existing }),
      'PATCH /monitors/42': errorResponse(409, 'DUPLICATE_MONITOR_URL', 'You already monitor this URL'),
    })
    const { user } = renderApp('/monitors/42/edit')
    const url = await screen.findByLabelText('URL', undefined, PAGE_LOAD)
    await user.clear(url)
    await user.type(url, 'https://other.example.com/')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('You already monitor this URL.')
    expect(url).toHaveAccessibleDescription('You already monitor this URL.')
  })

  it('says so when the monitor does not exist or is not yours', async () => {
    fakeApi({ ...me, 'GET /monitors/42': errorResponse(404, 'NOT_FOUND', 'Monitor not found') })
    renderApp('/monitors/42/edit')
    expect(await screen.findByRole('alert')).toHaveTextContent('This monitor does not exist, or it is not yours.')
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
  })
})
