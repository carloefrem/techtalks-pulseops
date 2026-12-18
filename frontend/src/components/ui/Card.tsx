import type { HTMLAttributes } from 'react'

/** White panel with a border and soft shadow (PULSE-101; rounded-2xl to match the start page, PULSE-132). */
export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`rounded-2xl border border-slate-200 bg-white p-6 shadow-sm ${className}`.trim()} {...props} />
}
