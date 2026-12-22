import { m as motion, useMotionValue } from 'framer-motion'
import { useLayoutEffect, useRef, useState } from 'react'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { isShellHandoff } from '@/shell/handoff'
import { cn } from '@/utils/cn'
import { usePrefersReducedMotion } from './hooks'
import { useOwnRef } from './refs'
import { PIN_RANGE, useScrollProgress } from './documentScroll'

/** Large screens with a mouse or trackpad: touch and keyboard-only layouts get the stack. */
const TRACK_QUERY = '(min-width: 1024px) and (hover: hover) and (pointer: fine)'

function TrackDriver({ targetRef, x, distanceRef }) {
  useScrollProgress(targetRef, PIN_RANGE, (progress) => x.set(-progress * distanceRef.current))
  useLayoutEffect(() => () => x.set(0), [x])
  return null
}

/**
 * A row of panels that moves sideways while the page scrolls down (the "three desks"): the section pins for as
 * long as the row needs to travel its own overflow, one pixel of scroll per pixel of travel.
 *
 * - Only from 1024px with a mouse or trackpad and without reduced motion (and not over the pre-rendered first
 *   paint). Anywhere else the panels are an ordinary vertical stack. Use it once per page at most: changing the
 *   scroll direction disorients people.
 * - Keyboard: when a control inside an off-screen panel takes focus, the window scrolls to the point where that
 *   panel is centred, so focus is never hidden (WCAG 2.4.11).
 * - Each direct child is one panel. The stage clips the row (`overflow: clip`), so the page never scrolls sideways.
 * - The wrapper carries `data-pinned="true|false"`; the tree is the same in both forms.
 *
 *   <HorizontalTrack trackClassName="gap-6 px-[clamp(1rem,4vw,4rem)]">
 *     <DeskPanel ... /><DeskPanel ... /><DeskPanel ... />
 *   </HorizontalTrack>
 *
 * @param {object} props
 * @param {import('react').ElementType} [props.as='section']
 * @param {string} [props.className] the wrapper
 * @param {string} [props.stageClassName] the sticky stage (one window tall while pinned)
 * @param {string} [props.trackClassName] the row / stack of panels (gap, padding)
 */
export function HorizontalTrack({
  as: Component = 'section',
  className,
  stageClassName,
  trackClassName,
  style,
  children,
  ref: forwardedRef,
  ...props
}) {
  const [ref, setRef] = useOwnRef(forwardedRef)
  const stageRef = useRef(null)
  const trackRef = useRef(null)
  const reduced = usePrefersReducedMotion()
  const matches = useMediaQuery(TRACK_QUERY)
  const [handoff] = useState(isShellHandoff)
  const pinned = matches && !reduced && !handoff
  const x = useMotionValue(0)
  const [distance, setDistance] = useState(0)
  const distanceRef = useRef(0)

  // How far the row must travel: its width plus the stage's side padding, beyond the stage's width.
  useLayoutEffect(() => {
    const stage = stageRef.current
    const track = trackRef.current
    if (!pinned || !stage || !track) return undefined
    const measure = () => {
      const travel = Math.max(0, Math.round(track.offsetWidth + track.offsetLeft * 2 - stage.clientWidth))
      distanceRef.current = travel
      setDistance(travel)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    observer.observe(track)
    return () => observer.disconnect()
  }, [pinned])

  // Focus moved into a panel that is not fully on screen: scroll the window to where that panel is centred.
  const handleFocus = (event) => {
    const wrapper = ref.current
    const stage = stageRef.current
    const track = trackRef.current
    const travel = distanceRef.current
    if (!pinned || !wrapper || !stage || !track || !travel) return
    const panel = Array.from(track.children).find((child) => child.contains(event.target))
    if (!panel) return
    const stageBox = stage.getBoundingClientRect()
    const trackBox = track.getBoundingClientRect()
    const panelBox = panel.getBoundingClientRect()
    const onScreen = panelBox.left - stageBox.left
    if (onScreen >= 0 && onScreen + panelBox.width <= stageBox.width) return
    // The row offset (x) that centres the panel: its place in the row, and the row's place in the stage at rest.
    const inRow = panelBox.left - trackBox.left
    const rowStart = trackBox.left - stageBox.left - x.get()
    const wanted = (stageBox.width - panelBox.width) / 2 - rowStart - inRow
    const progress = Math.min(1, Math.max(0, -wanted / travel))
    const top = wrapper.getBoundingClientRect().top + window.scrollY
    const scrollable = Math.max(0, wrapper.offsetHeight - window.innerHeight)
    window.scrollTo({ top: Math.round(top + progress * scrollable), behavior: 'instant' })
  }

  // The driver follows the wrapper (see PinnedScene): inside it, it would mount before the wrapper's ref is set.
  return (
    <>
      <Component
        ref={setRef}
        data-pinned={pinned ? 'true' : 'false'}
        className={cn('relative', className)}
        style={pinned ? { ...style, height: `calc(100svh + ${distance}px)` } : style}
        {...props}
      >
        <div ref={stageRef} className={cn(pinned && 'sticky top-0 flex h-svh items-center overflow-clip', stageClassName)}>
          <motion.div
            ref={trackRef}
            style={{ x }}
            onFocus={handleFocus}
            className={cn('flex', pinned ? 'w-max flex-row flex-nowrap' : 'flex-col', trackClassName)}
          >
            {children}
          </motion.div>
        </div>
      </Component>
      {pinned ? <TrackDriver targetRef={ref} x={x} distanceRef={distanceRef} /> : null}
    </>
  )
}

export default HorizontalTrack
