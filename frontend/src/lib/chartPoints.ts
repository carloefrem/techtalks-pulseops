import type { CheckResult } from '../api/types'

export interface ChartPoint {
  checkedAt: string
  /** null for a check without an HTTP response: drawn as a gap, never as 0 ms. */
  responseTimeMs: number | null
  isUp: boolean
}

/** Checks come newest first from the API; the chart reads left to right, oldest first. */
export function toChartPoints(checks: CheckResult[]): ChartPoint[] {
  return [...checks]
    .sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt))
    .map((check) => ({ checkedAt: check.checkedAt, responseTimeMs: check.responseTimeMs, isUp: check.isUp }))
}
