/**
 * Plain calculations behind the explorer's data layers (no React, unit tested in tests/maps.test.js).
 *
 * - wardStats(points, wards): per ward `{open, overdue, total, slaShare}` - by the complaint's `jurisdiction` id when
 *   the backend set one, else by point-in-polygon (demo complaints have none).
 * - duplicateGroups(points, radius): open complaints of the same category within `radius` metres of each other
 *   (single-link groups), for the "likely duplicates" bubbles.
 * - priorityRank / sortJobs(points, from): officer job list - most urgent first, then nearest.
 * - pointsInView(points, bounds) and toCsv(rows, columns) for the command-centre list and export.
 */
import { LEVEL_ORDER } from '@/utils/constants'
import { distanceMeters, geometryContains } from '../engine'

const CLOSED = new Set(['resolved', 'closed', 'rejected', 'verified'])
export const isOpen = (point) => !CLOSED.has(point.status)
const latOf = (point) => Number(point.lat ?? point.latitude)
const lngOf = (point) => Number(point.lng ?? point.longitude)

export function wardStats(points, wards) {
  const stats = new Map((wards ?? []).map((ward) => [ward.id, { open: 0, overdue: 0, total: 0, slaShare: 0 }]))
  const withShape = (wards ?? []).filter((ward) => ward.geometry)
  for (const point of points ?? []) {
    let wardId = point.jurisdiction != null && stats.has(point.jurisdiction) ? point.jurisdiction : null
    if (wardId == null) {
      const lng = lngOf(point)
      const lat = latOf(point)
      const ward = withShape.find((candidate) => {
        const [west, south, east, north] = candidate.bbox ?? [-180, -90, 180, 90]
        return lng >= west && lng <= east && lat >= south && lat <= north && geometryContains(candidate.geometry, lng, lat)
      })
      wardId = ward?.id ?? null
    }
    if (wardId == null) continue
    const entry = stats.get(wardId)
    entry.total += 1
    if (isOpen(point)) {
      entry.open += 1
      if (point.overdue) entry.overdue += 1
    }
  }
  stats.forEach((entry) => {
    entry.slaShare = entry.open ? entry.overdue / entry.open : 0
  })
  return stats
}

export function duplicateGroups(points, radius = 300) {
  const open = (points ?? []).filter((point) => isOpen(point) && Number.isFinite(latOf(point)) && Number.isFinite(lngOf(point)))
  const byCategory = new Map()
  open.forEach((point) => {
    const key = point.category?.slug ?? point.category?.id ?? point.category ?? 'none'
    if (!byCategory.has(key)) byCategory.set(key, [])
    byCategory.get(key).push(point)
  })
  const groups = []
  // Grid buckets of ~radius so each point is only compared with its neighbours.
  const cell = radius / 111_320
  byCategory.forEach((list, category) => {
    const parent = list.map((_, index) => index)
    const find = (index) => (parent[index] === index ? index : (parent[index] = find(parent[index])))
    const grid = new Map()
    list.forEach((point, index) => {
      const gx = Math.floor(lngOf(point) / cell)
      const gy = Math.floor(latOf(point) / cell)
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (const other of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
            if (distanceMeters({ lat: latOf(point), lng: lngOf(point) }, { lat: latOf(list[other]), lng: lngOf(list[other]) }) <= radius) parent[find(index)] = find(other)
          }
        }
      }
      const key = `${gx},${gy}`
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key).push(index)
    })
    const members = new Map()
    list.forEach((point, index) => {
      const root = find(index)
      if (!members.has(root)) members.set(root, [])
      members.get(root).push(point)
    })
    members.forEach((group) => {
      if (group.length < 2) return
      const lat = group.reduce((sum, point) => sum + latOf(point), 0) / group.length
      const lng = group.reduce((sum, point) => sum + lngOf(point), 0) / group.length
      const spread = Math.max(...group.map((point) => distanceMeters({ lat, lng }, { lat: latOf(point), lng: lngOf(point) })))
      groups.push({ id: `${category}-${group.map((point) => point.id).sort().join('-')}`, category, lat, lng, radius: Math.max(60, spread + 40), points: group })
    })
  })
  return groups.sort((a, b) => b.points.length - a.points.length)
}

export function priorityRank(point) {
  const level = point.priority_level ?? point.priority
  const index = LEVEL_ORDER.indexOf(level)
  // Emergencies first, then the priority level; past the deadline breaks ties within a level.
  return (point.emergency || point.is_emergency ? 100 : 0) + (index < 0 ? 0 : index) * 10 + (point.overdue || point.is_overdue ? 5 : 0)
}

/** Most urgent first; equal urgency -> nearest first (when `from` is known). Adds `distance` (m) to each row. */
export function sortJobs(points, from) {
  return (points ?? [])
    .map((point) => ({ ...point, distance: from ? distanceMeters(from, { lat: latOf(point), lng: lngOf(point) }) : null }))
    .sort((a, b) => priorityRank(b) - priorityRank(a) || (a.distance ?? 0) - (b.distance ?? 0))
}

export function pointsInView(points, bounds) {
  if (!bounds) return points ?? []
  const [west, south, east, north] = bounds
  return (points ?? []).filter((point) => {
    const lat = latOf(point)
    const lng = lngOf(point)
    return lat >= south && lat <= north && (west <= east ? lng >= west && lng <= east : lng >= west || lng <= east)
  })
}

/** CSV text (RFC 4180 quoting; formulas neutralised so spreadsheets never run them). */
export function toCsv(rows, columns) {
  const cell = (value) => {
    let text = value == null ? '' : String(value)
    if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const header = columns.map((column) => cell(column.label)).join(',')
  const body = (rows ?? []).map((row) => columns.map((column) => cell(typeof column.value === 'function' ? column.value(row) : row[column.value])).join(','))
  return [header, ...body].join('\r\n')
}
