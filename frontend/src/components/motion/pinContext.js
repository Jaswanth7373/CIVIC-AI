/**
 * What a <PinnedScene> tells the components inside it (no scroll code here: see documentScroll.js).
 *
 * - usePinProgress(): a MotionValue from 0 (the scene's top reaches the window's top) to 1 (its bottom reaches the
 *   window's bottom). Fixed at 1 when the scene is not pinned (narrow screen, reduced motion, pre-rendered first
 *   paint) and outside any PinnedScene, so components written against it always show their final state there.
 * - usePinState(): `{ pinned }`, to swap a scroll-driven layout for a stacked one.
 */
import { useMotionValue } from 'framer-motion'
import { createContext, useContext } from 'react'

export const PinContext = createContext(null)
PinContext.displayName = 'PinContext'

const UNPINNED = Object.freeze({ pinned: false })

/** @returns {import('framer-motion').MotionValue<number>} */
export function usePinProgress() {
  const settled = useMotionValue(1)
  return useContext(PinContext)?.progress ?? settled
}

/** @returns {{pinned: boolean}} */
export function usePinState() {
  return useContext(PinContext)?.state ?? UNPINNED
}
