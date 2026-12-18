import { CheckCircle2, Link2, Siren, Timer } from 'lucide-react'

const steps = [
  { icon: Link2, title: 'Add an endpoint', text: 'Paste a public URL and pick how often to check it.' },
  { icon: Timer, title: 'We check it for you', text: 'Status and response time are recorded on every check.' },
  { icon: Siren, title: 'An incident opens', text: 'The first failure opens one incident with its cause.' },
  { icon: CheckCircle2, title: 'Fix it and resolve', text: 'Add notes as you go, then resolve once it recovers.' },
]

/** "How it works" strip for the start page (PULSE-131): the PRD journey in four steps. */
export function HowItWorks() {
  return (
    <section aria-labelledby="how-it-works-heading">
      <h2 id="how-it-works-heading" className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
        How it works
      </h2>
      <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map(({ icon: Icon, title, text }, i) => (
          <li key={title} className="relative">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <span className="text-sm font-semibold text-emerald-300">Step {i + 1}</span>
            </div>
            <h3 className="mt-3 font-semibold text-white">{title}</h3>
            <p className="mt-1 text-sm text-slate-300">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
