import { describe, expect, it } from 'vitest'
import { formatDateTime, formatInterval, formatResponseTime } from './format'

describe('format helpers', () => {
  it('never shows 0 ms for a check without a response', () => {
    expect(formatResponseTime({ responseTimeMs: null, durationMs: 10_000 })).toBe('no response after 10000 ms')
    expect(formatResponseTime({ responseTimeMs: 0, durationMs: 3 })).toBe('0 ms')
    expect(formatResponseTime({ responseTimeMs: 182, durationMs: 190 })).toBe('182 ms')
  })

  it('formats intervals in the largest whole unit', () => {
    expect(formatInterval(300)).toBe('every 5 min')
    expect(formatInterval(7200)).toBe('every 2 h')
    expect(formatInterval(90)).toBe('every 90 s')
  })

  it('shows a dash for a missing date and the raw text for an invalid one', () => {
    expect(formatDateTime(null)).toBe('–')
    expect(formatDateTime('not a date')).toBe('not a date')
  })
})
