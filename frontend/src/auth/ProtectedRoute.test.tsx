import { act, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fakeApi, jsonResponse, testUser, unauthenticated } from '../test/fakeApi'
import { renderApp } from '../test/renderApp'
import { API_UNAVAILABLE_MESSAGE } from './authErrors'

describe('ProtectedRoute (PULSE-110)', () => {
  it('shows the protected page when GET /api/auth/me returns the user', async () => {
    const fetchMock = fakeApi({ 'GET /auth/me': jsonResponse(200, { user: testUser }) })
    renderApp('/dashboard')

    expect(screen.getByText('Checking your session…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/me')
  })

  it('redirects to /login on 401, then back to the page after signing in', async () => {
    fakeApi({
      'GET /auth/me': unauthenticated(),
      'POST /auth/login': jsonResponse(200, { user: testUser }),
    })
    const { user } = renderApp('/dashboard')

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByTestId('current-path')).toHaveTextContent('/login')

    await user.type(screen.getByLabelText('Email'), 'dev@example.com')
    await user.type(screen.getByLabelText('Password'), 'correct-horse')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.getByTestId('current-path')).toHaveTextContent('/dashboard')
  })

  it('shows "API unavailable" with Retry instead of redirecting when /me cannot be reached', async () => {
    let meAvailable = false
    fakeApi({
      'GET /auth/me': () => (meAvailable ? jsonResponse(200, { user: testUser }) : new TypeError('Failed to fetch')),
    })
    const { user } = renderApp('/dashboard')

    expect(await screen.findByRole('alert')).toHaveTextContent('The PulseOps API is unavailable right now.')
    expect(screen.getByTestId('current-path')).toHaveTextContent('/dashboard')

    meAvailable = true
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
  })

  // The only test of the 15 s default timeout in api/client.ts: the timeout test in client.test.ts
  // passes its own timeoutMs. Without the default, a /me request that never answers would leave every
  // protected page on "Checking your session…" forever, and every other test would still pass.
  it('shows Retry after the default 15 s timeout when GET /api/auth/me never answers', async () => {
    vi.useFakeTimers()
    try {
      // Never answers; it only rejects when apiRequest aborts it (fakeApi routes can't see the signal).
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(
          (_url, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
            }),
        ),
      )
      renderApp('/dashboard')
      expect(screen.getByText('Checking your session…')).toBeInTheDocument()

      await act(() => vi.advanceTimersByTimeAsync(15_000))

      expect(screen.queryByText('Checking your session…')).not.toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(API_UNAVAILABLE_MESSAGE)
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps / public: no redirect for signed-out users', async () => {
    fakeApi({ 'GET /auth/me': unauthenticated(), 'GET /health': jsonResponse(200, { status: 'ok' }) })
    renderApp('/')
    expect(await screen.findByText('API: online')).toBeInTheDocument()
    expect(screen.getByTestId('current-path')).toHaveTextContent('/')
  })
})
