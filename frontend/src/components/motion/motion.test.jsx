/**
 * Phase 4 motion pieces: Lenis smooth scrolling (only with a mouse and without reduced motion, paused under an
 * overlay's scroll lock, destroyed on unmount), magnetic buttons (mouse only, never touch or reduced motion)
 * and the "report received" moment (its words are the confirmation; the art is hidden from screen readers).
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/Button'
import { ReportReceived } from '@/pages/citizen/components/report/ReportReceived'
import { installMagnetic } from './magnetic'
import { SmoothScroll } from './SmoothScroll'

const lenisInstances = []
vi.mock('lenis', () => ({
  default: class {
    constructor(options) {
      this.options = options
      this.stopped = false
      this.destroyed = false
      lenisInstances.push(this)
    }
    stop() {
      this.stopped = true
    }
    start() {
      this.stopped = false
    }
    destroy() {
      this.destroyed = true
    }
  },
}))

function mockMedia({ fine = true, reduce = false } = {}) {
  window.matchMedia = (query) => ({
    matches:
      (query.includes('pointer: fine') && fine) || (query.includes('prefers-reduced-motion: reduce') && reduce),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })
}

afterEach(() => {
  cleanup()
  lenisInstances.length = 0
  document.body.style.overflow = ''
  delete window.matchMedia
})

describe('SmoothScroll', () => {
  it('starts Lenis for a mouse, pauses it under a scroll lock and destroys it on unmount', async () => {
    mockMedia({ fine: true })
    const { unmount } = render(<SmoothScroll />)
    await waitFor(() => expect(lenisInstances).toHaveLength(1))
    const lenis = lenisInstances[0]
    expect(lenis.options.syncTouch).toBe(false)
    expect(lenis.options.prevent(Object.assign(document.createElement('div'), { role: 'x' }))).toBe(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    expect(lenis.options.prevent(dialog)).toBe(true)

    document.body.style.overflow = 'hidden'
    await waitFor(() => expect(lenis.stopped).toBe(true))
    document.body.style.overflow = ''
    await waitFor(() => expect(lenis.stopped).toBe(false))

    unmount()
    expect(lenis.destroyed).toBe(true)
  })

  it('stays native with reduced motion or a touch screen', async () => {
    mockMedia({ fine: true, reduce: true })
    render(<SmoothScroll />)
    cleanup()
    mockMedia({ fine: false })
    render(<SmoothScroll />)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(lenisInstances).toHaveLength(0)
  })
})

describe('magnetic buttons', () => {
  const move = (node, pointerType) => {
    const event = new MouseEvent('pointermove', { bubbles: true, clientX: 90, clientY: 10 })
    Object.defineProperty(event, 'pointerType', { value: pointerType })
    act(() => node.dispatchEvent(event))
  }

  it('marks primary buttons only, and leans toward a mouse but not a finger', () => {
    mockMedia({ fine: true })
    const uninstall = installMagnetic()
    render(
      <MemoryRouter>
        <Button>Report an issue</Button>
        <Button variant="outline">Cancel</Button>
        <Button fullWidth>Submit</Button>
      </MemoryRouter>,
    )
    const primary = screen.getByRole('button', { name: 'Report an issue' })
    expect(primary.hasAttribute('data-magnetic')).toBe(true)
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('data-magnetic')).toBe(false)
    expect(screen.getByRole('button', { name: 'Submit' }).hasAttribute('data-magnetic')).toBe(false)

    primary.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 40, right: 100, bottom: 40 })
    move(primary, 'touch')
    expect(primary.style.getPropertyValue('--magnet-x')).toBe('')
    move(primary, 'mouse')
    expect(primary.style.getPropertyValue('--magnet-x')).toBe('3.20px')
    expect(primary.style.getPropertyValue('--magnet-y')).toBe('-1.50px')
    uninstall()
    expect(primary.style.getPropertyValue('--magnet-x')).toBe('')
  })

  it('does nothing with reduced motion', () => {
    mockMedia({ fine: true, reduce: true })
    const uninstall = installMagnetic()
    render(<Button>Go</Button>)
    const button = screen.getByRole('button', { name: 'Go' })
    button.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 40, right: 100, bottom: 40 })
    move(button, 'mouse')
    expect(button.style.getPropertyValue('--magnet-x')).toBe('')
    uninstall()
  })
})

describe('ReportReceived', () => {
  it('says what happens next and hides the art from screen readers', () => {
    const { container, rerender } = render(<ReportReceived category={{ name: 'Potholes', slug: 'potholes' }} routed />)
    expect(screen.getByText('Thank you. Your report is in.')).toBeTruthy()
    expect(screen.getByText(/The department has it now/)).toBeTruthy()
    expect(container.querySelector('.report-received-art').getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('img').getAttribute('src') ?? container.querySelector('source')).toBeTruthy()
    rerender(<ReportReceived category={null} />)
    expect(screen.queryByText(/The department has it now/)).toBeNull()
    expect(screen.getByText(/notification at every step/)).toBeTruthy()
  })
})
