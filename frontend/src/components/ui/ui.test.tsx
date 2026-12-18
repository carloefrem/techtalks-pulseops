import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './Button'
import { buttonClasses } from './buttonStyles'
import { BrandMark } from './BrandMark'
import { Card } from './Card'
import { PageTitle } from './PageTitle'

describe('base components (PULSE-101)', () => {
  it('Button defaults to type="button" so it never submits a form by accident', () => {
    render(<Button>Save</Button>)
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button')
  })

  it('Button keeps an explicit type and the disabled state', () => {
    render(
      <Button type="submit" disabled>
        Send
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Send' })
    expect(button).toHaveAttribute('type', 'submit')
    expect(button).toBeDisabled()
  })

  it('buttonClasses gives each variant its own colours', () => {
    expect(buttonClasses('primary')).toContain('bg-emerald-500')
    expect(buttonClasses('secondary')).toContain('border-slate-300')
    expect(buttonClasses('danger')).toContain('bg-red-600')
  })

  // Two utilities for the same property (e.g. outline-emerald-500 and outline-red-600) make the
  // winner depend on Tailwind's CSS order, not on the class list, so each variant gets exactly one.
  it.each(['primary', 'secondary', 'danger', 'dark'] as const)('%s button has one focus colour and one font weight (PULSE-132)', (variant) => {
    const classes = buttonClasses(variant).split(' ')
    expect(classes.filter((c) => /^focus-visible:outline-(?!offset-)[a-z]+-\d+$/.test(c))).toHaveLength(1)
    expect(classes.filter((c) => /^font-(medium|semibold|bold)$/.test(c))).toHaveLength(1)
  })

  it('BrandMark shows the PulseOps name with a decorative icon (PULSE-132)', () => {
    const { container } = render(<BrandMark />)
    expect(screen.getByText('PulseOps')).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('PageTitle renders one h1 with its description and actions', () => {
    render(<PageTitle title="Monitors" description="The endpoints you check." actions={<Button>Add</Button>} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Monitors' })).toBeInTheDocument()
    expect(screen.getByText('The endpoints you check.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()
  })

  it('Card passes through extra classes and attributes', () => {
    render(<Card data-testid="card" className="mt-6" />)
    expect(screen.getByTestId('card')).toHaveClass('mt-6', 'rounded-2xl')
  })
})
