/**
 * MapLibre GL setup and the small geometry helpers every map component shares.
 *
 * MapLibre GL JS (BSD-3-Clause) draws vector tiles with WebGL: smooth zoom and rotation, tilt and 3D buildings,
 * and GPU-drawn layers that stay fast with tens of thousands of complaint pins. It is imported only from this
 * folder, which only map pages load (every page is lazy), so it is a separate chunk that pages without a map
 * never download. Coordinates: CivicAI's components take `[lat, lng]` / `{lat, lng}` like before; MapLibre and
 * GeoJSON use `[lng, lat]` - the helpers below convert.
 */
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import './basemap.css'

// MapLibre finds its worker next to its own module file; bundlers move that file (Vite's dev pre-bundling, the
// production chunks), so the worker is emitted as an asset and its URL set explicitly.
maplibregl.setWorkerUrl(workerUrl)

export { maplibregl }

export const MAX_ZOOM = 20

/** The whole of India, `[[south, west], [north, east]]`: the opening view of the map pages and the report's picker. */
export const INDIA_BOUNDS = Object.freeze([
  [6.5, 68.1],
  [35.7, 97.4],
])

/** Round to 6 decimals (about 0.1 m) - the precision of the backend's Decimal(9, 6) coordinates. */
export function round6(value) {
  return Math.round(Number(value) * 1e6) / 1e6
}

/** True for a usable latitude / longitude pair. */
export function isValidLatLng(lat, lng) {
  const a = Number(lat)
  const b = Number(lng)
  return lat !== null && lng !== null && lat !== '' && lng !== '' && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(a === 0 && b === 0)
}

/** `[lat, lng]` of an API point (`latitude` / `longitude`, or `lat` / `lng`), or null. */
export function toLatLng(point) {
  if (!point) return null
  if (Array.isArray(point)) return isValidLatLng(point[0], point[1]) ? [Number(point[0]), Number(point[1])] : null
  const lat = point.latitude ?? point.lat
  const lng = point.longitude ?? point.lng
  return isValidLatLng(lat, lng) ? [Number(lat), Number(lng)] : null
}

/** `[lng, lat]` (MapLibre order) of anything toLatLng accepts, or null. */
export function toLngLat(point) {
  const latLng = toLatLng(point)
  return latLng ? [latLng[1], latLng[0]] : null
}

/** `[[west, south], [east, north]]` around the points, or null. */
export function boundsOf(points) {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  let any = false
  for (const point of points ?? []) {
    const latLng = toLatLng(point)
    if (!latLng) continue
    any = true
    south = Math.min(south, latLng[0])
    north = Math.max(north, latLng[0])
    west = Math.min(west, latLng[1])
    east = Math.max(east, latLng[1])
  }
  return any ? [[west, south], [east, north]] : null
}

/** Leaflet-style `[[south, west], [north, east]]` -> MapLibre `[[west, south], [east, north]]`. */
export function fromLeafletBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length !== 2) return null
  const [[south, west], [north, east]] = bounds.map((corner) => corner.map(Number))
  return [west, south, east, north].every(Number.isFinite) ? [[west, south], [east, north]] : null
}

const EARTH_RADIUS = 6_371_008.8

/** Distance in metres between two `{lat, lng}` (haversine). */
export function distanceMeters(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * GeoJSON Polygon approximating a circle of `radius` metres around `[lat, lng]` (64 steps). Map circles in
 * metres (hotspots, risk zones, GPS accuracy) are drawn as polygons so they keep their true size at every zoom.
 */
export function circlePolygon(center, radius, steps = 64) {
  const [lat, lng] = center
  const ring = []
  const angular = radius / EARTH_RADIUS
  const latRad = (lat * Math.PI) / 180
  const lngRad = (lng * Math.PI) / 180
  for (let i = 0; i <= steps; i += 1) {
    const bearing = (i / steps) * 2 * Math.PI
    const pLat = Math.asin(Math.sin(latRad) * Math.cos(angular) + Math.cos(latRad) * Math.sin(angular) * Math.cos(bearing))
    const pLng = lngRad + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(latRad), Math.cos(angular) - Math.sin(latRad) * Math.sin(pLat))
    ring.push([round6((pLng * 180) / Math.PI), round6((pLat * 180) / Math.PI)])
  }
  ring[ring.length - 1] = ring[0]
  return { type: 'Polygon', coordinates: [ring] }
}

/** Area in square metres of a GeoJSON ring `[[lng, lat], ...]` (spherical excess approximation). */
export function ringAreaMeters(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return 0
  const toRad = (deg) => (deg * Math.PI) / 180
  let total = 0
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lng1, lat1] = ring[i]
    const [lng2, lat2] = ring[i + 1]
    total += toRad(lng2 - lng1) * (2 + Math.sin(toRad(lat1)) + Math.sin(toRad(lat2)))
  }
  return Math.abs((total * EARTH_RADIUS * EARTH_RADIUS) / 2)
}

/** Point-in-polygon for GeoJSON Polygon / MultiPolygon geometries (`[lng, lat]`, holes respected). */
export function geometryContains(geometry, lng, lat) {
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : []
  const inRing = (ring) => {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i]
      const [xj, yj] = ring[j]
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
  }
  return polygons.some((polygon) => polygon?.length && inRing(polygon[0]) && !polygon.slice(1).some(inRing))
}
