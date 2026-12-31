/**
 * What every component inside a CivicAI map can reach.
 *
 * - `InsideMapContext` (boolean): components that can live on and off a map (MapLegend) pick their markup.
 * - `MapContext`: `{map, version, base, prefs, setPrefs, provider, bases, theme, corners, status, cityScene}` -
 *   `map` is the MapLibre instance (null until created); `version` goes up every time a style has loaded
 *   (first load and every change of map version), so layer hooks know when to (re-)add their sources;
 *   `corners` are the four control containers for MapControl; `status` is `{degraded, offline, message}`.
 */
import { createContext, useContext } from 'react'

export const InsideMapContext = createContext(false)
InsideMapContext.displayName = 'InsideMapContext'

export const MapContext = createContext(null)
MapContext.displayName = 'MapContext'

/** The map context; throws outside a map so a misplaced layer fails loudly in development. */
export function useMapContext() {
  const value = useContext(MapContext)
  if (!value) throw new Error('Map layers and controls must be rendered inside <BaseMap>.')
  return value
}

/** The MapLibre map instance (null until it exists). */
export function useMap() {
  return useMapContext().map
}
