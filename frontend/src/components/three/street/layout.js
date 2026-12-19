/**
 * The Indian street diorama, as data (no three.js): one block of a mixed-use street on a plinth, the way a
 * neighbourhood high street looks in most Indian cities - two-to-four-storey lime-washed shop-houses with
 * rolling shutters, balconies and black rooftop water tanks, a footpath with black-and-yellow kerb stones,
 * a covered drain along the kerb, utility poles strung with sagging wires and a transformer, neem trees, a
 * zebra crossing and auto-rickshaws. Four civic issues are placed in it: a pothole, a garbage pile, an open drain
 * and a leaning streetlight.
 *
 * Units are metres. X runs along the street (-30..30), Z across it (negative = far side, positive = near the
 * camera), Y is up; the road surface is y = 0 and the footpaths sit FOOTPATH_HEIGHT above it.
 *
 * Everything is deterministic (seeded), so the live scene, the pre-rendered posters and the tests agree.
 */

export const EXTENT = Object.freeze({ minX: -30, maxX: 30, minZ: -16, maxZ: 12.5 })
export const ROAD = Object.freeze({ near: 4.5, far: -4.5 })
export const FOOTPATH = Object.freeze({ near: [4.5, 7.2], far: [-7.2, -4.5] })
export const FOOTPATH_HEIGHT = 0.22
export const GROUND_FLOOR = 3.6
export const UPPER_FLOOR = 3.05

/** Small deterministic PRNG (mulberry32), so every build of the street is identical. */
export function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Lime-wash facade colours, a little muted so the issue highlights stay the brightest thing on screen. */
export const FACADES = Object.freeze([
  '#E3BE6B', // turmeric ochre
  '#A9CFBF', // mint
  '#E2A497', // salmon pink
  '#9EC0D0', // powder blue
  '#EEE0C4', // cream
  '#D3906A', // terracotta
  '#BFC98F', // pista green
  '#E7CDA0', // sand
])
/** Shop signboards and shutters. */
export const SIGNBOARDS = Object.freeze(['#0F6B4F', '#B8432F', '#2D5E9E', '#E8892B', '#6B4C8A', '#1F7E5C'])

/**
 * The four civic issues of the story. `kind` matches the category objects (CATEGORY_OBJECTS); colours follow the
 * app's priority scale (utils/constants LEVEL_META) and the department of each kind.
 */
export const ISSUES = Object.freeze([
  Object.freeze({ id: 'pothole', kind: 'pothole', label: 'Pothole', department: 'Roads', at: [-6, 0, 1.7], radius: 1.5, severity: 'high' }),
  Object.freeze({ id: 'garbage', kind: 'garbage', label: 'Garbage pile', department: 'Sanitation', at: [9.2, FOOTPATH_HEIGHT, -6.15], radius: 1.4, severity: 'medium' }),
  Object.freeze({ id: 'drain', kind: 'drain', label: 'Open drain', department: 'Drainage', at: [18, FOOTPATH_HEIGHT, 4.95], radius: 1.7, severity: 'critical' }),
  Object.freeze({ id: 'pole', kind: 'streetlight', label: 'Leaning streetlight', department: 'Electrical', at: [-17.5, FOOTPATH_HEIGHT, -5.45], radius: 1.2, severity: 'high' }),
])

export const SEVERITY_COLORS = Object.freeze({ low: '#6E7A8A', medium: '#D99A0B', high: '#C65F33', critical: '#D03B2B' })
export const DEPARTMENT_COLORS = Object.freeze({ Roads: '#2D5E9E', Sanitation: '#1F7E5C', Drainage: '#3E8FA8', Electrical: '#E8892B' })
export const DETECTED_COLOR = '#F2B33D'
export const RESOLVED_COLOR = '#3E9673'

/** Buildings along one side of the street, packed from minX to maxX. */
function row(rand, { side, minX, maxX, depth, floors }) {
  const out = []
  let x = minX
  while (x < maxX - 2) {
    const width = Math.min(maxX - x, 4.4 + rand() * 3.2)
    const storeys = floors[0] + Math.floor(rand() * (floors[1] - floors[0] + 1))
    const d = depth[0] + rand() * (depth[1] - depth[0])
    const front = side === 'far' ? FOOTPATH.far[0] : FOOTPATH.near[1]
    out.push({
      side,
      x: x + width / 2,
      width: width - 0.12, // a hairline gap between neighbours reads as two houses
      depth: d,
      front,
      z: side === 'far' ? front - d / 2 : front + d / 2,
      floors: storeys,
      height: GROUND_FLOOR + (storeys - 1) * UPPER_FLOOR,
      color: FACADES[Math.floor(rand() * FACADES.length)],
      sign: SIGNBOARDS[Math.floor(rand() * SIGNBOARDS.length)],
      shutterOpen: rand() < 0.45,
      balcony: storeys > 1 && rand() < 0.7,
      tank: rand() < 0.75,
      stairHead: storeys > 1 && rand() < 0.4,
      ac: rand() < 0.55,
    })
    x += width
  }
  return out
}

function buildLayout() {
  const rand = seeded(20251)
  const far = row(rand, { side: 'far', minX: EXTENT.minX, maxX: EXTENT.maxX, depth: [6.2, 8.4], floors: [2, 4] })
  // The near side stays low and leaves an open plot in the middle (a big tree), so the camera sees the street.
  const near = [
    ...row(rand, { side: 'near', minX: EXTENT.minX, maxX: -9, depth: [4.4, 5.2], floors: [1, 2] }),
    ...row(rand, { side: 'near', minX: 12, maxX: EXTENT.maxX, depth: [4.4, 5.2], floors: [1, 2] }),
  ]

  const poleZ = -5.25
  const poles = [-26, -15, -4, 7, 18, 28].map((x, i) => ({ x, z: poleZ, height: 8.2, transformer: i === 3, lamp: true }))
  const trees = [
    { x: -23, z: 6.3, scale: 1, kind: 'neem' },
    { x: 1.5, z: 9.4, scale: 1.55, kind: 'banyan' },
    { x: 9.5, z: 6.4, scale: 0.85, kind: 'neem' },
    { x: 26, z: 6.2, scale: 0.95, kind: 'neem' },
    { x: -9.5, z: -6.4, scale: 0.75, kind: 'neem' },
  ]
  const autos = [
    { x: -12.5, z: -3.25, heading: 0.06, color: '#1E7A4C', parked: true },
    { x: 22.5, z: -3.3, heading: -0.04, color: '#2B2B2B', parked: true },
    { x: -24, z: 2.1, heading: 0, color: '#1E7A4C', parked: false, speed: 3.2 },
  ]
  const bins = [{ x: 11.4, z: -6.35, color: '#1F7E5C' }, { x: 12.3, z: -6.35, color: '#2D5E9E' }]
  return Object.freeze({
    far,
    near,
    buildings: [...far, ...near],
    poles,
    leaningPole: { x: ISSUES[3].at[0], z: ISSUES[3].at[2], height: 7.2, lean: 0.24 },
    trees,
    autos,
    bins,
    crossing: { x: -0.5, width: 4 },
    drain: { from: 14.6, to: 22.4, z: 4.95, gap: [16.6, 19.4] },
  })
}

let cached = null
/** The street (built once, frozen). */
export function getStreet() {
  if (!cached) cached = buildLayout()
  return cached
}
