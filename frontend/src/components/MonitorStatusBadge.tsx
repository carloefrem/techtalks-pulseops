import type { MonitorStatus } from '../api/types'
import { StatusBadge } from './StatusBadge'

const labels: Record<MonitorStatus, string> = {
  up: 'Up',
  down: 'Down',
  unknown: 'Not yet checked',
}

/** A monitor's health from its checks. `unknown` reads "Not yet checked" (openapi.yaml Monitor.currentStatus). */
export function MonitorStatusBadge({ status }: { status: MonitorStatus }) {
  return <StatusBadge tone={status}>{labels[status]}</StatusBadge>
}
