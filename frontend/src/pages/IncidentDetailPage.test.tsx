import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { errorResponse, fakeApi, jsonResponse, sentBody, testUser } from '../test/fakeApi'
import { makeIncident } from '../test/fixtures'
import { renderApp } from '../test/renderApp'
import { MONITOR_STILL_DOWN_MESSAGE } from './IncidentDetailPage'

const me = { 'GET /auth/me': jsonResponse(200, { user: testUser }) }

const firstNote = { id: '1', body: 'Paged the on-call engineer.', createdAt: '2026-11-30T08:45:00.000Z' }
const secondNote = { id: '2', body: 'Upstream DB restarted at 09:04.', createdAt: '2026-11-30T09:05:00.000Z' }

describe('IncidentDetailPage (PULSE-95)', () => {
  it('shows the incident and its notes oldest first', async () => {
    // Sent newest first on purpose: the page must still show the oldest note first.
    fakeApi({ ...me, 'GET /incidents/12': jsonResponse(200, { incident: makeIncident({ notes: [secondNote, firstNote] }) }) })
    renderApp('/incidents/12')

    expect(await screen.findByRole('heading', { level: 1, name: 'Incident: Payments API' })).toBeInTheDocument()
    expect(screen.getByText('HTTP 503')).toBeInTheDocument()
    expect(screen.getByText('Critical')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View monitor' })).toHaveAttribute('href', '/monitors/7')
    const notes = screen.getAllByTestId('incident-note')
    expect(notes.map((n) => within(n).getAllByText(/./)[1].textContent)).toEqual([firstNote.body, secondNote.body])
  })

  it('renders notes as plain text, never as HTML', async () => {
    const evil = { id: '3', body: '<img src=x onerror="alert(1)"><b>bold</b>', createdAt: '2026-11-30T09:00:00.000Z' }
    fakeApi({ ...me, 'GET /incidents/12': jsonResponse(200, { incident: makeIncident({ notes: [evil] }) }) })
    const { container } = renderApp('/incidents/12')

    expect(await screen.findByText(evil.body)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })

  it('adds a trimmed note and shows it at the end of the list', async () => {
    const saved = { id: '4', body: 'Rolled back the deploy.', createdAt: '2026-11-30T09:20:00.000Z' }
    const fetchMock = fakeApi({
      ...me,
      'GET /incidents/12': jsonResponse(200, { incident: makeIncident({ notes: [firstNote] }) }),
      'POST /incidents/12/notes': jsonResponse(201, { note: saved }),
    })
    const { user } = renderApp('/incidents/12')

    await user.type(await screen.findByLabelText('Add note'), '   Rolled back the deploy.  ')
    await user.click(screen.getByRole('button', { name: 'Add note' }))

    expect(await screen.findByText(saved.body)).toBeInTheDocument()
    expect(sentBody(fetchMock, 'POST /incidents/12/notes')).toEqual({ body: 'Rolled back the deploy.' })
    expect(screen.getAllByTestId('incident-note')).toHaveLength(2)
    expect(screen.getByLabelText('Add note')).toHaveValue('')
  })

  it('does not send an empty note', async () => {
    const fetchMock = fakeApi({ ...me, 'GET /incidents/12': jsonResponse(200, { incident: makeIncident() }) })
    const { user } = renderApp('/incidents/12')

    await user.type(await screen.findByLabelText('Add note'), '    ')
    await user.click(screen.getByRole('button', { name: 'Add note' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Write a note first.')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })

  it('keeps the text and shows an error when saving the note fails', async () => {
    fakeApi({
      ...me,
      'GET /incidents/12': jsonResponse(200, { incident: makeIncident() }),
      'POST /incidents/12/notes': new TypeError('Failed to fetch'),
    })
    const { user } = renderApp('/incidents/12')
    await user.type(await screen.findByLabelText('Add note'), 'Investigating')
    await user.click(screen.getByRole('button', { name: 'Add note' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The API is unavailable')
    expect(screen.getByLabelText('Add note')).toHaveValue('Investigating')
  })

  it('disables Resolve and explains why while the monitor is still down', async () => {
    fakeApi({ ...me, 'GET /incidents/12': jsonResponse(200, { incident: makeIncident({ monitorCurrentStatus: 'down' }) }) })
    renderApp('/incidents/12')

    const button = await screen.findByRole('button', { name: 'Resolve' })
    expect(button).toBeDisabled()
    expect(screen.getByText(MONITOR_STILL_DOWN_MESSAGE)).toBeInTheDocument()
  })

  it('disables Resolve while the monitor has not been checked again', async () => {
    fakeApi({ ...me, 'GET /incidents/12': jsonResponse(200, { incident: makeIncident({ monitorCurrentStatus: 'unknown' }) }) })
    renderApp('/incidents/12')
    expect(await screen.findByRole('button', { name: 'Resolve' })).toBeDisabled()
  })

  it('resolves the incident when the monitor is up', async () => {
    const resolved = makeIncident({ monitorCurrentStatus: 'up', status: 'resolved', resolvedAt: '2026-11-30T09:30:00.000Z' })
    fakeApi({
      ...me,
      'GET /incidents/12': jsonResponse(200, { incident: makeIncident({ monitorCurrentStatus: 'up' }) }),
      'POST /incidents/12/resolve': jsonResponse(200, { incident: resolved }),
    })
    const { user } = renderApp('/incidents/12')

    const button = await screen.findByRole('button', { name: 'Resolve' })
    expect(button).toBeEnabled()
    expect(screen.queryByText(MONITOR_STILL_DOWN_MESSAGE)).not.toBeInTheDocument()
    await user.click(button)

    // The status badge now says "Resolved" (next to the "Resolved" date label) and the button is gone.
    expect(await screen.findAllByText('Resolved')).toHaveLength(2)
    expect(screen.queryByText('Not yet')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument()
  })

  it('shows the MONITOR_STILL_DOWN message when the API refuses to resolve', async () => {
    let calls = 0
    fakeApi({
      ...me,
      'GET /incidents/12': () => {
        calls += 1
        return jsonResponse(200, { incident: makeIncident({ monitorCurrentStatus: calls === 1 ? 'up' : 'down' }) })
      },
      'POST /incidents/12/resolve': errorResponse(409, 'MONITOR_STILL_DOWN', 'still failing'),
    })
    const { user } = renderApp('/incidents/12')
    await user.click(await screen.findByRole('button', { name: 'Resolve' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(MONITOR_STILL_DOWN_MESSAGE)
    // The page reloads the incident, so the button reflects that the monitor is down again.
    expect(await screen.findByRole('button', { name: 'Resolve' })).toBeDisabled()
  })

  it('shows "Incident not found" for a 404', async () => {
    fakeApi({ ...me, 'GET /incidents/12': errorResponse(404, 'NOT_FOUND') })
    renderApp('/incidents/12')
    expect(await screen.findByRole('heading', { level: 1, name: 'Incident not found' })).toBeInTheDocument()
  })

  it('clears the previous incident and the note draft when moving to another incident', async () => {
    fakeApi({
      ...me,
      'GET /incidents/12': jsonResponse(200, { incident: makeIncident() }),
      'GET /incidents/13': jsonResponse(200, { incident: makeIncident({ id: '13', monitorName: 'Marketing site', severity: 'major' }) }),
    })
    const { user } = renderApp('/incidents/12', ['/incidents/13'])
    await user.type(await screen.findByLabelText('Add note'), 'draft for 12')

    await user.click(screen.getByRole('button', { name: 'go /incidents/13' }))

    expect(screen.queryByRole('heading', { level: 1, name: 'Incident: Payments API' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 1, name: 'Incident: Marketing site' })).toBeInTheDocument()
    expect(screen.getByText('Major')).toBeInTheDocument()
    expect(screen.getByLabelText('Add note')).toHaveValue('')
  })
})
