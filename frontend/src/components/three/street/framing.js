/** Composition of the street scene (no three.js): where the subject sits in the frame, and the card's pin spots. */
import { FOOTPATH_HEIGHT } from './layout'

/** Spots for the dashboard card's pins (at most eight): on the road and the far footpath, all inside the card's view and clear
 * of the banyan and the near row of buildings (street.test.jsx projects them through the card camera). */
export const PIN_SPOTS = Object.freeze([
  [-8.5, 0, 2.6],
  [4, FOOTPATH_HEIGHT, -5.9],
  [13, 0, -2.2],
  [-14, FOOTPATH_HEIGHT, -5.9],
  [13, 0, 2.8],
  [-1, 0, -2.6],
  [-15, 0, 1],
  [8, 0, -2.4],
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
