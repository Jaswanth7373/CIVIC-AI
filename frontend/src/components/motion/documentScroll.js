/**
 * Scroll-linked progress for the cinematic primitives (PinnedScene, ScrubText, Parallax, HorizontalTrack).
 *
 * Its own module, like elementScrollProgress.js: framer-motion's scroll tracking (`useScroll`) is only needed by
 * the pages that use these primitives, so hooks.js and the other always-loaded motion modules never import it,
 * and it stays out of every other page's start-up code.
 *
 * Built on the document's scroll - `useScroll()` without a target: framer-motion caches a scroll timeline per
 * target element in a module-level map that is never cleared, so a target would keep its page's detached DOM in
 * memory - plus the element's box, measured before paint and again whenever the element or the page changes
 * size. Progress goes to a callback on every scroll frame; React never re-renders while scrolling.
 */
import { useScroll } from 'framer-motion'
import { useLayoutEffect, useRef } from 'react'

const clamp01 = (value) => Math.min(1, Math.max(0, value))

/* One ResizeObserver on <body> and one window resize listener for every measured element on the page (content
   loading above an element moves it down without changing its own size). */
const layoutListeners = new Set()
let bodyObserver = null
const notifyLayout = () => layoutListeners.forEach((listener) => listener())

function watchLayout(node, listener) {
  const canObserve = typeof ResizeObserver !== 'undefined'
  const own = canObserve ? new ResizeObserver(() => listener()) : null
  own?.observe(node)
  if (!layoutListeners.size) {
    window.addEventListener('resize', notifyLayout)
    if (canObserve) {
      bodyObserver = new ResizeObserver(notifyLayout)
      bodyObserver.observe(document.body)
    }
  }
  layoutListeners.add(listener)
  return () => {
    own?.disconnect()
    layoutListeners.delete(listener)
    if (!layoutListeners.size) {
      window.removeEventListener('resize', notifyLayout)
      bodyObserver?.disconnect()
      bodyObserver = null
    }
  }
}

/** Scroll range of a pinned wrapper: from its top at the window's top to its bottom at the window's bottom. */
export const PIN_RANGE = (box, viewport) => [box.top, box.top + box.height - viewport]

/** Scroll range of an element crossing the window: from its top at the window's bottom to its bottom at the top. */
export const CROSS_RANGE = (box, viewport) => [box.top - viewport, box.top + box.height]

/**
 * Calls `onProgress(progress, viewportHeight)` with how far the window's scroll has travelled between two scroll
 * positions derived from `ref`'s box: `range(box, viewportHeight) => [start, end]`, in document pixels, where
 * `box = { top, height, width }` and `top` is the element's top in the document. 0 up to `start`, 1 from `end`.
 *
 * The callback and the range may be inline functions (the latest ones are used). Nothing runs while `enabled`
 * is false. Measure an element that is not itself transformed by the callback (a transform moves its box).
 *
 * @param {import('react').RefObject<Element>} ref
 * @param {(box: {top: number, height: number, width: number}, viewport: number) => [number, number]} range
 * @param {(progress: number, viewport: number) => void} onProgress
 * @param {boolean} [enabled=true]
 */
export function useScrollProgress(ref, range, onProgress, enabled = true) {
  const { scrollY } = useScroll()
  const latest = useRef({ range, onProgress })
  useLayoutEffect(() => {
    latest.current = { range, onProgress }
  })

  useLayoutEffect(() => {
    const node = ref.current
    if (!enabled || !node) return undefined
    let start = 0
    let end = 1
    let viewport = window.innerHeight
    // window.scrollY rather than scrollY.get(): framer-motion fills its value on its next frame, and the first
    // measurement (before paint) must already be right on a page reloaded halfway down.
    const update = () => {
      const y = window.scrollY
      const span = end - start
      latest.current.onProgress(span > 0 ? clamp01((y - start) / span) : y >= end ? 1 : 0, viewport)
    }
    const measure = () => {
      const rect = node.getBoundingClientRect()
      viewport = window.innerHeight
      ;[start, end] = latest.current.range({ top: rect.top + window.scrollY, height: rect.height, width: rect.width }, viewport)
      update()
    }
    measure()
    const unsubscribe = scrollY.on('change', update)
    const unwatch = watchLayout(node, measure)
    return () => {
      unsubscribe()
      unwatch()
    }
  }, [ref, enabled, scrollY])
}
