/**
 * Circles with a real radius in metres (they keep their ground size at every zoom), drawn on the GPU.
 *
 * CircleLayer({id, circles, onClick, tooltip}) - many circles in one layer:
 *   circles = [{id, center: [lat, lng], radius (m), color, fillOpacity?, weight?, dashed?, data?}]
 *   onClick(circle) makes them clickable; tooltip(circle) -> ReactNode shows a hover label (mouse) that also
 *   opens on click / tap.
 * MapCircle({center, radius, color, ...}) - a single circle (selection ring, GPS accuracy, buffers).
 * Dashed outlines use a separate line layer (MapLibre cannot switch dashes per feature).
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { circlePolygon, isValidLatLng } from './engine'
import { Popup } from './Popup'
import { useGeoJsonLayers, useLayerEvents } from './useMapLayer'

const safeId = (value) => `civic-${String(value).replace(/[^a-zA-Z0-9_-]/g, '')}`

export function CircleLayer({ id, circles = [], onClick, tooltip, interactive = true, beforeId }) {
  const autoId = useId()
  const sourceId = safeId(id ?? autoId)
  const [hover, setHover] = useState(null)

  const data = useMemo(
    () => ({
      type: 'FeatureCollection',
      features: circles
        .filter((circle) => isValidLatLng(circle.center?.[0], circle.center?.[1]) && Number(circle.radius) > 0)
        .map((circle, index) => ({
          type: 'Feature',
          id: index,
          geometry: circlePolygon([Number(circle.center[0]), Number(circle.center[1])], Number(circle.radius)),
          properties: {
            key: String(circle.id ?? index),
            color: circle.color ?? '#e8730c',
            fill: circle.fillOpacity ?? 0.16,
            weight: circle.weight ?? 2,
            dashed: Boolean(circle.dashed),
          },
        })),
    }),
    [circles],
  )
  const byKey = useMemo(() => new Map(circles.map((circle, index) => [String(circle.id ?? index), circle])), [circles])

  const layers = useMemo(
    () => [
      { id: `${sourceId}-fill`, type: 'fill', source: sourceId, beforeId, metadata: { 'civic:interactive': interactive && Boolean(onClick || tooltip) }, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'fill'] } },
      { id: `${sourceId}-line`, type: 'line', source: sourceId, beforeId, filter: ['!', ['get', 'dashed']], metadata: { 'civic:interactive': false }, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'weight'], 'line-opacity': 0.9 } },
      { id: `${sourceId}-dash`, type: 'line', source: sourceId, beforeId, filter: ['get', 'dashed'], metadata: { 'civic:interactive': false }, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'weight'], 'line-dasharray': [2, 1.6] } },
    ],
    [sourceId, interactive, onClick, tooltip, beforeId],
  )
  useGeoJsonLayers({ id: sourceId, data, layers })

  const pick = useCallback((event) => byKey.get(event.features?.[0]?.properties?.key), [byKey])
  useLayerEvents(interactive && (onClick || tooltip) ? `${sourceId}-fill` : '', {
    click: (event) => {
      const circle = pick(event)
      if (!circle) return
      if (tooltip) setHover({ circle, at: [event.lngLat.lat, event.lngLat.lng], pinned: true })
      onClick?.(circle)
    },
    mousemove: tooltip
      ? (event) => {
          const circle = pick(event)
          setHover((current) => (current?.pinned ? current : circle ? { circle, at: [event.lngLat.lat, event.lngLat.lng], pinned: false } : null))
        }
      : undefined,
    mouseleave: tooltip ? () => setHover((current) => (current?.pinned ? current : null)) : undefined,
  })

  return hover && tooltip ? (
    <Popup position={hover.at} closeButton={hover.pinned} offset={8} onClose={() => setHover(null)} className={hover.pinned ? undefined : 'civic-map-tooltip'}>
      {tooltip(hover.circle)}
    </Popup>
  ) : null
}

export function MapCircle({ id, center, radius, color = '#1f5fad', fillOpacity = 0.12, weight = 1.5, dashed = false }) {
  const circles = useMemo(
    () => [{ id: 'one', center, radius, color, fillOpacity, weight, dashed }],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [center?.[0], center?.[1], radius, color, fillOpacity, weight, dashed],
  )
  return <CircleLayer id={id} circles={circles} interactive={false} />
}

export default CircleLayer
