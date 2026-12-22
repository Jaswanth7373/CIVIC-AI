/**
 * The explorer's data layers, each a component to render inside a map:
 *
 * - HeatmapLayer({points}): complaint density (GPU heatmap, weighted by priority); fades into the pins from zoom 15.
 * - WardLayer({wards, points, mode, onSelect}): ward / zone outlines filled by load (open complaints) or by SLA
 *   breach share (mode 'sla'), labels with the count; clicking selects.
 * - RiskZoneLayer({zones, buffer}): sensitive places (schools, hospitals ...) as circles of their radius, plus a
 *   dashed buffer ring (`buffer` metres beyond the radius - the distance the risk engine also checks).
 * - OfficerLayer({officers}): officers sharing their position (admins only), as initials markers with their open jobs.
 * - DuplicateLayer({groups, onSelect}): bubbles around open complaints of one category within 300 m of each other.
 */
import { useMemo } from 'react'
import { LEVEL_META, LEVEL_ORDER } from '@/utils/constants'
import { timeAgo } from '@/utils/format'
import { CircleLayer } from '../CircleLayer'
import { toLngLat } from '../engine'
import { Marker } from '../Marker'
import { EMPTY_COLLECTION, UNDER_PINS, useGeoJsonLayers, useLayerEvents } from '../useMapLayer'
import { wardStats } from './analysis'

export function HeatmapLayer({ points, id = 'civic-heat' }) {
  const data = useMemo(() => {
    const features = []
    for (const point of points ?? []) {
      const coordinates = toLngLat(point)
      if (!coordinates) continue
      const level = LEVEL_ORDER.indexOf(point.priority ?? point.priority_level)
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { weight: 1 + Math.max(0, level) } })
    }
    return { type: 'FeatureCollection', features }
  }, [points])
  const layers = useMemo(
    () => [
      {
        id: `${id}-layer`,
        type: 'heatmap',
        source: id,
        beforeId: UNDER_PINS,
        maxzoom: 17,
        metadata: { 'civic:interactive': false },
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'weight'], 1, 0.4, 4, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 15, 2],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 8, 10, 13, 22, 16, 34],
          'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.85, 17, 0],
          'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(255,237,160,0)', 0.2, '#fed976', 0.4, '#feb24c', 0.6, '#fd8d3c', 0.8, '#f03b20', 1, '#bd0026'],
        },
      },
    ],
    [id],
  )
  useGeoJsonLayers({ id, data, layers })
  return null
}

const LOAD_STEPS = ['#e8f3ee', '#b9dccb', '#7fbf9f', '#3f9a72', '#0b6e4f']
const SLA_STEPS = ['#eef2f1', '#fde2c4', '#f9b27a', '#ec7a3c', '#d3341f']

export function WardLayer({ wards, points, mode = 'load', onSelect, id = 'civic-wards' }) {
  const stats = useMemo(() => wardStats(points, wards), [points, wards])
  const maxOpen = Math.max(1, ...[...stats.values()].map((entry) => entry.open))
  const data = useMemo(() => {
    const features = (wards ?? [])
      .filter((ward) => ward.geometry)
      .map((ward) => {
        const entry = stats.get(ward.id) ?? { open: 0, overdue: 0, slaShare: 0 }
        const value = mode === 'sla' ? entry.slaShare : entry.open / maxOpen
        const step = Math.min(4, Math.floor(value * 4.999))
        return {
          type: 'Feature',
          id: ward.id,
          geometry: ward.geometry,
          properties: {
            id: ward.id,
            name: ward.name,
            fill: (mode === 'sla' ? SLA_STEPS : LOAD_STEPS)[step],
            label: mode === 'sla' ? `${ward.name}\n${Math.round(entry.slaShare * 100)}% overdue` : `${ward.name}\n${entry.open} open`,
          },
        }
      })
    return features.length ? { type: 'FeatureCollection', features } : EMPTY_COLLECTION
  }, [wards, stats, mode, maxOpen])
  const layers = useMemo(
    () => [
      { id: `${id}-fill`, type: 'fill', source: id, beforeId: UNDER_PINS, metadata: { 'civic:interactive': Boolean(onSelect) }, paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': 0.45 } },
      { id: `${id}-line`, type: 'line', source: id, beforeId: UNDER_PINS, metadata: { 'civic:interactive': false }, paint: { 'line-color': '#2b3436', 'line-width': 1.5, 'line-opacity': 0.7 } },
      {
        id: `${id}-label`,
        type: 'symbol',
        source: id,
        beforeId: UNDER_PINS,
        metadata: { 'civic:interactive': false },
        layout: { 'text-field': ['get', 'label'], 'text-size': 12, 'text-font': ['Noto Sans Bold'], 'text-max-width': 10 },
        paint: { 'text-color': '#1b2324', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      },
    ],
    [id, onSelect],
  )
  useGeoJsonLayers({ id, data, layers })
  useLayerEvents(onSelect ? `${id}-fill` : '', {
    click: (event) => {
      const wardId = event.features?.[0]?.properties?.id
      const ward = (wards ?? []).find((item) => item.id === wardId)
      if (ward) onSelect({ ...ward, stats: stats.get(ward.id) })
    },
  })
  return null
}

export function RiskZoneLayer({ zones, buffer = 150, tooltip }) {
  const circles = useMemo(() => {
    const list = []
    ;(zones ?? [])
      .filter((zone) => zone.is_active !== false)
      .forEach((zone) => {
        const center = [Number(zone.latitude), Number(zone.longitude)]
        const radius = Number(zone.radius_m) || 100
        const color = '#7a3fb8'
        list.push({ id: `zone-${zone.id}`, center, radius, color, fillOpacity: 0.16, weight: 2, zone })
        if (buffer > 0) list.push({ id: `buffer-${zone.id}`, center, radius: radius + buffer, color, fillOpacity: 0, weight: 1.5, dashed: true, zone })
      })
    return list
  }, [zones, buffer])
  return (
    <CircleLayer
      id="risk-zones"
      beforeId={UNDER_PINS}
      circles={circles}
      tooltip={
        tooltip ??
        (({ zone }) => (
          <span className="text-xs">
            <strong>{zone.name}</strong>
            <br />
            {String(zone.zone_type ?? '').replace(/_/g, ' ')}, risk {zone.risk_level}/5
          </span>
        ))
      }
    />
  )
}

function initials(name) {
  return String(name ?? '?')
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
}

export function OfficerLayer({ officers, onSelect }) {
  return (officers ?? []).map((officer) => (
    <Marker
      key={officer.officer_id}
      position={[officer.latitude, officer.longitude]}
      anchor="center"
      zIndex={3}
      title={`${officer.name}${officer.department ? `, ${officer.department.name}` : ''}: ${officer.active_jobs} open jobs, seen ${timeAgo(officer.updated_at)}`}
      onClick={onSelect ? () => onSelect(officer) : undefined}
    >
      <span className="relative grid size-8 place-items-center rounded-full border-2 border-white bg-[#2b3a8c] text-[11px] font-bold text-white shadow-md">
        {initials(officer.name)}
        {officer.active_jobs ? (
          <span className="absolute -right-1.5 -top-1.5 grid min-w-4 place-items-center rounded-full bg-hazard-500 px-1 text-[10px] leading-4 text-white ring-2 ring-white">{officer.active_jobs}</span>
        ) : null}
      </span>
    </Marker>
  ))
}

export function DuplicateLayer({ groups, onSelect }) {
  const circles = useMemo(
    () => (groups ?? []).map((group) => ({ id: group.id, center: [group.lat, group.lng], radius: group.radius, color: LEVEL_META.high?.color ?? '#e8730c', fillOpacity: 0.08, weight: 2, dashed: true, group })),
    [groups],
  )
  return (
    <CircleLayer
      id="duplicates"
      beforeId={UNDER_PINS}
      circles={circles}
      onClick={onSelect ? (circle) => onSelect(circle.group) : undefined}
      tooltip={({ group }) => (
        <span className="text-xs">
          <strong>{group.points.length} similar open complaints</strong>
          <br />
          within {Math.round(group.radius)} m: likely duplicates
        </span>
      )}
    />
  )
}
