/**
 * The built-in controls of BaseMap, chosen with its `controls` prop:
 * - 'zoom'       + / - buttons
 * - 'compass'    shows the bearing; resets north (and tilt) when pressed; hidden while the map points north, flat
 * - 'threeD'     2D / 3D: tilts the camera and turns on extruded buildings (remembered per screen); on maps with a
 *                `cityScene` also the 3D complaints, from any zoom
 * - 'fullscreen' the map fills the screen (Fullscreen API; hidden where unsupported, e.g. iPhone Safari)
 * - 'layers'     map versions and options (LayersControl)
 * - 'scale'      MapLibre's scale bar, metric
 * Animations respect reduced motion (instant moves).
 */
import { Compass, Maximize, Minimize, Minus, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { maplibregl } from '../engine'
import { MapControl } from '../MapControl'
import { useMapContext } from '../mapContext'
import { cameraFor } from './camera'
import { LayersControl } from './LayersControl'
import { MapButton, MapButtonGroup } from './MapButton'

function useCamera(map) {
  const [camera, setCamera] = useState(() => ({ bearing: map.getBearing(), pitch: map.getPitch() }))
  useEffect(() => {
    const update = () => setCamera({ bearing: map.getBearing(), pitch: map.getPitch() })
    map.on('rotate', update)
    map.on('pitch', update)
    return () => {
      map.off('rotate', update)
      map.off('pitch', update)
    }
  }, [map])
  return camera
}

function ZoomButtons() {
  const { map } = useMapContext()
  const reduced = usePrefersReducedMotion()
  return (
    <>
      <MapButton label="Zoom in" icon={Plus} onClick={() => map.zoomIn({ animate: !reduced })} />
      <MapButton label="Zoom out" icon={Minus} onClick={() => map.zoomOut({ animate: !reduced })} />
    </>
  )
}

function CompassButton() {
  const { map } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const { bearing, pitch } = useCamera(map)
  const turned = Math.abs(bearing) > 0.5 || pitch > 0.5
  if (!turned) return null
  return (
    <MapButton
      label={`Reset to north${pitch > 0.5 ? ' and flat view' : ''} (now ${Math.round(((bearing % 360) + 360) % 360)}°)`}
      onClick={() => map.easeTo({ bearing: 0, pitch: 0, duration: reduced ? 0 : 500 })}
    >
      <Compass aria-hidden className="size-[18px] text-signal-600" style={{ transform: `rotate(${-bearing - 45}deg)` }} />
    </MapButton>
  )
}

export function ThreeDButton() {
  const { map, prefs, setPrefs, cityScene } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const on = prefs.threeD
  return (
    <MapButton
      label={on ? 'Switch to 2D' : 'Switch to 3D (buildings and tilt)'}
      pressed={on}
      onClick={() => {
        setPrefs({ threeD: !on })
        map.easeTo({ ...cameraFor(!on, { cityScene, map }), duration: reduced ? 0 : 900 })
      }}
    >
      <span aria-hidden className="text-[13px] font-bold leading-none">
        {on ? '2D' : '3D'}
      </span>
    </MapButton>
  )
}

function FullscreenButton() {
  const { map } = useMapContext()
  const [active, setActive] = useState(false)
  const supported = typeof document !== 'undefined' && document.fullscreenEnabled
  useEffect(() => {
    const change = () => setActive(document.fullscreenElement === map.getContainer().parentElement)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [map])
  if (!supported) return null
  const target = map.getContainer().parentElement
  return (
    <MapButton
      label={active ? 'Exit full screen' : 'Full screen map'}
      icon={active ? Minimize : Maximize}
      onClick={() => (active ? document.exitFullscreen() : target.requestFullscreen().catch(() => {}))}
    />
  )
}

function ScaleBar() {
  const { map } = useMapContext()
  useEffect(() => {
    const control = new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 90 })
    map.addControl(control, 'bottom-left')
    return () => {
      // The map may already be gone (BaseMap removes it first when the page closes): it removed its controls then.
      if (map.hasControl(control)) map.removeControl(control)
    }
  }, [map])
  return null
}

export function MapControls({ controls = [], dataLayers }) {
  const has = (name) => controls.includes(name)
  const navigation = has('zoom') || has('compass') || has('threeD') || has('fullscreen')
  return (
    <>
      {has('layers') ? <LayersControl dataLayers={dataLayers} /> : null}
      {navigation ? (
        <MapControl position="topright">
          <MapButtonGroup label="Map view">
            {has('zoom') ? <ZoomButtons /> : null}
            {has('threeD') ? <ThreeDButton /> : null}
            {has('fullscreen') ? <FullscreenButton /> : null}
            {has('compass') ? <CompassButton /> : null}
          </MapButtonGroup>
        </MapControl>
      ) : null}
      {has('scale') ? <ScaleBar /> : null}
    </>
  )
}

export default MapControls
