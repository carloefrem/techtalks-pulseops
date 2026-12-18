import type { HTMLAttributes } from 'react'

/** Dark translucent panel with a border and soft shadow (PULSE-101; rounded-2xl to match the start page, PULSE-132). */
export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`rounded-2xl border border-white/10 bg-slate-900/70 p-6 shadow-sm ${className}`.trim()} {...props} />
}
