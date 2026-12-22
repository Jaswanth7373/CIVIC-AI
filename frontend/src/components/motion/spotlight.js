/**
 * useSpotlight(ref): a soft highlight under an element's content that follows the mouse (the `spotlight` utility
 * in index.css draws it from --spot-x / --spot-y and shows it while the element carries [data-spot]).
 *
 * Mouse and trackpad only (on touch screens a tap would leave it stuck), never with reduced motion, and nothing at
 * all until the pointer moves over the element: one passive pointermove listener per element, at most one style
 * write per frame, no React render.
 */
import { useEffect } from 'react'
import { useFinePointer, usePrefersReducedMotion } from './hooks'

/**
 * @param {import('react').RefObject<HTMLElement>} ref element with the `spotlight` class
 * @param {{enabled?: boolean}} [options]
 */
export function useSpotlight(ref, { enabled = true } = {}) {
  const reduced = usePrefersReducedMotion()
  const finePointer = useFinePointer()
  const active = enabled && finePointer && !reduced

  useEffect(() => {
    const node = ref.current
    if (!active || !node) return undefined
    let frame = 0
    let origin = null
    let point = { x: 0, y: 0 }
    const write = () => {
      frame = 0
      node.style.setProperty('--spot-x', `${point.x}px`)
      node.style.setProperty('--spot-y', `${point.y}px`)
    }
    // Page coordinates of the element, measured when the pointer arrives: correct while the page scrolls under it.
    const measure = () => {
      const box = node.getBoundingClientRect()
      origin = { left: box.left + window.scrollX, top: box.top + window.scrollY }
    }
    const handleEnter = (event) => {
      if (event.pointerType === 'touch') return
      measure()
    }
    const handleMove = (event) => {
      if (event.pointerType === 'touch') return
      if (!origin) measure()
      point = { x: Math.round(event.pageX - origin.left), y: Math.round(event.pageY - origin.top) }
      if (!node.hasAttribute('data-spot')) {
        // First move: place the light before showing it, so it never flashes in the middle.
        write()
        node.setAttribute('data-spot', '')
      } else if (!frame) {
        frame = window.requestAnimationFrame(write)
      }
    }
    const handleLeave = () => {
      origin = null
      node.removeAttribute('data-spot')
    }
    node.addEventListener('pointerenter', handleEnter, { passive: true })
    node.addEventListener('pointermove', handleMove, { passive: true })
    node.addEventListener('pointerleave', handleLeave, { passive: true })
    return () => {
      window.cancelAnimationFrame(frame)
      node.removeEventListener('pointerenter', handleEnter)
      node.removeEventListener('pointermove', handleMove)
      node.removeEventListener('pointerleave', handleLeave)
      node.removeAttribute('data-spot')
      node.style.removeProperty('--spot-x')
      node.style.removeProperty('--spot-y')
    }
  }, [ref, active])
}

export default useSpotlight
