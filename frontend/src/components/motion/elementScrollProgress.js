/**
 * useElementScrollProgress(ref): 0..1 as the element scrolls out of the top of the window. Its own module because
 * framer-motion's scroll tracking (useScroll) is only needed by the landing hero: in hooks.js it would be part of
 * the start-up code of every page.
 */
import { useMotionValue, useScroll } from 'framer-motion'
import { useLayoutEffect, useRef } from 'react'

/**
 * How far `ref`'s element has scrolled out of the top of the window, as a MotionValue from 0 (its top at the top
 * of the window) to 1 (its bottom at the top of the window) - the same as framer-motion's
 * `useScroll({ target: ref, offset: ['start start', 'end start'] }).scrollYProgress`.
 *
 * Built on the document's scroll (`useScroll()` without a target) and the element's measured box: framer-motion
 * caches a scroll timeline per `target` element in a module-level map that is never cleared, so a target would
 * keep its page's whole detached DOM in memory after every visit. The box is measured before paint and again
 * when the element or the page resizes; the value updates with the scroll, never re-rendering React.
 *
 * @param {import('react').RefObject<Element>} ref
 * @returns {import('framer-motion').MotionValue<number>}
 */
export function useElementScrollProgress(ref) {
  const { scrollY } = useScroll()
  const progress = useMotionValue(0)
  const box = useRef({ top: 0, height: 1 })

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const update = () => {
      const { top, height } = box.current
      progress.set(Math.min(1, Math.max(0, (scrollY.get() - top) / height)))
    }
    const measure = () => {
      const rect = node.getBoundingClientRect()
      box.current = { top: rect.top + window.scrollY, height: Math.max(1, rect.height) }
      update()
    }
    measure()
    const unsubscribe = scrollY.on('change', update)
    // The element's own size, and the page's (content loading above it moves it down).
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(node)
    observer?.observe(document.body)
    window.addEventListener('resize', measure)
    return () => {
      unsubscribe()
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [ref, scrollY, progress])

  return progress
}
