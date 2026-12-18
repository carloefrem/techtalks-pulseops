import { Link } from 'react-router-dom'
import { BrandMark } from '../components/ui/BrandMark'
import { Card } from '../components/ui/Card'
import { DarkBackdrop } from '../components/ui/DarkBackdrop'
import { buttonClasses } from '../components/ui/buttonStyles'

/** 404 for unknown routes (PULSE-101). Public, so it works signed in or out. Start-page style (PULSE-132). */
export function NotFoundPage() {
  return (
    <main className="relative isolate flex min-h-screen flex-col items-center overflow-hidden bg-slate-950 px-4 py-16">
      <DarkBackdrop />
      <Link to="/" className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400">
        <BrandMark />
      </Link>
      <Card className="mt-8 w-full max-w-md p-8 shadow-2xl shadow-emerald-950/40">
        <p className="text-sm font-semibold text-emerald-700">404</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Page not found</h1>
        <p className="mt-2 text-slate-600">This page doesn't exist. Check the address, or go back to a page you know.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to="/dashboard" className={buttonClasses('primary', 'sm')}>
            Go to the dashboard
          </Link>
          <Link to="/" className={buttonClasses('secondary', 'sm')}>
            Back to the start page
          </Link>
        </div>
      </Card>
    </main>
  )
}
