/**
 * PlaceCard - what a long press (or right click, or a search result) opens: the dropped pin, its address
 * (reverse geocoded by our backend), the coordinates, complaints within 300 m, and actions:
 * Report here (citizens: opens the report form with the pin), Directions, Share (Web Share API, else copies a
 * link that opens this map at this spot), Copy coordinates, Street-level photos (Mapillary, opens a new tab).
 *
 * Props: place `{lat, lng, label?}`, points (complaints on the map, for "nearby"), onClose(), onDirections(place),
 * onReport(place) (shown when given), onOpenComplaint(point), basePath.
 */
import { Camera, Check, Copy, FilePlus2, MapPin, Navigation, Share2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Spinner } from '@/components/ui/Spinner'
import { systemService } from '@/services/systemService'
import { formatDistance } from '@/utils/format'
import { MapControl } from '../MapControl'
import { Marker } from '../Marker'
import { PinGlyph } from '../PinGlyph'
import { NEARBY_RADIUS_M, nearbyPoints, shareUrl } from './helpers'

function ActionButton({ icon: Icon, children, ...props }) {
  return (
    <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-semibold text-ink hover:bg-surface-2 pointer-coarse:min-h-11" {...props}>
      <Icon aria-hidden className="size-3.5" />
      {children}
    </button>
  )
}

export function PlaceCard({ place, points, onClose, onDirections, onReport, onOpenComplaint }) {
  const [address, setAddress] = useState({ key: '', status: 'loading', text: '' })
  const [copied, setCopied] = useState(null)
  const key = `${place.lat},${place.lng}`
  const coordinates = `${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}`

  useEffect(() => {
    let cancelled = false
    systemService
      .reverseGeocode(place.lat, place.lng)
      .then((found) => {
        if (!cancelled) setAddress({ key, status: 'done', text: found?.display_name || found?.address || '' })
      })
      .catch(() => {
        if (!cancelled) setAddress({ key, status: 'error', text: '' })
      })
    return () => {
      cancelled = true
    }
  }, [key, place.lat, place.lng])

  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(null), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  const nearby = useMemo(() => nearbyPoints(points, place), [points, place])
  const current = address.key === key ? address : { status: 'loading', text: '' }
  const title = place.label || (current.status === 'done' && current.text ? current.text.split(',')[0] : 'Dropped pin')

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
    } catch {
      setCopied('failed')
    }
  }
  const share = async () => {
    const url = shareUrl(place)
    if (navigator.share) {
      try {
        await navigator.share({ title: 'CivicAI map', text: title, url })
        return
      } catch {
        // Cancelled or not allowed: fall back to copying.
      }
    }
    copy(url, 'link')
  }
  const mapillary = `https://www.mapillary.com/app/?lat=${place.lat}&lng=${place.lng}&z=17`

  return (
    <>
      <Marker position={[place.lat, place.lng]} zIndex={4} ariaLabel={`Dropped pin at ${coordinates}`}>
        <PinGlyph color="#d3341f" size="lg" />
      </Marker>
      <MapControl position="bottomleft">
        <section aria-label="Selected place" className="w-[min(22rem,calc(100vw-5rem))] rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow-overlay)]">
          <header className="flex items-start gap-2 px-3 pt-2.5">
            <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-signal-600" />
            <div className="min-w-0 flex-1">
              <h2 className="m-0 truncate text-sm font-semibold">{title}</h2>
              <p className="m-0 text-xs text-ink-2" aria-live="polite">
                {current.status === 'loading' ? (
                  <span className="inline-flex items-center gap-1.5 text-ink-3">
                    <Spinner size="xs" decorative /> Finding the address…
                  </span>
                ) : current.text ? (
                  <span className="line-clamp-2">{current.text}</span>
                ) : (
                  'No street address is known for this spot.'
                )}
              </p>
              <p className="m-0 mt-0.5 text-xs text-ink-3 tabular">{coordinates}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close place card" className="grid size-9 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 pointer-coarse:size-11">
              <X aria-hidden className="size-4" />
            </button>
          </header>
          <div className="flex flex-wrap gap-1.5 px-3 py-2.5">
            {onReport ? (
              <button type="button" onClick={() => onReport(place)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-2.5 text-xs font-semibold text-white hover:bg-primary-hover pointer-coarse:min-h-11">
                <FilePlus2 aria-hidden className="size-3.5" /> Report here
              </button>
            ) : null}
            {onDirections ? (
              <ActionButton icon={Navigation} onClick={() => onDirections({ ...place, label: title })}>
                Directions
              </ActionButton>
            ) : null}
            <ActionButton icon={copied === 'link' ? Check : Share2} onClick={share}>
              {copied === 'link' ? 'Link copied' : 'Share'}
            </ActionButton>
            <ActionButton icon={copied === 'coords' ? Check : Copy} onClick={() => copy(coordinates, 'coords')}>
              {copied === 'coords' ? 'Copied' : 'Copy'}
            </ActionButton>
            <a href={mapillary} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-semibold text-ink hover:bg-surface-2 pointer-coarse:min-h-11">
              <Camera aria-hidden className="size-3.5" /> Street photos<span className="sr-only"> (Mapillary, opens in a new tab)</span>
            </a>
          </div>
          {copied === 'failed' ? <p className="m-0 px-3 pb-2 text-xs text-hazard-700">Copying is not allowed here. Select the text to copy it.</p> : null}
          {points ? (
            <div className="border-t border-line px-3 py-2 text-xs">
              <p className="m-0 font-semibold text-ink-2">
                {nearby.length ? `${nearby.length} complaint${nearby.length === 1 ? '' : 's'} within ${NEARBY_RADIUS_M} m` : `No complaints on the map within ${NEARBY_RADIUS_M} m`}
              </p>
              {nearby.length ? (
                <ul className="m-0 mt-1 max-h-28 list-none space-y-0.5 overflow-y-auto p-0">
                  {nearby.slice(0, 8).map(({ point, distance }) => (
                    <li key={point.id}>
                      <button type="button" onClick={() => onOpenComplaint?.(point)} className="flex w-full items-center justify-between gap-2 rounded px-1 py-1 text-left hover:bg-surface-2 pointer-coarse:min-h-11">
                        <span className="truncate">
                          #{point.id} · {String(point.status ?? '').replace(/_/g, ' ')}
                        </span>
                        <span className="shrink-0 text-ink-3 tabular">{formatDistance(distance)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>
      </MapControl>
    </>
  )
}

export default PlaceCard
