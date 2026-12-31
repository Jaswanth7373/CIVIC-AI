/**
 * BaseMap - the MapLibre canvas every CivicAI map is built on (complaint maps, pickers, mini maps, the explorer).
 *
 * Props (unchanged from the Leaflet version, so screens keep working):
 * - center `[lat, lng]` (default: city centre from /system/config/); changing it later moves the map
 * - zoom (default: configured zoom); bounds `[[south, west], [north, east]]` + boundsOptions `{padding, maxZoom}`:
 *   open fitted to these instead (read once)
 * - height (px, default 360; null = size with className), className, label (accessible name), overlay (node over
 *   the map), mapRef (receives the MapLibre map), children (layers and controls)
 * - interactive: false = a still picture (MiniMap); scrollWheelZoom: wheel zoom without Ctrl (default false, so
 *   page scrolling never gets trapped; Ctrl/⌘ + wheel always zooms)
 * New:
 * - screen: key for remembered choices (map version, 3D, traffic), see mapPrefs.js; defaultBase: the screen's
 *   default version ('minimal' for analytics screens)
 * - controls: which built-in controls to show: 'zoom', 'compass', 'layers', 'fullscreen', 'scale', 'threeD'
 *   (default: zoom + compass + layers + scale when interactive)
 * - onLongPress({lat, lng}): long press (500 ms, touch or mouse) or right click on the map
 * - onClick({lat, lng}, event): a click that did not hit one of CivicAI's interactive layers
 * - initialView `{lat, lng, zoom, bearing, pitch}` (e.g. from a share link) wins over center / zoom / bounds
 * - onViewChange({lat, lng, zoom, bearing, pitch, bounds}) after every move
 * - cityScene: this map shows its data in 3D itself (scene/City3D.jsx). Its 3D switch then tilts the view but keeps
 *   the zoom, 3D is restored tilted, and the canvas is smoothed (antialias; can only be chosen when it is created)
 * - dataLayers: the screen's own layer switches, shown in the Layers panel under "On the map" (LayersControl)
 *
 * Behaviour:
 * - The map version comes from the Layers panel (or the screen default) and follows the app's dark mode unless the
 *   user switched that off. Changing version swaps the base style only: CivicAI's own sources and layers (ids
 *   "civic-...") are carried into the new style, the camera stays put, and nothing reloads.
 * - Failover: if the base style cannot load, or its tiles keep failing while none arrive, the same version is tried
 *   with the key-free provider, then the Minimal version, and finally the map shows a plain background with a
 *   message ("Map tiles can't load right now") - the complaint data on top keeps working. Offline is detected too.
 * - Accessibility: the map is a labelled region; arrow keys pan, + / - zoom (MapLibre keyboard handler), and the
 *   controls are real buttons.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useConfig } from '@/hooks/useConfig'
import { useTheme } from '@/hooks/useTheme'
import { cn } from '@/utils/cn'
import { CIVIC_PREFIX, availableBaseLayers, buildStyle, effectiveBaseLayer, isBaseId } from './baseLayers'
import { MapControls } from './controls/MapControls'
import { MAX_ZOOM, fromLeafletBounds, isValidLatLng, maplibregl } from './engine'
import { handleMissingImage } from './images'
import { InsideMapContext, MapContext } from './mapContext'
import { readPrefs, writePrefs } from './mapPrefs'
import { FALLBACK_PROVIDER, getProvider } from './providers'

const PROVIDER = getProvider()
if (PROVIDER.warning && typeof console !== 'undefined') console.warn(`CivicAI maps: ${PROVIDER.warning}`)

const BLANK_STYLE = Object.freeze({
  version: 8,
  sources: {},
  layers: [{ id: 'civic-base-background', type: 'background', paint: { 'background-color': '#e8e4da' } }],
})
const DEFAULT_CONTROLS = ['zoom', 'compass', 'layers', 'scale']
const LONG_PRESS_MS = 500
const CITY_PITCH = 55
const TILE_FAILURES_BEFORE_FALLBACK = 6

let contourSetup = null
/** maplibre-contour: generates contour lines from the elevation tiles in a worker (loaded only for Terrain). */
function contourUrl(provider) {
  if (!provider.terrain) return Promise.resolve(null)
  contourSetup ??= import('maplibre-contour')
    .then((module) => {
      const mlcontour = module.default ?? module
      const source = new mlcontour.DemSource({ url: provider.terrain.tiles[0], encoding: provider.terrain.encoding, maxzoom: 13, worker: true })
      source.setupMaplibre(maplibregl)
      return source.contourProtocolUrl({
        thresholds: { 11: [200, 1000], 12: [100, 500], 13: [50, 250], 14: [20, 100], 15: [10, 50] },
        elevationKey: 'ele',
        levelKey: 'level',
        contourLayer: 'contours',
      })
    })
    .catch(() => null)
  return contourSetup
}

/** Carries CivicAI's own sources and layers from the previous style into the next one. */
function carryCivicLayers(previous, next) {
  if (!previous) return next
  const sources = { ...next.sources }
  Object.entries(previous.sources ?? {}).forEach(([id, source]) => {
    if (id.startsWith(CIVIC_PREFIX) && !isBaseId(id) && !sources[id]) sources[id] = source
  })
  const own = (previous.layers ?? []).filter((layer) => layer.id.startsWith(CIVIC_PREFIX) && !isBaseId(layer.id))
  const ids = new Set(next.layers.map((layer) => layer.id))
  return { ...next, sources, layers: [...next.layers, ...own.filter((layer) => !ids.has(layer.id))] }
}

function viewOf(map) {
  const center = map.getCenter()
  const bounds = map.getBounds()
  return {
    lat: center.lat,
    lng: center.lng,
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
    bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
  }
}

export function BaseMap({
  center,
  zoom,
  bounds,
  boundsOptions,
  height = 360,
  interactive = true,
  scrollWheelZoom = false,
  label = 'Map',
  overlay,
  mapRef,
  className,
  children,
  screen,
  defaultBase = 'roadmap',
  controls,
  onLongPress,
  onClick,
  initialView,
  onViewChange,
  minZoom,
  maxZoom = MAX_ZOOM,
  dataLayers,
  cityScene = false,
}) {
  const { mapCenter, mapZoom } = useConfig()
  const { resolvedTheme } = useTheme()
  const containerRef = useRef(null)
  const [map, setMap] = useState(null)
  const [version, setVersion] = useState(0)
  const [prefs, setPrefsState] = useState(() => readPrefs(screen, { base: defaultBase }))
  const [fallbackStep, setFallbackStep] = useState(0) // 0 provider, 1 key-free provider, 2 key-free minimal, 3 blank
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false)
  const [corners, setCorners] = useState({})
  const callbacks = useRef({})
  useEffect(() => {
    callbacks.current = { onLongPress, onClick, onViewChange, mapRef }
  })

  const provider = fallbackStep === 0 ? PROVIDER : FALLBACK_PROVIDER
  const chosen = effectiveBaseLayer({ chosen: prefs.base, theme: resolvedTheme, matchTheme: prefs.matchTheme, provider, fallback: defaultBase })
  const base = fallbackStep >= 2 ? (resolvedTheme === 'dark' ? 'dark' : 'minimal') : chosen
  const shownControls = controls ?? (interactive ? DEFAULT_CONTROLS : [])

  const setPrefs = (update) => {
    setPrefsState((current) => {
      const next = { ...current, ...(typeof update === 'function' ? update(current) : update) }
      writePrefs(screen, next)
      return next
    })
    setFallbackStep(0)
  }

  // 1. Create the map once.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined
    const start = initialView && isValidLatLng(initialView.lat, initialView.lng) ? initialView : null
    const fitted = !start && bounds ? fromLeafletBounds(bounds) : null
    const centre = start ? [start.lat, start.lng] : Array.isArray(center) && isValidLatLng(center[0], center[1]) ? center : mapCenter
    const instance = new maplibregl.Map({
      container,
      style: BLANK_STYLE,
      center: [Number(centre[1]), Number(centre[0])],
      zoom: start?.zoom ?? zoom ?? mapZoom,
      bearing: start?.bearing ?? 0,
      pitch: start?.pitch ?? (cityScene && prefs.threeD ? CITY_PITCH : 0),
      canvasContextAttributes: { antialias: cityScene },
      ...(fitted ? { bounds: fitted, fitBoundsOptions: { padding: boundsOptions?.padding?.[0] ?? 40, maxZoom: boundsOptions?.maxZoom ?? 16 } } : {}),
      interactive,
      scrollZoom: interactive,
      maxZoom,
      minZoom,
      maxPitch: 70,
      attributionControl: { compact: true },
      fadeDuration: 120,
      dragRotate: interactive,
      touchPitch: interactive,
      cooperativeGestures: false,
      localIdeographFontFamily: "'Noto Sans', sans-serif",
    })
    // Wheel zoom without a modifier only when asked; Ctrl / ⌘ + wheel always zooms.
    let wheelTimer = 0
    const wheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      instance.scrollZoom.enable()
      window.clearTimeout(wheelTimer)
      wheelTimer = window.setTimeout(() => instance.scrollZoom.disable(), 400)
    }
    if (interactive && !scrollWheelZoom) {
      instance.scrollZoom.disable()
      container.addEventListener('wheel', wheel, { capture: true, passive: true })
    }
    // A resolver, not a `styleimagemissing` listener: MapLibre 6 draws a tile without the images a listener adds, so
    // the first pins of each kind stayed invisible until their tile was loaded again.
    instance.setMissingStyleImageResolver((id) => handleMissingImage(instance, id))
    instance.on('style.load', () => {
      const terrain = instance.getStyle()?.metadata?.['civic:terrain']
      try {
        instance.setTerrain(terrain ? { source: terrain.source, exaggeration: terrain.exaggeration } : null)
      } catch {
        // Terrain needs WebGL features some devices lack: the map stays flat.
      }
      setVersion((value) => value + 1)
    })
    instance.on('moveend', () => callbacks.current.onViewChange?.(viewOf(instance)))
    instance.on('click', (event) => {
      const hits = instance.queryRenderedFeatures(event.point).filter((feature) => feature.layer.id.startsWith(CIVIC_PREFIX) && !isBaseId(feature.layer.id) && feature.layer.metadata?.['civic:interactive'] !== false)
      if (!hits.length) callbacks.current.onClick?.({ lat: event.lngLat.lat, lng: event.lngLat.lng }, event)
    })
    instance.on('contextmenu', (event) => callbacks.current.onLongPress?.({ lat: event.lngLat.lat, lng: event.lngLat.lng }))

    // Long press (touch): 500 ms without moving more than 8 px.
    let timer = 0
    let origin = null
    const cancel = () => {
      window.clearTimeout(timer)
      origin = null
    }
    instance.on('touchstart', (event) => {
      if (event.originalEvent.touches?.length !== 1) return cancel()
      origin = event.point
      const lngLat = event.lngLat
      timer = window.setTimeout(() => {
        if (origin) {
          if (navigator.vibrate) navigator.vibrate(12)
          callbacks.current.onLongPress?.({ lat: lngLat.lat, lng: lngLat.lng })
        }
        origin = null
      }, LONG_PRESS_MS)
      return undefined
    })
    instance.on('touchmove', (event) => {
      if (origin && Math.hypot(event.point.x - origin.x, event.point.y - origin.y) > 8) cancel()
    })
    instance.on('touchend', cancel)

    const canvas = instance.getCanvas()
    canvas.setAttribute('aria-label', interactive ? `${label}. Use the arrow keys to pan and plus or minus to zoom.` : label)
    if (!interactive) canvas.setAttribute('tabindex', '-1')

    let frame = 0
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => instance.resize())
    })
    observer?.observe(container)
    if (callbacks.current.mapRef) callbacks.current.mapRef.current = instance
    setMap(instance)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      window.clearTimeout(wheelTimer)
      container.removeEventListener('wheel', wheel, { capture: true })
      observer?.disconnect()
      if (callbacks.current.mapRef) callbacks.current.mapRef.current = null
      instance.remove()
      setMap(null)
      setVersion(0)
    }
    // Created once; later prop changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2. The base style (version, 3D, traffic, theme, failover step).
  useEffect(() => {
    if (!map) return undefined
    let cancelled = false
    const apply = (style) => {
      if (cancelled) return
      map.setStyle(style, { diff: false, transformStyle: carryCivicLayers })
    }
    if (fallbackStep >= 3) {
      apply({ ...BLANK_STYLE, layers: [{ ...BLANK_STYLE.layers[0], paint: { 'background-color': resolvedTheme === 'dark' ? '#1b2324' : '#e8e4da' } }] })
      return () => {
        cancelled = true
      }
    }
    const contours = base === 'terrain' ? contourUrl(provider) : Promise.resolve(null)
    contours
      .then((url) => buildStyle(base, { provider, threeD: prefs.threeD, traffic: prefs.traffic, contourUrl: url }))
      .then(apply, () => {
        if (!cancelled) setFallbackStep((step) => Math.min(step + 1, 3))
      })
    return () => {
      cancelled = true
    }
  }, [map, base, provider, resolvedTheme, prefs.threeD, prefs.traffic, fallbackStep])

  // 3. Failover on tile errors: several base tiles fail while none of them loads.
  useEffect(() => {
    if (!map) return undefined
    let failures = 0
    let loaded = 0
    const onError = (event) => {
      const id = event?.sourceId ?? event?.source?.id ?? ''
      if (id && id.startsWith(CIVIC_PREFIX) && !isBaseId(id)) return
      failures += 1
      if (failures >= TILE_FAILURES_BEFORE_FALLBACK && loaded === 0) {
        failures = 0
        setFallbackStep((step) => Math.min(step + 1, 3))
      }
    }
    const onData = (event) => {
      const id = String(event.sourceId ?? '')
      if (event.dataType === 'source' && event.tile && (!id.startsWith(CIVIC_PREFIX) || isBaseId(id))) loaded += 1
    }
    const reset = () => {
      failures = 0
      loaded = 0
    }
    map.on('error', onError)
    map.on('data', onData)
    map.on('style.load', reset)
    return () => {
      map.off('error', onError)
      map.off('data', onData)
      map.off('style.load', reset)
    }
  }, [map])

  // 4. Online / offline.
  useEffect(() => {
    const online = () => {
      setOffline(false)
      setFallbackStep(0)
    }
    const goneOffline = () => setOffline(true)
    window.addEventListener('online', online)
    window.addEventListener('offline', goneOffline)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', goneOffline)
    }
  }, [])

  // 5. `center` / `zoom` props changed after creation: move there.
  const lat = center?.[0]
  const lng = center?.[1]
  const firstView = useRef(true)
  useEffect(() => {
    if (!map) return
    if (firstView.current) {
      firstView.current = false
      return
    }
    if (isValidLatLng(lat, lng)) map.jumpTo({ center: [Number(lng), Number(lat)], zoom: zoom ?? map.getZoom() })
  }, [map, lat, lng, zoom])

  const status = useMemo(() => {
    if (offline) return { degraded: true, offline: true, message: "You're offline. Map tiles you viewed recently still show; new areas will load when you're back online." }
    if (fallbackStep >= 3) return { degraded: true, offline: false, message: "Map tiles can't load right now. Complaint data still shows; the map background will return when the tile service answers." }
    if (fallbackStep >= 1) return { degraded: true, offline: false, message: 'The usual map service did not answer, so a backup map is shown.' }
    return { degraded: false, offline: false, message: null }
  }, [offline, fallbackStep])

  const bases = useMemo(() => availableBaseLayers(provider), [provider])
  const context = useMemo(
    () => ({ map, version, base, prefs, setPrefs, provider, bases, theme: resolvedTheme, corners, status, interactive, cityScene }),
    // setPrefs only uses state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map, version, base, prefs, provider, bases, resolvedTheme, corners, status, interactive, cityScene],
  )

  const cornerRef = (name) => (element) => {
    if (element && corners[name] !== element) setCorners((current) => (current[name] === element ? current : { ...current, [name]: element }))
  }

  return (
    <div
      className={cn('civic-map relative isolate min-w-0 overflow-hidden rounded-xl border border-line bg-sunken', className)}
      style={height == null ? undefined : { height }}
      data-map-base={base}
    >
      <div ref={containerRef} role="region" aria-roledescription="map" aria-label={label} className="civic-map-canvas absolute inset-0" />
      <MapContext value={context}>
        <InsideMapContext value={true}>
          <div ref={cornerRef('topleft')} className="civic-map-corner pointer-events-none absolute left-2 top-2 z-10 flex flex-col items-start gap-2" />
          <div ref={cornerRef('topright')} className="civic-map-corner pointer-events-none absolute right-2 top-2 z-10 flex flex-col items-end gap-2" />
          <div ref={cornerRef('bottomleft')} className="civic-map-corner pointer-events-none absolute bottom-7 left-2 z-10 flex flex-col-reverse items-start gap-2" />
          <div ref={cornerRef('bottomright')} className="civic-map-corner pointer-events-none absolute bottom-7 right-2 z-10 flex flex-col-reverse items-end gap-2" />
          {map ? <MapControls controls={shownControls} dataLayers={dataLayers} /> : null}
          {map ? children : null}
        </InsideMapContext>
      </MapContext>
      {status.message && interactive ? (
        <p role="status" className="pointer-events-none absolute inset-x-2 top-2 z-20 mx-auto w-fit max-w-[calc(100%-6rem)] rounded-lg border border-line bg-surface/95 px-3 py-1.5 text-center text-xs font-medium text-ink-2 shadow-[var(--shadow-overlay)]">
          {status.message}
        </p>
      ) : null}
      {overlay ? <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center p-4">{overlay}</div> : null}
    </div>
  )
}

export default BaseMap
