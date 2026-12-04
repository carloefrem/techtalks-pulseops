import type { IncidentSeverity, IncidentStatus } from '../api/types'
import { StatusBadge } from './StatusBadge'

/** Open incidents are red, resolved ones green. The text carries the meaning. */
export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  return <StatusBadge tone={status === 'open' ? 'down' : 'up'}>{status === 'open' ? 'Open' : 'Resolved'}</StatusBadge>
}

const severityLabels: Record<IncidentSeverity, string> = {
  critical: 'Critical',
  major: 'Major',
}

const severityClasses: Record<IncidentSeverity, string> = {
  critical: 'bg-red-100 text-red-900',
  major: 'bg-amber-100 text-amber-900',
}

/** Severity label (PULSE-112): critical = no response, major = unexpected HTTP status. */
export function SeverityBadge({ severity }: { severity: IncidentSeverity }) {
  return (
    <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${severityClasses[severity]}`}>
      {severityLabels[severity]}
    </span>
  )
}
