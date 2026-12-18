import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BrandMark } from '../components/ui/BrandMark'
import { Card } from '../components/ui/Card'
import { DarkBackdrop } from '../components/ui/DarkBackdrop'

/**
 * Shared frame for /login and /register: the start page's dark grid and glow with the form in a
 * white card (PULSE-132). The logo links back to the start page.
 */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-screen flex-col items-center overflow-hidden bg-slate-950 px-4 py-12 sm:py-16">
      <DarkBackdrop />
      <Link to="/" className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400">
        <BrandMark />
      </Link>
      <Card className="mt-8 w-full max-w-md p-8 shadow-2xl shadow-emerald-950/40">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </Card>
      <p className="mt-8 text-center text-sm text-slate-400">API monitoring and incident tracking for small teams.</p>
    </main>
  )
}
