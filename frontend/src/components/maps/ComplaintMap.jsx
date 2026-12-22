/**
 * ComplaintMap - complaints as clustered, category-coloured pins with a popup per complaint.
 *
 * Props (as before):
 * - points: GET /complaints/map/ rows `[{id, complaint_number, title, latitude, longitude, category, severity,
 *   priority_level, priority_score, status, status_display, created_at, thumbnail, area}]` (hotspot points work too)
 * - cluster (default true), onSelect(point), selectedId, focusSelected, basePath (popup link `${basePath}/${id}`),
 *   popup (default true), legend (default true), fitToPoints (default true), pending, height, center, zoom,
 *   scrollWheelZoom, className, emptyMessage, children (extra layers)
 * New: screen / defaultBase (remembered map version; analytics screens pass 'minimal'), controls, list (the "List"
 * button, default true), showPoints (false hides the pins but keeps the map fitted to them), dataLayers (switches
 * in the Layers panel).
 *
 * A "List" button (top left) opens the complaints currently in view as a list of buttons: the way keyboard and
 * screen-reader users reach pins (they are drawn on a canvas), and handy on a phone. Choosing one opens its popup.
 */
import { List, MapPinOff, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CategoryBadge } from '@/components/complaints/CategoryBadge'
import { PriorityBadge } from '@/components/complaints/PriorityBadge'
import { StatusBadge } from '@/components/complaints/StatusBadge'
import { cn } from '@/utils/cn'
import { formatDateTime, timeAgo } from '@/utils/format'
import { BaseMap } from './BaseMap'
import { ClusterLayer } from './ClusterLayer'
import { MapButton } from './controls/MapButton'
import { boundsOf, toLatLng } from './engine'
import { FitBounds } from './FitBounds'
import { MapControl } from './MapControl'
import { useMapContext } from './mapContext'
import { MapLegend } from './MapLegend'
import { Popup } from './Popup'

export function ComplaintPopupContent({ point, basePath }) {
  const href = basePath && point.id != null ? `${basePath.replace(/\/+$/, '')}/${point.id}` : null
  return (
    <div className="space-y-1.5 font-sans text-ink">
      {point.thumbnail ? <img src={point.thumbnail} alt="" loading="lazy" className="mb-1 h-24 w-full rounded-md bg-sunken object-cover" /> : null}
      {point.complaint_number ? <p className="m-0! text-xs font-semibold text-ink-3 tabular">{point.complaint_number}</p> : null}
      {point.title ? <p className="m-0! text-sm font-semibold leading-snug text-ink">{point.title}</p> : null}
      <div className="flex flex-wrap items-center gap-1">
        {point.status ? <StatusBadge status={point.status} label={point.status_display} size="sm" /> : null}
        {point.priority_level || point.priority_score != null ? <PriorityBadge level={point.priority_level} score={point.priority_score} size="sm" /> : null}
      </div>
      {point.category && typeof point.category === 'object' ? <CategoryBadge category={point.category} size="sm" /> : null}
      {point.area || point.created_at ? (
        <p className="m-0! text-xs text-ink-3">
          {point.area}
          {point.area && point.created_at ? ', ' : ''}
          {point.created_at ? (
            <time dateTime={point.created_at} title={formatDateTime(point.created_at)}>
              reported {timeAgo(point.created_at)}
            </time>
          ) : null}
        </p>
      ) : null}
      {href ? (
        <Link to={href} className="inline-block pt-0.5 text-sm font-semibold text-primary-ink hover:underline">
          Open complaint
        </Link>
      ) : null}
    </div>
  )
}

/** "List" control: the complaints inside the current view, as buttons. */
export function VisibleList({ points, onPick, label = 'Complaints in view' }) {
  const { map } = useMapContext()
  const [open, setOpen] = useState(false)
  const [bounds, setBounds] = useState(() => map.getBounds())
  useEffect(() => {
    const update = () => setBounds(map.getBounds())
    map.on('moveend', update)
    return () => map.off('moveend', update)
  }, [map])
  const visible = useMemo(() => {
    if (!open) return []
    return points.filter((point) => {
      const latLng = toLatLng(point)
      return latLng && bounds.contains([latLng[1], latLng[0]])
    })
  }, [open, points, bounds])
  return (
    <MapControl position="topleft">
      <div className="overflow-hidden rounded-xl border border-line bg-surface/95 shadow-[var(--shadow-overlay)] backdrop-blur-sm">
        <MapButton label={open ? 'Hide the list' : `${label} as a list`} pressed={open} icon={open ? X : List} onClick={() => setOpen((value) => !value)} />
      </div>
      {open ? (
        <div className="mt-2 w-64 max-w-[calc(100vw-6rem)] rounded-xl border border-line bg-surface shadow-[var(--shadow-overlay)]">
          <p className="border-b border-line px-3 py-2 text-xs font-semibold text-ink-2" aria-live="polite">
            {label}: {visible.length}
          </p>
          <ul className="scrollbar-thin max-h-72 overflow-y-auto py-1">
            {visible.slice(0, 100).map((point) => (
              <li key={point.id}>
                <button
                  type="button"
                  onClick={() => onPick(point)}
                  className="flex w-full flex-col items-start px-3 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:bg-primary-soft focus-visible:outline-none pointer-coarse:py-2.5"
                >
                  <span className="text-xs font-semibold text-ink-3 tabular">{point.complaint_number ?? `#${point.id}`}</span>
                  <span className="line-clamp-1 text-ink">{point.title || point.category?.name || 'Complaint'}</span>
                </button>
              </li>
            ))}
          </ul>
          {visible.length > 100 ? <p className="border-t border-line px-3 py-1.5 text-xs text-ink-3">Showing 100. Zoom in to see the rest.</p> : null}
        </div>
      ) : null}
    </MapControl>
  )
}

const EMPTY = []

export function ComplaintMap({
  points = [],
  cluster = true,
  onSelect,
  selectedId,
  focusSelected = false,
  basePath,
  popup = true,
  legend = true,
  fitToPoints = true,
  pending = false,
  height = 420,
  center,
  zoom,
  scrollWheelZoom,
  emptyMessage = 'No complaints to show on the map for these filters.',
  className,
  children,
  screen,
  defaultBase = 'roadmap',
  controls,
  list = true,
  showPoints = true,
  dataLayers,
}) {
  const [active, setActive] = useState(null)
  const valid = useMemo(() => (Array.isArray(points) ? points.filter((point) => toLatLng(point)) : []), [points])

  const handleSelect = useCallback(
    (point) => {
      setActive(point)
      onSelect?.(point)
    },
    [onSelect],
  )
  const activePoint = active && valid.some((point) => point.id === active.id) ? active : null

  const categories = useMemo(() => {
    const seen = new Map()
    valid.forEach((point) => {
      const category = point.category
      const key = category?.slug ?? category?.id
      if (category && typeof category === 'object' && key != null && !seen.has(key)) seen.set(key, category)
    })
    return [...seen.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)))
  }, [valid])

  const initialBounds = useMemo(() => {
    if (!fitToPoints || center || !valid.length) return null
    const box = boundsOf(valid)
    return box ? [[box[0][1], box[0][0]], [box[1][1], box[1][0]]] : null
  }, [fitToPoints, center, valid])
  const boundsOptions = valid.length === 1 ? { maxZoom: 15 } : { padding: [40, 40], maxZoom: 16 }

  if (pending) {
    return (
      <div
        aria-busy="true"
        className={cn('relative grid min-w-0 place-items-center overflow-hidden rounded-xl border border-line bg-sunken p-4', className)}
        style={height == null ? undefined : { height }}
      >
        <p className="flex items-center gap-2 rounded-lg border border-line bg-surface/95 px-3 py-2 text-sm font-medium text-ink-2 shadow-[var(--shadow-overlay)]">
          <MapPinOff aria-hidden className="size-4 text-ink-3" />
          {emptyMessage}
        </p>
      </div>
    )
  }

  return (
    <BaseMap
      height={height}
      center={center}
      zoom={zoom}
      bounds={initialBounds ?? undefined}
      boundsOptions={initialBounds ? boundsOptions : undefined}
      scrollWheelZoom={scrollWheelZoom}
      className={className}
      label="Complaints map"
      screen={screen}
      defaultBase={defaultBase}
      controls={controls}
      dataLayers={dataLayers}
      overlay={
        valid.length ? null : (
          <p className="flex items-center gap-2 rounded-lg border border-line bg-surface/95 px-3 py-2 text-sm font-medium text-ink-2 shadow-[var(--shadow-overlay)]">
            <MapPinOff aria-hidden className="size-4 text-ink-3" />
            {emptyMessage}
          </p>
        )
      }
    >
      <ClusterLayer points={showPoints ? valid : EMPTY} cluster={cluster} onSelect={handleSelect} selectedId={selectedId ?? activePoint?.id ?? null} focusSelected={focusSelected} />
      {fitToPoints ? <FitBounds points={valid} /> : null}
      {list && showPoints && valid.length ? <VisibleList points={valid} onPick={handleSelect} /> : null}
      {popup && activePoint ? (
        <Popup key={activePoint.id} position={toLatLng(activePoint)} offset={[0, -34]} onClose={() => setActive((current) => (current?.id === activePoint.id ? null : current))}>
          <ComplaintPopupContent point={activePoint} basePath={basePath} />
        </Popup>
      ) : null}
      {legend && categories.length ? <MapLegend categories={categories} position="bottomleft" /> : null}
      {children}
    </BaseMap>
  )
}

export default ComplaintMap
