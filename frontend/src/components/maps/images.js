/**
 * Marker images for the GPU-drawn complaint layers, made on demand with a canvas.
 *
 * Symbol layers name an image (`icon-image`) instead of embedding it; when the map meets a name it does not have
 * it asks its missing-image resolver, `handleMissingImage`, which draws that image once and adds it. Names carry the look:
 *   pin|<#rrggbb>|<critical 0/1>|<selected 0/1>|<closed 0/1>   category-coloured map pin
 *   cluster|<label>|<level index -1..3>                       count badge ringed in the highest priority
 * so thousands of pins share a handful of images and the images survive a change of map version (the map asks
 * again). Shapes follow the previous Leaflet icons (mapIcons history): white outline, inner dot in the ink that
 * reads on the fill, a red badge for critical priority, a road-marking yellow outline when selected, and closed /
 * resolved complaints drawn paler with a check mark, so state never depends on colour alone.
 */
import { readableInk, safeColor } from '@/components/charts/palette'
import { LEVEL_META, LEVEL_ORDER } from '@/utils/constants'

const PIN_PATH =
  'M14 1.2C7.1 1.2 1.6 6.6 1.6 13.3c0 8.3 10.4 19.2 11.5 20.3a1.3 1.3 0 0 0 1.8 0c1.1-1.1 11.5-12 11.5-20.3C26.4 6.6 20.9 1.2 14 1.2Z'
const RATIO = 2
const NEUTRAL = '#8c9a96'

export function pinImageName({ color, critical = false, selected = false, closed = false }) {
  return `pin|${safeColor(color, '#6a7a77')}|${critical ? 1 : 0}|${selected ? 1 : 0}|${closed ? 1 : 0}`
}

/** MapLibre expression for a feature's pin image (properties: color, critical, closed; `selectedId` from state). */
export function pinImageExpression(selectedId = null) {
  return [
    'concat',
    'pin|',
    ['get', 'color'],
    '|',
    ['case', ['get', 'critical'], '1', '0'],
    '|',
    ['case', ['==', ['get', 'id'], selectedId ?? -1], '1', '0'],
    '|',
    ['case', ['get', 'closed'], '1', '0'],
  ]
}

/** Cluster badge label: "8", "240", "1.2k". */
export function clusterLabel(count) {
  const n = Number(count) || 0
  if (n < 1000) return String(n)
  return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '')}k`
}

function canvas(width, height) {
  const element = document.createElement('canvas')
  element.width = Math.round(width * RATIO)
  element.height = Math.round(height * RATIO)
  const context = element.getContext('2d')
  context.scale(RATIO, RATIO)
  return { element, context }
}

function toImage({ element, context }) {
  return { width: element.width, height: element.height, data: context.getImageData(0, 0, element.width, element.height).data }
}

function drawPin({ color, critical, selected, closed }) {
  const scale = selected ? 1.2 : 1
  const width = 30 * scale
  const height = 38 * scale
  const surface = canvas(width, height)
  const { context } = surface
  context.save()
  context.translate(1 * scale, 1 * scale)
  context.scale(scale, scale)
  context.globalAlpha = closed ? 0.62 : 1
  const path = new Path2D(PIN_PATH)
  context.shadowColor = 'rgba(15, 22, 23, 0.35)'
  context.shadowBlur = 3
  context.shadowOffsetY = 1
  context.fillStyle = color
  context.fill(path)
  context.shadowColor = 'transparent'
  context.lineWidth = selected ? 2.6 : 2
  context.strokeStyle = selected ? '#f5b700' : '#ffffff'
  context.stroke(path)
  const ink = readableInk(color)
  if (closed) {
    context.strokeStyle = ink
    context.lineWidth = 2.2
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.beginPath()
    context.moveTo(9.6, 13.4)
    context.lineTo(12.8, 16.4)
    context.lineTo(18.6, 10.2)
    context.stroke()
  } else {
    context.fillStyle = ink
    context.beginPath()
    context.arc(14, 13.2, 4.4, 0, Math.PI * 2)
    context.fill()
  }
  if (critical) {
    context.globalAlpha = 1
    context.fillStyle = '#d3341f'
    context.strokeStyle = '#ffffff'
    context.lineWidth = 1.6
    context.beginPath()
    context.arc(23, 5.5, 4.6, 0, Math.PI * 2)
    context.fill()
    context.stroke()
  }
  context.restore()
  return toImage(surface)
}

function drawCluster(label, levelIndex) {
  const level = LEVEL_ORDER[levelIndex]
  const ring = level ? LEVEL_META[level].color : NEUTRAL
  const size = label.length <= 1 ? 34 : label.length === 2 ? 40 : label.length === 3 ? 46 : 52
  const full = size + 12
  const surface = canvas(full, full)
  const { context } = surface
  const centre = full / 2
  const radius = size / 2
  context.shadowColor = 'rgba(15, 22, 23, 0.4)'
  context.shadowBlur = 6
  context.shadowOffsetY = 2
  context.fillStyle = 'rgba(255,255,255,0.92)'
  context.beginPath()
  context.arc(centre, centre, radius + 5, 0, Math.PI * 2)
  context.fill()
  context.shadowColor = 'transparent'
  context.fillStyle = ring
  context.beginPath()
  context.arc(centre, centre, radius + 3, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#1b2527'
  context.beginPath()
  context.arc(centre, centre, radius, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#ffffff'
  context.font = `800 13px "Bricolage Grotesque Variable", "Noto Sans Variable", system-ui, sans-serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(label, centre, centre + 0.5)
  return toImage(surface)
}

/** Draws the image `id` if it is one of ours; returns it (or null for names we do not know). */
export function drawImage(id) {
  const parts = String(id).split('|')
  if (parts[0] === 'pin' && parts.length === 5) {
    return drawPin({ color: safeColor(parts[1], '#6a7a77'), critical: parts[2] === '1', selected: parts[3] === '1', closed: parts[4] === '1' })
  }
  if (parts[0] === 'cluster' && parts.length === 3) return drawCluster(parts[1], Number(parts[2]))
  return null
}

/** Missing-image resolver of the map: adds our images at 2x resolution (other names stay missing). */
export function handleMissingImage(map, id) {
  if (map.hasImage(id)) return
  const image = drawImage(id)
  if (image) map.addImage(id, image, { pixelRatio: RATIO })
}
