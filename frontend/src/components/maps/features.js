/**
 * Plain data helpers shared by the map layers (kept out of the component files so React fast refresh works):
 * - complaintFeatures(points, categories): GeoJSON for complaint points (/complaints/map/ rows or decoded
 *   /complaints/geo/ rows) - used by ClusterLayer and the heatmap;
 * - hotspotBadgeSize / badgeOffsets: the size of a hotspot's count badge and the pixel shifts that keep the badges
 *   from overlapping.
 */
import { LEVEL_ORDER } from '@/utils/constants'
import { toLngLat } from './engine'

const CLOSED = new Set(['resolved', 'closed', 'rejected'])

/** GeoJSON features for complaint points. */
export function complaintFeatures(points, categories) {
  const features = []
  for (const point of points ?? []) {
    const coordinates = toLngLat(point)
    if (!coordinates) continue
    const category = point.category && typeof point.category === 'object' ? point.category : categories?.[point.category]
    const level = point.priority_level ?? point.priority ?? ''
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates },
      properties: {
        id: point.id,
        color: /^#[0-9a-f]{6}$/i.test(category?.color ?? '') ? category.color : '#6a7a77',
        level: LEVEL_ORDER.indexOf(level),
        critical: level === 'critical',
        closed: CLOSED.has(point.status),
        emergency: Boolean(point.is_emergency ?? point.emergency) && !CLOSED.has(point.status),
        created: point.created ?? (point.created_at ? Math.round(Date.parse(point.created_at) / 1000) : 0),
      },
    })
  }
  return { type: 'FeatureCollection', features }
}


const BADGE_GAP = 4

/** Diameter in pixels of the count badge of a hotspot with `count` complaints. */
export function hotspotBadgeSize(count) {
  return Math.max(0, Math.round(Number(count) || 0)) < 100 ? 30 : 36
}

/** Pixel offsets ([dx, dy] per cluster) that keep the badges from overlapping at the current zoom. */
export function badgeOffsets(project, clusters) {
  if (clusters.length < 2) return clusters.map(() => [0, 0])
  const points = clusters.map((cluster) => project([Number(cluster.longitude), Number(cluster.latitude)]))
  const radii = clusters.map((cluster) => hotspotBadgeSize(cluster.count) / 2)
  const weights = clusters.map((cluster) => Math.max(1, Number(cluster.count) || 0))
  const offsets = clusters.map(() => [0, 0])
  for (let pass = 0; pass < 60; pass += 1) {
    let moved = false
    for (let i = 0; i < points.length; i += 1) {
      for (let j = i + 1; j < points.length; j += 1) {
        let dx = points[j].x + offsets[j][0] - (points[i].x + offsets[i][0])
        let dy = points[j].y + offsets[j][1] - (points[i].y + offsets[i][1])
        let distance = Math.hypot(dx, dy)
        const needed = radii[i] + radii[j] + BADGE_GAP
        if (distance >= needed - 0.01) continue
        if (distance < 0.01) [dx, dy, distance] = [1, 0, 1]
        const push = needed - distance
        const share = weights[j] / (weights[i] + weights[j])
        offsets[i][0] -= (dx / distance) * push * share
        offsets[i][1] -= (dy / distance) * push * share
        offsets[j][0] += (dx / distance) * push * (1 - share)
        offsets[j][1] += (dy / distance) * push * (1 - share)
        moved = true
      }
    }
    if (!moved) break
  }
  return offsets.map(([dx, dy]) => [Math.round(dx), Math.round(dy)])
}
