/**
 * LocateControl - "My location": a blue dot with its accuracy circle and, on phones with a compass, a cone
 * showing where the user faces. Press once to show and centre; press again to follow (the map keeps the dot in
 * the middle until the user drags it); a third press stops.
 *
 * Uses navigator.geolocation.watchPosition (high accuracy) only while switched on. Permission denied, no GPS and
 * timeouts give a short message on the map instead of failing silently. Nothing leaves the device.
 *
 * Props: onPosition({lat, lng, accuracy, heading}) - every fix (the explorer uses it for distances and routes);
 * position: control corner (default 'bottomright').
 */
import { LocateFixed, LocateOff, Navigation2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { MapCircle } from '../CircleLayer'
import { MapButton, MapButtonGroup } from '../controls/MapButton'
import { MapControl } from '../MapControl'
import { useMapContext } from '../mapContext'
import { Marker } from '../Marker'

const MESSAGES = {
  1: 'Location permission is off for this site. Allow it in the browser settings to see where you are.',
  2: 'Your position is not available right now (no GPS signal).',
  3: 'Finding your position took too long. Try again outdoors or with Wi-Fi on.',
  unsupported: 'This browser cannot share its location.',
}

/** Compass heading in degrees (0 = north), from deviceorientation, or null without a compass. */
function useCompass(enabled) {
  const [heading, setHeading] = useState(null)
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined
    const onOrientation = (event) => {
      const value = typeof event.webkitCompassHeading === 'number' ? event.webkitCompassHeading : event.absolute && event.alpha != null ? 360 - event.alpha : null
      if (value != null && Number.isFinite(value)) setHeading(Math.round(value))
    }
    const name = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'
    window.addEventListener(name, onOrientation)
    return () => window.removeEventListener(name, onOrientation)
  }, [enabled])
  return heading
}

export function LocateControl({ onPosition, position = 'bottomright' }) {
  const { map } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const [mode, setMode] = useState('off') // off | locating | on | follow
  const [fix, setFix] = useState(null)
  const [message, setMessage] = useState(null)
  const watchRef = useRef(null)
  const modeRef = useRef(mode)
  const onPositionRef = useRef(onPosition)
  useEffect(() => {
    modeRef.current = mode
    onPositionRef.current = onPosition
  })
  const compass = useCompass(mode !== 'off')
  const heading = compass ?? (fix?.heading != null && Number.isFinite(fix.heading) ? fix.heading : null)

  const stop = () => {
    if (watchRef.current != null) navigator.geolocation?.clearWatch(watchRef.current)
    watchRef.current = null
    setMode('off')
    setFix(null)
  }
  useEffect(() => () => watchRef.current != null && navigator.geolocation?.clearWatch(watchRef.current), [])

  // Dragging the map ends follow mode (the dot stays).
  useEffect(() => {
    const dragged = () => setMode((current) => (current === 'follow' ? 'on' : current))
    map.on('dragstart', dragged)
    return () => map.off('dragstart', dragged)
  }, [map])

  const centre = (next, zoom) => {
    const options = { center: [next.lng, next.lat], zoom: zoom ?? map.getZoom(), duration: reduced ? 0 : 700 }
    map.easeTo(options)
  }

  const start = () => {
    if (!navigator.geolocation) {
      setMessage(MESSAGES.unsupported)
      return
    }
    // iOS asks for compass permission from a tap.
    const Orientation = window.DeviceOrientationEvent
    if (Orientation && typeof Orientation.requestPermission === 'function') Orientation.requestPermission().catch(() => {})
    setMessage(null)
    setMode('locating')
    let first = true
    watchRef.current = navigator.geolocation.watchPosition(
      (event) => {
        const next = { lat: event.coords.latitude, lng: event.coords.longitude, accuracy: Math.round(event.coords.accuracy), heading: event.coords.heading }
        setFix(next)
        onPositionRef.current?.(next)
        if (first) {
          first = false
          setMode('on')
          centre(next, Math.max(map.getZoom(), 16))
        } else if (modeRef.current === 'follow') centre(next)
      },
      (error) => {
        setMessage(MESSAGES[error.code] ?? MESSAGES[2])
        if (first) stop()
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    )
  }

  const press = () => {
    if (mode === 'off') start()
    else if (mode === 'on') {
      setMode('follow')
      if (fix) centre(fix)
    } else stop()
  }

  useEffect(() => {
    if (!message) return undefined
    const timer = window.setTimeout(() => setMessage(null), 7000)
    return () => window.clearTimeout(timer)
  }, [message])

  const label = { off: 'Show my location', locating: 'Finding your location', on: 'Follow my location', follow: 'Stop showing my location' }[mode]
  const Icon = mode === 'follow' ? Navigation2 : message && mode === 'off' ? LocateOff : LocateFixed

  return (
    <>
      <MapControl position={position}>
        <MapButtonGroup label="My location">
          <MapButton label={label} icon={Icon} pressed={mode === 'on' || mode === 'follow'} onClick={press} className={mode === 'locating' ? 'animate-pulse' : mode !== 'off' ? 'text-[#1f6feb]' : undefined} />
        </MapButtonGroup>
      </MapControl>
      {message ? (
        <MapControl position="topleft">
          <p role="status" className="m-0 max-w-[min(20rem,calc(100vw-6rem))] rounded-lg border border-line bg-surface/95 px-3 py-2 text-xs font-medium text-ink-2 shadow-[var(--shadow-overlay)]">
            {message}
          </p>
        </MapControl>
      ) : null}
      {fix ? (
        <>
          {fix.accuracy > 0 ? <MapCircle id="my-location-accuracy" center={[fix.lat, fix.lng]} radius={fix.accuracy} color="#1f6feb" fillOpacity={0.1} weight={1} /> : null}
          <Marker position={[fix.lat, fix.lng]} anchor="center" ariaLabel={`You are here, accurate to about ${fix.accuracy} metres`} zIndex={5}>
            <span className="civic-map-me relative block size-5">
              {heading != null ? (
                <span aria-hidden className="absolute left-1/2 top-1/2 size-16 -translate-x-1/2 -translate-y-1/2" style={{ transform: `translate(-50%, -50%) rotate(${heading - map.getBearing()}deg)` }}>
                  <span className="absolute left-1/2 top-0 h-8 w-10 -translate-x-1/2 [clip-path:polygon(50%_100%,0_0,100%_0)] bg-gradient-to-t from-[#1f6feb]/50 to-transparent" />
                </span>
              ) : null}
              <span className="absolute inset-0 rounded-full border-[3px] border-white bg-[#1f6feb] shadow-[0_1px_4px_rgb(0_0_0/0.4)]" />
            </span>
          </Marker>
        </>
      ) : null}
    </>
  )
}

export default LocateControl
