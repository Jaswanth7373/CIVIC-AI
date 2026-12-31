/**
 * City3D - the complaints of the map explorer in 3D (render inside a map while its 3D switch is on).
 *
 * Loads three.js and CityScene.js on first use, so the flat map and every other page never download them. Until the
 * scene is ready, and whenever it cannot run (no WebGL 2, a driver error), `fallback` - the normal pins - shows
 * instead: turning 3D on can never lose the complaints. Keyboard and screen-reader users have the explorer's List,
 * as with the flat pins.
 *
 * Props: points, categories (`{id: {slug, name, color}}`), selectedId, onSelect(point), pickable (false while a tool
 * such as measuring owns the clicks), fallback (node).
 * Pointer: hovering names a tower or complaint; a click on a tower flies into its area, on a complaint opens it.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { useConfig } from '@/hooks/useConfig'
import { LEVEL_META, LEVEL_ORDER } from '@/utils/constants'
import { useMapContext } from '../mapContext'
import { COUNTRY_ZOOM, levelOf } from './cells'
import { SceneBar } from './SceneBar'
import { daylight, defaultSunTime, sunPosition } from './sun'
import { Tour } from './Tour'

const levelLabel = (level) => LEVEL_META[level]?.label

function Tip({ hit, categories, host }) {
  const { cell, item, x, y } = hit
  const lines = []
  if (cell) {
    lines.push(cell.open ? `${cell.open} open ${cell.open === 1 ? 'complaint' : 'complaints'}` : `All ${cell.count} resolved`)
    if (cell.open) lines.push([`Highest priority: ${levelLabel(LEVEL_ORDER[cell.level]) ?? 'not set'}`, cell.overdue ? `${cell.overdue} past deadline` : null].filter(Boolean).join(' · '))
  } else {
    const { point } = item
    const category = typeof point.category === 'object' ? point.category : categories?.[point.category]
    lines.push(category?.name ?? 'Complaint')
    lines.push(item.open ? [item.emergency ? 'Emergency' : null, levelLabel(levelOf(point)), point.overdue ? 'past deadline' : null].filter(Boolean).join(' · ') : 'Resolved')
  }
  const left = Math.min(Math.max(x, 110), host.clientWidth - 110)
  return createPortal(
    <div aria-hidden className="pointer-events-none absolute z-20 w-max max-w-[13rem] -translate-x-1/2 -translate-y-full rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-xs text-ink-2 shadow-[var(--shadow-overlay)]" style={{ left, top: Math.max(y - 18, 48) }}>
      <strong className="block text-ink">{lines[0]}</strong>
      {lines[1]}
    </div>,
    host,
  )
}

export function City3D({ points, categories, selectedId = null, onSelect, pickable = true, fallback = null }) {
  const { map, version, base } = useMapContext()
  const { mapCenter } = useConfig()
  const reduced = usePrefersReducedMotion()
  const [scene, setScene] = useState(null)
  const [failed, setFailed] = useState(false)
  const [hit, setHit] = useState(null)
  const [touring, setTouring] = useState(false)
  const [day] = useState(() => daylight(Date.now(), Number(mapCenter[0]), Number(mapCenter[1])))
  const [time, setTime] = useState(() => defaultSunTime(Date.now(), day))
  const dark = base === 'dark'

  useEffect(() => {
    let active = true
    let created = null
    import('./CityScene')
      .then(({ CityScene }) => {
        if (!active) return
        created = new CityScene(map, {
          reduced,
          onError: (error) => {
            console.warn('CivicAI maps: the 3D view stopped, showing pins instead.', error)
            setFailed(true)
          },
        })
        setScene(created)
      })
      .catch((error) => {
        console.warn('CivicAI maps: the 3D view could not start, showing pins instead.', error)
        if (active) setFailed(true)
      })
    return () => {
      active = false
      created?.dispose()
      setScene(null)
    }
  }, [map, reduced])

  // The order matters: light first (attach applies it), then the layers, then the data.
  const sun = useMemo(() => sunPosition(time, Number(mapCenter[0]), Number(mapCenter[1])), [time, mapCenter])
  useEffect(() => scene?.setSun(sun, dark), [scene, sun, dark])
  useEffect(() => {
    if (scene && version) scene.attach()
  }, [scene, version])
  useEffect(() => scene?.setPoints(points, categories), [scene, points, categories])
  useEffect(() => scene?.setSelected(selectedId), [scene, selectedId])

  const latest = useRef({})
  useEffect(() => {
    latest.current = { onSelect, pickable }
  })
  useEffect(() => {
    if (!scene || failed) return undefined
    const canvas = map.getCanvas()
    const clear = () => {
      canvas.style.cursor = ''
      setHit(null)
    }
    const move = (event) => {
      const found = latest.current.pickable && !map.isMoving() ? scene.pick(event.point) : null
      canvas.style.cursor = found ? 'pointer' : ''
      setHit(found ? { ...found, x: event.point.x, y: event.point.y } : null)
    }
    const click = (event) => {
      const found = latest.current.pickable ? scene.pick(event.point) : null
      if (!found) return
      setHit(null)
      // After the map's own click handling, which closes the popup that is open.
      window.setTimeout(() => {
        if (found.item) latest.current.onSelect?.(found.item.point)
        else map.easeTo({ center: [found.cell.lng, found.cell.lat], zoom: map.getZoom() < COUNTRY_ZOOM ? 11 : Math.min(16.2, map.getZoom() + 2), pitch: Math.max(map.getPitch(), 55), duration: reduced ? 0 : 1100 })
      }, 0)
    }
    map.on('mousemove', move)
    map.on('mouseout', clear)
    map.on('movestart', clear)
    map.on('click', click)
    return () => {
      map.off('mousemove', move)
      map.off('mouseout', clear)
      map.off('movestart', clear)
      map.off('click', click)
      canvas.style.cursor = ''
    }
  }, [map, scene, failed, reduced])

  if (failed || !scene) return fallback
  const host = map.getContainer().parentElement
  // On a phone an open complaint needs the space of the bar.
  return (
    <>
      {touring ? (
        <Tour points={points} categories={categories} onOpen={onSelect} onClose={() => setTouring(false)} />
      ) : selectedId != null && host.clientWidth < 520 ? null : (
        <SceneBar points={points} day={day} time={time} onTime={setTime} onTour={() => setTouring(true)} />
      )}
      {hit ? <Tip hit={hit} categories={categories} host={host} /> : null}
    </>
  )
}

export default City3D
