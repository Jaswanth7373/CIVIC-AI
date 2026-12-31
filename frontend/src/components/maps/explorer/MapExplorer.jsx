/**
 * MapExplorer - the full-screen, Google-Maps-style map of CivicAI, one component for every role:
 *
 *   <MapExplorer role="admin" screen="admin-map" basePath="/admin/complaints" />
 *
 * Common to all roles:
 * - complaint pins for the visible area (GET /complaints/geo/ with a bounding box, scoped by the backend to what the
 *   user may see), GPU-clustered, live: changes arrive over the WebSocket (polling fallback) in batches, and
 *   complaints new to the area wait behind a "3 new in this area" chip instead of popping in under the finger;
 * - search (places, wards, landmarks, complaint numbers), My location, long press / right click for a place card
 *   (address, nearby complaints, Report here, Directions, Share, Copy, street photos), directions with the turn list
 *   and Google / Apple Maps hand-off, measuring distance and area, map versions and 3D, a share link
 *   for a place (#map=zoom/lat/lng&pin=1) and filters in the query string;
 * - it opens on the whole of India every time, except from a share link or on the way back from a complaint;
 * - 3D: open complaints as towers per area, and as models of each problem on its street when zoomed in, with real
 *   sunlight and a tour of the urgent ones (scene/City3D.jsx, three.js, downloaded on first use);
 * - a "List" of the complaints in view (keyboard and screen-reader alternative to the pins).
 * Per role (`features` can switch any of these on or off):
 * - citizen: "Report here" from the map;
 * - officer: job list sorted by urgency and distance, Navigate, plan the day's route (up to 12 stops, /geo/trip/),
 *   arrival check when within 60 m of a job, opt-in location sharing with the control room;
 * - admin: heatmap, wards filled by load or SLA breaches, risk zones with buffers, officers on duty, likely
 *   duplicates, time slider, the list synced to the viewport, PNG and CSV export.
 */
import { CalendarClock, Download, Image as ImageIcon, List, Ruler, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useApi } from '@/hooks/useApi'
import { mapService } from '@/services/mapService'
import { systemService } from '@/services/systemService'
import { cn } from '@/utils/cn'
import { BaseMap } from '../BaseMap'
import { ClusterLayer } from '../ClusterLayer'
import { MapButton, MapButtonGroup } from '../controls/MapButton'
import { INDIA_BOUNDS } from '../engine'
import { MapControl } from '../MapControl'
import { useMapContext } from '../mapContext'
import { Popup } from '../Popup'
import { City3D } from '../scene/City3D'
import { decodeView } from '../urlState'
import { duplicateGroups, pointsInView, toCsv } from './analysis'
import { ComplaintPreview } from './ComplaintPreview'
import { DataLayers } from './ExplorerLayers'
import { FiltersPanel, TimeSlider } from './ExplorerFilters'
import { DirectionsPanel } from './DirectionsPanel'
import { LocateControl } from './LocateControl'
import { MeasureTool } from './MeasureTool'
import { PlaceCard } from './PlaceCard'
import { SearchBox } from './SearchBox'
import { activeFilterCount, useUrlFilters } from './useUrlFilters'
import { useViewportComplaints } from './useViewportComplaints'
import { ViewportList } from './ViewportList'

const ROLE_FEATURES = {
  citizen: { report: true, heatmap: false, wards: false, riskZones: false, officers: false, duplicates: false, timeSlider: false, export: false, list: true },
  officer: { report: false, heatmap: true, wards: true, riskZones: true, officers: false, duplicates: true, timeSlider: false, export: false, list: true },
  admin: { report: false, heatmap: true, wards: true, riskZones: true, officers: true, duplicates: true, timeSlider: true, export: true, list: true },
}

const DEFAULT_LAYERS = { pins: true, heatmap: false, wards: false, riskZones: false, officers: false, duplicates: false }
// Height in pixels an open complaint's card needs above its place (card, pin and a margin).
const CARD_ROOM = 420
const INDIA_FIT = Object.freeze({ padding: [24, 24] })

/**
 * The last view of each visit (router location key), so "Back" from a complaint returns to the same place. Only in
 * memory and never in the address: opening or reloading a map page always starts on the whole of India.
 */
const visits = new Map()

/** The place of a shared link ("Share" in a place's card adds `&pin=1`). Any other position in the URL is ignored. */
function sharedView() {
  const { hash } = window.location
  return new URLSearchParams(hash.slice(1)).get('pin') ? decodeView(hash) : null
}

/** Hands the MapLibre instance to the component that owns the map (hooks outside the map need it). */
function MapBridge({ onMap }) {
  const { map } = useMapContext()
  useEffect(() => {
    onMap(map)
    return () => onMap(null)
  }, [map, onMap])
  return null
}

/** The complaints of the explorer: three.js towers and models while the map is in 3D, clustered pins otherwise. */
function Complaints({ pickable, ...props }) {
  const { prefs } = useMapContext()
  const pins = <ClusterLayer {...props} />
  return prefs.threeD ? <City3D {...props} pickable={pickable} fallback={pins} /> : pins
}

/** Moves the camera to a search result (bbox for areas, a point otherwise). */
function flyToResult(map, result) {
  if (result.bbox?.every((value) => value != null)) {
    const [west, south, east, north] = result.bbox
    map.fitBounds([[west, south], [east, north]], { padding: 60, maxZoom: 16, duration: 800 })
  } else if (Number.isFinite(Number(result.lat))) {
    map.flyTo({ center: [Number(result.lng), Number(result.lat)], zoom: Math.max(map.getZoom(), 15.5), duration: map.getZoom() < 10 ? 1800 : 800 })
  }
}

function download(name, href) {
  const link = document.createElement('a')
  link.href = href
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export function MapExplorer({ role = 'citizen', screen, basePath, features: featureOverrides, className, height = null, sidePanel, children, onPosition, onPoints }) {
  const navigate = useNavigate()
  const features = useMemo(() => ({ ...ROLE_FEATURES[role], ...(featureOverrides ?? {}) }), [role, featureOverrides])
  const [map, setMap] = useState(null)
  const [filters, setFilters] = useUrlFilters()
  const data = useViewportComplaints(map, { filters })
  const { key: visit } = useLocation()
  const [shared] = useState(sharedView)
  const [initialView] = useState(() => visits.get(visit)?.view ?? shared)
  const [layers, setLayers] = useState(() => visits.get(visit)?.layers ?? DEFAULT_LAYERS)
  const [bounds, setBounds] = useState(null)
  const [selected, setSelected] = useState(null)
  const [place, setPlace] = useState(() => (shared ? { lat: shared.lat, lng: shared.lng } : null))
  const [directions, setDirections] = useState(null)
  const [tool, setTool] = useState(null) // 'measure' | 'filters' | null
  const [listOpen, setListOpen] = useState(false)
  const [until, setUntil] = useState(null)
  const [wardMode, setWardMode] = useState('load')
  const [me, setMe] = useState(null)

  const toggle = (key) => (checked) => setLayers((current) => ({ ...current, [key]: checked }))
  const wards = useApi(() => (features.wards && layers.wards ? mapService.jurisdictions({ geometry: true }) : Promise.resolve([])), [features.wards, layers.wards])
  const zones = useApi(() => (features.riskZones && layers.riskZones ? systemService.riskZones().catch(() => []) : Promise.resolve([])), [features.riskZones, layers.riskZones])
  const officers = useApi(() => (features.officers && layers.officers ? mapService.officerLocations() : Promise.resolve([])), [features.officers, layers.officers])
  useEffect(() => {
    if (!features.officers || !layers.officers) return undefined
    const timer = window.setInterval(() => officers.refetch(), 30_000)
    return () => window.clearInterval(timer)
  }, [features.officers, layers.officers, officers])

  // Points on the map: the time slider shows complaints reported up to its day.
  const points = useMemo(() => (until == null ? data.points : data.points.filter((point) => !point.created || point.created <= until)), [data.points, until])
  const visible = useMemo(() => pointsInView(points, bounds), [points, bounds])
  useEffect(() => {
    onPoints?.(points)
  }, [points, onPoints])
  const freshHere = useMemo(() => pointsInView(data.fresh, bounds), [data.fresh, bounds])
  const groups = useMemo(() => (features.duplicates && layers.duplicates ? duplicateGroups(points) : []), [features.duplicates, layers.duplicates, points])

  // Remembers the view for "Back". A filter change gives the visit a new key: the view goes along.
  const view = useRef(initialView)
  useEffect(() => {
    if (view.current) visits.set(visit, { view: view.current, layers })
  }, [visit, layers])
  const onViewChange = useCallback(
    (next) => {
      view.current = next
      setBounds(next.bounds)
      visits.set(visit, { view: next, layers })
    },
    [visit, layers],
  )

  const handleMe = useCallback(
    (fix) => {
      setMe(fix)
      onPosition?.(fix)
    },
    [onPosition],
  )

  const openComplaint = useCallback(
    (point) => {
      setSelected(point)
      setListOpen(false)
      if (!map) return
      // The complaint goes below the middle of the map, so its card fits above it, clear of the bar at the bottom.
      const half = map.getContainer().clientHeight / 2
      const down = Math.max(0, Math.min(CARD_ROOM - half, half - 90))
      const camera = { center: [Number(point.lng ?? point.longitude), Number(point.lat ?? point.latitude)], zoom: Math.max(map.getZoom(), 16), offset: [0, down] }
      // From the whole of India down to a street is a long way: a longer flight keeps it readable.
      if (map.getZoom() < 10) map.flyTo({ ...camera, duration: 1800 })
      else map.easeTo({ ...camera, duration: 600 })
    },
    [map],
  )

  const pickSearch = (result) => {
    if (!map) return
    if (result.kind === 'complaint') {
      openComplaint({ id: result.id, lat: result.lat, lng: result.lng })
      return
    }
    flyToResult(map, result)
    if (result.kind !== 'area' && Number.isFinite(Number(result.lat))) setPlace({ lat: Number(result.lat), lng: Number(result.lng), label: result.label })
  }

  const exportPng = () => {
    if (!map) return
    map.once('render', () => {
      try {
        download(`civicai-map-${new Date().toISOString().slice(0, 10)}.png`, map.getCanvas().toDataURL('image/png'))
      } catch {
        // A tile server without CORS headers taints the canvas; nothing to export then.
      }
    })
    map.triggerRepaint()
  }
  const exportCsv = () => {
    const csv = toCsv(visible, [
      { label: 'id', value: 'id' },
      { label: 'status', value: 'status' },
      { label: 'priority', value: 'priority' },
      { label: 'category', value: (row) => data.categories?.[row.category]?.name ?? row.category },
      { label: 'emergency', value: (row) => (row.emergency ? 'yes' : '') },
      { label: 'overdue', value: (row) => (row.overdue ? 'yes' : '') },
      { label: 'reported', value: (row) => (row.created ? new Date(row.created * 1000).toISOString() : '') },
      { label: 'latitude', value: 'lat' },
      { label: 'longitude', value: 'lng' },
    ])
    download(`civicai-complaints-in-view-${new Date().toISOString().slice(0, 10)}.csv`, URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })))
  }

  const dataLayers = [
    { id: 'pins', label: 'Complaint pins', checked: layers.pins, onToggle: toggle('pins') },
    features.heatmap && { id: 'heatmap', label: 'Heatmap', hint: 'Where complaints concentrate', checked: layers.heatmap, onToggle: toggle('heatmap') },
    features.wards && {
      id: 'wards',
      label: 'Wards and zones',
      hint: wardMode === 'sla' ? 'Shaded by share past the deadline' : 'Shaded by open complaints',
      checked: layers.wards,
      onToggle: toggle('wards'),
      legend: (
        <span className="inline-flex gap-1">
          {['load', 'sla'].map((mode) => (
            <button key={mode} type="button" aria-pressed={wardMode === mode} onClick={() => setWardMode(mode)} className={cn('rounded-full border px-2 py-0.5', wardMode === mode ? 'border-primary bg-primary-soft text-primary-ink' : 'border-line')}>
              {mode === 'load' ? 'Open complaints' : 'SLA breaches'}
            </button>
          ))}
        </span>
      ),
    },
    features.riskZones && { id: 'riskZones', label: 'Risk zones', hint: 'Schools, hospitals and other sensitive places, with a 150 m buffer', checked: layers.riskZones, onToggle: toggle('riskZones') },
    features.officers && { id: 'officers', label: 'Officers on duty', hint: 'Only officers who share their location', checked: layers.officers, onToggle: toggle('officers') },
    features.duplicates && { id: 'duplicates', label: 'Likely duplicates', hint: 'Open complaints of one kind within 300 m', checked: layers.duplicates, onToggle: toggle('duplicates') },
  ].filter(Boolean)

  const filterCount = activeFilterCount(filters)
  const status = data.status === 'error' ? 'The complaints could not be loaded. Move the map or try again.' : data.truncated ? 'Showing the first 20,000 complaints here. Zoom in or filter to see all of them.' : null

  return (
    <div className={cn('relative grid min-h-0 gap-3', sidePanel && 'lg:grid-cols-[minmax(0,1fr)_22rem]', className)}>
      <BaseMap
        height={height}
        className="h-full min-h-[24rem]"
        screen={screen}
        defaultBase={role === 'admin' ? 'minimal' : 'roadmap'}
        controls={['zoom', 'compass', 'threeD', 'fullscreen', 'layers', 'scale']}
        label="City map"
        cityScene
        initialView={initialView ?? undefined}
        bounds={INDIA_BOUNDS}
        boundsOptions={INDIA_FIT}
        onViewChange={onViewChange}
        onLongPress={(at) => {
          setPlace(at)
          setDirections(null)
        }}
        dataLayers={dataLayers}
      >
        <MapBridge onMap={setMap} />
        <DataLayers
          layers={layers}
          points={points}
          wards={wards.data}
          wardMode={wardMode}
          zones={zones.data}
          officers={officers.data}
          groups={groups}
          onSelectGroup={(group) => openComplaint(group.points[0])}
        />
        {layers.pins ? <Complaints points={points} categories={data.categories} onSelect={openComplaint} selectedId={selected?.id ?? null} pickable={tool !== 'measure'} /> : null}

        <MapControl position="topleft">
          <div className="flex flex-col items-start gap-2">
            <SearchBox onPick={pickSearch} />
            <div className="flex flex-wrap gap-1.5">
              <MapButtonGroup label="Map tools" className="flex-row">
                <MapButton label={listOpen ? 'Hide the list of complaints in view' : 'List complaints in view'} icon={List} pressed={listOpen} onClick={() => setListOpen((open) => !open)}>
                  <span className="sr-only">List</span>
                </MapButton>
                <MapButton label={filterCount ? `Filters (${filterCount} on)` : 'Filters'} icon={SlidersHorizontal} pressed={tool === 'filters'} onClick={() => setTool((current) => (current === 'filters' ? null : 'filters'))} className={filterCount ? 'text-primary-ink' : undefined} />
                <MapButton label="Measure distance and area" icon={Ruler} pressed={tool === 'measure'} onClick={() => setTool((current) => (current === 'measure' ? null : 'measure'))} />
                {features.timeSlider ? <MapButton label="Timeline" icon={CalendarClock} pressed={until !== null || tool === 'time'} onClick={() => setTool((current) => (current === 'time' ? null : 'time'))} /> : null}
                {features.export ? (
                  <>
                    <MapButton label="Download the map as an image (PNG)" icon={ImageIcon} onClick={exportPng} />
                    <MapButton label="Download the complaints in view (CSV)" icon={Download} onClick={exportCsv} />
                  </>
                ) : null}
              </MapButtonGroup>
            </div>
            {tool === 'filters' ? <FiltersPanel filters={filters} onChange={setFilters} categories={data.categories} onClose={() => setTool(null)} /> : null}
            {listOpen ? <ViewportList points={visible} categories={data.categories} onPick={openComplaint} onClose={() => setListOpen(false)} me={me} /> : null}
          </div>
        </MapControl>

        {tool === 'measure' ? <MeasureTool onClose={() => setTool(null)} /> : null}
        {freshHere.length ? (
          <MapControl position="topright">
            <button type="button" onClick={data.acceptFresh} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-white shadow-[var(--shadow-overlay)] pointer-coarse:min-h-11">
              <Sparkles aria-hidden className="size-4" />
              {freshHere.length} new in this area
            </button>
          </MapControl>
        ) : null}
        {status ? (
          <MapControl position="topright">
            <p role="status" className="m-0 max-w-[16rem] rounded-lg border border-line bg-surface/95 px-3 py-2 text-xs text-ink-2 shadow-[var(--shadow-overlay)]">
              {status}
            </p>
          </MapControl>
        ) : null}
        {features.timeSlider && tool === 'time' ? (
          <MapControl position="bottomleft">
            <TimeSlider points={data.points} value={until} onChange={setUntil} />
          </MapControl>
        ) : null}

        <LocateControl onPosition={handleMe} />

        {selected ? (
          <Popup key={selected.id} position={[Number(selected.lat ?? selected.latitude), Number(selected.lng ?? selected.longitude)]} offset={[0, -34]} onClose={() => setSelected(null)}>
            <ComplaintPreview
              point={selected}
              basePath={basePath}
              onDirections={(point) => {
                setSelected(null)
                setDirections({ lat: Number(point.lat ?? point.latitude), lng: Number(point.lng ?? point.longitude), label: `Complaint #${point.id}` })
              }}
            />
          </Popup>
        ) : null}
        {place && !directions ? (
          <PlaceCard
            place={place}
            points={points}
            onClose={() => setPlace(null)}
            onOpenComplaint={openComplaint}
            onDirections={(target) => {
              setDirections(target)
              setPlace(null)
            }}
            onReport={features.report ? (target) => navigate(`/citizen/report?lat=${target.lat.toFixed(6)}&lng=${target.lng.toFixed(6)}`) : undefined}
          />
        ) : null}
        {directions ? <DirectionsPanel from={me} to={directions} onClose={() => setDirections(null)} /> : null}
        {children}
      </BaseMap>
      {sidePanel ? sidePanel({ points, visible, me, map, openComplaint, setDirections, categories: data.categories, status: data.status }) : null}
    </div>
  )
}

export default MapExplorer
