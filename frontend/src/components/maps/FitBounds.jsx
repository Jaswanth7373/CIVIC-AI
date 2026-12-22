/**
 * FitBounds - fit the map to a set of points (inside a map).
 *
 * Props: points `[{latitude, longitude}]` or `[{lat, lng}]`; padding (px, default 40, or `{top, right, bottom,
 * left}` to keep clear of open panels); maxZoom (default 16).
 *
 * The map is only re-fitted when the bounding box actually changes, so a list refreshed every few seconds does not
 * keep yanking the map away from where the user panned. The first fit is instant (the map opens on its points);
 * later ones glide, except with reduced motion. A single point is centred at street level.
 */
import { useEffect, useRef } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { boundsOf, toLatLng } from './engine'
import { useMapContext } from './mapContext'

export function FitBounds({ points, padding = 40, maxZoom = 16 }) {
  const { map } = useMapContext()
  const reduced = usePrefersReducedMotion()
  const fittedRef = useRef('')

  useEffect(() => {
    if (!map) return
    const list = (Array.isArray(points) ? points : []).filter((point) => toLatLng(point))
    const bounds = boundsOf(list)
    if (!bounds) return
    const key = bounds.flat().map((value) => value.toFixed(6)).join(',')
    if (key === fittedRef.current) return
    const animate = Boolean(fittedRef.current) && !reduced
    fittedRef.current = key
    const duration = animate ? 700 : 0
    if (list.length === 1 || (bounds[0][0] === bounds[1][0] && bounds[0][1] === bounds[1][1])) {
      map.easeTo({ center: bounds[0], zoom: Math.min(maxZoom, Math.max(map.getZoom(), 15)), duration })
    } else {
      map.fitBounds(bounds, { padding, maxZoom, duration })
    }
  }, [map, points, padding, maxZoom, reduced])

  return null
}

export default FitBounds
