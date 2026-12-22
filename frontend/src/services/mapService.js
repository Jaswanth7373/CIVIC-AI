/**
 * Map endpoints (backend apps/core/geo_views.py, complaints `geo` action, jurisdictions, officer locations).
 * Every call goes through our backend: geocoding and routing keys, caching and rate limits stay on the server.
 */
import api from './api'

/** Compact rows `{fields, rows, categories, count, truncated}` -> `[{id, lat, lng, category, ...}]` + categories. */
export function decodeGeoRows(payload) {
  const fields = payload?.fields ?? []
  const rows = Array.isArray(payload?.rows) ? payload.rows : []
  const points = rows.map((row) => {
    const point = {}
    fields.forEach((field, index) => {
      point[field] = row[index]
    })
    return point
  })
  return { points, categories: payload?.categories ?? {}, truncated: Boolean(payload?.truncated) }
}

export const mapService = {
  /** Complaint pins for the map: `params` = list filters plus `bbox` (west,south,east,north) or `ids`. */
  async geo(params = {}, config = {}) {
    const { data } = await api.get('/complaints/geo/', { params, ...config })
    return decodeGeoRows(data)
  },

  /** One search box: `{complaints, areas, landmarks, places, places_source}`. */
  async suggest(q, near, config = {}) {
    const params = { q, ...(near ? { lat: near.lat.toFixed(4), lng: near.lng.toFixed(4) } : {}) }
    const { data } = await api.get('/geo/suggest/', { params, ...config })
    return data
  },

  /** Directions `{distance_m, duration_s, geometry, steps, source}` or `{source: 'unavailable'|'no_route'}`. */
  async route(from, to, profile = 'driving', config = {}) {
    const params = { from: `${from.lat},${from.lng}`, to: `${to.lat},${to.lng}`, profile }
    const { data } = await api.get('/geo/route/', { params, ...config })
    return data
  },

  /** Visiting order of stops `[{id, lat, lng}]` from `start` `{lat, lng}`: `{order, route, straight_line_m}`. */
  async trip(start, stops, profile = 'driving') {
    const { data } = await api.post('/geo/trip/', { start: { id: 'start', ...start }, stops, profile })
    return data
  },

  async jurisdictions({ geometry = true, all = false } = {}, config = {}) {
    const { data } = await api.get('/jurisdictions/', { params: { geometry: geometry ? 1 : undefined, all: all ? 1 : undefined }, ...config })
    return Array.isArray(data) ? data : []
  },
  async createJurisdiction(body) {
    const { data } = await api.post('/jurisdictions/', body)
    return data
  },
  async updateJurisdiction(id, body) {
    const { data } = await api.patch(`/jurisdictions/${id}/`, body)
    return data
  },
  async deleteJurisdiction(id) {
    await api.delete(`/jurisdictions/${id}/`)
  },

  /** Admin: officers sharing their position (fresh ones only). */
  async officerLocations(config = {}) {
    const { data } = await api.get('/officers/locations/', config)
    return Array.isArray(data) ? data : []
  },
  /** Officer: `{sharing, location}`. */
  async myLocation() {
    const { data } = await api.get('/officers/me/location/')
    return data
  },
  async shareMyLocation(position) {
    const { data } = await api.put('/officers/me/location/', position)
    return data
  },
  async stopSharingMyLocation() {
    await api.delete('/officers/me/location/')
  },
}

export default mapService
