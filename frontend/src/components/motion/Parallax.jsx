import { m as motion, useMotionValue } from 'framer-motion'
import { useLayoutEffect, useState } from 'react'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { isShellHandoff } from '@/shell/handoff'
import { cn } from '@/utils/cn'
import { usePrefersReducedMotion } from './hooks'
import { useOwnRef } from './refs'
import { CROSS_RANGE, useScrollProgress } from './documentScroll'

function ParallaxDriver({ targetRef, y, speed }) {
  useScrollProgress(targetRef, CROSS_RANGE, (progress, viewport) => y.set((progress - 0.5) * speed * viewport))
  useLayoutEffect(() => () => y.set(0), [y])
  return null
}

/**
 * Moves its content along Y as it crosses the window: by `(progress - 0.5) x speed x window height`, where progress
 * runs from 0 (its top at the window's bottom) to 1 (its bottom at the window's top) - so it sits exactly in place
 * when centred. Positive speeds lag behind the scroll (far layers), negative ones run ahead. Transform only, on an
 * inner element; the outer element is the one measured, so layout never moves.
 *
 * - Off (content in place) with reduced motion - parallax is a vestibular trigger - over the pre-rendered first
 *   paint, and where `media` does not match: by default only with a mouse or trackpad, because touch scrolling
 *   runs ahead of script and the layer would jitter. Pass `media="all"` to allow it everywhere.
 * - Keep `speed` small (0.05-0.25) and leave room around the content: it moves outside its box.
 *
 * @param {object} props
 * @param {number} [props.speed=0.15]
 * @param {string} [props.media='(hover: hover) and (pointer: fine)']
 * @param {import('react').ElementType} [props.as='div'] the outer (measured) element
 * @param {string} [props.className] the outer element
 * @param {string} [props.innerClassName] the moving element
 */
export function Parallax({
  speed = 0.15,
  media = '(hover: hover) and (pointer: fine)',
  as: Component = 'div',
  className,
  innerClassName,
  children,
  ref: forwardedRef,
  ...props
}) {
  const [ref, setRef] = useOwnRef(forwardedRef)
  const reduced = usePrefersReducedMotion()
  const matches = useMediaQuery(media)
  const [handoff] = useState(isShellHandoff)
  const active = matches && !reduced && !handoff && Number(speed) !== 0
  const y = useMotionValue(0)

  // The driver follows the measured element (see PinnedScene): inside it, it would mount before the ref is set.
  return (
    <>
      <Component ref={setRef} className={className} {...props}>
        <motion.div style={{ y }} className={cn(active && 'will-change-transform', innerClassName)}>
          {children}
        </motion.div>
      </Component>
      {active ? <ParallaxDriver targetRef={ref} y={y} speed={Number(speed)} /> : null}
    </>
  )
}

export default Parallax
