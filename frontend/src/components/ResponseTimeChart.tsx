import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { CheckResult } from '../api/types'
import { toChartPoints, type ChartPoint } from '../lib/chartPoints'
import { formatDateTime, formatTime } from '../lib/format'

type DotProps = { cx?: number; cy?: number; index?: number; payload?: ChartPoint }

/** Green dot for an up check, red for a down one that still got a response (e.g. a 500). */
function CheckDot({ cx, cy, index, payload }: DotProps) {
  if (cx === undefined || cy === undefined || payload?.responseTimeMs === null) return <g key={`dot-${index}`} />
  return (
    <circle key={`dot-${index}`} cx={cx} cy={cy} r={3} fill={payload?.isUp ? '#10b981' : '#ef4444'} stroke="white" strokeWidth={1} />
  )
}

/**
 * Response-time chart for the monitor detail page (PULSE-93). Emerald line to match the start page (PULSE-132).
 * `connectNulls={false}` leaves a gap for checks with no response; the summary below says how many.
 */
/** Default export so the page can lazy-load Recharts in its own chunk. */
export default function ResponseTimeChart({ checks }: { checks: CheckResult[] }) {
  const points = toChartPoints(checks)
  const withResponse = points.filter((p) => p.responseTimeMs !== null)
  const noResponse = points.length - withResponse.length

  if (points.length === 0) {
    return <p className="text-sm text-slate-500">No checks yet, so there is nothing to chart.</p>
  }

  return (
    <figure>
      <div className="h-64 w-full" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="checkedAt" tickFormatter={formatTime} tick={{ fontSize: 12, fill: '#64748b' }} stroke="#cbd5e1" minTickGap={24} />
            <YAxis unit=" ms" tick={{ fontSize: 12, fill: '#64748b' }} stroke="#cbd5e1" width={64} allowDecimals={false} />
            <Tooltip
              labelFormatter={(label) => formatDateTime(String(label))}
              formatter={(value) => (value === null || value === undefined ? ['no response', 'Response time'] : [`${value} ms`, 'Response time'])}
            />
            <Line
              type="monotone"
              dataKey="responseTimeMs"
              stroke="#10b981"
              strokeWidth={2.5}
              connectNulls={false}
              dot={CheckDot}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 text-sm text-slate-500">
        Response time for the last {points.length} check{points.length === 1 ? '' : 's'}.
        {noResponse > 0 && (
          <>
            {' '}
            {noResponse} check{noResponse === 1 ? '' : 's'} got no response and {noResponse === 1 ? 'is' : 'are'} shown as a gap.
          </>
        )}
      </figcaption>
    </figure>
  )
}
