/**
 * The start page's background (PULSE-132): a faint grid and an emerald glow. Purely decorative, so
 * it is hidden from screen readers. Put it inside a `relative isolate overflow-hidden bg-slate-950`
 * container; it sits behind the content with -z-10.
 */
export function DarkBackdrop() {
  return (
    <>
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgb(255_255_255/0.04)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/0.04)_1px,transparent_1px)] bg-[size:48px_48px]"
      />
      <div
        aria-hidden="true"
        className="absolute -top-40 left-1/2 -z-10 h-[32rem] w-[48rem] -translate-x-1/2 rounded-full bg-emerald-500/20 blur-3xl"
      />
    </>
  )
}
