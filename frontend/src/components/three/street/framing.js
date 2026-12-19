/** Composition of the street scene (no three.js): where the subject sits in the frame, and the card's pin spots. */
import { FOOTPATH_HEIGHT } from './layout'

/** Spots for the dashboard card's pins, along the street (at most eight pins). */
export const PIN_SPOTS = Object.freeze([
  [-8.5, 0, 2.6],
  [4, FOOTPATH_HEIGHT, -5.9],
  [15, 0, -2.2],
  [-20, FOOTPATH_HEIGHT, 5.8],
  [23, 0, 2.4],
  [-1, 0, -2.6],
  [-26, 0, -1.8],
  [10, FOOTPATH_HEIGHT, 5.8],
])

/** Framing -> { x, y, zoom }: where the subject sits (NDC) and how far the camera pulls back. */
export function parseFraming(framing, aspect) {
  if (typeof framing === 'string' && /^-?[\d.]+ -?[\d.]+ [\d.]+$/.test(framing.trim())) {
    const [x, y, zoom] = framing.trim().split(/\s+/).map(Number)
    return { x, y, zoom }
  }
  const mode = framing === 'auto' || !framing ? (aspect > 1.25 ? 'left' : aspect < 0.85 ? 'top' : 'center') : framing
  if (mode === 'left') return { x: 0.3, y: -0.02, zoom: 1.08 }
  if (mode === 'top') return { x: 0, y: -0.28, zoom: 1.25 }
  return { x: 0, y: 0, zoom: 1 }
}
