/**
 * The small 3D models of the city view: one per complaint category, built in code (no downloaded models or textures,
 * so nothing to credit). They are the category objects of the earlier street scene, reduced to one vertex-coloured
 * geometry each so that every complaint of a category is drawn in a single instanced draw call.
 *
 * Every model stands on z = 0, is centred on the origin and is about 1.7 units wide; the scene scales it.
 */
import {
  BoxGeometry,
  BufferAttribute,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Euler,
  IcosahedronGeometry,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  TorusGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const HALF = Math.PI / 2
const LEAF = ['#4f8a3c', '#3f7a35', '#6a9c45']
const ASPHALT = '#4a4e52'
const PAVING = '#c3bbac'

/** Same numbers on every visit (mulberry32), so a model never changes between loads. */
function seeded(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Collects coloured primitives (built y-up) and merges them into one z-up geometry. */
class Parts {
  list = []

  add(geometry, color, at = [0, 0, 0], turn = [0, 0, 0], { flat = false, scale = [1, 1, 1] } = {}) {
    const part = geometry.index ? geometry.toNonIndexed() : geometry
    if (part !== geometry) geometry.dispose()
    part.deleteAttribute('uv')
    part.applyMatrix4(new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...turn)), new Vector3(...scale)))
    if (flat) part.computeVertexNormals()
    const tone = new Color(color)
    const colors = new Float32Array(part.attributes.position.count * 3)
    for (let i = 0; i < colors.length; i += 3) tone.toArray(colors, i)
    part.setAttribute('color', new BufferAttribute(colors, 3))
    this.list.push(part)
    return this
  }

  build() {
    const merged = mergeGeometries(this.list, false)
    this.list.forEach((part) => part.dispose())
    merged.rotateX(HALF)
    merged.scale(0.8, 0.8, 0.8)
    return merged
  }
}

const ground = (parts, color) => parts.add(new CylinderGeometry(0.9, 0.9, 0.06, 28), color, [0, 0.03, 0])
const TOP = 0.065

const BUILDERS = {
  pothole(parts, rand) {
    ground(parts, ASPHALT)
    parts.add(new PlaneGeometry(1.0, 0.09), '#e4e0d4', [0, TOP + 0.004, 0.72], [-HALF, 0, 0])
    parts.add(new CircleGeometry(0.62, 11), '#1d1b19', [0, TOP + 0.006, -0.05], [-HALF, 0, 0.3])
    parts.add(new CircleGeometry(0.4, 9), '#6f8fa3', [0.04, TOP + 0.014, -0.05], [-HALF, 0, 0])
    for (let i = 0; i < 11; i += 1) {
      const a = (i / 11) * Math.PI * 2 + rand() * 0.4
      parts.add(new IcosahedronGeometry(0.08 + rand() * 0.07, 0), '#74787b', [Math.cos(a) * 0.68, 0.1, Math.sin(a) * 0.62 - 0.05], [rand(), rand(), 0], { flat: true })
    }
  },
  garbage(parts, rand) {
    ground(parts, PAVING)
    parts.add(new BoxGeometry(0.62, 0.95, 0.56), '#1f7e5c', [-0.42, 0.53, -0.38])
    parts.add(new BoxGeometry(0.7, 0.09, 0.64), '#155a42', [-0.42, 1.08, -0.42], [-0.45, 0, 0])
    const bags = ['#2c2f33', '#3d4247', '#e8e2d2', '#c96f3b', '#4a6fa5', '#2c2f33']
    for (let i = 0; i < 13; i += 1) {
      const a = rand() * Math.PI * 2
      const r = Math.sqrt(rand()) * 0.55
      const size = 0.15 + rand() * 0.13
      parts.add(new IcosahedronGeometry(size, 1), bags[i % bags.length], [0.28 + Math.cos(a) * r, 0.1 + size * 0.7 + (0.5 - r) * 0.42, 0.22 + Math.sin(a) * r], [rand(), rand(), rand()], { flat: true, scale: [1, 0.85, 1] })
    }
  },
  drainage(parts) {
    ground(parts, PAVING)
    parts.add(new BoxGeometry(1.66, 0.02, 0.7), '#16130f', [0, TOP + 0.006, 0])
    parts.add(new BoxGeometry(1.7, 0.03, 0.46), '#4f7d8c', [0, TOP + 0.02, 0])
    parts.add(new BoxGeometry(0.75, 0.12, 0.82), '#a29c90', [-0.58, 0.14, 0])
    parts.add(new BoxGeometry(0.75, 0.12, 0.82), '#b5afa3', [0.45, 0.4, 0.42], [0.75, 0.15, 0.1])
  },
  streetlight(parts) {
    ground(parts, PAVING)
    parts.add(new CylinderGeometry(0.16, 0.2, 0.22, 10), '#5d6165', [0, 0.16, 0])
    parts.add(new CylinderGeometry(0.07, 0.1, 2.7, 10), '#83888c', [0, 1.5, 0.12], [0.09, 0, 0])
    parts.add(new BoxGeometry(0.09, 0.09, 0.85), '#83888c', [0, 2.84, 0.62])
    parts.add(new BoxGeometry(0.34, 0.14, 0.52), '#33373a', [0, 2.82, 1.02], [0.5, 0, 0])
    parts.add(new BoxGeometry(0.26, 0.05, 0.42), '#ffd071', [0, 2.73, 0.98], [0.5, 0, 0])
  },
  water_leak(parts, rand) {
    ground(parts, PAVING)
    parts.add(new CircleGeometry(0.85, 22), '#5aa7d6', [0.08, TOP + 0.006, 0.12], [-HALF, 0, 0])
    parts.add(new CylinderGeometry(0.19, 0.19, 1.7, 16), '#3b6f9e', [0, 0.32, -0.25], [0, 0, HALF])
    parts.add(new CylinderGeometry(0.26, 0.26, 0.22, 16), '#274f73', [0.22, 0.32, -0.25], [0, 0, HALF])
    for (let i = 0; i < 30; i += 1) {
      const t = i / 30
      const spread = (rand() - 0.5) * (0.2 + t)
      parts.add(new IcosahedronGeometry(0.055 + rand() * 0.05, 0), i % 3 ? '#a9dcf5' : '#ffffff', [0.18 + spread, 0.5 + Math.sin(t * Math.PI * 0.75) * 1.25, -0.2 + t * 0.75 + (rand() - 0.5) * 0.2], [0, 0, 0], { flat: true })
    }
  },
  open_manhole(parts) {
    ground(parts, ASPHALT)
    parts.add(new CylinderGeometry(0.55, 0.55, 0.02, 28), '#050505', [-0.2, TOP + 0.012, -0.1])
    parts.add(new TorusGeometry(0.58, 0.075, 8, 28), '#9aa0a4', [-0.2, TOP + 0.03, -0.1], [HALF, 0, 0])
    parts.add(new CylinderGeometry(0.5, 0.5, 0.1, 28), '#7b8286', [0.5, 0.36, 0.42], [0.85, 0, -0.45])
    parts.add(new CylinderGeometry(0.34, 0.34, 0.12, 28), '#5b6165', [0.5, 0.37, 0.42], [0.85, 0, -0.45])
  },
  road_crack(parts, rand) {
    ground(parts, ASPHALT)
    const branch = (x0, z0, angle, steps, width) => {
      let x = x0
      let z = z0
      let a = angle
      for (let i = 0; i < steps; i += 1) {
        a += (rand() - 0.5) * 1.1
        const length = 0.2 + rand() * 0.12
        const nx = x + Math.cos(a) * length
        const nz = z + Math.sin(a) * length
        if (Math.hypot(nx, nz) > 0.84) return
        parts.add(new BoxGeometry(length + 0.05, 0.05, width), '#0f0f10', [(x + nx) / 2, TOP + 0.005, (z + nz) / 2], [0, -a, 0])
        if (i === 2) branch(nx, nz, a + 1.1, 3, width * 0.7)
        x = nx
        z = nz
      }
    }
    branch(-0.74, -0.2, 0.15, 7, 0.12)
    branch(0.1, 0.05, -1.3, 4, 0.08)
    parts.add(new BoxGeometry(0.42, 0.14, 0.34), '#5e6367', [0.35, 0.12, 0.45], [0.18, 0.4, 0.12])
  },
  fallen_tree(parts, rand) {
    ground(parts, ASPHALT)
    parts.add(new CylinderGeometry(0.13, 0.22, 1.7, 9), '#6b5039', [-0.12, 0.3, 0], [0, 0.35, HALF - 0.08])
    parts.add(new CylinderGeometry(0.3, 0.2, 0.18, 9), '#4d3827', [-0.92, 0.3, -0.33], [0, 0.35, HALF])
    for (let i = 0; i < 9; i += 1) {
      parts.add(new IcosahedronGeometry(0.27 + rand() * 0.16, 1), LEAF[i % LEAF.length], [0.35 + rand() * 0.6, 0.34 + rand() * 0.45, 0.2 + (rand() - 0.5) * 0.85], [rand(), rand(), rand()], { flat: true })
    }
  },
  other(parts) {
    ground(parts, ASPHALT)
    parts.add(new BoxGeometry(0.98, 0.08, 0.98), '#2a2c2e', [0, 0.1, 0])
    parts.add(new CylinderGeometry(0.07, 0.4, 1.25, 22), '#e8772b', [0, 0.76, 0])
    parts.add(new CylinderGeometry(0.17, 0.252, 0.26, 22), '#f7f2e6', [0, 0.86, 0])
  },
}

/** The merged geometry of one category's model (`kind` from cells.js MODEL_KINDS). The caller disposes it. */
export function buildModel(kind) {
  const parts = new Parts()
  const build = BUILDERS[kind] ?? BUILDERS.other
  build(parts, seeded(kind.length * 131 + kind.charCodeAt(0)))
  return parts.build()
}
