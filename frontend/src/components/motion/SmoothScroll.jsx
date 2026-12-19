import { useEffect } from 'react'
import { useFinePointer, usePrefersReducedMotion } from './hooks'

/**
 * Lenis smooth wheel scrolling for the public pages (landing, features, about, login...). Never in the
 * dashboards: dense tables and forms scroll natively.
 *
 * - Mouse / trackpad wheel only: touch keeps the phone's own native scrolling (Lenis `syncTouch` off), and
 *   keyboard, scrollbar and find-in-page scrolling stay native too (Lenis only eases wheel input).
 * - Off with reduced motion, and on devices without a fine pointer (nothing to smooth there).
 * - Dialogs, drawers and any nested scroller (tables, code, the drawer body) scroll natively: Lenis lets wheel
 *   events inside them through (`prevent` + `allowNestedScroll`).
 * - Paused while an overlay locks the page (overlay.js sets `overflow: hidden` on <body>; Lenis would still
 *   scroll the window programmatically).
 * - A link click stops any glide still running (`stopInertiaOnNavigate`), so ScrollToTop's jump to the top of
 *   the next page is never undone by the tail of the last wheel flick.
 *
 * The window still scrolls for real (Lenis moves window.scrollY), so framer-motion `useScroll`, sticky
 * sections and IntersectionObservers work unchanged. Lenis is loaded on demand (about 6 KB gzipped).
 */
export function SmoothScroll() {
  const reduced = usePrefersReducedMotion()
  const finePointer = useFinePointer()
  const enabled = finePointer && !reduced

  useEffect(() => {
    if (!enabled) return undefined
    let lenis = null
    let observer = null
    let cancelled = false

    import('lenis').then(({ default: Lenis }) => {
      if (cancelled) return
      lenis = new Lenis({
        autoRaf: true,
        lerp: 0.12,
        smoothWheel: true,
        syncTouch: false,
        allowNestedScroll: true,
        stopInertiaOnNavigate: true,
        // Dialogs and maps (the wheel zooms a map) keep their own wheel handling.
        prevent: (node) => node.matches?.('[role="dialog"], .leaflet-container, [data-no-smooth-scroll]'),
      })
      const sync = () => {
        if (document.body.style.overflow === 'hidden') lenis.stop()
        else lenis.start()
      }
      observer = new MutationObserver(sync)
      observer.observe(document.body, { attributes: true, attributeFilter: ['style'] })
      sync()
    })

    return () => {
      cancelled = true
      observer?.disconnect()
      lenis?.destroy()
    }
  }, [enabled])

  return null
}

export default SmoothScroll
