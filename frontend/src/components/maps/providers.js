/**
 * Map providers (docs/MAPS.md). `VITE_MAP_PROVIDER` picks one: `openfreemap` (default, no key), `maptiler`
 * (`VITE_MAPTILER_KEY`) or `stadia` (`VITE_STADIA_KEY`; works without a key on localhost only). A provider
 * describes its sources as data; baseLayers.js turns them into map styles, so screens never see a URL.
 *
 * Keys are read from the build environment (.env, never committed). Keys that reach the browser are public by
 * nature: restrict each one to your domains (and app id) in the provider's dashboard.
 *
 * Shared, key-free sources used when a provider has no equivalent of its own:
 * - Satellite: EOX "Sentinel-2 cloudless 2016" (CC BY 4.0). About 10 m per pixel, so it shows districts and
 *   large roads, not individual buildings; street-level imagery needs MapTiler (or another paid provider).
 * - Elevation (terrain shading, contours, 3D terrain): AWS Open Data Terrain Tiles (terrarium encoding).
 * - Transit (Thunderforest, `VITE_THUNDERFOREST_KEY`) and live traffic (TomTom, `VITE_TOMTOM_KEY`) exist only
 *   with a key; without one the Layers panel does not offer them.
 */
const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {}

const EOX_SATELLITE = {
  tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'],
  tileSize: 256,
  maxzoom: 14,
  attribution:
    '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless 2016</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016)',
}

const AWS_TERRAIN = {
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium',
  tileSize: 256,
  maxzoom: 15,
  attribution:
    'Elevation: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Terrain Tiles</a> (Mapzen, AWS Open Data; SRTM, GMTED, ETOPO1 and others)',
}

function transitSource(key) {
  return key
    ? {
        tiles: [`https://tile.thunderforest.com/transport/{z}/{x}/{y}.png?apikey=${encodeURIComponent(key)}`],
        tileSize: 256,
        maxzoom: 20,
        attribution:
          'Maps &copy; <a href="https://www.thunderforest.com" target="_blank" rel="noopener">Thunderforest</a>, data &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      }
    : null
}

function trafficSource(key) {
  return key
    ? {
        tiles: [`https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${encodeURIComponent(key)}`],
        tileSize: 256,
        maxzoom: 22,
        attribution: 'Traffic &copy; <a href="https://www.tomtom.com" target="_blank" rel="noopener">TomTom</a>',
      }
    : null
}

const OPENFREEMAP = {
  id: 'openfreemap',
  label: 'OpenFreeMap',
  needsKey: false,
  styles: {
    roadmap: 'https://tiles.openfreemap.org/styles/liberty',
    minimal: 'https://tiles.openfreemap.org/styles/positron',
    dark: 'https://tiles.openfreemap.org/styles/dark',
    // Labels and roads on top of satellite imagery (Hybrid) are taken from this style.
    labels: 'https://tiles.openfreemap.org/styles/liberty',
  },
  satellite: EOX_SATELLITE,
  terrain: AWS_TERRAIN,
}

function maptiler(key) {
  const q = `?key=${encodeURIComponent(key)}`
  return {
    id: 'maptiler',
    label: 'MapTiler',
    needsKey: true,
    styles: {
      roadmap: `https://api.maptiler.com/maps/streets-v2/style.json${q}`,
      minimal: `https://api.maptiler.com/maps/dataviz/style.json${q}`,
      dark: `https://api.maptiler.com/maps/dataviz-dark/style.json${q}`,
      labels: `https://api.maptiler.com/maps/streets-v2/style.json${q}`,
    },
    satellite: {
      tiles: [`https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg${q}`],
      tileSize: 512,
      maxzoom: 20,
      attribution:
        '<a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener">&copy; MapTiler</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap contributors</a>',
    },
    terrain: AWS_TERRAIN,
  }
}

function stadia(key) {
  const q = key ? `?api_key=${encodeURIComponent(key)}` : ''
  return {
    id: 'stadia',
    label: 'Stadia Maps',
    needsKey: true,
    styles: {
      roadmap: `https://tiles.stadiamaps.com/styles/osm_bright.json${q}`,
      minimal: `https://tiles.stadiamaps.com/styles/alidade_smooth.json${q}`,
      dark: `https://tiles.stadiamaps.com/styles/alidade_smooth_dark.json${q}`,
      labels: `https://tiles.stadiamaps.com/styles/osm_bright.json${q}`,
    },
    satellite: EOX_SATELLITE,
    terrain: AWS_TERRAIN,
  }
}

/**
 * The provider for this build, with the optional keyed overlays filled in. Falls back to OpenFreeMap (and says
 * so in `warning`) when the chosen provider's key is missing.
 */
export function getProvider(source = env) {
  const wanted = String(source.VITE_MAP_PROVIDER || 'openfreemap').toLowerCase()
  let provider = OPENFREEMAP
  let warning = null
  if (wanted === 'maptiler') {
    if (source.VITE_MAPTILER_KEY) provider = maptiler(source.VITE_MAPTILER_KEY)
    else warning = 'VITE_MAP_PROVIDER=maptiler needs VITE_MAPTILER_KEY; using OpenFreeMap.'
  } else if (wanted === 'stadia') {
    provider = stadia(source.VITE_STADIA_KEY || '')
  } else if (wanted !== 'openfreemap') {
    warning = `Unknown VITE_MAP_PROVIDER "${wanted}"; using OpenFreeMap.`
  }
  return {
    ...provider,
    transit: transitSource(source.VITE_THUNDERFOREST_KEY),
    traffic: trafficSource(source.VITE_TOMTOM_KEY),
    warning,
  }
}

/** The key-free provider every other provider falls back to when its tiles fail. */
export const FALLBACK_PROVIDER = { ...OPENFREEMAP, transit: null, traffic: null, warning: null }
