/**
 * Small layers rendered INSIDE the hotspot map (children of ComplaintMap / BaseMap, so `useMap()` works).
 *
 * - MapFocus({target}): flies to `target` whenever it changes - `{bounds: [[lat, lng], [lat, lng]]}` (a
 *   cluster's extent) or `{lat, lng, zoom}`. Honours prefers-reduced-motion (jumps instead of flying). MapLibre
 *   draws the circles on the GPU at their true size during the flight, so nothing needs hiding on the way.
 * - SelectionRing({center, radius}): the selected hotspot drawn with a dashed road-marking yellow ring - the
 *   product's lane-line motif - on top of its severity circle; not interactive.
 * The layer switches (complaint pins, grouping, hotspot circles) live in the map's own Layers panel (dataLayers).
 */
import { useReducedMotion } from 'framer-motion'
import { useEffect } from 'react'
import { MapCircle, isValidLatLng, useMap } from '@/components/maps'
import '@/styles/admin.css'

const FLIGHT_MS = 800
const PADDING = 56

export function MapFocus({ target }) {
  const map = useMap()
  const reducedMotion = useReducedMotion()
  useEffect(() => {
    if (!target || !map) return
    const duration = reducedMotion ? 0 : FLIGHT_MS
    if (Array.isArray(target.bounds) && target.bounds.length === 2) {
      const [[south, west], [north, east]] = target.bounds.map((corner) => corner.map(Number))
      if (south === north && west === east) {
        map.flyTo({ center: [west, south], zoom: 16, duration })
      } else {
        map.fitBounds([[west, south], [east, north]], { duration, padding: PADDING, maxZoom: 16 })
      }
    } else if (isValidLatLng(target.lat, target.lng)) {
      map.flyTo({ center: [Number(target.lng), Number(target.lat)], zoom: target.zoom ?? 15, duration, padding: PADDING })
    }
  }, [map, target, reducedMotion])
  return null
}

export function SelectionRing({ center, radius }) {
  const lat = Number(center?.[0])
  const lng = Number(center?.[1])
  if (!isValidLatLng(lat, lng)) return null
  return <MapCircle id="hotspot-selection" center={[lat, lng]} radius={Math.max(80, Number(radius) || 0) + 30} color="#f5b700" fillOpacity={0} weight={3} dashed />
}
