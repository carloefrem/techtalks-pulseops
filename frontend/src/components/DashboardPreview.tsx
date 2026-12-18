import { AlertTriangle, Activity } from 'lucide-react'

type Row = { name: string; status: 'up' | 'slow' | 'down'; detail: string }

const rows: Row[] = [
  { name: 'Payments API', status: 'up', detail: '82 ms' },
  { name: 'Auth service', status: 'slow', detail: '3.1 s' },
  { name: 'Webhooks', status: 'down', detail: '503' },
]

const badge: Record<Row['status'], string> = {
  up: 'bg-emerald-400/15 text-emerald-300 ring-emerald-400/30',
  slow: 'bg-amber-400/15 text-amber-300 ring-amber-400/30',
  down: 'bg-rose-500/15 text-rose-300 ring-rose-400/30',
}

const label: Record<Row['status'], string> = { up: 'Up', slow: 'Slow', down: 'Down' }

// Response-time line for the mini chart (x 0–100, y 0–40; lower y = faster).
const points = [30, 28, 31, 27, 29, 26, 30, 12, 8, 10, 27, 28]
const path = points.map((y, i) => `${i === 0 ? 'M' : 'L'}${((i / (points.length - 1)) * 100).toFixed(1)},${y}`).join(' ')

/**
 * Decorative picture of the dashboard for the start page (PULSE-131). The data is made up, so it's
 * exposed to screen readers as one image with a label instead of as real-looking monitor rows.
 */
export function DashboardPreview() {
  return (
    <div
      role="img"
      aria-label="Example PulseOps dashboard: two monitors up, one down with an open incident"
      className="relative rounded-2xl border border-white/10 bg-slate-900/80 p-5 shadow-2xl shadow-emerald-950/50 backdrop-blur"
    >
      <div aria-hidden="true">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Activity className="h-4 w-4 text-emerald-400" />
            Dashboard
          </div>
          <div className="flex gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          {[
            ['3', 'Monitors', 'text-white'],
            ['2', 'Up', 'text-emerald-300'],
            ['1', 'Down', 'text-rose-300'],
          ].map(([value, name, color]) => (
            <div key={name} className="rounded-lg bg-white/5 px-2 py-3">
              <div className={`text-xl font-bold ${color}`}>{value}</div>
              <div className="text-xs text-slate-400">{name}</div>
            </div>
          ))}
        </div>

        <ul className="mt-4 space-y-2">
          {rows.map((row) => (
            <li key={row.name} className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2.5 text-sm">
              <span className="font-medium text-slate-100">{row.name}</span>
              <span className="flex items-center gap-3">
                <span className="tabular-nums text-slate-400">{row.detail}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${badge[row.status]}`}>
                  {label[row.status]}
                </span>
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-4 rounded-lg bg-white/5 p-3">
          <div className="text-xs text-slate-400">Response time, last hour</div>
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="mt-2 h-14 w-full">
            <defs>
              <linearGradient id="preview-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="rgb(52 211 153)" stopOpacity="0.35" />
                <stop offset="100%" stopColor="rgb(52 211 153)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={`${path} L100,40 L0,40 Z`} fill="url(#preview-fill)" />
            <path d={path} fill="none" stroke="rgb(52 211 153)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>

        <div className="mt-4 flex items-start gap-3 rounded-lg border border-rose-400/30 bg-rose-500/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <div>
            <div className="font-medium text-rose-200">Incident opened: Webhooks</div>
            <div className="text-xs text-rose-200/70">Major · Unexpected HTTP status 503 · 2 notes</div>
          </div>
        </div>
      </div>
    </div>
  )
}
