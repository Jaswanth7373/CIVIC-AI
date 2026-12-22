import { useMotionValue } from 'framer-motion'
import { useLayoutEffect, useMemo, useState } from 'react'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { isShellHandoff } from '@/shell/handoff'
import { cn } from '@/utils/cn'
import { usePrefersReducedMotion } from './hooks'
import { PinContext } from './pinContext'
import { useOwnRef } from './refs'
import { PIN_RANGE, useScrollProgress } from './documentScroll'

/** Feeds the scene's progress from the scroll while the scene is pinned; leaves it settled (1) when it goes. */
function PinDriver({ targetRef, progress }) {
  useScrollProgress(targetRef, PIN_RANGE, (value) => progress.set(value))
  useLayoutEffect(() => () => progress.set(1), [progress])
  return null
}

/**
 * A pinned scroll scene: a tall wrapper (`length` x 100svh) around a sticky stage one window tall, so the stage
 * stays on screen while the page scrolls through the wrapper. Components inside read the scroll with
 * `usePinProgress()` (0 when the wrapper's top reaches the window's top, 1 when its bottom reaches the window's
 * bottom) and `usePinState()`.
 *
 * - Pins only where `pinFrom` matches, without reduced motion and not over the pre-rendered first paint;
 *   otherwise it is an ordinary section (no height, no sticky), progress is fixed at 1 and `pinned` is false - so
 *   the content must read as a normal stacked section too. The tree is the same in both forms: crossing the
 *   breakpoint never remounts the children.
 * - Never hijacks scrolling: the window scrolls natively (and with Lenis on public pages); there is no wheel
 *   handling and no snapping.
 * - The stage clips its content with `overflow: clip` (never `hidden`, which would break `sticky`); keep
 *   `overflow: hidden` off the wrapper's ancestors too.
 * - The wrapper carries `data-pinned="true|false"` for CSS; the stage carries `data-pin-stage`.
 *
 *   <PinnedScene length={4} className="scheme-night" stageClassName="grid place-items-center">
 *     <Chapters />   // const progress = usePinProgress(); const { pinned } = usePinState()
 *   </PinnedScene>
 *
 * @param {object} props
 * @param {number} [props.length=3] wrapper height in window heights (scroll distance = length - 1 windows)
 * @param {import('react').ElementType} [props.as='section']
 * @param {string} [props.className] the wrapper
 * @param {string} [props.stageClassName] the stage (sticky, 100svh tall and clipped while pinned)
 * @param {string} [props.pinFrom='(min-width: 768px)'] media query that allows pinning
 */
export function PinnedScene({
  length = 3,
  as: Component = 'section',
  pinFrom = '(min-width: 768px)',
  className,
  stageClassName,
  style,
  children,
  ref: forwardedRef,
  ...props
}) {
  const [ref, setRef] = useOwnRef(forwardedRef)
  const reduced = usePrefersReducedMotion()
  const matches = useMediaQuery(pinFrom)
  // Taking over from the pre-rendered first paint: the copy shows the stacked form, so the page keeps it.
  const [handoff] = useState(isShellHandoff)
  const pinned = matches && !reduced && !handoff
  const progress = useMotionValue(1)
  const context = useMemo(() => ({ progress, state: { pinned } }), [progress, pinned])
  const windows = Math.max(1, Number(length) || 1)

  // The driver comes after the wrapper, not inside it: React attaches an element's ref only after the layout
  // effects of everything inside it have run, so a driver inside would find the ref still empty when it mounts.
  return (
    <>
      <Component
        ref={setRef}
        data-pinned={pinned ? 'true' : 'false'}
        className={cn('relative', className)}
        style={pinned ? { ...style, height: `${windows * 100}svh` } : style}
        {...props}
      >
        <div data-pin-stage="" className={cn(pinned && 'sticky top-0 h-svh overflow-clip', stageClassName)}>
          <PinContext.Provider value={context}>{children}</PinContext.Provider>
        </div>
      </Component>
      {pinned ? <PinDriver targetRef={ref} progress={progress} /> : null}
    </>
  )
}

export default PinnedScene
