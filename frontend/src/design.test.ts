import { describe, expect, it } from 'vitest'

/**
 * PULSE-133: every page uses the dark start-page look. Light-theme classes (white panels, dark grey
 * text, light borders) would bring back a white section, so no component or shared style
 * module (e.g. `buttonStyles.ts`) may use them. Classes with
 * a state prefix (e.g. the skip link's `focus:bg-white`) are allowed.
 */
const sources = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./**/*.d.ts', '!./test/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const LIGHT_CLASS = /(?<![\w:/\-[])(bg-white|bg-slate-(?:50|100|200)|text-slate-(?:500|600|700|800|900)|border-slate-(?:100|200|300)|divide-slate-(?:100|200))(?![\w/\-\]])/g

describe('dark design everywhere (PULSE-133)', () => {
  it('finds the component sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20)
  })

  it.each(Object.entries(sources))('%s uses no light-theme classes', (_path, source) => {
    expect(source.match(LIGHT_CLASS) ?? []).toEqual([])
  })
})
