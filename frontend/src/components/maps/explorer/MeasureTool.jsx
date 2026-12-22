/**
 * Measuring and drawing on the map.
 *
 * - SketchLayer({id, points, closed, color}): the line (or closed polygon) through `points` `[{lat, lng}]` with a
 *   dot per corner. Shared by the measure tool and the ward editor.
 * - useMapClicks(map, onClick, enabled): map clicks as `{lat, lng}` while enabled (and a crosshair cursor).
 * - MeasureTool({onClose}): tap points on the map; shows the distance along them and, with three or more points
 *   and "Area" on, the enclosed area. Undo removes the last point; Clear starts again. Keyboard users can add the
 *   map centre ("Add centre").
 */
import { Crosshair, Ruler, Undo2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Switch } from '@/components/ui/Switch'
import { formatDistance } from '@/utils/format'
import { MapControl } from '../MapControl'
import { useMapContext } from '../mapContext'
import { useGeoJsonLayers } from '../useMapLayer'
import { formatArea, pathLength, polygonArea, useMapClicks } from './helpers'

export function SketchLayer({ id, points, closed = false, color = '#1f6feb' }) {
  const data = useMemo(() => {
    const coordinates = points.map((point) => [point.lng, point.lat])
    const features = coordinates.map((coordinate, index) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: coordinate }, properties: { index } }))
    if (closed && coordinates.length >= 3) features.unshift({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...coordinates, coordinates[0]]] }, properties: {} })
    else if (coordinates.length >= 2) features.unshift({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: {} })
    return { type: 'FeatureCollection', features }
  }, [points, closed])
  const layers = useMemo(
    () => [
      { id: `${id}-fill`, type: 'fill', source: id, filter: ['==', ['geometry-type'], 'Polygon'], metadata: { 'civic:interactive': false }, paint: { 'fill-color': color, 'fill-opacity': 0.15 } },
      { id: `${id}-line`, type: 'line', source: id, filter: ['!=', ['geometry-type'], 'Point'], metadata: { 'civic:interactive': false }, paint: { 'line-color': color, 'line-width': 3, 'line-dasharray': [2, 1] } },
      { id: `${id}-dots`, type: 'circle', source: id, filter: ['==', ['geometry-type'], 'Point'], metadata: { 'civic:interactive': false }, paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-color': color, 'circle-stroke-width': 2.5 } },
    ],
    [id, color],
  )
  useGeoJsonLayers({ id, data, layers })
  return null
}

export function MeasureTool({ onClose }) {
  const { map } = useMapContext()
  const [points, setPoints] = useState([])
  const [area, setArea] = useState(false)
  useMapClicks(map, (point) => setPoints((current) => [...current, point]))

  const length = pathLength(area && points.length >= 3 ? [...points, points[0]] : points)
  const size = area ? polygonArea(points) : 0

  return (
    <>
      <SketchLayer id="civic-measure" points={points} closed={area} />
      <MapControl position="topleft">
        <section aria-label="Measure" className="w-[min(18rem,calc(100vw-5rem))] rounded-xl border border-line bg-surface px-3 py-2.5 text-ink shadow-[var(--shadow-overlay)]">
          <header className="flex items-center gap-2">
            <Ruler aria-hidden className="size-4 text-primary-ink" />
            <h2 className="m-0 flex-1 text-sm font-semibold">Measure</h2>
            <button type="button" onClick={onClose} aria-label="Stop measuring" className="grid size-9 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 pointer-coarse:size-11">
              <X aria-hidden className="size-4" />
            </button>
          </header>
          <p className="m-0 mt-1 text-xs text-ink-3">Tap the map to add points.</p>
          <p className="m-0 mt-2 text-lg font-semibold tabular" aria-live="polite">
            {points.length < 2 ? '—' : formatDistance(length)}
            {area && points.length >= 3 ? <span className="ml-2 text-sm font-normal text-ink-2">{formatArea(size)}</span> : null}
          </p>
          <div className="mt-2">
            <Switch label="Area" description="Close the shape and measure its area" checked={area} onCheckedChange={setArea} />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setPoints((current) => [...current, { lat: map.getCenter().lat, lng: map.getCenter().lng }])} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 text-xs font-semibold hover:bg-surface-2 pointer-coarse:min-h-11">
              <Crosshair aria-hidden className="size-3.5" /> Add centre
            </button>
            <button type="button" disabled={!points.length} onClick={() => setPoints((current) => current.slice(0, -1))} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 text-xs font-semibold hover:bg-surface-2 disabled:opacity-50 pointer-coarse:min-h-11">
              <Undo2 aria-hidden className="size-3.5" /> Undo
            </button>
            <button type="button" disabled={!points.length} onClick={() => setPoints([])} className="inline-flex min-h-9 items-center rounded-lg border border-line px-2.5 text-xs font-semibold hover:bg-surface-2 disabled:opacity-50 pointer-coarse:min-h-11">
              Clear
            </button>
          </div>
        </section>
      </MapControl>
    </>
  )
}

export default MeasureTool
