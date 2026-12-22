/**
 * Directions: RouteLayer draws a route line; DirectionsPanel asks our backend for a route (GET /geo/route/, an
 * OSRM / OpenRouteService proxy) and lists distance, travel time and the turns. "Open in Google Maps" and
 * "Apple Maps" hand the same trip to the phone's navigation app for turn-by-turn voice guidance.
 *
 * DirectionsPanel props: from `{lat, lng}` | null (null = use the device position, asked for on open), to
 * `{lat, lng, label}`, onClose(). Without a routing service (or offline) it still offers the deep links and the
 * straight-line distance.
 */
import { ArrowLeft, ArrowRight, ArrowUp, CornerUpLeft, CornerUpRight, ExternalLink, Flag, Navigation, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Spinner } from '@/components/ui/Spinner'
import { useConfig } from '@/hooks/useConfig'
import { mapService } from '@/services/mapService'
import { cn } from '@/utils/cn'
import { getErrorMessage } from '@/utils/errors'
import { formatDistance } from '@/utils/format'
import { distanceMeters } from '../engine'
import { MapControl } from '../MapControl'
import { useMapContext } from '../mapContext'
import { EMPTY_COLLECTION, useGeoJsonLayers } from '../useMapLayer'
import { formatDuration, navigationLinks } from './helpers'

const PROFILE_LABEL = { driving: 'Drive', walking: 'Walk', cycling: 'Cycle' }

function TurnIcon({ modifier, maneuver }) {
  if (maneuver === 'arrive') return <Flag aria-hidden className="size-4" />
  if (maneuver === 'depart') return <ArrowUp aria-hidden className="size-4" />
  if (/sharp left|left/.test(modifier ?? '')) return modifier?.includes('slight') ? <ArrowLeft aria-hidden className="size-4 rotate-45" /> : <CornerUpLeft aria-hidden className="size-4" />
  if (/right/.test(modifier ?? '')) return modifier?.includes('slight') ? <ArrowRight aria-hidden className="size-4 -rotate-45" /> : <CornerUpRight aria-hidden className="size-4" />
  return <ArrowUp aria-hidden className="size-4" />
}

/** A route line (GeoJSON LineString) with a casing so it reads on every map version. */
export function RouteLayer({ id = 'civic-route', geometry, color = '#1f6feb' }) {
  const data = useMemo(() => (geometry ? { type: 'Feature', geometry, properties: {} } : EMPTY_COLLECTION), [geometry])
  const layers = useMemo(
    () => [
      { id: `${id}-casing`, type: 'line', source: id, metadata: { 'civic:interactive': false }, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.9 } },
      { id: `${id}-line`, type: 'line', source: id, metadata: { 'civic:interactive': false }, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': 5 } },
    ],
    [id, color],
  )
  useGeoJsonLayers({ id, data, layers })
  return null
}

export function DirectionsPanel({ from, to, onClose }) {
  const { map } = useMapContext()
  const { config } = useConfig()
  const profiles = config?.routing?.profiles?.length ? config.routing.profiles : ['driving', 'walking', 'cycling']
  const [profile, setProfile] = useState(profiles[0])
  const [origin, setOrigin] = useState(from ?? null)
  const [originError, setOriginError] = useState(null)
  const [state, setState] = useState({ key: '', status: 'idle', route: null, error: null })

  // No start given: use the device position.
  useEffect(() => {
    if (from || origin) return
    if (!navigator.geolocation) {
      setOriginError('Your position is not available, so only the navigation app links are offered.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (event) => setOrigin({ lat: event.coords.latitude, lng: event.coords.longitude }),
      () => setOriginError('Allow location access to see the route from where you are. The navigation app links still work.'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    )
  }, [from, origin])

  const key = origin ? `${origin.lat},${origin.lng}>${to.lat},${to.lng}:${profile}` : ''
  useEffect(() => {
    if (!key) return undefined
    let cancelled = false
    setState({ key, status: 'loading', route: null, error: null })
    mapService
      .route(origin, to, profile)
      .then((route) => {
        if (cancelled) return
        setState({ key, status: route?.geometry ? 'done' : route?.source === 'no_route' ? 'none' : 'unavailable', route, error: null })
        const coordinates = route?.geometry?.coordinates
        if (coordinates?.length > 1) {
          const lngs = coordinates.map((point) => point[0])
          const lats = coordinates.map((point) => point[1])
          map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: { top: 60, bottom: 60, left: 60, right: 60 }, maxZoom: 17, duration: 600 })
        }
      })
      .catch((error) => {
        if (!cancelled) setState({ key, status: 'error', route: null, error: getErrorMessage(error, 'Directions are not available right now.') })
      })
    return () => {
      cancelled = true
    }
    // origin / to / profile are all in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map])

  const links = navigationLinks(to, origin)
  const route = state.key === key ? state.route : null
  const straight = origin ? distanceMeters(origin, to) : null

  return (
    <>
      <RouteLayer geometry={route?.geometry ?? null} />
      <MapControl position="topleft">
        <section aria-label="Directions" className="flex max-h-[min(70vh,32rem)] w-[min(22rem,calc(100vw-5rem))] flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow-overlay)]">
          <header className="flex items-start gap-2 border-b border-line px-3 py-2.5">
            <Navigation aria-hidden className="mt-0.5 size-4 shrink-0 text-primary-ink" />
            <div className="min-w-0 flex-1">
              <h2 className="m-0 text-sm font-semibold">Directions</h2>
              <p className="m-0 truncate text-xs text-ink-3">to {to.label || `${to.lat.toFixed(5)}, ${to.lng.toFixed(5)}`}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close directions" className="grid size-9 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 pointer-coarse:size-11">
              <X aria-hidden className="size-4" />
            </button>
          </header>
          <div role="radiogroup" aria-label="Travel mode" className="flex gap-1 px-3 pt-2.5">
            {profiles.map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={profile === name}
                onClick={() => setProfile(name)}
                className={cn('min-h-9 rounded-lg px-3 text-xs font-semibold pointer-coarse:min-h-11', profile === name ? 'bg-primary text-white' : 'border border-line text-ink-2 hover:bg-surface-2')}
              >
                {PROFILE_LABEL[name] ?? name}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5 text-sm" aria-live="polite">
            {originError ? <p className="m-0 text-xs text-ink-2">{originError}</p> : null}
            {!origin && !originError ? (
              <p className="m-0 flex items-center gap-2 text-ink-3">
                <Spinner size="xs" decorative /> Finding your position…
              </p>
            ) : null}
            {state.status === 'loading' ? (
              <p className="m-0 flex items-center gap-2 text-ink-3">
                <Spinner size="xs" decorative /> Finding a route…
              </p>
            ) : null}
            {route?.geometry ? (
              <>
                <p className="m-0 text-base font-semibold tabular">
                  {formatDuration(route.duration_s)} <span className="font-normal text-ink-2">· {formatDistance(route.distance_m)}</span>
                </p>
                <ol className="m-0 mt-2 list-none space-y-1.5 p-0">
                  {(route.steps ?? []).map((step, index) => (
                    <li key={index} className="flex items-start gap-2 text-xs">
                      <span className="mt-px text-ink-3">
                        <TurnIcon modifier={step.modifier} maneuver={step.maneuver} />
                      </span>
                      <span className="min-w-0 flex-1">{step.instruction}</span>
                      {step.distance_m ? <span className="shrink-0 text-ink-3 tabular">{formatDistance(step.distance_m)}</span> : null}
                    </li>
                  ))}
                </ol>
              </>
            ) : null}
            {state.key === key && (state.status === 'none' || state.status === 'unavailable' || state.status === 'error') ? (
              <p className="m-0 text-xs text-ink-2">
                {state.status === 'none' ? 'No route was found between these points.' : state.error ?? 'The route service is not answering right now.'}
                {straight != null ? ` Straight-line distance: ${formatDistance(straight)}.` : ''}
              </p>
            ) : null}
          </div>
          <footer className="flex flex-wrap gap-2 border-t border-line px-3 py-2.5 text-xs font-semibold">
            <a href={links.google} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-primary px-3 text-white pointer-coarse:min-h-11">
              <ExternalLink aria-hidden className="size-3.5" /> Google Maps<span className="sr-only"> (opens in a new tab)</span>
            </a>
            <a href={links.apple} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-3 text-ink hover:bg-surface-2 pointer-coarse:min-h-11">
              <ExternalLink aria-hidden className="size-3.5" /> Apple Maps<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </footer>
          {route?.source ? <p className="m-0 px-3 pb-2 text-[11px] text-ink-3">Route from {route.source === 'ors' ? 'openrouteservice' : 'OSRM (OpenStreetMap data)'}.</p> : null}
        </section>
      </MapControl>
    </>
  )
}

export default DirectionsPanel
