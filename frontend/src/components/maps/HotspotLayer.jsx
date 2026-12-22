/**
 * HotspotLayer - DBSCAN complaint clusters ("AI hotspots") as severity-coloured zones with a count badge.
 *
 * Props:
 * - clusters: GET /analytics/hotspots/ `clusters` `[{cluster_id, latitude, longitude, count, radius_m,
 *   dominant_category, category_breakdown, avg_severity_score, max_severity, severity_level, avg_priority_score,
 *   open_count, area_name, density_per_km2, ...}]`
 * - categories: CategoryMini list to name the slugs of `category_breakdown`
 * - onSelect(cluster): a zone or its badge was activated
 * - minRadius: smallest radius in metres (default 80); showCounts: count badges (default true)
 *
 * How hotspots are found (ai/geospatial/hotspots.py): DBSCAN with the haversine metric; each zone is centred on
 * the cluster centroid with the distance to its farthest member as radius.
 *
 * Zones are GPU polygons (true ground size at every zoom). Badges are focusable DOM markers (Enter / Space opens
 * the statistics popup, as a click does); at every zoom level badges that would touch are pushed apart so none
 * hides another (the zones stay on the true centroids). The first badges rise onto the map largest first, except
 * with reduced motion.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CategoryBadge } from '@/components/complaints/CategoryBadge'
import { readableInk, safeColor } from '@/components/charts/palette'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { STAGGER } from '@/components/motion/tokens'
import { getLevelMeta } from '@/utils/constants'
import { formatDistance, formatNumber } from '@/utils/format'
import { CircleLayer } from './CircleLayer'
import { isValidLatLng } from './engine'
import { badgeOffsets, hotspotBadgeSize } from './features'
import { useMapContext } from './mapContext'
import { Marker } from './Marker'
import { Popup } from './Popup'
import '@/styles/admin.css'

const ENTER_BASE_MS = 160
const ENTER_STEP_MS = Math.round(STAGGER.step * 1000)

function humanize(slug) {
  const text = String(slug ?? '').replace(/[_-]+/g, ' ').trim()
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : ''
}

export function HotspotDetails({ cluster, categories }) {
  const level = getLevelMeta(cluster.severity_level)
  const maxLevel = getLevelMeta(cluster.max_severity)
  const breakdown = Object.entries(cluster.category_breakdown ?? {})
    .map(([slug, count]) => ({ slug, count: Number(count) || 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4)
  const nameOf = (slug) => (categories ?? []).find((category) => category.slug === slug)?.name ?? humanize(slug)
  const stats = [
    { label: 'Complaints', value: formatNumber(cluster.count) },
    { label: 'Still open', value: formatNumber(cluster.open_count) },
    { label: 'Avg severity', value: cluster.avg_severity_score == null ? '—' : formatNumber(cluster.avg_severity_score, { digits: 1 }) },
    { label: 'Avg priority', value: cluster.avg_priority_score == null ? '—' : formatNumber(cluster.avg_priority_score, { digits: 0 }) },
    { label: 'Radius', value: formatDistance(cluster.radius_m) },
    { label: 'Density', value: cluster.density_per_km2 == null ? '—' : `${formatNumber(cluster.density_per_km2, { digits: 1 })}/km²` },
  ]
  return (
    <div className="space-y-2 font-sans text-ink">
      <p className="m-0! font-display text-sm font-bold leading-snug">{cluster.area_name || `Hotspot ${Number(cluster.cluster_id ?? 0) + 1}`}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {cluster.dominant_category ? <CategoryBadge category={cluster.dominant_category} size="sm" /> : null}
        {level ? (
          <span className="text-xs font-semibold text-ink-2">
            {level.label} severity
            {maxLevel && maxLevel !== level ? `, worst ${maxLevel.label.toLowerCase()}` : ''}
          </span>
        ) : null}
      </div>
      <dl className="m-0! grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {stats.map((stat) => (
          <div key={stat.label} className="flex items-baseline justify-between gap-2">
            <dt className="text-ink-3">{stat.label}</dt>
            <dd className="m-0 font-semibold tabular">{stat.value}</dd>
          </div>
        ))}
      </dl>
      {breakdown.length > 1 ? (
        <ul className="m-0! space-y-0.5 border-t border-line pt-1.5 text-xs text-ink-2">
          {breakdown.map((item) => (
            <li key={item.slug} className="flex justify-between gap-2">
              <span className="truncate">{nameOf(item.slug)}</span>
              <span className="font-semibold tabular">{formatNumber(item.count)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** Re-renders on every zoom end (badge separation depends on the zoom). */
function useZoomTick(map) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick((value) => value + 1)
    map.on('zoomend', bump)
    map.on('rotateend', bump)
    map.on('pitchend', bump)
    return () => {
      map.off('zoomend', bump)
      map.off('rotateend', bump)
      map.off('pitchend', bump)
    }
  }, [map])
  return tick
}

export function HotspotLayer({ clusters = [], categories, onSelect, minRadius = 80, showCounts = true }) {
  const { map } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const tick = useZoomTick(map)
  const [open, setOpen] = useState(null)
  const valid = useMemo(() => (Array.isArray(clusters) ? clusters : []).filter((cluster) => isValidLatLng(cluster?.latitude, cluster?.longitude)), [clusters])
  const offsets = useMemo(
    () => (showCounts ? badgeOffsets((lngLat) => map.project(lngLat), valid) : valid.map(() => [0, 0])),
    // tick: recompute after zooms
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map, valid, showCounts, tick],
  )
  const ranks = useRef(null)
  if (ranks.current === null && valid.length) {
    ranks.current = new Map([...valid].sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0)).map((cluster, rank) => [String(cluster.cluster_id), rank]))
  }

  const select = useCallback(
    (cluster) => {
      setOpen(cluster)
      onSelect?.(cluster)
    },
    [onSelect],
  )

  const circles = useMemo(
    () =>
      valid.map((cluster) => {
        const meta = getLevelMeta(cluster.severity_level) ?? getLevelMeta('medium')
        return { id: String(cluster.cluster_id), center: [Number(cluster.latitude), Number(cluster.longitude)], radius: Math.max(minRadius, Number(cluster.radius_m) || 0), color: meta.color, fillOpacity: 0.16, cluster }
      }),
    [valid, minRadius],
  )

  return (
    <>
      <CircleLayer id="civic-hotspots" circles={circles} onClick={(circle) => select(circle.cluster)} />
      {showCounts
        ? valid.map((cluster, index) => {
            const meta = getLevelMeta(cluster.severity_level) ?? getLevelMeta('medium')
            const fill = safeColor(meta.color, '#e8730c')
            const size = hotspotBadgeSize(cluster.count)
            const [dx, dy] = offsets[index] ?? [0, 0]
            const rank = ranks.current?.get(String(cluster.cluster_id))
            const enter = reduced || rank == null ? null : ENTER_BASE_MS + Math.min(rank, STAGGER.max) * ENTER_STEP_MS
            const title = `${cluster.area_name || 'Hotspot'}: ${cluster.count} complaints, ${meta.label.toLowerCase()} severity`
            return (
              <Marker
                key={cluster.cluster_id ?? index}
                position={[Number(cluster.latitude), Number(cluster.longitude)]}
                anchor="center"
                offset={[dx, dy]}
                className="civic-map-hotspot"
                title={title}
                ariaLabel={title}
                onClick={() => select(cluster)}
                zIndex={2}
              >
                <div
                  data-enter={enter == null ? undefined : ''}
                  className="grid place-items-center rounded-full font-display text-xs font-extrabold"
                  style={{
                    width: size,
                    height: size,
                    background: fill,
                    color: readableInk(fill),
                    boxShadow: '0 0 0 2px #ffffff, 0 4px 10px -3px rgb(15 22 23 / 0.45)',
                    ...(enter == null ? {} : { '--enter-delay': `${enter}ms` }),
                  }}
                >
                  {formatNumber(cluster.count, { compact: Number(cluster.count) >= 1000 })}
                </div>
              </Marker>
            )
          })
        : null}
      {open ? (
        <Popup key={open.cluster_id} position={[Number(open.latitude), Number(open.longitude)]} offset={18} onClose={() => setOpen(null)}>
          <HotspotDetails cluster={open} categories={categories} />
        </Popup>
      ) : null}
    </>
  )
}

export default HotspotLayer
