/**
 * Marker - a DOM marker with React content (render inside a map). Use it for the few things that need real
 * elements (keyboard focus, buttons, animation): hotspot badges, the picked location, officers, the blue dot.
 * Thousands of complaint pins are NOT markers - ClusterLayer draws those on the GPU.
 *
 * Props: position `[lat, lng]`, anchor ('bottom' for pins, 'center' for dots), offset `[x, y]` px, draggable,
 * onDragEnd({lat, lng}), onClick(event), title / ariaLabel (makes it a focusable button activated with Enter or
 * Space), className, zIndex, children.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isValidLatLng, maplibregl } from './engine'
import { useMapContext } from './mapContext'

export function Marker({ position, anchor = 'bottom', offset, draggable = false, onDragEnd, onClick, title, ariaLabel, className, zIndex, children }) {
  const { map } = useMapContext()
  const [element] = useState(() => document.createElement('div'))
  const markerRef = useRef(null)
  const handlers = useRef({})
  useEffect(() => {
    handlers.current = { onDragEnd, onClick }
  })
  const lat = Number(position?.[0])
  const lng = Number(position?.[1])
  const valid = isValidLatLng(lat, lng)
  const interactive = Boolean(onClick)

  useEffect(() => {
    if (!map) return undefined
    const marker = new maplibregl.Marker({ element, anchor, offset, draggable })
    marker.on('dragend', () => {
      const at = marker.getLngLat()
      handlers.current.onDragEnd?.({ lat: at.lat, lng: at.lng })
    })
    markerRef.current = marker
    return () => {
      marker.remove()
      markerRef.current = null
    }
    // Re-created only when its anchor kind changes; position, offset and draggable are updated below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, element, anchor])

  const offsetX = Array.isArray(offset) ? offset[0] : 0
  const offsetY = Array.isArray(offset) ? offset[1] : 0
  useEffect(() => {
    markerRef.current?.setOffset([offsetX, offsetY])
  }, [offsetX, offsetY, anchor])

  useEffect(() => {
    const marker = markerRef.current
    if (!marker) return
    if (valid) {
      marker.setLngLat([lng, lat])
      if (!marker._map) marker.addTo(map)
    } else marker.remove()
  }, [map, lat, lng, valid])

  useEffect(() => {
    markerRef.current?.setDraggable(draggable)
  }, [draggable])

  useEffect(() => {
    // classList, not className: MapLibre's own classes (maplibregl-marker, which positions it) must stay.
    const own = ['civic-map-marker', ...String(className ?? '').split(/\s+/).filter(Boolean)]
    element.classList.add(...own)
    if (zIndex != null) element.style.zIndex = String(zIndex)
    if (title) element.title = title
    else element.removeAttribute('title')
    if (interactive) {
      element.setAttribute('role', 'button')
      element.setAttribute('tabindex', '0')
      element.setAttribute('aria-label', ariaLabel ?? title ?? 'Map marker')
    } else {
      element.removeAttribute('role')
      element.removeAttribute('tabindex')
      if (ariaLabel) element.setAttribute('aria-label', ariaLabel)
      else element.removeAttribute('aria-label')
    }
    return () => element.classList.remove(...own.slice(1))
  }, [element, className, zIndex, title, ariaLabel, interactive])

  useEffect(() => {
    if (!interactive) return undefined
    const click = (event) => {
      event.stopPropagation()
      handlers.current.onClick?.(event)
    }
    const key = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        event.stopPropagation()
        handlers.current.onClick?.(event)
      }
    }
    element.addEventListener('click', click)
    element.addEventListener('keydown', key)
    return () => {
      element.removeEventListener('click', click)
      element.removeEventListener('keydown', key)
    }
  }, [element, interactive])

  return createPortal(children, element)
}

export default Marker
