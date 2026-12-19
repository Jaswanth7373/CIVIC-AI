/**
 * Magnetic buttons: an element marked `data-magnetic` leans a few pixels toward the mouse while it hovers, and
 * springs back when the mouse leaves. Button sets the attribute on primary and accent buttons.
 *
 * One delegated `pointermove` listener for the whole document (no hook, no re-render, nothing per button). It
 * only writes two CSS custom properties; index.css turns them into `translate` (a separate property from the
 * press `scale`, so the two never fight) with a spring transition.
 *
 * Off on touch screens and pens without hover (the `(hover: hover) and (pointer: fine)` media query, checked on
 * every move so a tablet with a keyboard cover follows the pointer actually in use), and with reduced motion.
 * Keyboard focus never moves anything.
 */
const MAX_X = 4
const MAX_Y = 3

let installed = false

export function installMagnetic(root = typeof document === 'undefined' ? null : document) {
  if (!root || installed || typeof window.matchMedia !== 'function') return () => {}
  installed = true
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)')
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  let current = null

  const release = () => {
    if (!current) return
    current.style.removeProperty('--magnet-x')
    current.style.removeProperty('--magnet-y')
    current = null
  }

  const onMove = (event) => {
    if (event.pointerType !== 'mouse' || !fine.matches || reduced.matches) return release()
    const target = event.target instanceof Element ? event.target.closest('[data-magnetic]') : null
    if (target !== current) release()
    if (!target || target.matches(':disabled, [aria-disabled="true"]')) return undefined
    current = target
    const box = target.getBoundingClientRect()
    const dx = (event.clientX - (box.left + box.width / 2)) / (box.width / 2)
    const dy = (event.clientY - (box.top + box.height / 2)) / (box.height / 2)
    target.style.setProperty('--magnet-x', `${(Math.max(-1, Math.min(1, dx)) * MAX_X).toFixed(2)}px`)
    target.style.setProperty('--magnet-y', `${(Math.max(-1, Math.min(1, dy)) * MAX_Y).toFixed(2)}px`)
    return undefined
  }

  root.addEventListener('pointermove', onMove, { passive: true })
  root.addEventListener('pointerleave', release, { passive: true })
  window.addEventListener('blur', release)
  return () => {
    release()
    root.removeEventListener('pointermove', onMove)
    root.removeEventListener('pointerleave', release)
    window.removeEventListener('blur', release)
    installed = false
  }
}
