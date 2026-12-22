/**
 * ClusterLayer - complaint points as category-coloured pins, clustered on the GPU (render inside a map).
 *
 * Props:
 * - points: `/complaints/map/` rows (`category` object) or decoded `/complaints/geo/` rows (`category` id, with
 *   `categories` = `{id: {name, color}}`). Fields used: id, latitude/longitude (or lat/lng), category,
 *   priority_level (or priority), status, is_emergency (or emergency).
 * - cluster: group nearby pins (default true); maxClusterRadius in px (default 48)
 * - selectedId, onSelect(point), focusSelected (zoom to the selected pin when it changes)
 * - id: source id (default "civic-complaints"; give another when two complaint layers share a map)
 *
 * Why GPU layers: MapLibre clusters in a web worker (supercluster) and draws pins as one symbol layer, so 10 000+
 * points pan and zoom smoothly - React renders nothing per pin. Looks: images.js (pins, cluster badges ringed in the
 * highest priority inside); emergencies get a pulsing red ring (a still ring with reduced motion); resolved and
 * closed complaints are paler pins with a check mark. Clicking a cluster zooms in until it splits.
 * Keyboard and screen-reader users reach the same complaints through the list that ComplaintMap offers next to the
 * map (canvas-drawn pins are not focusable).
 */
import { useEffect, useMemo, useRef } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { toLngLat } from './engine'
import { complaintFeatures } from './features'
import { pinImageExpression } from './images'
import { useMapContext } from './mapContext'
import { useGeoJsonLayers, useLayerEvents } from './useMapLayer'

export function ClusterLayer({ points = [], categories, cluster = true, selectedId = null, onSelect, focusSelected = false, maxClusterRadius = 48, id = 'civic-complaints' }) {
  const { map, version } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const data = useMemo(() => complaintFeatures(points, categories), [points, categories])
  const byId = useMemo(() => new Map(points.map((point) => [point.id, point])), [points])
  const sourceOptions = useMemo(
    () => (cluster ? { cluster: true, clusterRadius: maxClusterRadius, clusterMaxZoom: 16, clusterProperties: { maxLevel: ['max', ['get', 'level']] } } : {}),
    [cluster, maxClusterRadius],
  )

  const layers = useMemo(
    () => [
      {
        id: `${id}-emergency`,
        type: 'circle',
        source: id,
        filter: ['all', ['!', ['has', 'point_count']], ['get', 'emergency']],
        metadata: { 'civic:interactive': false },
        paint: { 'circle-radius': 16, 'circle-color': 'rgba(211, 52, 31, 0.18)', 'circle-stroke-color': '#d3341f', 'circle-stroke-width': 2, 'circle-translate': [0, -16] },
      },
      {
        id: `${id}-clusters`,
        type: 'symbol',
        source: id,
        filter: ['has', 'point_count'],
        layout: {
          'icon-image': ['concat', 'cluster|', ['get', 'point_count_abbreviated'], '|', ['to-string', ['get', 'maxLevel']]],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      },
      {
        id: `${id}-pins`,
        type: 'symbol',
        source: id,
        filter: ['!', ['has', 'point_count']],
        layout: {
          'icon-image': pinImageExpression(selectedId),
          'icon-anchor': 'bottom',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'symbol-sort-key': ['+', ['get', 'level'], ['case', ['==', ['get', 'id'], selectedId ?? -1], 100, 0]],
        },
      },
    ],
    [id, selectedId],
  )
  useGeoJsonLayers({ id, data, sourceOptions, layers })

  const handlers = useRef(onSelect)
  useEffect(() => {
    handlers.current = onSelect
  })
  useLayerEvents([`${id}-clusters`, `${id}-pins`], {
    click: async (event) => {
      const feature = event.features?.[0]
      if (!feature) return
      if (feature.properties.cluster_id != null) {
        const source = map.getSource(id)
        try {
          const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id)
          map.easeTo({ center: feature.geometry.coordinates, zoom: Math.min(zoom + 0.2, 18), duration: reduced ? 0 : 500 })
        } catch {
          // The cluster vanished (data updated in between): nothing to expand.
        }
        return
      }
      const point = byId.get(feature.properties.id)
      if (point) handlers.current?.(point)
    },
  })

  // Pulsing emergency ring.
  useEffect(() => {
    if (!map || !version || reduced) return undefined
    let frame = 0
    const start = performance.now()
    const layerId = `${id}-emergency`
    const tick = (now) => {
      const phase = ((now - start) % 1600) / 1600
      try {
        if (map.getLayer(layerId)) {
          map.setPaintProperty(layerId, 'circle-radius', 12 + phase * 14)
          map.setPaintProperty(layerId, 'circle-stroke-opacity', 1 - phase)
          map.setPaintProperty(layerId, 'circle-opacity', 1 - phase)
        }
      } catch {
        // style switching
      }
      frame = window.requestAnimationFrame(tick)
    }
    const hasEmergency = data.features.some((feature) => feature.properties.emergency)
    if (hasEmergency) frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [map, version, id, reduced, data])

  // Zoom to a selected pin chosen outside the map (list row).
  useEffect(() => {
    if (!map || !focusSelected || selectedId == null) return
    const point = byId.get(selectedId)
    const coordinates = toLngLat(point)
    if (coordinates) map.easeTo({ center: coordinates, zoom: Math.max(map.getZoom(), 17), duration: reduced ? 0 : 600 })
  }, [map, focusSelected, selectedId, byId, reduced])

  return null
}

export default ClusterLayer
