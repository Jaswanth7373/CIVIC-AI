import { Pause, Play } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { isShellHandoff } from '@/shell/handoff'
import { cn } from '@/utils/cn'
import { usePrefersReducedMotion } from './hooks'

const COPY = 'marquee-copy flex shrink-0 items-center gap-[var(--marquee-gap)] pr-[var(--marquee-gap)]'

/**
 * An endless row (the departments strip): the content scrolls sideways at `speed` px per second, forever, as a CSS
 * animation of copies of itself - no JavaScript per frame.
 *
 * - The first copy is the real content; every other copy is `aria-hidden` and `inert` (read and focused once).
 * - Stops while the pointer is over the row or keyboard focus is in it, and has a visible pause / play button
 *   (WCAG 2.2.2: anything that moves for more than 5 s can be stopped). The button is outside the moving row.
 * - Enough copies are drawn to fill the widest row (measured); the edges fade out.
 * - Reduced motion and the pre-rendered first paint: a static row that wraps onto more lines, no copies and no
 *   button.
 * - Nothing overflows the page: the moving row is clipped (`overflow: clip`) inside its own box.
 *
 *   <Marquee label="Departments" speed={36}>
 *     {departments.map((d) => <span key={d.id} className="display-md">{d.name}</span>)}
 *   </Marquee>
 *
 * @param {object} props
 * @param {string} props.label accessible name of the group (e.g. "Departments")
 * @param {number} [props.speed=40] pixels per second
 * @param {boolean} [props.reverse] move to the right instead
 * @param {string} [props.gap='3rem'] space between items (and between copies)
 * @param {string} [props.pauseLabel='Pause scrolling']
 * @param {string} [props.playLabel='Play scrolling']
 * @param {string} [props.buttonClassName]
 */
export function Marquee({
  label,
  speed = 40,
  reverse = false,
  gap = '3rem',
  pauseLabel = 'Pause scrolling',
  playLabel = 'Play scrolling',
  className,
  buttonClassName,
  style,
  children,
  ...props
}) {
  const reduced = usePrefersReducedMotion()
  const [handoff] = useState(isShellHandoff)
  const animated = !reduced && !handoff
  const [paused, setPaused] = useState(false)
  const [metrics, setMetrics] = useState({ copies: 2, shift: 0, duration: 0 })
  const viewportRef = useRef(null)
  const copyRef = useRef(null)

  // Measure one copy (its trailing gap included) and the visible row: enough copies to cover the row while one
  // copy slides out, and a duration that gives `speed` px per second.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const copy = copyRef.current
    if (!animated || !viewport || !copy) return undefined
    const measure = () => {
      const width = copy.getBoundingClientRect().width
      if (!width) return
      const copies = Math.max(2, Math.ceil(viewport.clientWidth / width) + 1)
      const shift = Math.round(width * 100) / 100
      const duration = Math.round((width / Math.max(1, speed)) * 100) / 100
      setMetrics((current) =>
        current.copies === copies && current.shift === shift && current.duration === duration ? current : { copies, shift, duration },
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(copy)
    return () => observer.disconnect()
  }, [animated, speed])

  const vars = { '--marquee-gap': gap, ...style }

  if (!animated) {
    return (
      <div role="group" aria-label={label} className={cn('flex flex-wrap items-center gap-x-[var(--marquee-gap)] gap-y-3', className)} style={vars} {...props}>
        {children}
      </div>
    )
  }

  return (
    <div
      role="group"
      aria-label={label}
      data-paused={paused || undefined}
      className={cn('marquee flex min-w-0 items-center gap-3', className)}
      style={vars}
      {...props}
    >
      <div ref={viewportRef} className="marquee-viewport min-w-0 flex-1 overflow-clip">
        <div
          className="marquee-track flex w-max"
          data-reverse={reverse || undefined}
          style={{
            '--marquee-shift': metrics.shift ? `-${metrics.shift}px` : '-50%',
            '--marquee-duration': `${metrics.duration || 40}s`,
          }}
        >
          <div ref={copyRef} className={COPY}>
            {children}
          </div>
          {Array.from({ length: metrics.copies - 1 }, (_, index) => (
            <div key={index} aria-hidden="true" inert className={COPY} data-marquee-copy="">
              {children}
            </div>
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setPaused((value) => !value)}
        aria-label={paused ? playLabel : pauseLabel}
        title={paused ? playLabel : pauseLabel}
        className={cn(
          'pressable grid size-9 shrink-0 place-items-center rounded-full border border-line-strong bg-surface text-ink-2 [--press-scale:0.92]',
          'hover:border-field hover:text-ink pointer-coarse:size-11',
          buttonClassName,
        )}
      >
        {paused ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />}
      </button>
    </div>
  )
}

export default Marquee
