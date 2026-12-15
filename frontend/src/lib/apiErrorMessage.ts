import { ApiError } from '../api/client'

/**
 * A short, user-facing message for an error from the API. Pages switch on `code`,
 * never on the backend's English message (docs/frontend/README.md section 6).
 */
export function apiErrorMessage(error: unknown, notFound = 'Not found.'): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.'
  switch (error.code) {
    case 'NETWORK_ERROR':
      return 'The API is unavailable. Check that the backend is running and try again.'
    case 'TIMEOUT':
      return 'The API took too long to answer. Please try again.'
    case 'NOT_FOUND':
      return notFound
    case 'RATE_LIMITED':
      return rateLimitedMessage(error.retryAfterSeconds)
    case 'VALIDATION_ERROR':
      return error.details[0]?.message ? `Invalid input: ${error.details[0].message}.` : 'The request was invalid.'
    default:
      return 'Something went wrong. Please try again.'
  }
}

function rateLimitedMessage(retryAfterSeconds?: number): string {
  if (retryAfterSeconds === undefined || retryAfterSeconds <= 0) return 'Too many requests. Please wait a moment and try again.'
  if (retryAfterSeconds < 60) {
    return `Too many requests. Try again in ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'}.`
  }
  const minutes = Math.ceil(retryAfterSeconds / 60)
  return `Too many requests. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`
}
