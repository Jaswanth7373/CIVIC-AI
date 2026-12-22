/**
 * The map view in the URL, so "Share view" links open exactly the same map.
 *
 * Hash (camera and look, changes often, never reaches the server):
 *   #map=<zoom>/<lat>/<lng>[/<bearing>/<pitch>]&base=<version>&layers=<id>,<id>
 * Query string (filters, which the page's data requests also use): see `encodeFilters` / `decodeFilters`.
 *   ?status=assigned,in_progress&priority=high&category=pothole&from=2026-10-01&to=2026-10-31&review=1&emergency=1
 * Numbers are rounded (zoom 2 decimals, coordinates 5 = about 1 m, angles whole degrees) so links stay short.
 */
const round = (value, digits) => {
  const factor = 10 ** digits
  return Math.round(Number(value) * factor) / factor
}

/** `#map=...` string for a camera and the visible layers. */
export function encodeView({ zoom, lat, lng, bearing = 0, pitch = 0, base, layers } = {}) {
  const parts = [round(zoom, 2), round(lat, 5), round(lng, 5)]
  const angles = Math.round(bearing) !== 0 || Math.round(pitch) !== 0
  if (angles) parts.push(Math.round(((bearing % 360) + 360) % 360), Math.round(pitch))
  const params = [`map=${parts.join('/')}`]
  if (base) params.push(`base=${encodeURIComponent(base)}`)
  if (layers?.length) params.push(`layers=${layers.map(encodeURIComponent).join(',')}`)
  return `#${params.join('&')}`
}

/** The view in a hash, or null when there is none (or it is malformed). Never throws. */
export function decodeView(hash) {
  const text = String(hash ?? '').replace(/^#/, '')
  if (!text) return null
  const params = new URLSearchParams(text)
  const map = params.get('map')
  if (!map) return null
  const [zoom, lat, lng, bearing = 0, pitch = 0] = map.split('/').map(Number)
  if (![zoom, lat, lng, bearing, pitch].every(Number.isFinite)) return null
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || zoom < 0 || zoom > 22 || pitch < 0 || pitch > 85) return null
  const layers = params.get('layers')
  return {
    zoom,
    lat,
    lng,
    bearing,
    pitch,
    base: params.get('base') || null,
    layers: layers ? layers.split(',').filter(Boolean) : null,
  }
}

/** Filter keys kept in the query string, mapped to the API's parameter names. */
export const FILTER_KEYS = Object.freeze({
  status: 'status',
  priority: 'priority_level',
  category: 'category',
  department: 'department',
  from: 'date_from',
  to: 'date_to',
  review: 'needs_review',
  emergency: 'is_emergency',
  overdue: 'is_overdue',
})

const LIST_KEYS = new Set(['status', 'priority'])
const FLAG_KEYS = new Set(['review', 'emergency', 'overdue'])

/** Filters `{status: [...], priority: [...], category, department, from, to, review, emergency, overdue}` from a query string. */
export function decodeFilters(search) {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(String(search ?? '').replace(/^\?/, ''))
  const filters = {}
  Object.keys(FILTER_KEYS).forEach((key) => {
    const value = params.get(key)
    if (value == null || value === '') return
    if (LIST_KEYS.has(key)) filters[key] = value.split(',').filter(Boolean)
    else if (FLAG_KEYS.has(key)) {
      if (value === '1' || value === 'true') filters[key] = true
    } else filters[key] = value
  })
  return filters
}

/** Writes `filters` into `params` (a URLSearchParams, changed in place and returned); empty values are removed. */
export function encodeFilters(filters, params = new URLSearchParams()) {
  Object.keys(FILTER_KEYS).forEach((key) => {
    const value = filters?.[key]
    params.delete(key)
    if (LIST_KEYS.has(key)) {
      if (Array.isArray(value) && value.length) params.set(key, value.join(','))
    } else if (FLAG_KEYS.has(key)) {
      if (value) params.set(key, '1')
    } else if (value) params.set(key, String(value))
  })
  return params
}

/** The API query parameters for `filters` (lists comma separated, flags as `true`). */
export function filtersToApi(filters) {
  const query = {}
  Object.entries(FILTER_KEYS).forEach(([key, apiKey]) => {
    const value = filters?.[key]
    if (LIST_KEYS.has(key)) {
      if (Array.isArray(value) && value.length) query[apiKey] = value.join(',')
    } else if (FLAG_KEYS.has(key)) {
      if (value) query[apiKey] = true
    } else if (value) query[apiKey] = value
  })
  return query
}
