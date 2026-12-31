/**
 * SceneBar - the one small bar of the 3D view: start the tour of urgent complaints, and set the time of day whose
 * sunlight and shadows the city shows.
 *
 * Props: points, day `{sunrise, sunset}` and time (epoch ms), onTime(ms), onTour().
 */
import { Plane, Sun } from 'lucide-react'
import { useMemo } from 'react'
import { formatTime } from '@/utils/format'
import { MapControl } from '../MapControl'
import { tourStops } from './cells'
import { clampToDay } from './sun'

const STEP = 5 * 60_000

export function SceneBar({ points, day, time, onTime, onTour }) {
  const any = useMemo(() => tourStops(points, { limit: 1 }).length > 0, [points])
  const first = clampToDay(day.sunrise, day)
  const last = clampToDay(day.sunset, day)
  const label = formatTime(new Date(time))
  return (
    <MapControl position="bottomleft">
      <div role="group" aria-label="3D view" className="flex max-w-[calc(100vw-7rem)] items-center gap-3 rounded-2xl border border-line bg-surface/95 p-1.5 pr-3.5 text-ink shadow-[var(--shadow-overlay)]">
        {any ? (
          <button
            type="button"
            onClick={onTour}
            title="Fly over the most urgent open complaints"
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
          >
            <Plane aria-hidden className="size-4" />
            Tour
          </button>
        ) : null}
        <label className="flex min-w-0 items-center gap-2 pl-1" title="Sunlight and shadows at this time of day">
          <Sun aria-hidden className="size-4 shrink-0 text-accent-ink" />
          <span className="sr-only">Sunlight at</span>
          <input
            type="range"
            min={first}
            max={last}
            step={STEP}
            value={time}
            aria-valuetext={label}
            onChange={(event) => onTime(Number(event.target.value))}
            className="w-24 min-w-0 accent-[var(--c-accent)] sm:w-36"
          />
          <span aria-hidden className="w-16 shrink-0 text-right text-xs font-semibold tabular">
            {label}
          </span>
        </label>
      </div>
    </MapControl>
  )
}

export default SceneBar
