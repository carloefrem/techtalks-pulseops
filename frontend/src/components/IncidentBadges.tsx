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
  critical: 'bg-rose-500/15 text-rose-200',
  major: 'bg-amber-400/15 text-amber-200',
}

/** Severity label (PULSE-112): critical = no response, major = unexpected HTTP status. */
export function SeverityBadge({ severity }: { severity: IncidentSeverity }) {
  return (
    <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${severityClasses[severity]}`}>
      {severityLabels[severity]}
    </span>
  )
}
