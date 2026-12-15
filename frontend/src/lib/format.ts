import type { CheckResult } from '../api/types'

/** "30 Nov 2026, 09:04:12" in the viewer's time zone. Returns the raw value if it isn't a date. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

/** Short time for chart axes ("09:04"). */
export function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/**
 * How long a check took, never "0 ms" for a check without a response
 * (docs/frontend/README.md section 6): "123 ms" or "no response after 10000 ms".
 */
export function formatResponseTime(check: Pick<CheckResult, 'responseTimeMs' | 'durationMs'>): string {
  if (check.responseTimeMs === null) return `no response after ${check.durationMs} ms`
  return `${check.responseTimeMs} ms`
}

/** "every 5 min", "every 90 s", "every 2 h". */
export function formatInterval(seconds: number): string {
  if (seconds % 3600 === 0) return `every ${seconds / 3600} h`
  if (seconds % 60 === 0) return `every ${seconds / 60} min`
  return `every ${seconds} s`
}
