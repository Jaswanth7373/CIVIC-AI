/**
 * What the 3D city view draws, as plain data (no three.js, unit tested):
 *
 * - hexCells(points, radius, refLat): complaints grouped into a fixed hexagonal grid of `radius` metres. A cell keeps
 *   its place while the map pans (the grid is anchored to the earth, not to the view). One tower per cell.
 * - placeCells(cells, apart, refLat): for the view of the whole country, the same cells moved to where their
 *   complaints are, with neighbours merged: one tower on each city instead of one in the middle of a 200 km cell.
 * - towerHeight(open, most, tallest): height of a tower for `open` complaints when the busiest cell has `most`.
 * - tallestTower(towers) / labelledCells(cells): keep a crowded city readable.
 * - tourStops(points): the most urgent open complaints, far enough apart to be worth flying between.
 * - kindOf(category): which 3D model stands for a category.
 */
import { LEVEL_ORDER } from '@/utils/constants'
import { distanceMeters, isValidLatLng } from '../engine'
import { isOpen, priorityRank } from '../explorer/analysis'

const METERS_PER_DEGREE = 111_319.49
const SQRT3 = Math.sqrt(3)

export const latOf = (point) => Number(point.lat ?? point.latitude)
export const lngOf = (point) => Number(point.lng ?? point.longitude)
export const levelOf = (point) => point.priority_level ?? point.priority ?? ''
export const isEmergency = (point) => Boolean(point.emergency ?? point.is_emergency) && isOpen(point)

/** Ground metres covered by one CSS pixel at a zoom (512 px tiles). */
export function metersPerPixel(lat, zoom) {
  return (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom)
}

export function hexCells(points, radius, refLat) {
  const kx = METERS_PER_DEGREE * Math.cos((refLat * Math.PI) / 180)
  const cells = new Map()
  for (const point of points ?? []) {
    const lat = latOf(point)
    const lng = lngOf(point)
    if (!isValidLatLng(lat, lng)) continue
    const x = lng * kx
    const y = lat * METERS_PER_DEGREE
    // Axial coordinates of a pointy-top hexagon, rounded in cube space.
    const q = ((SQRT3 / 3) * x - y / 3) / radius
    const r = ((2 / 3) * y) / radius
    let rq = Math.round(q)
    let rr = Math.round(r)
    const rs = Math.round(-q - r)
    const dq = Math.abs(rq - q)
    const dr = Math.abs(rr - r)
    const ds = Math.abs(rs + q + r)
    if (dq > dr && dq > ds) rq = -rr - rs
    else if (dr > ds) rr = -rq - rs
    const key = `${rq},${rr}`
    let cell = cells.get(key)
    if (!cell) {
      cell = { key, lat: (radius * 1.5 * rr) / METERS_PER_DEGREE, lng: (radius * SQRT3 * (rq + rr / 2)) / kx, count: 0, open: 0, overdue: 0, emergency: 0, level: -1, points: [] }
      cells.set(key, cell)
    }
    cell.count += 1
    cell.points.push(point)
    if (!isOpen(point)) continue
    cell.open += 1
    if (point.overdue || point.is_overdue) cell.overdue += 1
    if (isEmergency(point)) cell.emergency += 1
    cell.level = Math.max(cell.level, LEVEL_ORDER.indexOf(levelOf(point)))
  }
  return [...cells.values()]
}

/** Below this zoom the map shows the country: towers stand on their cities. */
export const COUNTRY_ZOOM = 8

export function placeCells(cells, apart, refLat) {
  const shrink = Math.cos((refLat * Math.PI) / 180)
  const placed = []
  for (const cell of [...cells].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1))) {
    const lat = cell.points.reduce((sum, point) => sum + latOf(point), 0) / cell.count
    const lng = cell.points.reduce((sum, point) => sum + lngOf(point), 0) / cell.count
    const near = placed.find((other) => Math.hypot((other.lng - lng) * shrink, other.lat - lat) * METERS_PER_DEGREE < apart)
    if (!near) {
      placed.push({ ...cell, lat, lng, points: [...cell.points] })
      continue
    }
    const count = near.count + cell.count
    near.lat = (near.lat * near.count + lat * cell.count) / count
    near.lng = (near.lng * near.count + lng * cell.count) / count
    near.count = count
    near.open += cell.open
    near.overdue += cell.overdue
    near.emergency += cell.emergency
    near.level = Math.max(near.level, cell.level)
    near.points.push(...cell.points)
  }
  return placed
}

/** Close to proportional, with a floor so that a single open complaint is still a tower and not a tile. */
export function towerHeight(open, most, tallest) {
  if (open <= 0) return 0
  return tallest * (0.12 + 0.88 * (open / Math.max(open, most, 1)) ** 0.8)
}

/** Pixels for the tallest tower: lower when many areas have open complaints, so a busy city is not one solid wall. */
export function tallestTower(towers) {
  return 150 * Math.min(1, Math.max(0.3, Math.sqrt(60 / Math.max(1, towers))))
}

/** The cells that get a number: all of them, or only the busiest when there are too many to read. */
export function labelledCells(cells, limit = 90) {
  const open = cells.filter((cell) => cell.open)
  return open.length <= limit ? open : open.sort((a, b) => b.open - a.open || b.level - a.level).slice(0, Math.round(limit * 0.6))
}

export function tourStops(points, { limit = 6, apart = 250 } = {}) {
  const stops = []
  const ranked = (points ?? [])
    .filter((point) => isOpen(point) && isValidLatLng(latOf(point), lngOf(point)))
    .sort((a, b) => priorityRank(b) - priorityRank(a) || (a.created ?? 0) - (b.created ?? 0) || a.id - b.id)
  for (const point of ranked) {
    const at = { lat: latOf(point), lng: lngOf(point) }
    if (stops.some((stop) => distanceMeters(at, { lat: latOf(stop), lng: lngOf(stop) }) < apart)) continue
    stops.push(point)
    if (stops.length >= limit) break
  }
  return stops
}

export const MODEL_KINDS = Object.freeze(['pothole', 'garbage', 'drainage', 'streetlight', 'water_leak', 'open_manhole', 'road_crack', 'fallen_tree', 'other'])

const WORDS = [
  ['manhole', 'open_manhole'],
  ['garbage', 'garbage'],
  ['waste', 'garbage'],
  ['drain', 'drainage'],
  ['sewage', 'drainage'],
  ['light', 'streetlight'],
  ['electric', 'streetlight'],
  ['water', 'water_leak'],
  ['leak', 'water_leak'],
  ['tree', 'fallen_tree'],
  ['crack', 'road_crack'],
  ['pothole', 'pothole'],
  ['road', 'pothole'],
]

export function kindOf(category) {
  if (MODEL_KINDS.includes(category?.slug)) return category.slug
  const text = `${category?.slug ?? ''} ${category?.name ?? ''}`.toLowerCase()
  return WORDS.find(([word]) => text.includes(word))?.[1] ?? 'other'
}
