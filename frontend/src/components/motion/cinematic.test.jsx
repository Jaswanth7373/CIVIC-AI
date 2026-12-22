/**
 * The cinematic primitives (docs/CINEMATIC_UI.md, "Foundation API"): each renders its final, static form with
 * reduced motion, pins / moves only where it is allowed, keeps its accessibility contract (one readable copy of
 * the text, a pause button for the marquee, focus never left off screen) and runs in jsdom, which has no
 * IntersectionObserver, ResizeObserver or matchMedia.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MotionConfig } from 'framer-motion'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HorizontalTrack,
  Marquee,
  Parallax,
  PinnedScene,
  RevealText,
  ScrubText,
  usePinProgress,
  usePinState,
  useSpotlight,
} from './index'

/** matchMedia for a desktop (`wide`) or phone, mouse (`fine`) or touch, with or without reduced motion. */
function mockMedia({ wide = true, fine = true, reduce = false } = {}) {
  window.matchMedia = (query) => {
    let matches
    if (query.includes('prefers-reduced-motion')) matches = reduce
    else if (query === 'all') matches = true
    else {
      matches = true
      if (query.includes('min-width')) matches &&= wide
      if (query.includes('pointer: fine')) matches &&= fine
      if (query.includes('pointer: coarse')) matches &&= !fine
    }
    return { matches, media: query, addEventListener() {}, removeEventListener() {} }
  }
}

const restore = []
/** Replaces a property for one test (layout values jsdom does not compute). */
function stub(target, key, descriptor) {
  restore.push([target, key, Object.getOwnPropertyDescriptor(target, key)])
  Object.defineProperty(target, key, { configurable: true, ...descriptor })
}

afterEach(() => {
  cleanup()
  delete window.matchMedia
  while (restore.length) {
    const [target, key, original] = restore.pop()
    if (original) Object.defineProperty(target, key, original)
    else delete target[key]
  }
})

function PinProbe() {
  const progress = usePinProgress()
  const { pinned } = usePinState()
  return <p data-testid="probe">{`${pinned ? 'pinned' : 'static'} ${progress.get()}`}</p>
}

const SENTENCE = 'Every street has a story the city should hear.'

describe('reduced motion: every primitive renders its final, static state', () => {
  it('PinnedScene, ScrubText, RevealText, Parallax, Marquee and HorizontalTrack stay still', () => {
    mockMedia({ wide: true, fine: true, reduce: true })
    const { container } = render(
      <>
        <PinnedScene length={4} stageClassName="stage">
          <PinProbe />
        </PinnedScene>
        <ScrubText text={SENTENCE} />
        <RevealText text="Your street. Fixed." />
        <Parallax speed={0.2} innerClassName="layer">
          <span>Far layer</span>
        </Parallax>
        <Marquee label="Departments">
          <span>Roads</span>
          <span>Water supply</span>
        </Marquee>
        <HorizontalTrack trackClassName="track">
          <article>Citizen</article>
          <article>Officer</article>
        </HorizontalTrack>
      </>,
    )

    // PinnedScene: an ordinary section, progress settled at 1.
    const scene = container.querySelector('section[data-pinned]')
    expect(scene.getAttribute('data-pinned')).toBe('false')
    expect(scene.style.height).toBe('')
    expect(container.querySelector('.stage').className).not.toMatch(/sticky/)
    expect(screen.getByTestId('probe').textContent).toBe('static 1')

    // ScrubText and RevealText: the plain text, nothing split or hidden.
    const paragraph = screen.getByText(SENTENCE)
    expect(paragraph.tagName).toBe('P')
    expect(paragraph.querySelector('[aria-hidden]')).toBeNull()
    const heading = screen.getByRole('heading', { level: 2, name: 'Your street. Fixed.' })
    expect(heading.textContent).toBe('Your street. Fixed.')
    expect(heading.hasAttribute('aria-label')).toBe(false)
    expect(heading.children).toHaveLength(0)

    // Parallax: content in place.
    expect(container.querySelector('.layer').className).not.toMatch(/will-change/)

    // Marquee: one static, wrapping row - no copies, no button.
    const group = screen.getByRole('group', { name: 'Departments' })
    expect(group.className).toMatch(/flex-wrap/)
    expect(group.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()

    // HorizontalTrack: a vertical stack.
    const track = container.querySelector('.track')
    expect(track.className).toMatch(/flex-col/)
    expect(track.closest('[data-pinned]').getAttribute('data-pinned')).toBe('false')
  })

  it('also honours <MotionConfig reducedMotion="always">', () => {
    mockMedia({ wide: true, fine: true, reduce: false })
    render(
      <MotionConfig reducedMotion="always">
        <PinnedScene>
          <PinProbe />
        </PinnedScene>
        <RevealText as="h3" text="Three desks" />
      </MotionConfig>,
    )
    expect(screen.getByTestId('probe').textContent).toBe('static 1')
    expect(screen.getByRole('heading', { level: 3 }).hasAttribute('aria-label')).toBe(false)
  })
})

describe('PinnedScene', () => {
  it('pins on a wide screen: a tall wrapper around a sticky, clipped stage one window high', () => {
    mockMedia({ wide: true })
    const { container } = render(
      <PinnedScene length={3} className="scene" stageClassName="stage">
        <PinProbe />
      </PinnedScene>,
    )
    const scene = container.querySelector('.scene')
    expect(scene.tagName).toBe('SECTION')
    expect(scene.getAttribute('data-pinned')).toBe('true')
    expect(scene.style.height).toBe('300svh')
    const stage = container.querySelector('.stage')
    expect(stage.className).toMatch(/\bsticky\b/)
    expect(stage.className).toMatch(/\bh-svh\b/)
    // overflow: clip, never hidden (hidden would break sticky).
    expect(stage.className).toMatch(/\boverflow-clip\b/)
    expect(stage.className).not.toMatch(/overflow-hidden/)
    expect(screen.getByTestId('probe').textContent).toMatch(/^pinned /)
  })

  it('does not pin under reduced motion or below its breakpoint', () => {
    mockMedia({ wide: true, reduce: true })
    const { container, unmount } = render(
      <PinnedScene>
        <PinProbe />
      </PinnedScene>,
    )
    expect(container.querySelector('[data-pinned]').getAttribute('data-pinned')).toBe('false')
    expect(screen.getByTestId('probe').textContent).toBe('static 1')
    unmount()

    mockMedia({ wide: false })
    const phone = render(
      <PinnedScene>
        <PinProbe />
      </PinnedScene>,
    )
    expect(phone.container.querySelector('[data-pinned]').getAttribute('data-pinned')).toBe('false')
    expect(screen.getByTestId('probe').textContent).toBe('static 1')
  })

  it('reads 0 at the wrapper top and 1 once its bottom reaches the window bottom', () => {
    mockMedia({ wide: true })
    // A wrapper 3 windows tall (768 x 3) whose top is 1000px down the page.
    stub(window, 'scrollY', { value: 0, writable: true })
    stub(HTMLElement.prototype, 'getBoundingClientRect', {
      value() {
        return this.matches('section') ? { top: 1000 - window.scrollY, left: 0, width: 1024, height: 2304 } : { top: 0, left: 0, width: 0, height: 0 }
      },
    })
    function Reader() {
      const progress = usePinProgress()
      return <button type="button" onClick={(event) => (event.currentTarget.textContent = progress.get().toFixed(2))} />
    }
    render(
      <PinnedScene length={3}>
        <Reader />
      </PinnedScene>,
    )
    const read = () => {
      fireEvent.click(screen.getByRole('button'))
      return screen.getByRole('button').textContent
    }
    expect(read()).toBe('0.00')
    for (const [y, expected] of [
      [1000, '0.00'],
      [1768, '0.50'],
      [2536, '1.00'],
      [4000, '1.00'],
    ]) {
      window.scrollY = y
      act(() => window.dispatchEvent(new Event('resize')))
      expect(read()).toBe(expected)
    }
  })
})

describe('ScrubText', () => {
  it('gives screen readers the sentence once and lights the words with the scroll', () => {
    mockMedia({ wide: true })
    stub(window, 'scrollY', { value: 0, writable: true })
    // The paragraph's top sits at 700px on a 768px window: the scrub has not started.
    stub(HTMLElement.prototype, 'getBoundingClientRect', {
      value() {
        return this.tagName === 'P' ? { top: 700 - window.scrollY, left: 0, width: 600, height: 100 } : { top: 0, left: 0, width: 0, height: 0 }
      },
    })
    const { container } = render(<ScrubText text={SENTENCE} className="statement" />)
    const paragraph = container.querySelector('p.statement')

    // One readable copy; the lit words are hidden from assistive technology.
    expect(screen.getAllByText(SENTENCE)).toHaveLength(1)
    expect(within(paragraph).getByText(SENTENCE).className).toMatch(/sr-only/)
    const visual = paragraph.querySelector('[aria-hidden="true"]')
    const words = visual.querySelectorAll('span')
    expect(words).toHaveLength(SENTENCE.split(' ').length)
    expect(visual.textContent).toBe(SENTENCE)

    const opacities = () => Array.from(words, (word) => Number(word.style.opacity))
    expect(opacities()).toEqual(Array(words.length).fill(0.18))
    // Bottom of the paragraph past 45% of the window: every word at full strength.
    window.scrollY = 600
    act(() => window.dispatchEvent(new Event('resize')))
    expect(opacities()).toEqual(Array(words.length).fill(1))
    // Halfway: the first words are lit, the last still dim.
    window.scrollY = 250
    act(() => window.dispatchEvent(new Event('resize')))
    expect(opacities()[0]).toBe(1)
    expect(opacities().at(-1)).toBe(0.18)
  })
})

describe('RevealText', () => {
  it('names a heading once with aria-label and hides the moving words', () => {
    mockMedia({ wide: true })
    render(<RevealText as="h2" text="How CivicAI works" />)
    const heading = screen.getByRole('heading', { level: 2, name: 'How CivicAI works' })
    expect(heading.getAttribute('aria-label')).toBe('How CivicAI works')
    const words = Array.from(heading.children)
    expect(words).toHaveLength(3)
    expect(words.every((word) => word.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(heading.textContent).toBe('How CivicAI works')
  })

  it('gives a paragraph a visually hidden copy instead (aria-label is not allowed there)', () => {
    mockMedia({ wide: true })
    const { container } = render(<RevealText as="p" text="Report, route, resolve." />)
    const paragraph = container.querySelector('p')
    expect(paragraph.hasAttribute('aria-label')).toBe(false)
    expect(screen.getAllByText('Report, route, resolve.')).toHaveLength(1)
    expect(paragraph.querySelector('.sr-only').textContent).toBe('Report, route, resolve.')
  })
})

describe('Parallax', () => {
  it('moves only with a mouse and motion allowed', () => {
    mockMedia({ fine: true })
    const { container, unmount } = render(
      <Parallax speed={0.15} innerClassName="layer">
        <span>Layer</span>
      </Parallax>,
    )
    expect(container.querySelector('.layer').className).toMatch(/will-change-transform/)
    unmount()

    mockMedia({ fine: false })
    const touch = render(
      <Parallax speed={0.15} innerClassName="layer">
        <span>Layer</span>
      </Parallax>,
    )
    expect(touch.container.querySelector('.layer').className).not.toMatch(/will-change-transform/)
  })
})

describe('Marquee', () => {
  it('has a visible pause button and aria-hidden, inert copies', () => {
    mockMedia({ wide: true })
    const { container } = render(
      <Marquee label="Departments">
        <a href="/departments/roads">Roads</a>
        <span>Water supply</span>
      </Marquee>,
    )
    const group = screen.getByRole('group', { name: 'Departments' })
    const copies = container.querySelectorAll('[data-marquee-copy]')
    expect(copies.length).toBeGreaterThanOrEqual(1)
    copies.forEach((copy) => {
      expect(copy.getAttribute('aria-hidden')).toBe('true')
      expect(copy.hasAttribute('inert')).toBe(true)
    })
    // The real content is reachable exactly once.
    expect(screen.getAllByRole('link', { name: 'Roads' })).toHaveLength(1)

    const pause = screen.getByRole('button', { name: 'Pause scrolling' })
    expect(group.hasAttribute('data-paused')).toBe(false)
    fireEvent.click(pause)
    expect(group.hasAttribute('data-paused')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Play scrolling' }))
    expect(group.hasAttribute('data-paused')).toBe(false)
  })
})

describe('HorizontalTrack', () => {
  it('falls back to a vertical stack without matchMedia, on touch screens and on narrow screens', () => {
    const { container, unmount } = render(
      <HorizontalTrack trackClassName="track">
        <article>Citizen</article>
        <article>Officer</article>
        <article>Administrator</article>
      </HorizontalTrack>,
    )
    const track = container.querySelector('.track')
    expect(track.className).toMatch(/flex-col/)
    expect(track.closest('section').getAttribute('data-pinned')).toBe('false')
    expect(track.parentElement.className).not.toMatch(/sticky/)
    expect(screen.getAllByRole('article')).toHaveLength(3)
    unmount()

    mockMedia({ wide: true, fine: false })
    const touch = render(
      <HorizontalTrack trackClassName="track">
        <article>Citizen</article>
      </HorizontalTrack>,
    )
    expect(touch.container.querySelector('section').getAttribute('data-pinned')).toBe('false')
  })

  it('pins with a mouse on a large screen and scrolls a focused panel on screen', () => {
    mockMedia({ wide: true, fine: true })
    stub(window, 'scrollY', { value: 0, writable: true })
    const scrollTo = vi.fn()
    stub(window, 'scrollTo', { value: scrollTo, writable: true })
    // Three 800px panels in a 2400px row, a 1000px stage: the row travels 1400px.
    stub(HTMLElement.prototype, 'offsetWidth', {
      get() {
        return this.classList.contains('track') ? 2400 : 0
      },
    })
    stub(HTMLElement.prototype, 'offsetHeight', {
      get() {
        return this.tagName === 'SECTION' ? 768 + 1400 : 0
      },
    })
    stub(HTMLElement.prototype, 'clientWidth', {
      get() {
        return this.classList.contains('stage') ? 1000 : 0
      },
    })
    stub(HTMLElement.prototype, 'getBoundingClientRect', {
      value() {
        const index = this.dataset.panel
        if (this.tagName === 'SECTION') return { top: 500 - window.scrollY, left: 0, width: 1000, height: 2168 }
        if (this.classList.contains('stage')) return { top: 0, left: 0, width: 1000, height: 768 }
        if (this.classList.contains('track')) return { top: 0, left: 0, width: 2400, height: 600 }
        if (index !== undefined) return { top: 0, left: Number(index) * 800, width: 800, height: 600 }
        return { top: 0, left: 0, width: 0, height: 0 }
      },
    })

    const { container } = render(
      <HorizontalTrack stageClassName="stage" trackClassName="track" data-testid="desks">
        {['Citizen', 'Officer', 'Administrator'].map((name, index) => (
          <article key={name} data-panel={index}>
            <a href={`#${name}`}>{name}</a>
          </article>
        ))}
      </HorizontalTrack>,
    )
    const section = screen.getByTestId('desks')
    const stage = container.querySelector('.stage')

    expect(section.getAttribute('data-pinned')).toBe('true')
    // jsdom may reorder the terms of calc().
    expect(section.style.height).toMatch(/^calc\((100svh \+ 1400px|1400px \+ 100svh)\)$/)
    expect(stage.className).toMatch(/\bsticky\b/)
    expect(stage.className).toMatch(/\boverflow-clip\b/)

    // The first panel is on screen: no scroll.
    act(() => screen.getByRole('link', { name: 'Citizen' }).focus())
    expect(scrollTo).not.toHaveBeenCalled()
    // The last one is off to the right: centring it needs the row at its end (1400px), i.e. progress 1.
    act(() => screen.getByRole('link', { name: 'Administrator' }).focus())
    expect(scrollTo).toHaveBeenCalledWith({ top: 500 + 1400, behavior: 'instant' })
  })
})

describe('useSpotlight', () => {
  function Spot() {
    const ref = useRef(null)
    useSpotlight(ref)
    return <div ref={ref} className="spotlight" data-testid="spot" />
  }
  const move = (node, pointerType, x, y) => {
    const event = new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y })
    Object.defineProperty(event, 'pointerType', { value: pointerType })
    Object.defineProperty(event, 'pageX', { value: x })
    Object.defineProperty(event, 'pageY', { value: y })
    act(() => node.dispatchEvent(event))
  }

  it('follows a mouse, ignores a finger and turns off on leave', () => {
    mockMedia({ fine: true })
    stub(HTMLElement.prototype, 'getBoundingClientRect', {
      value: () => ({ top: 100, left: 50, width: 300, height: 200 }),
    })
    render(<Spot />)
    const node = screen.getByTestId('spot')
    move(node, 'touch', 120, 160)
    expect(node.hasAttribute('data-spot')).toBe(false)
    move(node, 'mouse', 120, 160)
    expect(node.hasAttribute('data-spot')).toBe(true)
    expect(node.style.getPropertyValue('--spot-x')).toBe('70px')
    expect(node.style.getPropertyValue('--spot-y')).toBe('60px')
    act(() => node.dispatchEvent(new MouseEvent('pointerleave')))
    expect(node.hasAttribute('data-spot')).toBe(false)
  })

  it('stays off with reduced motion and on touch screens', () => {
    mockMedia({ fine: true, reduce: true })
    const { unmount } = render(<Spot />)
    move(screen.getByTestId('spot'), 'mouse', 10, 10)
    expect(screen.getByTestId('spot').hasAttribute('data-spot')).toBe(false)
    unmount()
    mockMedia({ fine: false })
    render(<Spot />)
    move(screen.getByTestId('spot'), 'mouse', 10, 10)
    expect(screen.getByTestId('spot').hasAttribute('data-spot')).toBe(false)
  })
})
