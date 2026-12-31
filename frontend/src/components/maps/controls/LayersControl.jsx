/**
 * LayersControl - the "Layers" button (a thumbnail of the current map version) and its floating card:
 * - Map version: one thumbnail button per version the provider offers (Default, Satellite, Hybrid, Terrain,
 *   Dark, Minimal, Transit with a key); the choice is remembered per screen.
 * - Options: "Match app theme" (Default / Minimal turn Dark in the dark theme), 3D buildings, Traffic (with a key).
 * - Data layers (optional prop `dataLayers`): `[{id, label, hint?, checked, onToggle(checked), legend?, disabled?}]`
 *   - CivicAI's overlays (complaints, heatmap, hotspots, wards...), each with its legend under it when on.
 * On wide maps the card opens under the button; on narrow ones (phones) it is a sheet along the bottom of the map.
 * Escape or a click outside closes it and returns focus to the button. Thumbnails are small still images of each
 * version (public/maps/thumbs), so opening the card never starts extra map renders.
 */
import { Check, Layers, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { Switch } from '@/components/ui/Switch'
import { cn } from '@/utils/cn'
import { BASE_OVERLAYS } from '../baseLayers'
import { MapControl } from '../MapControl'
import { useMapContext } from '../mapContext'
import { cameraFor } from './camera'

const SWATCH = {
  roadmap: 'linear-gradient(135deg,#f2efe6 0 45%,#f6c66a 45% 52%,#e9e4d6 52%)',
  satellite: 'linear-gradient(135deg,#46583c,#6d7a52 50%,#3b4a35)',
  hybrid: 'linear-gradient(135deg,#46583c 0 46%,#ffffff 46% 50%,#3b4a35 50%)',
  terrain: 'linear-gradient(135deg,#e9e1cc,#cdbf9b 50%,#b6a57c)',
  dark: 'linear-gradient(135deg,#1f2a2c,#2f3d3f 50%,#1a2224)',
  minimal: 'linear-gradient(135deg,#f4f4f2,#e3e4e1)',
  transit: 'linear-gradient(135deg,#eef0f4 0 40%,#d6336c 40% 46%,#eef0f4 46% 70%,#1c7ed6 70% 76%,#eef0f4 76%)',
}

function Thumb({ id, theme, className }) {
  const [failed, setFailed] = useState(false)
  return (
    <span aria-hidden className={cn('block overflow-hidden rounded-lg bg-sunken', className)} style={{ background: SWATCH[id] }}>
      {failed ? null : (
        <img
          src={`/maps/thumbs/${id}-${theme === 'dark' && (id === 'roadmap' || id === 'minimal' || id === 'terrain') ? 'dark' : 'light'}.webp`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      )}
    </span>
  )
}

export function LayersControl({ dataLayers = [], position = 'topright', title = 'Map layers' }) {
  const { map, base, bases, prefs, setPrefs, provider, theme, cityScene } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const [open, setOpen] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const panelId = useId()
  const buttonRef = useRef(null)
  const panelRef = useRef(null)
  const overlays = BASE_OVERLAYS.filter((overlay) => overlay.available(provider))

  useEffect(() => {
    const container = map.getContainer()
    const measure = () => setNarrow(container.clientWidth < 520)
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(container)
    return () => observer?.disconnect()
  }, [map])

  useEffect(() => {
    if (!open) return undefined
    const close = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape') return
      if (event.type === 'pointerdown' && (panelRef.current?.contains(event.target) || buttonRef.current?.contains(event.target))) return
      setOpen(false)
      if (event.type === 'keydown') buttonRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('keydown', close)
    document.addEventListener('pointerdown', close)
    return () => {
      document.removeEventListener('keydown', close)
      document.removeEventListener('pointerdown', close)
    }
  }, [open])

  const current = bases.find((layer) => layer.id === base)

  const panel = (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      aria-label={title}
      className={cn(
        'pointer-events-auto rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow-overlay)]',
        narrow ? 'absolute inset-x-2 bottom-2 z-30 max-h-[70%] overflow-y-auto p-3' : 'mt-2 w-72 max-h-[min(34rem,calc(100vh-10rem))] overflow-y-auto p-3',
      )}
    >
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold">{title}</p>
        <button
          type="button"
          onClick={() => {
            setOpen(false)
            buttonRef.current?.focus({ preventScroll: true })
          }}
          className="grid size-8 place-items-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:size-11"
          aria-label="Close map layers"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-3">Map version</legend>
        <div className="grid grid-cols-3 gap-2">
          {bases.map((layer) => {
            const selected = prefs.base === layer.id || (base === layer.id && !bases.some((b) => b.id === prefs.base))
            const shown = base === layer.id
            return (
              <button
                key={layer.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setPrefs({ base: layer.id })}
                className={cn(
                  'group flex flex-col items-center gap-1 rounded-lg p-1 text-center text-xs focus-visible:outline-2 focus-visible:outline-focus',
                  selected ? 'font-semibold text-primary-ink' : 'text-ink-2 hover:text-ink',
                )}
              >
                <span className="relative block">
                  <Thumb id={layer.id} theme={theme} className={cn('h-14 w-full min-w-16 ring-2 ring-offset-1 ring-offset-surface', selected ? 'ring-primary' : 'ring-transparent group-hover:ring-line-strong')} />
                  {selected ? (
                    <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-primary text-white">
                      <Check aria-hidden className="size-3" />
                    </span>
                  ) : null}
                </span>
                {layer.label}
                {selected && !shown ? <span className="sr-only"> (shown as {current?.label} in the dark theme)</span> : null}
              </button>
            )
          })}
        </div>
      </fieldset>
      <div className="mt-3 space-y-1 border-t border-line pt-3">
        <Switch
          label="Match app theme"
          description="Default and Minimal turn dark in the dark theme"
          checked={prefs.matchTheme}
          onCheckedChange={(checked) => setPrefs({ matchTheme: checked })}
        />
        <Switch
          label={cityScene ? '3D city' : '3D buildings'}
          description="Tilt with two fingers, or right-drag with a mouse"
          checked={prefs.threeD}
          onCheckedChange={(checked) => {
            setPrefs({ threeD: checked })
            map.easeTo({ ...cameraFor(checked, { cityScene, map }), duration: reduced ? 0 : 900 })
          }}
        />
        {overlays.map((overlay) => (
          <Switch key={overlay.id} label={overlay.label} description={overlay.hint} checked={Boolean(prefs[overlay.id])} onCheckedChange={(checked) => setPrefs({ [overlay.id]: checked })} />
        ))}
      </div>
      {dataLayers.length ? (
        <fieldset className="mt-3 border-t border-line pt-3">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">On the map</legend>
          <ul className="space-y-1">
            {dataLayers.map((layer) => (
              <li key={layer.id}>
                <Switch label={layer.label} description={layer.hint} checked={layer.checked} disabled={layer.disabled} onCheckedChange={(checked) => layer.onToggle(checked)} />
                {layer.checked && layer.legend ? <div className="mb-2 ml-14 mt-1 text-xs text-ink-2">{layer.legend}</div> : null}
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      <p className="mt-3 border-t border-line pt-2 text-[11px] leading-snug text-ink-3">
        Map data from {provider.label}. Sources are credited in the corner of the map (ⓘ).
      </p>
    </div>
  )

  return (
    <MapControl position={position}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`Map layers: ${current?.label ?? base}`}
        title="Map layers"
        onClick={() => setOpen((value) => !value)}
        className="relative block size-14 overflow-hidden rounded-xl border-2 border-surface bg-surface shadow-[var(--shadow-overlay)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <Thumb id={base} theme={theme} className="size-full rounded-none" />
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-0.5 bg-black/55 py-0.5 text-[10px] font-semibold text-white">
          <Layers aria-hidden className="size-3" />
          Layers
        </span>
      </button>
      {open && !narrow ? panel : null}
      {open && narrow ? <PanelInMap map={map}>{panel}</PanelInMap> : null}
    </MapControl>
  )
}

/** Renders the phone sheet directly in the map box (outside the corner column), so it can span the width. */
function PanelInMap({ map, children }) {
  const host = map.getContainer().parentElement
  return host ? <PortalInto host={host}>{children}</PortalInto> : children
}

function PortalInto({ host, children }) {
  const [element] = useState(() => document.createElement('div'))
  useEffect(() => {
    host.appendChild(element)
    return () => element.remove()
  }, [host, element])
  return createPortal(children, element)
}


export default LayersControl
