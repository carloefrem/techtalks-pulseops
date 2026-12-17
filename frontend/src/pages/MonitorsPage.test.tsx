import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { errorResponse, fakeApi, jsonResponse, testUser } from '../test/fakeApi'
import { makeMonitor } from '../test/fixtures'
import { renderApp } from '../test/renderApp'

const me = { 'GET /auth/me': jsonResponse(200, { user: testUser }) }
const payments = makeMonitor({ id: '7', name: 'Payments API', url: 'https://api.example.com/health', currentStatus: 'up' })
const fresh = makeMonitor({
  id: '8',
  name: 'Search API',
  url: 'https://search.example.com/ping?x=<b>1</b>',
  currentStatus: 'unknown',
  lastCheckedAt: null,
  latestCheck: null,
})

describe('MonitorsPage (PULSE-91)', () => {
  it('lists monitors with status, a link to each detail page, and the URL as plain text', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [payments, fresh] }) })
    renderApp('/monitors')

    const rows = await screen.findAllByTestId('monitor-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByRole('link', { name: 'Payments API' })).toHaveAttribute('href', '/monitors/7')
    expect(within(rows[0]).getByText('Up')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Not yet checked')).toBeInTheDocument()

    // The monitored URL is text, never a link (only the name, Edit and the page links are).
    expect(within(rows[1]).getByText(/search\.example\.com\/ping\?x=<b>1<\/b>/)).toBeInTheDocument()
    const hrefs = within(rows[1])
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
    expect(hrefs).toEqual(['/monitors/8', '/monitors/8/edit'])
  })

  it('shows an empty state with a link to add the first monitor', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [] }) })
    renderApp('/monitors')
    expect(await screen.findByText('You have no monitors yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add your first monitor' })).toHaveAttribute('href', '/monitors/new')
  })

  it('marks paused monitors', async () => {
    fakeApi({ ...me, 'GET /monitors': jsonResponse(200, { monitors: [makeMonitor({ isActive: false })] }) })
    renderApp('/monitors')
    expect(await screen.findByText('Paused')).toBeInTheDocument()
  })

  it('deletes a monitor only after confirmation', async () => {
    const fetchMock = fakeApi({
      ...me,
      'GET /monitors': jsonResponse(200, { monitors: [payments, fresh] }),
      'DELETE /monitors/7': new Response(null, { status: 204 }),
    })
    const { user } = renderApp('/monitors')

    await user.click(await screen.findByRole('button', { name: 'Delete Payments API' }))
    const confirm = screen.getByRole('group', { name: 'Confirm delete Payments API' })
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)

    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('group', { name: 'Confirm delete Payments API' })).not.toBeInTheDocument()
    expect(screen.getAllByTestId('monitor-row')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: 'Delete Payments API' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findAllByTestId('monitor-row')).toHaveLength(1)
    expect(screen.queryByRole('link', { name: 'Payments API' })).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url))).toEqual([
      '/api/monitors/7',
    ])
  })

  it('does not delete when Enter is pressed twice on Delete (the confirm needs its own action)', async () => {
    const fetchMock = fakeApi({
      ...me,
      'GET /monitors': jsonResponse(200, { monitors: [payments] }),
      'DELETE /monitors/7': new Response(null, { status: 204 }),
    })
    const { user } = renderApp('/monitors')

    const deleteButton = await screen.findByRole('button', { name: 'Delete Payments API' })
    deleteButton.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('group', { name: 'Confirm delete Payments API' })).toBeInTheDocument()
    // "Yes, delete" must not inherit the focus that the Delete button had.
    expect(screen.getByRole('button', { name: 'Yes, delete' })).not.toHaveFocus()

    await user.keyboard('{Enter}')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    expect(screen.getByRole('link', { name: 'Payments API' })).toBeInTheDocument()
  })

  it('keeps the monitor and shows an error when the delete fails', async () => {
    fakeApi({
      ...me,
      'GET /monitors': jsonResponse(200, { monitors: [payments] }),
      'DELETE /monitors/7': errorResponse(500, 'INTERNAL_ERROR', 'boom'),
    })
    const { user } = renderApp('/monitors')
    await user.click(await screen.findByRole('button', { name: 'Delete Payments API' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete Payments API.')
    expect(screen.getByRole('link', { name: 'Payments API' })).toBeInTheDocument()
  })

  it('drops a monitor that was already deleted elsewhere (404)', async () => {
    fakeApi({
      ...me,
      'GET /monitors': jsonResponse(200, { monitors: [payments] }),
      'DELETE /monitors/7': errorResponse(404, 'NOT_FOUND', 'Monitor not found'),
    })
    const { user } = renderApp('/monitors')
    await user.click(await screen.findByRole('button', { name: 'Delete Payments API' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(await screen.findByText('You have no monitors yet.')).toBeInTheDocument()
  })

  it('offers Retry when the API is unavailable, and loads after it', async () => {
    let calls = 0
    fakeApi({
      ...me,
      'GET /monitors': () => (++calls === 1 ? new TypeError('Failed to fetch') : jsonResponse(200, { monitors: [payments] })),
    })
    const { user } = renderApp('/monitors')
    expect(await screen.findByRole('alert')).toHaveTextContent('The API is unavailable')

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('link', { name: 'Payments API' })).toBeInTheDocument()
  })
})
