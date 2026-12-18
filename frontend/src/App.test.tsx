import { act, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { START_PAGE_GRACE_MS } from './pages/HomePage'
import { fakeApi, jsonResponse, testUser, unauthenticated } from './test/fakeApi'
import { renderApp } from './test/renderApp'

describe('App routes', () => {
  it('shows the start page with sign-in and register links at / when signed out (PULSE-129)', async () => {
    fakeApi({ 'GET /health': jsonResponse(200, { status: 'ok' }), 'GET /auth/me': unauthenticated() })
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'PulseOps' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register')
    expect(screen.queryByText(/arrive in Sprint/)).not.toBeInTheDocument()
    expect(await screen.findByText('API: online')).toBeInTheDocument()
  })

  it('sends a signed-in user from / to the dashboard (PULSE-129)', async () => {
    fakeApi({ 'GET /auth/me': jsonResponse(200, { user: testUser }), 'GET /monitors': jsonResponse(200, { monitors: [] }) })
    renderApp('/')
    // No flash of the start page while /auth/me is loading (PULSE-130).
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.getByTestId('current-path')).toHaveTextContent('/dashboard')
  })

  it('shows the start page anyway when the session check is slow (PULSE-130)', async () => {
    vi.useFakeTimers()
    try {
      // /auth/me and /health never answer, like a free-plan API that is still waking up.
      vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => new Promise<Response>(() => {})))
      renderApp('/')
      expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument()

      await act(() => vi.advanceTimersByTimeAsync(START_PAGE_GRACE_MS))

      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
      expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the sign-in links on / when the API cannot be reached (PULSE-129)', async () => {
    fakeApi({ 'GET /health': () => new TypeError('Failed to fetch'), 'GET /auth/me': () => new TypeError('Failed to fetch') })
    renderApp('/')
    expect(await screen.findByText(/API: unavailable/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login')
    expect(screen.getByTestId('current-path')).toHaveTextContent(/^\/$/)
  })

  it('renders the not-found page for unknown paths', () => {
    fakeApi({ 'GET /auth/me': unauthenticated() })
    renderApp('/nope')
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})
