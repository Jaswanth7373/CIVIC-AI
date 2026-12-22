/**
 * Plain helpers of the explorer components (kept apart so React fast refresh works on the component files):
 * directions (formatDuration, navigationLinks), measuring (pathLength, polygonArea, formatArea, useMapClicks),
 * the place card (nearbyPoints, shareUrl) and the search box (recent searches, suggestionOptions).
 */
import { useEffect, useRef } from 'react'
import { distanceMeters, ringAreaMeters } from '../engine'
import { encodeView } from '../urlState'
import { formatNumber } from '@/utils/format'

export const NEARBY_RADIUS_M = 300
const RECENT_KEY = 'civicai.map.recent'
const RECENT_MAX = 6

export function formatDuration(seconds) {
  const minutes = Math.max(1, Math.round(Number(seconds) / 60))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim()
}

export function navigationLinks(to, from) {
  const destination = `${to.lat},${to.lng}`
  const origin = from ? `&origin=${from.lat},${from.lng}` : ''
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${destination}${origin}&travelmode=driving`,
    apple: `https://maps.apple.com/?daddr=${destination}${from ? `&saddr=${from.lat},${from.lng}` : ''}&dirflg=d`,
  }
}

export function pathLength(points) {
  let total = 0
  for (let i = 1; i < points.length; i += 1) total += distanceMeters(points[i - 1], points[i])
  return total
}

export function polygonArea(points) {
  if (points.length < 3) return 0
  const ring = points.map((point) => [point.lng, point.lat])
  ring.push(ring[0])
  return ringAreaMeters(ring)
}

export function formatArea(squareMetres) {
  if (squareMetres >= 1_000_000) return `${formatNumber(squareMetres / 1_000_000, { digits: 2 })} km²`
  if (squareMetres >= 10_000) return `${formatNumber(squareMetres / 10_000, { digits: 2 })} ha`
  return `${formatNumber(Math.round(squareMetres))} m²`
}

export function useMapClicks(map, onClick, enabled = true) {
  const handler = useRef(onClick)
  useEffect(() => {
    handler.current = onClick
  })
  useEffect(() => {
    if (!map || !enabled) return undefined
    const canvas = map.getCanvasContainer()
    canvas.style.cursor = 'crosshair'
    const click = (event) => handler.current?.({ lat: event.lngLat.lat, lng: event.lngLat.lng }, event)
    map.on('click', click)
    map.doubleClickZoom.disable()
    return () => {
      canvas.style.cursor = ''
      map.off('click', click)
      map.doubleClickZoom.enable()
    }
  }, [map, enabled])
}

export function nearbyPoints(points, place, radius = NEARBY_RADIUS_M) {
  return (points ?? [])
    .map((point) => ({ point, distance: distanceMeters(place, { lat: Number(point.lat ?? point.latitude), lng: Number(point.lng ?? point.longitude) }) }))
    .filter((entry) => Number.isFinite(entry.distance) && entry.distance <= radius)
    .sort((a, b) => a.distance - b.distance)
}

export function shareUrl(place, zoom = 17) {
  const { origin, pathname, search } = window.location
  return `${origin}${pathname}${search}${encodeView({ zoom, lat: place.lat, lng: place.lng })}&pin=1`
}

export function readRecent() {
  try {
    const list = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((item) => item && item.label).slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

export function rememberRecent(result) {
  try {
    const { raw: _raw, ...entry } = result
    const rest = readRecent().filter((item) => !(item.kind === entry.kind && item.label === entry.label))
    window.localStorage.setItem(RECENT_KEY, JSON.stringify([entry, ...rest].slice(0, RECENT_MAX)))
  } catch {
    // Private mode / storage full: recent searches are a convenience only.
  }
}

/** Flattens a /geo/suggest/ answer into one list of options. */
export function suggestionOptions(data) {
  if (!data) return []
  const options = []
  ;(data.complaints ?? []).forEach((row) =>
    options.push({ kind: 'complaint', id: row.id, label: row.complaint_number, detail: row.title, lat: row.latitude, lng: row.longitude, raw: row }),
  )
  ;(data.areas ?? []).forEach((row) => options.push({ kind: 'area', id: row.id, label: row.name, detail: [row.kind, row.code].filter(Boolean).join(' · '), bbox: row.bbox, raw: row }))
  ;(data.landmarks ?? []).forEach((row) =>
    options.push({ kind: 'landmark', id: row.id, label: row.name, detail: String(row.zone_type ?? '').replace(/_/g, ' '), lat: row.latitude, lng: row.longitude, raw: row }),
  )
  ;(data.places ?? []).forEach((row, index) => {
    const parts = String(row.display_name ?? row.address ?? '').split(',').map((part) => part.trim()).filter(Boolean)
    options.push({ kind: 'place', id: `place-${index}`, label: parts[0] || row.city || 'Place', detail: parts.slice(1, 4).join(', '), lat: Number(row.latitude), lng: Number(row.longitude), raw: row })
  })
  return options
}
