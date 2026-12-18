import type { ReactNode } from 'react'

export type BadgeTone = 'up' | 'down' | 'unknown'

const toneClasses: Record<BadgeTone, string> = {
  up: 'bg-emerald-400/10 text-emerald-200 ring-emerald-400/30',
  down: 'bg-rose-500/10 text-rose-200 ring-rose-400/30',
  unknown: 'bg-white/10 text-slate-200 ring-white/15',
}

const dotClasses: Record<BadgeTone, string> = {
  up: 'bg-emerald-500',
  down: 'bg-red-500',
  unknown: 'bg-slate-400',
}

/** Small coloured status pill. The text carries the meaning; colour is only a hint. */
export function StatusBadge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-medium ring-1 ring-inset ${toneClasses[tone]}`}
    >
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dotClasses[tone]}`} />
      {children}
    </span>
  )
}
