/**
 * Shared button classes (PULSE-101). Kept apart from Button.tsx so links styled as buttons
 * (`<Link className={buttonClasses('secondary')}>`) can reuse them.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'dark'
export type ButtonSize = 'sm' | 'md' | 'lg'

const base =
  'inline-flex items-center justify-center gap-2 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60'

/**
 * Same look as the start page (PULSE-132, PULSE-133): emerald primary with dark text, and dark
 * outline buttons for `secondary` and `dark` (the whole site is on the slate-950 background).
 */
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-emerald-500 font-semibold text-slate-950 shadow-sm shadow-emerald-500/20 hover:bg-emerald-400 focus-visible:outline-emerald-500',
  secondary: 'border border-white/15 bg-white/5 font-medium text-slate-100 hover:bg-white/10 focus-visible:outline-emerald-400',
  danger: 'bg-red-600 font-medium text-white hover:bg-red-700 focus-visible:outline-red-600',
  dark: 'border border-white/20 font-medium bg-white/5 text-white hover:bg-white/10 focus-visible:outline-emerald-400',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2',
  lg: 'px-5 py-2.5',
}

export function buttonClasses(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra = ''): string {
  return [base, variants[variant], sizes[size], extra].filter(Boolean).join(' ')
}
