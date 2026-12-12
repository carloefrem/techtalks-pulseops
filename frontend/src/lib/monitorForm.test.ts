import { describe, expect, it } from 'vitest'
import { ApiError } from '../api/client'
import { makeMonitor } from '../test/fixtures'
import {
  EMPTY_MONITOR_FORM,
  formValuesFromMonitor,
  toChanges,
  toCreateInput,
  toMonitorFormError,
  validateMonitorForm,
  type MonitorFormValues,
} from './monitorForm'

const valid: MonitorFormValues = { ...EMPTY_MONITOR_FORM, name: 'Payments API', url: 'https://api.example.com/health' }

describe('validateMonitorForm (PULSE-91, docs/api/README.md §6.2)', () => {
  it('accepts the defaults with a name and URL', () => {
    expect(validateMonitorForm(valid)).toEqual({})
  })

  it.each([
    ['60', undefined],
    ['86400', undefined],
    ['59', 'Enter a number from 60 to 86400.'],
    ['86401', 'Enter a number from 60 to 86400.'],
    ['1.5', 'Enter a whole number.'],
    ['', 'Enter a whole number.'],
  ])('interval %s → %s', (intervalSeconds, error) => {
    expect(validateMonitorForm({ ...valid, intervalSeconds }).intervalSeconds).toBe(error)
  })

  it.each([
    ['1000', undefined],
    ['30000', undefined],
    ['999', 'Enter a number from 1000 to 30000.'],
    ['30001', 'Enter a number from 1000 to 30000.'],
  ])('timeout %s → %s', (timeoutMs, error) => {
    expect(validateMonitorForm({ ...valid, timeoutMs }).timeoutMs).toBe(error)
  })

  it('treats an empty expected status as "any 2xx/3xx" and checks the range otherwise', () => {
    expect(validateMonitorForm({ ...valid, expectedStatus: '  ' }).expectedStatus).toBeUndefined()
    expect(validateMonitorForm({ ...valid, expectedStatus: '99' }).expectedStatus).toBe('Enter a number from 100 to 599.')
    expect(validateMonitorForm({ ...valid, expectedStatus: '599' }).expectedStatus).toBeUndefined()
  })

  it('limits the name to 100 characters after trimming', () => {
    expect(validateMonitorForm({ ...valid, name: `  ${'a'.repeat(100)}  ` }).name).toBeUndefined()
    expect(validateMonitorForm({ ...valid, name: 'a'.repeat(101) }).name).toBe('Use at most 100 characters.')
    expect(validateMonitorForm({ ...valid, name: '   ' }).name).toBe('Enter a name.')
  })

  it.each([
    ['', 'Enter the URL to check.'],
    ['api.example.com/health', 'Enter a full URL, starting with http:// or https://.'],
    ['javascript:alert(1)', 'Only http:// and https:// URLs can be monitored.'],
    ['https://a:b@api.example.com', 'Remove the username and password from the URL.'],
    [`https://api.example.com/${'a'.repeat(2048)}`, 'Use at most 2048 characters.'],
  ])('URL %j → %s', (url, error) => {
    expect(validateMonitorForm({ ...valid, url }).url).toBe(error)
  })
})

describe('toCreateInput / toChanges', () => {
  it('trims text and turns numbers and an empty expected status into the API types', () => {
    expect(toCreateInput({ ...valid, name: ' A ', url: ' https://x.example/ ', intervalSeconds: ' 120 ' })).toEqual({
      name: 'A',
      url: 'https://x.example/',
      httpMethod: 'GET',
      intervalSeconds: 120,
      timeoutMs: 10000,
      expectedStatus: null,
    })
  })

  it('returns no changes for an untouched form', () => {
    const monitor = makeMonitor()
    expect(toChanges(monitor, formValuesFromMonitor(monitor))).toEqual({})
  })

  it('returns only the changed fields, including clearing the expected status and pausing', () => {
    const monitor = makeMonitor({ expectedStatus: 200 })
    const values = { ...formValuesFromMonitor(monitor), expectedStatus: '', isActive: false, timeoutMs: '5000' }
    expect(toChanges(monitor, values)).toEqual({ expectedStatus: null, isActive: false, timeoutMs: 5000 })
  })
})

describe('toMonitorFormError', () => {
  it('ignores VALIDATION_ERROR details for fields the form does not have', () => {
    const error = new ApiError(400, 'VALIDATION_ERROR', 'x', [
      { field: '(body)', message: 'must change at least one field' },
      { field: 'name', message: 'must not be empty' },
    ])
    expect(toMonitorFormError(error).fields).toEqual({ name: 'This value must not be empty.' })
  })

  it('uses the not-found message for a monitor deleted meanwhile', () => {
    expect(toMonitorFormError(new ApiError(404, 'NOT_FOUND', 'Monitor not found')).message).toBe('This monitor no longer exists.')
  })
})
