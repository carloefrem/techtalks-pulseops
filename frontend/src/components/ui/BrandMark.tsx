import { Activity } from 'lucide-react'

/** The PulseOps logo: pulse icon in an emerald badge plus the name, for dark backgrounds (PULSE-132). */
export function BrandMark({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9'
  const text = size === 'sm' ? 'text-lg' : 'text-xl'
  return (
    <span className="flex items-center gap-2.5">
      <span className={`flex ${box} items-center justify-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-400/30`}>
        <Activity aria-hidden="true" className="h-5 w-5 text-emerald-400" />
      </span>
      <span className={`${text} font-bold tracking-tight text-white`}>PulseOps</span>
    </span>
  )
}
