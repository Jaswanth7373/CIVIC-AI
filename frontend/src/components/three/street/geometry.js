/**
 * Geometry helpers for the procedural street: a Batch merges many primitives into one vertex-coloured geometry
 * (one draw call per material), with an optional baked ambient-occlusion term on the colours, and a few canvas
 * textures (soft gradients for contact shadows, lamp pools, highlight cones and the scan line).
 */
import {
  BufferAttribute,
  CanvasTexture,
  Color,
  Euler,
  LinearFilter,
  Matrix4,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const _m = new Matrix4()
const _q = new Quaternion()
const _e = new Euler()
const _p = new Vector3()
const _s = new Vector3()
const _c = new Color()

/** A transform matrix from position [x,y,z], rotation [x,y,z] (radians, XYZ) and scale (number or [x,y,z]). */
export function transform(position = [0, 0, 0], rotation = [0, 0, 0], scale = 1) {
  _e.set(rotation[0], rotation[1], rotation[2])
  _q.setFromEuler(_e)
  _p.set(position[0], position[1], position[2])
  if (Array.isArray(scale)) _s.set(scale[0], scale[1], scale[2])
  else _s.set(scale, scale, scale)
  return new Matrix4().compose(_p.clone(), _q.clone(), _s.clone())
}

/**
 * Collects primitives (each with a colour and transform) and merges them into one non-indexed geometry with
 * position, normal and color attributes. `ao(y)` (optional, world y in metres -> 0..1) darkens colours near the
 * ground: the baked ambient occlusion of the street.
 */
export class Batch {
  constructor({ ao = null, flat = false } = {}) {
    this.parts = []
    this.ao = ao
    this.flat = flat
  }

  /**
   * @param {import('three').BufferGeometry} geometry consumed (disposed) by the batch
   * @param {string|Color} color sRGB hex or Color
   * @param {Matrix4} [matrix]
   * @param {{ flat?: boolean, ao?: boolean, shade?: number }} [options] flat: faceted normals (foliage, rubble);
   *   ao: false skips the ground darkening (things on roofs); shade: extra multiplier on the colour.
   */
  add(geometry, color, matrix, { flat = this.flat, ao = true, shade = 1 } = {}) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone()
    geometry.dispose()
    if (g.attributes.uv) g.deleteAttribute('uv')
    if (g.attributes.uv1) g.deleteAttribute('uv1')
    if (matrix) g.applyMatrix4(matrix)
    if (flat) g.computeVertexNormals()
    const position = g.attributes.position
    const colors = new Float32Array(position.count * 3)
    _c.set(color)
    for (let i = 0; i < position.count; i += 1) {
      const k = (ao && this.ao ? this.ao(position.getY(i)) : 1) * shade
      colors[i * 3] = _c.r * k
      colors[i * 3 + 1] = _c.g * k
      colors[i * 3 + 2] = _c.b * k
    }
    g.setAttribute('color', new BufferAttribute(colors, 3))
    this.parts.push(g)
    return this
  }

  get size() {
    return this.parts.length
  }

  /** The merged geometry (null when empty); the parts are disposed. */
  build() {
    if (!this.parts.length) return null
    const merged = mergeGeometries(this.parts, false)
    this.parts.forEach((part) => part.dispose())
    this.parts = []
    merged.computeBoundingSphere()
    return merged
  }
}

/** Ambient occlusion near the ground: 0.62 at the foot of a wall, 1 from about 2.4 m up. */
export function groundAO(y, base = 0.22) {
  const t = Math.min(1, Math.max(0, (y - base) / 2.4))
  return 0.62 + 0.38 * t * t * (3 - 2 * t)
}

function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d'), width, height)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  return texture
}

/** Soft round falloff (white, alpha 1 at the centre to 0 at the edge): contact shadows and lamp pools. */
export function radialTexture(size = 128, falloff = [[0, 1], [0.45, 0.55], [1, 0]]) {
  return canvasTexture(size, size, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
    falloff.forEach(([stop, alpha]) => g.addColorStop(stop, `rgba(255,255,255,${alpha})`))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  })
}

/** Vertical fade (bright at the bottom, clear at the top): highlight cones and beams. */
export function verticalTexture() {
  return canvasTexture(4, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, h, 0, 0)
    g.addColorStop(0, 'rgba(255,255,255,0.95)')
    g.addColorStop(0.35, 'rgba(255,255,255,0.35)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  })
}

/** Horizontal line with a soft glow (the survey scan). */
export function scanTexture() {
  return canvasTexture(128, 4, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0)
    g.addColorStop(0, 'rgba(255,255,255,0)')
    g.addColorStop(0.42, 'rgba(255,255,255,0.18)')
    g.addColorStop(0.5, 'rgba(255,255,255,1)')
    g.addColorStop(0.58, 'rgba(255,255,255,0.18)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  })
}

/** Shadow along a wall: dark at one edge, clear at the other (baked AO on the footpath in front of buildings). */
export function edgeTexture() {
  return canvasTexture(4, 64, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, 'rgba(255,255,255,0.85)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.22)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  })
}
