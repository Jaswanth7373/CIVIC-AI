/**
 * Map versions ("base layers") as data, and the function that turns one into a MapLibre style.
 *
 * BASE_LAYERS is the catalogue the Layers panel shows. A version is offered when its provider has what it
 * needs (`available(provider)`); adding a version = adding an entry here (docs/MAPS.md, "Add a base layer").
 *
 * Styles are composed, not hand-written:
 * - vector versions (Default, Minimal, Dark) load the provider's style JSON;
 * - Satellite is one raster source;
 * - Hybrid = satellite + the label, road and boundary layers of the provider's "labels" style;
 * - Terrain = the Default style + hillshading from elevation tiles + contour lines (maplibre-contour);
 * - 3D adds extruded buildings (OpenMapTiles `building` layer) and, on Terrain, real relief.
 * Every composed style keeps a `glyphs` URL so CivicAI's own symbol layers can draw text on any version.
 * Style JSON is fetched once per URL and cached for the session.
 */

/** Ids of CivicAI's own sources and layers start with this; they survive a change of version. */
export const CIVIC_PREFIX = 'civic-'

export const BASE_LAYERS = Object.freeze([
  { id: 'roadmap', label: 'Default', hint: 'Streets and places', available: () => true },
  { id: 'satellite', label: 'Satellite', hint: 'Aerial imagery', available: (p) => Boolean(p.satellite) },
  { id: 'hybrid', label: 'Hybrid', hint: 'Imagery with road names', available: (p) => Boolean(p.satellite && p.styles.labels) },
  { id: 'terrain', label: 'Terrain', hint: 'Hills and contours', available: (p) => Boolean(p.terrain) },
  { id: 'dark', label: 'Dark', hint: 'Low glare at night', available: () => true },
  { id: 'minimal', label: 'Minimal', hint: 'Quiet, data stands out', available: () => true },
  { id: 'transit', label: 'Transit', hint: 'Bus, metro and rail', available: (p) => Boolean(p.transit) },
])

/** Overlays drawn on any version. */
export const BASE_OVERLAYS = Object.freeze([
  { id: 'traffic', label: 'Traffic', hint: 'Live traffic flow', available: (p) => Boolean(p.traffic) },
])

const BY_ID = new Map(BASE_LAYERS.map((layer) => [layer.id, layer]))

/** Versions the provider can show. */
export function availableBaseLayers(provider) {
  return BASE_LAYERS.filter((layer) => layer.available(provider))
}

/**
 * The version to draw: the chosen one, except that with "Match app theme" on, Default and Minimal become Dark in
 * the dark theme. Unknown or unavailable ids fall back to `fallback` (the screen's default) and then Default.
 */
export function effectiveBaseLayer({ chosen, theme, matchTheme = true, provider, fallback = 'roadmap' }) {
  const usable = (id) => BY_ID.has(id) && (!provider || BY_ID.get(id).available(provider))
  let id = usable(chosen) ? chosen : usable(fallback) ? fallback : 'roadmap'
  if (matchTheme && theme === 'dark' && (id === 'roadmap' || id === 'minimal')) id = 'dark'
  return id
}

const styleCache = new Map()

/** The style JSON at `url` (cached). Rejects when it cannot be loaded. */
export function fetchStyle(url, fetcher = globalThis.fetch) {
  if (!styleCache.has(url)) {
    const request = fetcher(url, { credentials: 'omit' }).then((response) => {
      if (!response.ok) throw new Error(`Map style ${response.status}`)
      return response.json()
    })
    request.catch(() => styleCache.delete(url))
    styleCache.set(url, request)
  }
  return styleCache.get(url).then((style) => structuredClone(style))
}

/** The vector source that carries OpenMapTiles data (buildings, roads) in a style, or null. */
export function vectorSourceId(style) {
  const entries = Object.entries(style?.sources ?? {}).filter(([, source]) => source.type === 'vector')
  const omt = entries.find(([id, source]) => /openmaptiles|planet|openmaptiles/i.test(`${id} ${source.url ?? ''}`))
  return (omt ?? entries[0])?.[0] ?? null
}

/** Index of the first symbol layer (labels): fills inserted there stay under the text. */
function firstSymbolIndex(layers) {
  const index = layers.findIndex((layer) => layer.type === 'symbol')
  return index === -1 ? layers.length : index
}

function buildingsLayer(sourceId, dark) {
  return {
    id: 'civic-base-buildings-3d',
    type: 'fill-extrusion',
    source: sourceId,
    'source-layer': 'building',
    minzoom: 14,
    filter: ['!=', ['get', 'hide_3d'], true],
    paint: {
      // Taller buildings are a little deeper in tone, so the skyline reads at a glance.
      'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], ...(dark ? [4, '#4a5f68', 30, '#5b7681', 90, '#7596a3'] : [4, '#efe9dd', 30, '#e0d6c4', 90, '#cbbda5'])],
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 0.95],
    },
  }
}

function rasterSource(def) {
  return { type: 'raster', tiles: def.tiles, tileSize: def.tileSize ?? 256, maxzoom: def.maxzoom ?? 19, attribution: def.attribution }
}

/** Layers of a vector style worth keeping on top of imagery (labels, main roads, boundaries). */
function hybridOverlays(style) {
  return style.layers
    .filter((layer) => {
      if (layer.type === 'symbol') return !/poi|housenumber|one_way|oneway|arrow/i.test(layer.id)
      if (layer.type === 'line') return /boundary|motorway|trunk|primary|major|secondary/i.test(layer.id) && !/casing|tunnel|bridge.*casing/i.test(layer.id)
      return false
    })
    .map((layer) => {
      if (layer.type !== 'symbol') return { ...layer, paint: { ...layer.paint, 'line-opacity': 0.55 } }
      const paint = { ...layer.paint }
      if (layer.layout?.['text-field'] != null) {
        paint['text-color'] = '#ffffff'
        paint['text-halo-color'] = 'rgba(0,0,0,0.75)'
        paint['text-halo-width'] = 1.4
      }
      return { ...layer, paint }
    })
}

/**
 * The MapLibre style for version `layerId`.
 * @param {string} layerId
 * @param {{provider: object, threeD?: boolean, traffic?: boolean,
 *          contourUrl?: string|null, fetcher?: typeof fetch}} options
 *   `contourUrl` is the tile URL of maplibre-contour's protocol (MapView sets it up; null = no contours).
 * @returns {Promise<object>} the style plus `metadata['civic:terrain']` when 3D relief should be switched on
 */
export async function buildStyle(layerId, { provider, threeD = false, traffic = false, contourUrl = null, fetcher } = {}) {
  let style

  if (layerId === 'satellite' || layerId === 'hybrid' || layerId === 'transit') {
    const imagery = layerId === 'transit' ? provider.transit : provider.satellite
    const labels = layerId === 'hybrid' ? await fetchStyle(provider.styles.labels, fetcher) : null
    style = {
      version: 8,
      name: `CivicAI ${layerId}`,
      glyphs: labels?.glyphs ?? (await fetchStyle(provider.styles.minimal, fetcher).then((s) => s.glyphs).catch(() => undefined)),
      ...(labels?.sprite ? { sprite: labels.sprite } : {}),
      sources: { 'civic-base-imagery': rasterSource(imagery), ...(labels ? labels.sources : {}) },
      layers: [
        { id: 'civic-base-background', type: 'background', paint: { 'background-color': '#1d2622' } },
        { id: 'civic-base-imagery', type: 'raster', source: 'civic-base-imagery' },
        ...(labels ? hybridOverlays(labels) : []),
      ],
    }
    if (!style.glyphs) delete style.glyphs
  } else {
    const url = layerId === 'terrain' ? provider.styles.roadmap : provider.styles[layerId] ?? provider.styles.roadmap
    style = await fetchStyle(url, fetcher)
  }

  style.metadata = { ...(style.metadata ?? {}), 'civic:layer': layerId }

  if (layerId === 'terrain' && provider.terrain) {
    const dem = { type: 'raster-dem', tiles: provider.terrain.tiles, tileSize: provider.terrain.tileSize, maxzoom: provider.terrain.maxzoom, encoding: provider.terrain.encoding, attribution: provider.terrain.attribution }
    style.sources['civic-base-dem'] = dem
    const at = firstSymbolIndex(style.layers)
    const relief = [
      {
        id: 'civic-base-hillshade',
        type: 'hillshade',
        source: 'civic-base-dem',
        paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': '#473b24', 'hillshade-highlight-color': '#ffffff' },
      },
    ]
    if (contourUrl) {
      style.sources['civic-base-contours'] = { type: 'vector', tiles: [contourUrl], maxzoom: 15 }
      relief.push({
        id: 'civic-base-contours',
        type: 'line',
        source: 'civic-base-contours',
        'source-layer': 'contours',
        paint: { 'line-color': 'rgba(110, 82, 48, 0.45)', 'line-width': ['match', ['get', 'level'], 1, 1.1, 0.5] },
      })
      if (style.glyphs) {
        relief.push({
          id: 'civic-base-contour-labels',
          type: 'symbol',
          source: 'civic-base-contours',
          'source-layer': 'contours',
          filter: ['>', ['get', 'level'], 0],
          layout: { 'symbol-placement': 'line', 'text-size': 10, 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'], 'text-font': ['Noto Sans Regular'] },
          paint: { 'text-color': '#6e5230', 'text-halo-color': '#ffffff', 'text-halo-width': 1 },
        })
      }
    }
    style.layers.splice(at, 0, ...relief)
    if (threeD) style.metadata['civic:terrain'] = { source: 'civic-base-dem', exaggeration: 1.3 }
  }

  if (threeD) {
    const source = vectorSourceId(style)
    if (source) {
      style.layers = style.layers.filter((layer) => layer.type !== 'fill-extrusion')
      style.layers.splice(firstSymbolIndex(style.layers), 0, buildingsLayer(source, layerId === 'dark'))
    }
  }

  if (traffic && provider.traffic) {
    style.sources['civic-base-traffic'] = rasterSource(provider.traffic)
    style.layers.splice(firstSymbolIndex(style.layers), 0, { id: 'civic-base-traffic', type: 'raster', source: 'civic-base-traffic', paint: { 'raster-opacity': 0.85 } })
  }
  return style
}

/** True for the base map's own (composed) ids, which are NOT carried over when the version changes. */
export function isBaseId(id) {
  return String(id).startsWith('civic-base-')
}
