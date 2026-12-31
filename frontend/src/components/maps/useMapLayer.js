/**
 * `useGeoJsonLayers` - one GeoJSON source and its layers, kept on the map for as long as the component is
 * mounted, including across changes of map version (the base style is replaced; BaseMap carries CivicAI's own
 * sources over, and this hook re-adds anything missing after each style load).
 *
 *   useGeoJsonLayers({ id: 'civic-hotspots', data, layers: [{ id: 'civic-hotspots-fill', type: 'fill', ... }] })
 *
 * - `data`: a FeatureCollection (or null = empty). Updates go through `setData`, never re-adding the source.
 * - `sourceOptions`: e.g. `{cluster: true, clusterRadius: 48, clusterProperties: {...}}`. Changing them re-creates
 *   the source (pass a stable object).
 * - `layers`: layer specs (ids must start with "civic-"). Changes of `filter`, `paint` and `layout` are applied
 *   in place; `beforeId` on a spec inserts it under that layer when it exists.
 * Ids must be unique per map. Everything is removed on unmount.
 */
import { useEffect, useRef } from 'react'
import { useMapContext } from './mapContext'

export const EMPTY_COLLECTION = Object.freeze({ type: 'FeatureCollection', features: [] })

function safe(map, fn) {
  try {
    if (map && map.style && !map._removed) fn()
  } catch {
    // The style is being replaced or the map was removed: the next style load re-adds the layer.
  }
}

/** `beforeId` of a layer spec: an id, or `prefix*` = before the first layer whose id starts with the prefix. */
function resolveBefore(map, beforeId) {
  if (!beforeId) return undefined
  if (beforeId.endsWith('*')) {
    const prefix = beforeId.slice(0, -1)
    // Custom (three.js) layers are not part of the style JSON, so the 3D complaints are looked up by their id.
    return map.getStyle()?.layers?.find((layer) => layer.id.startsWith(prefix))?.id ?? (map.getLayer(`${prefix}-3d`) ? `${prefix}-3d` : undefined)
  }
  return map.getLayer(beforeId) ? beforeId : undefined
}

export const UNDER_PINS = 'civic-complaints*'

export function useGeoJsonLayers({ id, data, sourceOptions, layers }) {
  const { map, version } = useMapContext()
  const dataRef = useRef(data)
  const layersRef = useRef(layers)
  const appliedRef = useRef(new Map())

  useEffect(() => {
    dataRef.current = data
    layersRef.current = layers
  })

  // Source + layers: added after every style load (version), re-created when the source options change.
  useEffect(() => {
    if (!map || !version) return undefined
    safe(map, () => {
      if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: dataRef.current ?? EMPTY_COLLECTION, ...(sourceOptions ?? {}) })
      for (const layer of layersRef.current ?? []) {
        if (map.getLayer(layer.id)) continue
        const { beforeId, ...spec } = layer
        map.addLayer(spec, resolveBefore(map, beforeId))
        appliedRef.current.set(layer.id, JSON.stringify([spec.filter, spec.paint, spec.layout]))
      }
    })
    return undefined
  }, [map, version, id, sourceOptions])

  // Remove everything when the component unmounts or the source options change.
  useEffect(() => {
    if (!map) return undefined
    const ids = (layersRef.current ?? []).map((layer) => layer.id)
    return () => {
      safe(map, () => {
        ids.forEach((layerId) => map.getLayer(layerId) && map.removeLayer(layerId))
        if (map.getSource(id)) map.removeSource(id)
      })
      appliedRef.current = new Map()
    }
  }, [map, id, sourceOptions])

  // Data updates.
  useEffect(() => {
    if (!map || !version) return
    safe(map, () => map.getSource(id)?.setData(data ?? EMPTY_COLLECTION))
  }, [map, version, id, data])

  // Paint / layout / filter updates in place.
  useEffect(() => {
    if (!map || !version) return
    safe(map, () => {
      for (const layer of layers ?? []) {
        if (!map.getLayer(layer.id)) continue
        const key = JSON.stringify([layer.filter, layer.paint, layer.layout])
        if (appliedRef.current.get(layer.id) === key) continue
        map.setFilter(layer.id, layer.filter ?? null)
        Object.entries(layer.paint ?? {}).forEach(([name, value]) => map.setPaintProperty(layer.id, name, value))
        Object.entries(layer.layout ?? {}).forEach(([name, value]) => map.setLayoutProperty(layer.id, name, value))
        appliedRef.current.set(layer.id, key)
      }
    })
  }, [map, version, layers])
}

/**
 * `useLayerEvents(layerIds, {click, mouseenter, mouseleave})` - delegated map events for layers (they survive
 * style changes because MapLibre keeps them on the map, keyed by layer id). Handlers may change every render.
 */
export function useLayerEvents(layerIds, handlers) {
  const { map } = useMapContext()
  const handlersRef = useRef(handlers)
  useEffect(() => {
    handlersRef.current = handlers
  })
  const key = (Array.isArray(layerIds) ? layerIds : [layerIds]).join('|')
  useEffect(() => {
    if (!map || !key) return undefined
    const ids = key.split('|')
    const bound = []
    ;['click', 'mouseenter', 'mouseleave', 'mousemove'].forEach((type) => {
      if (!handlersRef.current?.[type]) return
      ids.forEach((layerId) => {
        const listener = (event) => handlersRef.current?.[type]?.(event)
        map.on(type, layerId, listener)
        bound.push([type, layerId, listener])
      })
    })
    // Pointer cursor over interactive features.
    const enter = () => {
      map.getCanvas().style.cursor = 'pointer'
    }
    const leave = () => {
      map.getCanvas().style.cursor = ''
    }
    if (handlersRef.current?.click) {
      ids.forEach((layerId) => {
        map.on('mouseenter', layerId, enter)
        map.on('mouseleave', layerId, leave)
        bound.push(['mouseenter', layerId, enter], ['mouseleave', layerId, leave])
      })
    }
    return () => bound.forEach(([type, layerId, listener]) => map.off(type, layerId, listener))
  }, [map, key])
}
