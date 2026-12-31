/**
 * Tour - flies the camera over the most urgent open complaints of the map (cells.js tourStops: emergencies first, then
 * priority, then past the deadline), circling each one while a card names it.
 *
 * Runs by itself until paused; dragging the map pauses it. With reduced motion the camera jumps and nothing advances
 * on its own. The stops are fixed when the tour starts, so a live update cannot reshuffle it on the way.
 *
 * Props: points, categories, onOpen(point) (opens the complaint and ends the tour), onClose().
 */
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { LEVEL_META } from '@/utils/constants'
import { timeAgo } from '@/utils/format'
import { MapButton } from '../controls/MapButton'
import { MapControl } from '../MapControl'
import { distanceMeters } from '../engine'
import { useMapContext } from '../mapContext'
import { isEmergency, latOf, levelOf, lngOf, tourStops } from './cells'

const FLY_MS = 3600
const CIRCLE_MS = 6500
const STOP_ZOOM = 17

/** Already at the stop (paused and continued): circle on instead of flying there again. */
const isAt = (map, [lng, lat]) => Math.abs(map.getZoom() - STOP_ZOOM) < 0.3 && distanceMeters(map.getCenter(), { lng, lat }) < 40

export function Tour({ points, categories, onOpen, onClose }) {
  const { map } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const [stops] = useState(() => tourStops(points))
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(!reduced)
  const stop = stops[index]

  useEffect(() => {
    if (!stop) return undefined
    const center = [lngOf(stop), latOf(stop)]
    const view = { center, zoom: STOP_ZOOM, pitch: 62 }
    const there = isAt(map, center)
    let circle = 0
    let next = 0
    if (reduced) {
      map.jumpTo({ ...view, bearing: -20 })
    } else if (there && !playing) {
      map.stop()
    } else if (!there && !map.dragPan.isActive()) {
      map.flyTo({ ...view, bearing: -30 + index * 40, duration: FLY_MS, curve: 1.3, essential: false })
    }
    if (playing && !reduced) {
      const wait = there ? 0 : FLY_MS
      circle = window.setTimeout(() => map.easeTo({ center, bearing: map.getBearing() + 55, duration: CIRCLE_MS, easing: (t) => t }), wait)
      next = window.setTimeout(() => {
        if (index + 1 < stops.length) setIndex(index + 1)
        else setPlaying(false)
      }, wait + CIRCLE_MS)
    }
    return () => {
      window.clearTimeout(circle)
      window.clearTimeout(next)
    }
  }, [map, stop, index, stops.length, playing, reduced])

  // The user takes over: stop flying on their behalf.
  useEffect(() => {
    const pause = () => setPlaying(false)
    map.on('dragstart', pause)
    return () => map.off('dragstart', pause)
  }, [map])

  if (!stop) return null
  const category = typeof stop.category === 'object' ? stop.category : categories?.[stop.category]
  const level = LEVEL_META[levelOf(stop)]
  const facts = [isEmergency(stop) ? 'Emergency' : null, level ? `${level.label} priority` : null, stop.overdue ? 'past deadline' : null].filter(Boolean)
  const go = (to) => {
    setIndex((to + stops.length) % stops.length)
  }

  return (
    <MapControl position="bottomleft">
      <section aria-label="Tour of urgent complaints" className="w-[min(21rem,calc(100vw-7rem))] rounded-2xl border border-line bg-surface/95 text-ink shadow-[var(--shadow-overlay)]">
        <div className="flex items-start gap-2 p-3 pb-2">
          <span aria-hidden className="mt-1 size-3 shrink-0 rounded-full" style={{ backgroundColor: category?.color ?? '#6a7a77' }} />
          <div aria-live="polite" className="min-w-0 flex-1">
            <p className="m-0 truncate text-sm font-semibold">{category?.name ?? 'Complaint'}</p>
            <p className="m-0 text-xs text-ink-2">{facts.join(' · ')}</p>
            {stop.created ? <p className="m-0 text-xs text-ink-3">Reported {timeAgo(new Date(stop.created * 1000))}</p> : null}
          </div>
          <span className="shrink-0 text-xs text-ink-3 tabular">
            {index + 1} of {stops.length}
          </span>
        </div>
        <div className="flex items-center border-t border-line px-1.5 py-1">
          <MapButton label="Previous stop" icon={ChevronLeft} onClick={() => go(index - 1)} className="rounded-lg" />
          {reduced ? null : <MapButton label={playing ? 'Pause the tour' : 'Continue the tour'} icon={playing ? Pause : Play} onClick={() => setPlaying((value) => !value)} className="rounded-lg" />}
          <MapButton label="Next stop" icon={ChevronRight} onClick={() => go(index + 1)} className="rounded-lg" />
          <button
            type="button"
            aria-label="Open this complaint"
            onClick={() => {
              onClose()
              onOpen?.(stop)
            }}
            className="ml-auto min-h-9 rounded-lg px-3 text-sm font-semibold text-primary-ink hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11"
          >
            Open
          </button>
          <MapButton label="End the tour" icon={X} onClick={() => { map.stop(); onClose() }} className="rounded-lg" />
        </div>
      </section>
    </MapControl>
  )
}

export default Tour
