import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { fakeApi, jsonResponse, testUser } from '../test/fakeApi'
import { makeIncidentSummary } from '../test/fixtures'
import { renderApp } from '../test/renderApp'

const me = { 'GET /auth/me': jsonResponse(200, { user: testUser }) }
const openIncident = makeIncidentSummary({ id: '12', monitorName: 'Payments API', severity: 'critical' })
const resolvedIncident = makeIncidentSummary({
  id: '9',
  monitorName: 'Marketing site',
  status: 'resolved',
  severity: 'major',
  monitorCurrentStatus: 'up',
  resolvedAt: '2026-11-29T10:00:00.000Z',
})

describe('IncidentsPage (PULSE-95)', () => {
  it('lists open incidents by default with monitor name, severity, status and a link to the detail page', async () => {
    fakeApi({ ...me, 'GET /incidents?status=open&limit=50': jsonResponse(200, { incidents: [openIncident], nextBefore: null }) })
    renderApp('/incidents')

    const row = (await screen.findAllByTestId('incident-row'))[0]
    expect(within(row).getByRole('link', { name: 'Payments API' })).toHaveAttribute('href', '/incidents/12')
    expect(within(row).getByText('Critical')).toBeInTheDocument()
    expect(within(row).getByText('Open')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('switches between open, resolved and all, and keeps the filter in the URL', async () => {
    const fetchMock = fakeApi({
      ...me,
      'GET /incidents?status=open&limit=50': jsonResponse(200, { incidents: [openIncident], nextBefore: null }),
      'GET /incidents?status=resolved&limit=50': jsonResponse(200, { incidents: [resolvedIncident], nextBefore: null }),
      'GET /incidents?limit=50': jsonResponse(200, { incidents: [openIncident, resolvedIncident], nextBefore: null }),
    })
    const { user } = renderApp('/incidents')
    await screen.findByRole('link', { name: 'Payments API' })

    await user.click(screen.getByRole('button', { name: 'Resolved' }))
    expect(await screen.findByRole('link', { name: 'Marketing site' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Payments API' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resolved' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'All' }))
    expect(await screen.findAllByTestId('incident-row')).toHaveLength(2)
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain('/api/incidents?limit=50')
  })

  it('opens the resolved filter from ?status=resolved', async () => {
    fakeApi({ ...me, 'GET /incidents?status=resolved&limit=50': jsonResponse(200, { incidents: [resolvedIncident], nextBefore: null }) })
    renderApp('/incidents?status=resolved')
    expect(await screen.findByRole('link', { name: 'Marketing site' })).toBeInTheDocument()
  })

  it('says so when there are no open incidents', async () => {
    fakeApi({ ...me, 'GET /incidents?status=open&limit=50': jsonResponse(200, { incidents: [], nextBefore: null }) })
    renderApp('/incidents')
    expect(await screen.findByText('No open incidents. Everything is up.')).toBeInTheDocument()
  })

  it('loads older incidents with the nextBefore cursor', async () => {
    fakeApi({
      ...me,
      'GET /incidents?status=open&limit=50': jsonResponse(200, { incidents: [openIncident], nextBefore: '2026-11-30T08:40:00.000Z' }),
      'GET /incidents?status=open&limit=50&before=2026-11-30T08%3A40%3A00.000Z': jsonResponse(200, {
        incidents: [makeIncidentSummary({ id: '3', monitorName: 'Old API' })],
        nextBefore: null,
      }),
    })
    const { user } = renderApp('/incidents')
    await user.click(await screen.findByRole('button', { name: 'Load older incidents' }))
    expect(await screen.findByRole('link', { name: 'Old API' })).toBeInTheDocument()
    expect(screen.getAllByTestId('incident-row')).toHaveLength(2)
  })

  it('offers Retry when the API is unavailable', async () => {
    fakeApi({ ...me, 'GET /incidents?status=open&limit=50': new TypeError('Failed to fetch') })
    renderApp('/incidents')
    expect(await screen.findByRole('alert')).toHaveTextContent('The API is unavailable')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
