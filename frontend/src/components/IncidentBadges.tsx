import type { IncidentStatus } from '../api/types'
import { StatusBadge } from './StatusBadge'

/** Open incidents are red, resolved ones green. The text carries the meaning. */
export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  return <StatusBadge tone={status === 'open' ? 'down' : 'up'}>{status === 'open' ? 'Open' : 'Resolved'}</StatusBadge>
}

const severityClasses: Record<string, string> = {
  critical: 'bg-red-100 text-red-900',
  high: 'bg-red-100 text-red-900',
  major: 'bg-amber-100 text-amber-900',
  medium: 'bg-amber-100 text-amber-900',
  low: 'bg-slate-100 text-slate-700',
}

/**
 * Severity label. The values are still being aligned (PULSE-112: critical/major vs low/medium/high),
 * so any string from the API is shown, with a neutral colour for values not listed here.
 */
export function SeverityBadge({ severity }: { severity: string }) {
  const label = severity ? severity.charAt(0).toUpperCase() + severity.slice(1) : 'Unknown'
  return (
    <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${severityClasses[severity] ?? 'bg-slate-100 text-slate-700'}`}>
      {label}
    </span>
  )
}
