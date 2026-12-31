/**
 * Hooks shared by the landing sections built from the Linen design.
 * - useReveal(): a ref and whether the element has scrolled into view once (true at once with reduced motion or
 *   without IntersectionObserver), for the `civic-in` class that starts the CSS reveals.
 * - useStill(): the app's reduced-motion answer (the OS setting or CivicAI's own), for `civic-still`.
 */
import { useRef } from 'react'
import { useInViewOnce, usePrefersReducedMotion } from '@/components/motion/hooks'

export function useReveal(options) {
  const ref = useRef(null)
  const inView = useInViewOnce(ref, options)
  return [ref, inView]
}

export function useStill() {
  return usePrefersReducedMotion()
}
