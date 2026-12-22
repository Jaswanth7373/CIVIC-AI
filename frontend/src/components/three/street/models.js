/**
 * The street's 3D models, built procedurally from layout.js (no downloaded models or textures, so nothing to
 * license). Stylised PBR: matte lime-wash and concrete, clear-coated auto-rickshaw paint, glass that reflects the
 * environment, a road that turns damp and glossy at night.
 *
 * Static scenery is merged by material (a handful of draw calls for the whole street); what the story animates
 * (issues, the moving auto, highlights) stays separate. Each auto-rickshaw is four meshes (paint, trim, glass,
 * headlight). The atmosphere is three more draw calls: the sky dome, the ambient particles (one Points object,
 * animated entirely on the GPU) and the streetlights' light cones (one instanced mesh). buildCategoryObject(kind)
 * builds the single objects the report flow shows for each category (rendered to images ahead of time, see
 * scripts/three).
 */
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NormalBlending,
  PlaneGeometry,
  Points,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { Batch, groundAO, transform } from './geometry'
import { EXTENT, FOOTPATH, FOOTPATH_HEIGHT, GROUND_FLOOR, ISSUES, ROAD, UPPER_FLOOR, getStreet, seeded } from './layout'
import { CITY_GLOW } from './palette'

const H = FOOTPATH_HEIGHT
const WHITE_TRIM = '#EFE9DE'
const CONCRETE = '#A39E94'
const BLACK_TANK = '#1E1F1F'
const KERB_YELLOW = '#E4BE3E'
const KERB_BLACK = '#1F1F1F'
const LEAF = ['#4C7A3B', '#5C8A45', '#40693A', '#6B9150']

/* ---- Materials --------------------------------------------------------------------------------------------------- */

export function createMaterials() {
  return {
    matte: new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
    road: new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }),
    glass: new MeshStandardMaterial({ color: '#3A5260', roughness: 0.08, metalness: 0.55 }),
    lit: new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false }),
    wire: new MeshStandardMaterial({ color: '#151515', roughness: 0.6 }),
    // auto-rickshaw canopy (yellow) and rubber (black), merged into one vertex-coloured mesh per auto
    trim: new MeshStandardMaterial({ vertexColors: true, roughness: 0.74, metalness: 0 }),
    puddle: new MeshStandardMaterial({ color: '#3E3A33', roughness: 0.06, metalness: 0.1 }),
  }
}

/** Clear-coated auto-rickshaw paint. */
export function bodyMaterial(color) {
  return new MeshPhysicalMaterial({ color, roughness: 0.42, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.14 })
}

/** Additive glow (highlights, bulbs, beams); values above 1 reach the bloom. */
export function glowMaterial(color, { opacity = 1, map = null, side } = {}) {
  return new MeshBasicMaterial({
    color: new Color(color),
    transparent: true,
    opacity,
    map,
    blending: AdditiveBlending,
    depthWrite: false,
    side,
    toneMapped: false,
  })
}

/* ---- Pieces ------------------------------------------------------------------------------------------------------- */

const box = (w, h, d) => new BoxGeometry(w, h, d)

/** One shop-house: body, chajjas (sunshades) over each floor, parapet, shop front, windows, rooftop clutter. */
function addBuilding(b, { matte, glass, lit }, rand) {
  const facing = b.side === 'far' ? 1 : -1 // +z: the street side of a far building
  const frontZ = b.front + 0.001 * facing
  const segments = Math.max(2, Math.ceil(b.height / 1.2))
  matte.add(new BoxGeometry(b.width, b.height, b.depth, 1, segments, 1), b.color, transform([b.x, H + b.height / 2, b.z]))
  // parapet with a white cap
  const top = H + b.height
  matte.add(box(b.width + 0.08, 0.55, b.depth + 0.08), b.color, transform([b.x, top + 0.27, b.z]), { shade: 0.94 })
  matte.add(box(b.width + 0.16, 0.1, b.depth + 0.16), WHITE_TRIM, transform([b.x, top + 0.58, b.z]))
  matte.add(box(b.width - 0.5, 0.2, b.depth - 0.5), '#8C877E', transform([b.x, top + 0.12, b.z]), { ao: false })

  // ground floor: signboard over a shutter (open shops show a lit interior at night)
  const shopW = b.width * 0.78
  const signY = H + GROUND_FLOOR - 0.55
  matte.add(box(b.width * 0.9, 0.72, 0.14), b.sign, transform([b.x, signY, frontZ + 0.07 * facing]))
  // lettering stand-in: two pale bars (no real text, no brands)
  matte.add(box(shopW * 0.45, 0.14, 0.02), '#F4EFE4', transform([b.x - shopW * 0.12, signY + 0.08, frontZ + 0.15 * facing]))
  matte.add(box(shopW * 0.28, 0.1, 0.02), '#F4EFE4', transform([b.x - shopW * 0.2, signY - 0.16, frontZ + 0.15 * facing]))
  const shutterH = 2.55
  if (b.shutterOpen) {
    matte.add(box(shopW, shutterH, 0.04), '#2B241D', transform([b.x, H + shutterH / 2, frontZ + 0.02 * facing]))
    lit.add(box(shopW * 0.94, shutterH * 0.8, 0.02), '#FFD9A0', transform([b.x, H + shutterH * 0.45, frontZ + 0.05 * facing]))
    // half-raised shutter at the top
    matte.add(box(shopW, 0.5, 0.06), '#8F9396', transform([b.x, H + shutterH - 0.25, frontZ + 0.06 * facing]))
  } else {
    matte.add(box(shopW, shutterH, 0.06), '#9A9EA1', transform([b.x, H + shutterH / 2, frontZ + 0.03 * facing]))
    for (let k = 1; k < 7; k += 1) {
      matte.add(box(shopW, 0.03, 0.02), '#7E8285', transform([b.x, H + k * (shutterH / 7), frontZ + 0.07 * facing]))
    }
  }

  // upper floors: a chajja over each row of windows; windows on the street face and on the back (near side is
  // seen from behind)
  const windows = Math.max(1, Math.floor((b.width - 0.6) / 2.1))
  const step = b.width / windows
  for (let f = 1; f < b.floors; f += 1) {
    const floorY = H + GROUND_FLOOR + (f - 1) * UPPER_FLOOR
    matte.add(box(b.width + 0.25, 0.1, 0.6), WHITE_TRIM, transform([b.x, floorY + 0.02, frontZ + 0.3 * facing]))
    for (const face of [1, -1]) {
      const z = face === 1 ? frontZ : b.front - b.depth * facing - 0.001 * facing
      const out = face === 1 ? facing : -facing
      for (let w = 0; w < windows; w += 1) {
        const x = b.x - b.width / 2 + step * (w + 0.5)
        const y = floorY + 1.45
        glass.add(box(1.1, 1.35, 0.04), '#ffffff', transform([x, y, z + 0.02 * out]))
        // sill + grille frame
        matte.add(box(1.3, 0.08, 0.16), WHITE_TRIM, transform([x, y - 0.72, z + 0.06 * out]))
        matte.add(box(0.05, 1.35, 0.05), '#3A3A38', transform([x, y, z + 0.05 * out]))
        if (rand() < 0.38) lit.add(box(1.02, 1.25, 0.02), rand() < 0.5 ? '#FFD39A' : '#FFE8C4', transform([x, y, z + 0.05 * out]))
      }
      // window sunshade
      matte.add(box(b.width * 0.94, 0.06, 0.45), WHITE_TRIM, transform([b.x, floorY + 2.3, z + 0.22 * out]))
    }
  }
  if (b.balcony) {
    const y = H + GROUND_FLOOR + 0.05
    const w = b.width * 0.62
    matte.add(box(w, 0.14, 1.05), WHITE_TRIM, transform([b.x, y, frontZ + 0.55 * facing]))
    matte.add(box(w, 0.95, 0.08), b.color, transform([b.x, y + 0.5, frontZ + 1.04 * facing]), { shade: 0.88 })
    matte.add(box(w + 0.04, 0.06, 0.12), WHITE_TRIM, transform([b.x, y + 1.0, frontZ + 1.04 * facing]))
  }
  if (b.ac && b.floors > 1) {
    const side = rand() < 0.5 ? -1 : 1
    matte.add(box(0.85, 0.55, 0.38), '#E6E3DC', transform([b.x + side * (b.width / 2 - 0.7), H + GROUND_FLOOR + 0.9, frontZ + 0.2 * facing]))
  }
  // rooftop: black water tank on a stand, stair head
  if (b.tank) {
    const tx = b.x + (rand() - 0.5) * (b.width - 2)
    const tz = b.z - facing * (b.depth * 0.2)
    matte.add(box(1.5, 0.5, 1.5), CONCRETE, transform([tx, top + 0.25, tz]), { ao: false })
    matte.add(new CylinderGeometry(0.62, 0.66, 1.25, 14), BLACK_TANK, transform([tx, top + 1.12, tz]), { ao: false })
    matte.add(new CylinderGeometry(0.3, 0.3, 0.12, 10), '#2A2A2A', transform([tx, top + 1.8, tz]), { ao: false })
  }
  if (b.stairHead) {
    const sx = b.x + (b.width / 2 - 1.3) * (rand() < 0.5 ? -1 : 1)
    const sz = b.z - facing * (b.depth / 2 - 1.4)
    matte.add(box(2.2, 2.3, 2.4), b.color, transform([sx, top + 1.15, sz]), { ao: false, shade: 0.96 })
    matte.add(box(2.4, 0.1, 2.6), WHITE_TRIM, transform([sx, top + 2.35, sz]), { ao: false })
  }
}

/** A sagging wire between two points (a catenary approximated by a parabola). */
function wire(a, b, sag) {
  const points = []
  for (let i = 0; i <= 8; i += 1) {
    const t = i / 8
    points.push(new Vector3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * (1 - (2 * t - 1) ** 2), a[2] + (b[2] - a[2]) * t))
  }
  return new TubeGeometry(new CatmullRomCurve3(points), 18, 0.024, 4, false)
}

function addTree(matte, t, rand) {
  const s = t.scale
  const lean = (rand() - 0.5) * 0.12
  matte.add(new CylinderGeometry(0.2 * s, 0.32 * s, 3.4 * s, 7), '#5B4634', transform([t.x, H + 1.7 * s, t.z], [lean, 0, lean]))
  // brick tree guard
  matte.add(new CylinderGeometry(0.75, 0.75, 0.55, 12, 1, true), '#8A4A33', transform([t.x, H + 0.27, t.z]))
  const blobs = t.kind === 'banyan' ? 9 : 6
  for (let i = 0; i < blobs; i += 1) {
    const a = (i / blobs) * Math.PI * 2 + rand()
    const r = (t.kind === 'banyan' ? 1.6 : 0.9) * s * (0.5 + rand() * 0.6)
    const radius = (1 + rand() * 0.55) * s
    matte.add(
      new IcosahedronGeometry(radius, 1),
      LEAF[Math.floor(rand() * LEAF.length)],
      transform([t.x + Math.cos(a) * r, H + 3.6 * s + rand() * 1.1 * s, t.z + Math.sin(a) * r], [rand(), rand(), rand()], [1, 0.78, 1]),
      { flat: true, ao: false },
    )
  }
  if (t.kind === 'banyan') {
    for (let i = 0; i < 7; i += 1) {
      const a = rand() * Math.PI * 2
      const r = 1.2 + rand() * 1.8
      matte.add(new CylinderGeometry(0.03, 0.04, 2.8, 4), '#6A5540', transform([t.x + Math.cos(a) * r, H + 1.6, t.z + Math.sin(a) * r]))
    }
  }
}

/* ---- The street ---------------------------------------------------------------------------------------------------- */

/**
 * Builds the static street. Returns { meshes: Mesh[], lamps: [{x,y,z, poolX, poolZ}], shadowCasters: Mesh[] }.
 * The caller owns the geometries (dispose via the returned meshes) and the materials.
 */
export function buildStreet(materials) {
  const street = getStreet()
  const rand = seeded(7)
  const matte = new Batch({ ao: (y) => groundAO(y) })
  const ground = new Batch()
  const glass = new Batch()
  const lit = new Batch()
  const road = new Batch()
  const wires = []

  // plinth: the diorama's base, a slab of earth with a paved top lip
  const w = EXTENT.maxX - EXTENT.minX + 2
  const d = EXTENT.maxZ - EXTENT.minZ + 1
  const cz = (EXTENT.maxZ + EXTENT.minZ) / 2
  ground.add(box(w, 2.4, d), '#7B6249', transform([0, -1.21, cz]))
  ground.add(box(w + 0.3, 0.16, d + 0.3), '#9B8366', transform([0, -0.09, cz]))

  // road with markings: white centre dashes, edge lines, a zebra crossing
  road.add(new PlaneGeometry(w, ROAD.near - ROAD.far), '#3A3D40', transform([0, 0.005, 0], [-Math.PI / 2, 0, 0]))
  const crossing = street.crossing
  for (let x = EXTENT.minX; x < EXTENT.maxX; x += 4.4) {
    if (Math.abs(x + 1.1 - crossing.x) < crossing.width / 2 + 1.2) continue
    road.add(new PlaneGeometry(2.2, 0.14), '#D9D6CE', transform([x + 1.1, 0.01, 0], [-Math.PI / 2, 0, 0]))
  }
  for (const z of [ROAD.near - 0.3, ROAD.far + 0.3]) {
    road.add(new PlaneGeometry(w, 0.12), '#CFCBC2', transform([0, 0.01, z], [-Math.PI / 2, 0, 0]))
  }
  for (let z = ROAD.far + 0.7; z < ROAD.near - 0.6; z += 0.9) {
    road.add(new PlaneGeometry(crossing.width, 0.5), '#E2DFD8', transform([crossing.x, 0.011, z + 0.25], [-Math.PI / 2, 0, 0]))
  }
  // asphalt patches of earlier repairs (the street has a history)
  for (let i = 0; i < 9; i += 1) {
    const pw = 1 + rand() * 2.4
    road.add(new PlaneGeometry(pw, 0.8 + rand()), '#323538', transform([EXTENT.minX + 3 + rand() * 54, 0.007, ROAD.far + 1 + rand() * 7], [-Math.PI / 2, 0, rand()]))
  }

  // footpaths with black-and-yellow kerb stones, and the ground behind them
  for (const [z0, z1] of [FOOTPATH.near, FOOTPATH.far]) {
    ground.add(box(w, H, z1 - z0), '#B4AC9E', transform([0, H / 2, (z0 + z1) / 2]))
  }
  ground.add(box(w, H, EXTENT.maxZ - FOOTPATH.near[1] + 0.5), '#B7AE9C', transform([0, H / 2, (EXTENT.maxZ + FOOTPATH.near[1]) / 2 + 0.25]))
  ground.add(box(w, H, FOOTPATH.far[0] - EXTENT.minZ + 0.5), '#8F7E60', transform([0, H / 2, (FOOTPATH.far[0] + EXTENT.minZ) / 2 - 0.25]))
  let k = 0
  for (let x = EXTENT.minX - 1 + 0.3; x < EXTENT.maxX + 1; x += 0.62) {
    const color = k % 2 ? KERB_YELLOW : KERB_BLACK
    for (const z of [ROAD.near + 0.13, ROAD.far - 0.13]) ground.add(box(0.6, 0.3, 0.26), color, transform([x, 0.15, z]))
    k += 1
  }
  // paver joints on the footpaths (fine lines every 0.9 m)
  for (let x = EXTENT.minX; x < EXTENT.maxX; x += 0.9) {
    for (const [z0, z1] of [FOOTPATH.near, FOOTPATH.far]) {
      ground.add(new PlaneGeometry(0.03, z1 - z0 - 0.3), '#9D9587', transform([x, H + 0.002, (z0 + z1) / 2], [-Math.PI / 2, 0, 0]))
    }
  }

  // the open plot around the banyan: packed earth with grass
  ground.add(box(9, 0.04, 4.6), '#8C7A58', transform([1.5, H + 0.02, 9.9]))
  for (let i = 0; i < 7; i += 1) {
    ground.add(new CircleGeometry(0.6 + rand() * 0.9, 9), '#6F8A4B', transform([-2 + rand() * 7, H + 0.045, 8.2 + rand() * 3.4], [-Math.PI / 2, 0, 0]))
  }

  // covered drain along the near kerb: concrete slabs, with a gap where it is open (the issue)
  const drain = street.drain
  for (let x = drain.from; x < drain.to; x += 0.95) {
    if (x + 0.45 > drain.gap[0] && x + 0.45 < drain.gap[1]) continue
    ground.add(box(0.9, 0.08, 0.78), '#A8A398', transform([x + 0.45, H + 0.04, drain.z]))
  }

  street.buildings.forEach((b) => addBuilding(b, { matte, glass, lit }, rand))

  // utility poles with cross-arms, a transformer, streetlight arms, and wires sagging between them
  const lamps = []
  street.poles.forEach((p, i) => {
    matte.add(new CylinderGeometry(0.11, 0.17, p.height, 8), CONCRETE, transform([p.x, H + p.height / 2, p.z]))
    matte.add(box(1.8, 0.12, 0.12), '#5E5A55', transform([p.x, H + p.height - 0.35, p.z]), { ao: false })
    matte.add(box(1.3, 0.1, 0.1), '#5E5A55', transform([p.x, H + p.height - 1.0, p.z]), { ao: false })
    // lamp arm over the road
    matte.add(box(0.08, 0.08, 1.9), '#55524E', transform([p.x, H + p.height - 1.6, p.z + 0.95], [0.18, 0, 0]), { ao: false })
    matte.add(box(0.36, 0.14, 0.6), '#3B3936', transform([p.x, H + p.height - 1.45, p.z + 1.85]), { ao: false })
    lamps.push({ x: p.x, y: H + p.height - 1.55, z: p.z + 1.85, pool: [p.x, p.z + 3.2] })
    if (p.transformer) {
      matte.add(box(1.0, 1.25, 0.8), '#6F7C70', transform([p.x, H + 4.6, p.z - 0.55]), { ao: false })
      matte.add(box(1.6, 0.1, 1.0), '#4F4C48', transform([p.x, H + 3.92, p.z - 0.5]), { ao: false })
      for (let f = -2; f <= 2; f += 1) matte.add(box(0.05, 1.0, 0.85), '#5F6B60', transform([p.x + f * 0.2, H + 4.6, p.z - 0.55]), { ao: false })
    }
    const next = street.poles[i + 1]
    if (next) {
      for (const [dz, dy] of [[-0.75, -0.35], [0.75, -0.35], [-0.55, -1.0], [0.55, -1.0]]) {
        wires.push(wire([p.x, H + p.height + dy, p.z + dz], [next.x, H + next.height + dy, next.z + dz], 0.45 + rand() * 0.2))
      }
    }
    // service drops to the houses behind
    const house = street.far.find((b) => Math.abs(b.x - p.x - 2.5) < b.width / 2)
    if (house) wires.push(wire([p.x, H + p.height - 1.0, p.z], [p.x + 2.5, H + Math.min(house.height, 6.5), house.front - 0.05], 0.3))
  })

  street.trees.forEach((t) => addTree(matte, t, rand))

  // wheelie bins
  street.bins.forEach((bin) => {
    matte.add(new RoundedBoxGeometry(0.62, 0.95, 0.62, 2, 0.06), bin.color, transform([bin.x, H + 0.48, bin.z]))
    matte.add(box(0.68, 0.07, 0.68), bin.color, transform([bin.x, H + 0.99, bin.z]), { shade: 0.8 })
  })

  const meshes = []
  const make = (batch, material, { cast = false, receive = true } = {}) => {
    const geometry = batch.build()
    if (!geometry) return null
    const mesh = new Mesh(geometry, material)
    mesh.castShadow = cast
    mesh.receiveShadow = receive
    mesh.matrixAutoUpdate = false
    meshes.push(mesh)
    return mesh
  }
  make(ground, materials.matte)
  make(road, materials.road)
  make(matte, materials.matte, { cast: true })
  make(glass, materials.glass)
  const litMesh = make(lit, materials.lit, { receive: false })
  if (litMesh) litMesh.renderOrder = 2
  const wireBatch = new Batch()
  wires.forEach((geometry) => wireBatch.add(geometry, '#151515'))
  make(wireBatch, materials.wire, { cast: true, receive: false })
  return { meshes, lamps }
}

/* ---- Auto-rickshaw ------------------------------------------------------------------------------------------------- */

const CANOPY_YELLOW = '#E3B227'
const RUBBER_BLACK = '#191919'

/**
 * A three-wheeled auto-rickshaw (about 2.7 m long), nose towards +x, standing on y = 0: four meshes - the
 * clear-coated paint, the trim (canopy and rubber, vertex-coloured, `shared.trim`), the windscreen
 * (`shared.glass`) and the headlight. `castShadow` (default true) is off for the one that drives: it has its own
 * soft contact shadow, and the shadow map then only changes when the story does.
 * Returns { group, body, headlight } (the group's geometries and its own body material are the caller's to dispose).
 */
export function buildAuto(color, shared, { castShadow = true } = {}) {
  const group = new Group()
  const body = bodyMaterial(color)
  const paint = new Batch()
  const trim = new Batch()
  const glass = new Batch()
  paint.add(new RoundedBoxGeometry(2.1, 0.62, 1.34, 3, 0.16), '#ffffff', transform([-0.25, 0.72, 0]))
  paint.add(new RoundedBoxGeometry(0.75, 0.95, 0.86, 3, 0.2), '#ffffff', transform([1.05, 0.9, 0]))
  trim.add(new RoundedBoxGeometry(2.25, 0.14, 1.44, 2, 0.06), CANOPY_YELLOW, transform([-0.12, 2.05, 0]))
  trim.add(new RoundedBoxGeometry(0.1, 0.95, 1.38, 2, 0.04), CANOPY_YELLOW, transform([-1.2, 1.55, 0]))
  for (const z of [-0.64, 0.64]) trim.add(new RoundedBoxGeometry(1.0, 0.7, 0.05, 2, 0.02), CANOPY_YELLOW, transform([-0.62, 1.6, z]))
  for (const [x, z] of [[0.8, -0.62], [0.8, 0.62], [-1.15, -0.66], [-1.15, 0.66]]) {
    trim.add(new CylinderGeometry(0.03, 0.03, 0.95, 6), RUBBER_BLACK, transform([x, 1.55, z]))
  }
  trim.add(new BoxGeometry(1.1, 0.32, 1.18), RUBBER_BLACK, transform([-0.55, 1.15, 0]))
  for (const [x, z] of [[1.15, 0], [-0.85, -0.66], [-0.85, 0.66]]) {
    trim.add(new CylinderGeometry(0.3, 0.3, 0.2, 14), RUBBER_BLACK, transform([x, 0.3, z], [Math.PI / 2, 0, 0]))
  }
  glass.add(new BoxGeometry(0.05, 0.72, 1.12), '#ffffff', transform([0.86, 1.62, 0], [0, 0, -0.18]))
  for (const [batch, material] of [[paint, body], [trim, shared.trim], [glass, shared.glass]]) {
    const mesh = new Mesh(batch.build(), material)
    mesh.castShadow = castShadow
    group.add(mesh)
  }
  const light = new Mesh(new CircleGeometry(0.11, 12), glowMaterial('#FFF1D6'))
  light.position.set(1.44, 1.0, 0)
  light.rotation.y = Math.PI / 2
  group.add(light)
  return { group, body, headlight: light }
}

/* ---- Issues -------------------------------------------------------------------------------------------------------- */

function jitteredDisc(radius, wobble, rand, segments = 28) {
  const geometry = new CircleGeometry(radius, segments)
  const position = geometry.attributes.position
  for (let i = 1; i < position.count; i += 1) {
    const f = 1 + (rand() - 0.5) * wobble
    position.setXY(i, position.getX(i) * f, position.getY(i) * f)
  }
  return geometry
}

/** A heap of rubbish bags, cartons and scraps (vertex-coloured, faceted). */
function garbageHeap(rand, radius = 1.15, count = 46) {
  const heap = new Batch({ flat: true })
  const colors = ['#E8E4DA', '#3B6EAD', '#D57089', '#262626', '#9B7A52', '#5B8D4C', '#D8C64A', '#C9C3B7']
  for (let i = 0; i < count; i += 1) {
    const a = rand() * Math.PI * 2
    const r = Math.sqrt(rand()) * radius
    const h = (1 - r / radius) * 0.75
    const size = 0.16 + rand() * 0.24
    const geometry = rand() < 0.65 ? new IcosahedronGeometry(size, 0) : new BoxGeometry(size * 1.6, size, size * 1.2)
    heap.add(geometry, colors[Math.floor(rand() * colors.length)], transform([Math.cos(a) * r, h * rand() + size * 0.6, Math.sin(a) * r * 0.75], [rand() * 3, rand() * 3, rand() * 3]))
  }
  return heap.build()
}

/**
 * The four story issues as animated objects. Returns { group, parts } where parts holds, per issue id, what the
 * scene animates: pothole {hole, patch}, garbage {heap}, drain {slabs: Mesh[]}, pole {pivot, bulb, pool}.
 */
export function buildIssues(materials) {
  const rand = seeded(99)
  const group = new Group()
  const [pothole, garbage] = ISSUES
  const parts = {}

  // pothole: a broken edge, a dark hollow, muddy water; the repair is a darker patch of fresh asphalt
  const hole = new Group()
  hole.position.set(pothole.at[0], 0.012, pothole.at[2])
  const rim = new Mesh(jitteredDisc(1.35, 0.32, rand), new MeshStandardMaterial({ color: '#25231F', roughness: 0.95 }))
  rim.rotation.x = -Math.PI / 2
  rim.scale.set(1, 0.72, 1)
  const water = new Mesh(jitteredDisc(0.95, 0.4, rand), materials.puddle)
  water.rotation.x = -Math.PI / 2
  water.position.y = 0.004
  water.scale.set(1, 0.66, 1)
  hole.add(rim, water)
  const chips = new Batch({ flat: true })
  for (let i = 0; i < 14; i += 1) {
    const a = rand() * Math.PI * 2
    const r = 1.3 + rand() * 0.5
    chips.add(new IcosahedronGeometry(0.06 + rand() * 0.07, 0), '#3E3F40', transform([Math.cos(a) * r, 0.03, Math.sin(a) * r * 0.72], [rand(), rand(), rand()]))
  }
  hole.add(new Mesh(chips.build(), materials.matte))
  const patch = new Mesh(new PlaneGeometry(3.1, 2.3), new MeshStandardMaterial({ color: '#2B2E31', roughness: 0.7, transparent: true, opacity: 0 }))
  patch.rotation.x = -Math.PI / 2
  patch.position.set(pothole.at[0], 0.016, pothole.at[2])
  group.add(hole, patch)
  parts.pothole = { hole, patch }

  // garbage piled against a wall
  const heap = new Mesh(garbageHeap(rand), materials.matte)
  heap.position.set(...garbage.at)
  heap.castShadow = true
  group.add(heap)
  parts.garbage = { heap }

  // open drain: a dark channel with murky water, and the three missing slabs that come back on verify
  const street = getStreet()
  const gapW = street.drain.gap[1] - street.drain.gap[0]
  const gapX = (street.drain.gap[0] + street.drain.gap[1]) / 2
  const channel = new Mesh(new PlaneGeometry(gapW, 0.74), new MeshBasicMaterial({ color: '#0E0D0B' }))
  channel.rotation.x = -Math.PI / 2
  channel.position.set(gapX, H + 0.004, street.drain.z)
  const sludge = new Mesh(new PlaneGeometry(gapW - 0.3, 0.32), materials.puddle)
  sludge.rotation.x = -Math.PI / 2
  sludge.position.set(gapX, H + 0.006, street.drain.z)
  group.add(channel, sludge)
  const slabMaterial = new MeshStandardMaterial({ color: '#B5B0A5', roughness: 0.9 })
  const slabs = []
  for (let i = 0; i < 3; i += 1) {
    const slab = new Mesh(new BoxGeometry(0.9, 0.08, 0.78), slabMaterial)
    slab.position.set(street.drain.gap[0] + 0.47 + i * 0.95, H + 0.04, street.drain.z)
    slab.castShadow = true
    slab.visible = false
    slab.userData.restY = slab.position.y
    slabs.push(slab)
    group.add(slab)
  }
  parts.drain = { slabs, channel, sludge }

  // leaning streetlight: pivots at its base
  const lp = street.leaningPole
  const pivot = new Group()
  pivot.position.set(lp.x, H, lp.z)
  const shaft = new Mesh(new CylinderGeometry(0.08, 0.13, lp.height, 8), new MeshStandardMaterial({ color: '#7D7A74', roughness: 0.7, metalness: 0.3 }))
  shaft.position.y = lp.height / 2
  shaft.castShadow = true
  const arm = new Mesh(new BoxGeometry(0.07, 0.07, 1.3), shaft.material)
  arm.position.set(0, lp.height - 0.2, 0.6)
  const head = new Mesh(new BoxGeometry(0.32, 0.12, 0.55), new MeshStandardMaterial({ color: '#3B3936', roughness: 0.6 }))
  head.position.set(0, lp.height - 0.28, 1.2)
  const bulb = new Mesh(new BoxGeometry(0.24, 0.04, 0.42), glowMaterial('#FFB65C', { opacity: 0 }))
  bulb.position.set(0, lp.height - 0.36, 1.2)
  pivot.add(shaft, arm, head, bulb)
  const base = new Mesh(new CylinderGeometry(0.3, 0.36, 0.3, 10), new MeshStandardMaterial({ color: '#8E8A82', roughness: 0.9 }))
  base.position.set(lp.x, H + 0.15, lp.z)
  // cracked footing: a dark wedge where the pole has pulled the slab up
  const crack = new Mesh(jitteredDisc(0.6, 0.5, rand, 12), new MeshBasicMaterial({ color: '#2A2621' }))
  crack.rotation.x = -Math.PI / 2
  crack.position.set(lp.x, H + 0.003, lp.z + 0.3)
  group.add(pivot, base, crack)
  parts.pole = { pivot, bulb, crack, lean: lp.lean }

  return { group, parts }
}

/* ---- Highlights ---------------------------------------------------------------------------------------------------- */

/**
 * Per issue: a ground ring, a pulse ring, a soft highlight cone, a priority column and a route beam with its pulse;
 * plus the citizen's report pin (first issue) and the survey scan plane.
 */
export function buildHighlights({ cone: coneMap, scan: scanMap }) {
  const group = new Group()
  const items = ISSUES.map((issue) => {
    const y = issue.at[1] + 0.03
    const ring = new Mesh(new RingGeometry(issue.radius - 0.12, issue.radius, 56), glowMaterial('#ffffff', { opacity: 0 }))
    ring.rotation.x = -Math.PI / 2
    ring.position.set(issue.at[0], y, issue.at[2])
    const pulse = new Mesh(new RingGeometry(issue.radius - 0.05, issue.radius, 56), glowMaterial('#ffffff', { opacity: 0 }))
    pulse.rotation.x = -Math.PI / 2
    pulse.position.copy(ring.position)
    const cone = new Mesh(new CylinderGeometry(issue.radius * 0.92, issue.radius, 2.6, 40, 1, true), glowMaterial('#ffffff', { opacity: 0, map: coneMap, side: DoubleSide }))
    cone.position.set(issue.at[0], y + 1.3, issue.at[2])
    const column = new Mesh(new BoxGeometry(0.2, 1, 0.2), glowMaterial('#ffffff', { opacity: 0 }))
    column.geometry.translate(0, 0.5, 0)
    column.position.set(issue.at[0] + issue.radius + 0.35, y, issue.at[2])
    const beam = new Mesh(new CylinderGeometry(0.07, 0.07, 16, 8, 1, true), glowMaterial('#ffffff', { opacity: 0, map: coneMap }))
    beam.geometry.translate(0, 8, 0)
    beam.position.set(issue.at[0], y, issue.at[2])
    const spark = new Mesh(new SphereGeometry(0.2, 12, 8), glowMaterial('#ffffff', { opacity: 0 }))
    spark.position.copy(beam.position)
    group.add(ring, pulse, cone, column, beam, spark)
    return { issue, ring, pulse, cone, column, beam, spark }
  })

  // report pin (saffron): sphere on a cone, pointing down at the pothole
  const pin = new Group()
  const pinMaterial = glowMaterial('#E8892B', { opacity: 0 })
  pinMaterial.blending = NormalBlending // a solid pin, bright enough to bloom a little
  const head = new Mesh(new SphereGeometry(0.62, 24, 16), pinMaterial)
  head.position.y = 1.55
  const tip = new Mesh(new ConeGeometry(0.44, 1.3, 18), pinMaterial)
  tip.rotation.x = Math.PI
  tip.position.y = 0.66
  const dot = new Mesh(new SphereGeometry(0.22, 12, 8), glowMaterial('#FFF6E8', { opacity: 0 }))
  dot.position.set(0, 1.55, 0.5)
  pin.add(head, tip, dot)
  pin.position.set(ISSUES[0].at[0], 0, ISSUES[0].at[2])
  group.add(pin)

  // survey scan: a curtain of light across the street (bright at the ground), a soft band and a sharp trace on
  // the ground where it passes
  const depth = EXTENT.maxZ - EXTENT.minZ
  const centreZ = (EXTENT.maxZ + EXTENT.minZ) / 2
  const sheet = new Group()
  const curtain = new Mesh(new PlaneGeometry(depth, 6.5), glowMaterial('#F2B33D', { opacity: 0, map: coneMap, side: DoubleSide }))
  curtain.rotation.y = Math.PI / 2
  curtain.position.set(0, 3.25, centreZ)
  const band = new Mesh(new PlaneGeometry(3.4, depth), glowMaterial('#F2B33D', { opacity: 0, map: scanMap }))
  band.rotation.x = -Math.PI / 2
  band.position.set(0, 0.27, centreZ)
  const trace = new Mesh(new PlaneGeometry(0.1, depth), glowMaterial('#FFE2A6', { opacity: 0 }))
  trace.rotation.x = -Math.PI / 2
  trace.position.set(0, 0.28, centreZ)
  sheet.add(curtain, band, trace)
  group.add(sheet)

  return { group, items, pin: { group: pin, material: pinMaterial, dot }, scan: { group: sheet, curtain, band, trace } }
}

/* ---- Atmosphere ------------------------------------------------------------------------------------------------ */

const LAMP_CONE_COLOR = '#FFC27A'

/**
 * The sky dome: a sphere that follows the camera, drawn first and behind everything (no depth), in linear HDR
 * (the post chain tone-maps it with the rest). Elevation gradient from the zenith through a horizon band to the
 * haze below the horizon the diorama floats in; warmer on the sun's side; a sun (or moon) glow and disc. At night,
 * stars above the horizon and, far below, the sparse lights of a city with its glow along the horizon. The fog
 * takes the horizon colour, so the far end of the street melts into it.
 * Returns { mesh, material, uniforms } (the caller sets the uniforms each frame and disposes geometry and material).
 */
export function buildSky() {
  const uniforms = {
    uZenith: { value: new Color() },
    uHorizon: { value: new Color() },
    uGround: { value: new Color() },
    uSunColor: { value: new Color() },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uSunGlow: { value: 1 },
    uSunDisc: { value: 1 },
    uStars: { value: 0 },
    uCity: { value: 0 },
    uCityColor: { value: new Color(CITY_GLOW) },
    uTime: { value: 0 },
  }
  const material = new ShaderMaterial({
    uniforms,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform float uSunGlow;
      uniform float uSunDisc;
      uniform float uStars;
      uniform float uCity;
      uniform vec3 uCityColor;
      uniform float uTime;
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        vec3 d = normalize(vDir);
        float e = d.y;
        vec3 sun = normalize(uSunDir);
        // warmer and brighter on the sun's side of the sky
        float side = dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(sun.x, 0.0, sun.z) + 1e-5)) * 0.5 + 0.5;
        vec3 horizon = mix(uHorizon * 0.82, mix(uHorizon, uSunColor, 0.22), side * side);
        vec3 sky = mix(horizon, uZenith, pow(smoothstep(0.0, 0.62, e), 0.72));
        vec3 below = mix(horizon, uGround, smoothstep(0.0, -0.46, e));
        vec3 col = e >= 0.0 ? sky : below;
        float s = max(dot(d, sun), 0.0);
        col += uSunColor * (pow(s, 5.0) * 0.32 + pow(s, 42.0) * 0.55) * uSunGlow;
        col += uSunColor * smoothstep(0.99935, 0.9997, s) * 4.0 * uSunDisc;
        if (uStars > 0.001 && e > 0.0) {
          float h = hash(floor(d * 240.0));
          float tw = 0.6 + 0.4 * sin(uTime * (1.3 + h * 2.7) + h * 40.0);
          col += vec3(0.82, 0.88, 1.0) * step(0.9968, h) * smoothstep(0.03, 0.3, e) * tw * uStars;
        }
        // a warm glow of the town below the horizon at night (no individual lights: they read as noise)
        col += uCityColor * 0.07 * uCity * smoothstep(-0.35, 0.0, e) * (1.0 - smoothstep(0.0, 0.12, e));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
  const mesh = new Mesh(new SphereGeometry(1, 48, 24), material)
  mesh.scale.setScalar(300)
  mesh.frustumCulled = false
  mesh.renderOrder = -10
  return { mesh, material, uniforms }
}

/**
 * Ambient life, one Points draw call animated in the vertex shader (the CPU only advances `uTime`): dust motes that
 * drift and catch the evening light along the street (faint at night), and moths circling the streetlights (night
 * only). Sizes attenuate with distance like real objects, so a mote close to the lens is a soft out-of-focus disc.
 * `count` is the tier's share of the particle budget; `setDrawRange` can lower it later without a rebuild.
 * Returns { points, material, uniforms }.
 */
export function buildParticles(count, lamps) {
  const rand = seeded(313)
  const positions = new Float32Array(count * 3)
  const data = new Float32Array(count * 3)
  const moths = lamps.length ? Math.round(count * 0.24) : 0
  for (let i = 0; i < count; i += 1) {
    const moth = i < moths
    if (moth) {
      const lamp = lamps[i % lamps.length]
      positions.set([lamp.x, lamp.y, lamp.z], i * 3)
    } else {
      positions.set([EXTENT.minX + 1 + rand() * (EXTENT.maxX - EXTENT.minX - 2), 0.5 + rand() ** 1.6 * 9, -7 + rand() * 15], i * 3)
    }
    data.set([rand(), moth ? 1 : 0, 0.6 + rand() * 0.8], i * 3)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aData', new Float32BufferAttribute(data, 3))
  geometry.computeBoundingSphere()
  const uniforms = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uScale: { value: 800 },
    uOpacity: { value: 1 },
    uDust: { value: new Color('#FFE2B0') },
    uMoth: { value: new Color('#FFD08A') },
  }
  const material = new ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
    toneMapped: false,
    vertexShader: /* glsl */ `
      attribute vec3 aData;
      uniform float uTime;
      uniform float uNight;
      uniform float uScale;
      uniform vec3 uDust;
      uniform vec3 uMoth;
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        float seed = aData.x;
        float t = uTime * aData.z;
        vec3 p = position;
        float size;
        if (aData.y < 0.5) {
          // dust: a lazy drift down the street on the evening air, wrapping at the ends
          p.x = mod(p.x + 29.0 + t * 0.16 + sin(t * 0.21 + seed * 6.283) * 1.4, 58.0) - 29.0;
          p.y += sin(t * 0.17 + seed * 12.1) * 0.6;
          p.z += cos(t * 0.13 + seed * 9.7) * 1.1;
          vAlpha = (0.5 + 0.5 * sin(t * 1.9 + seed * 40.0)) * mix(0.9, 0.22, uNight);
          vColor = mix(uDust, uMoth * 0.7, uNight);
          size = 0.075;
        } else {
          // moth: a loose, quick orbit just under its lamp
          float a = t * (2.2 + seed * 1.6) + seed * 6.283;
          float r = 0.3 + 0.55 * fract(seed * 7.31);
          p += vec3(cos(a) * r, sin(a * 1.7 + seed * 3.0) * 0.3 - 0.45, sin(a * 1.23) * r);
          vAlpha = uNight * (0.55 + 0.45 * sin(t * 11.0 + seed * 20.0));
          vColor = uMoth * 1.8;
          size = 0.05;
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(size * uScale / max(-mv.z, 0.1), 1.0, 26.0);
        // fade the nearest motes a little so they read as out-of-focus discs, not blobs
        vAlpha *= smoothstep(0.6, 3.0, -mv.z) * 0.85 + 0.15;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        float a = smoothstep(0.5, 0.05, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(vColor, a * vAlpha * uOpacity);
      }
    `,
  })
  const points = new Points(geometry, material)
  points.frustumCulled = false
  points.renderOrder = 3
  return { points, material, uniforms }
}

/**
 * Night only: a faint cone of light under each streetlight (one instanced mesh, additive), brightest at the lamp.
 * `map` is a vertical fade (bright at v = 0). Returns the InstancedMesh (geometry and material are the caller's).
 */
export function buildLampCones(lamps, map) {
  const height = lamps[0]?.y ?? 7
  // a cylinder flipped upside down: its narrow, bright (v = 0) end sits at the lamp
  const geometry = new CylinderGeometry(2.6, 0.16, height, 28, 1, true)
  geometry.rotateX(Math.PI)
  const material = glowMaterial(LAMP_CONE_COLOR, { opacity: 0, map, side: DoubleSide })
  const cones = new InstancedMesh(geometry, material, lamps.length)
  lamps.forEach((lamp, i) => cones.setMatrixAt(i, transform([lamp.x, lamp.y - height / 2 - 0.05, lamp.z + 0.35])))
  cones.instanceMatrix.needsUpdate = true
  cones.computeBoundingSphere()
  cones.renderOrder = 2
  return cones
}


/** A complaint pin for the dashboard card (sphere on a cone), coloured by priority. */
export function buildPin(color) {
  const pin = new Group()
  const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(1.6), toneMapped: false, transparent: true, opacity: 0 })
  const head = new Mesh(new SphereGeometry(0.55, 20, 14), material)
  head.position.y = 1.35
  const tip = new Mesh(new ConeGeometry(0.38, 1.1, 16), material)
  tip.rotation.x = Math.PI
  tip.position.y = 0.55
  const halo = new Mesh(new TorusGeometry(0.75, 0.05, 8, 40), glowMaterial(color, { opacity: 0 }))
  halo.rotation.x = -Math.PI / 2
  halo.position.y = 0.05
  pin.add(head, tip, halo)
  return { group: pin, material, halo }
}

/* ---- Category objects (report flow) ----------------------------------------------------------------------------------- */

export const CATEGORY_OBJECTS = Object.freeze([
  'pothole',
  'garbage',
  'drainage',
  'streetlight',
  'water_leak',
  'open_manhole',
  'road_crack',
  'fallen_tree',
  'other',
])

/** A square of road (1.6 m) as the base of a category object. */
function roadTile(batch, color = '#3E4144') {
  batch.add(new RoundedBoxGeometry(2.2, 0.3, 2.2, 2, 0.08), color, transform([0, -0.15, 0]))
  batch.add(new PlaneGeometry(1.9, 0.08), '#D9D6CE', transform([0, 0.002, 0.75], [-Math.PI / 2, 0, 0]))
}

function pavingTile(batch) {
  batch.add(new RoundedBoxGeometry(2.2, 0.3, 2.2, 2, 0.08), '#B4AC9E', transform([0, -0.15, 0]))
  for (let i = -2; i <= 2; i += 1) batch.add(new PlaneGeometry(0.02, 2.1), '#978F82', transform([i * 0.44, 0.002, 0], [-Math.PI / 2, 0, 0]))
}

/**
 * One tactile object per complaint category (the report flow's category picker), about 2.2 m across, centred on
 * the origin and standing on y = 0. Returns a Group whose geometries and materials the caller disposes.
 */
export function buildCategoryObject(kind, materials) {
  const rand = seeded(kind.length * 131 + kind.charCodeAt(0))
  const group = new Group()
  const batch = new Batch({ flat: false })
  const extra = []
  switch (kind) {
    case 'pothole': {
      roadTile(batch)
      const rim = new Mesh(jitteredDisc(0.62, 0.35, rand), new MeshStandardMaterial({ color: '#201E1B', roughness: 0.95 }))
      rim.rotation.x = -Math.PI / 2
      rim.position.y = 0.004
      const water = new Mesh(jitteredDisc(0.42, 0.4, rand), materials.puddle)
      water.rotation.x = -Math.PI / 2
      water.position.y = 0.008
      extra.push(rim, water)
      for (let i = 0; i < 10; i += 1) {
        const a = rand() * Math.PI * 2
        batch.add(new IcosahedronGeometry(0.04 + rand() * 0.05, 0), '#4A4B4C', transform([Math.cos(a) * 0.75, 0.03, Math.sin(a) * 0.75]), { flat: true })
      }
      break
    }
    case 'garbage': {
      pavingTile(batch)
      batch.add(new RoundedBoxGeometry(0.6, 0.95, 0.6, 2, 0.06), '#1F7E5C', transform([-0.55, 0.48, -0.45]))
      batch.add(new BoxGeometry(0.66, 0.07, 0.66), '#18664A', transform([-0.55, 0.98, -0.45], [0.35, 0, 0]))
      const heap = new Mesh(garbageHeap(rand, 0.75, 26), materials.matte)
      heap.position.set(0.25, 0, 0.2)
      extra.push(heap)
      break
    }
    case 'drainage': {
      pavingTile(batch)
      batch.add(new BoxGeometry(2.2, 0.02, 0.8), '#0F0E0C', transform([0, 0.004, 0]))
      batch.add(new BoxGeometry(2.0, 0.02, 0.4), '#3D4A3A', transform([0, 0.01, 0]))
      batch.add(new BoxGeometry(0.9, 0.08, 0.86), '#A8A398', transform([-0.62, 0.04, 0]))
      batch.add(new BoxGeometry(0.9, 0.08, 0.86), '#A8A398', transform([0.55, 0.32, 0.55], [0.5, 0.2, 0.15]))
      break
    }
    case 'streetlight': {
      pavingTile(batch)
      batch.add(new CylinderGeometry(0.06, 0.1, 3.2, 8), '#7D7A74', transform([0, 1.6, 0], [0.12, 0, 0]))
      batch.add(new BoxGeometry(0.06, 0.06, 0.9), '#7D7A74', transform([0, 3.1, 0.55]))
      batch.add(new BoxGeometry(0.26, 0.1, 0.42), '#3B3936', transform([0, 3.05, 0.95]))
      const bulb = new Mesh(new BoxGeometry(0.2, 0.03, 0.32), glowMaterial('#FFB65C', { opacity: 0.9 }))
      bulb.position.set(0, 2.99, 0.95)
      extra.push(bulb)
      break
    }
    case 'water_leak': {
      pavingTile(batch)
      batch.add(new CylinderGeometry(0.16, 0.16, 2.3, 16), '#3B6F9E', transform([0, 0.22, -0.2], [0, 0, Math.PI / 2]))
      batch.add(new CylinderGeometry(0.21, 0.21, 0.2, 16), '#2F5A82', transform([0.2, 0.22, -0.2], [0, 0, Math.PI / 2]))
      const puddle = new Mesh(jitteredDisc(0.75, 0.3, rand), materials.puddle)
      puddle.rotation.x = -Math.PI / 2
      puddle.position.set(0.2, 0.006, 0.35)
      extra.push(puddle)
      const spray = new Batch({ flat: true })
      for (let i = 0; i < 26; i += 1) {
        const t = rand()
        spray.add(new IcosahedronGeometry(0.035 + rand() * 0.04, 0), '#BFE3F5', transform([0.2 + (rand() - 0.5) * 0.5 * t, 0.4 + t * 1.1, -0.2 + (rand() - 0.5) * 0.4 + t * 0.3]))
      }
      const drops = new Mesh(spray.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.05, transparent: true, opacity: 0.85 }))
      extra.push(drops)
      break
    }
    case 'open_manhole': {
      roadTile(batch)
      batch.add(new CylinderGeometry(0.5, 0.5, 0.02, 28), '#090909', transform([-0.15, 0.004, 0]))
      batch.add(new TorusGeometry(0.52, 0.05, 6, 28), '#55585A', transform([-0.15, 0.01, 0], [Math.PI / 2, 0, 0]))
      batch.add(new CylinderGeometry(0.5, 0.5, 0.06, 28), '#4E5153', transform([0.62, 0.2, 0.45], [0.9, 0, 0.4]))
      break
    }
    case 'road_crack': {
      roadTile(batch)
      let x = -0.9
      let z = -0.3
      while (x < 0.9) {
        const nx = x + 0.18 + rand() * 0.15
        const nz = z + (rand() - 0.5) * 0.35
        const len = Math.hypot(nx - x, nz - z)
        batch.add(new PlaneGeometry(len, 0.04 + rand() * 0.03), '#121212', transform([(x + nx) / 2, 0.004, (z + nz) / 2], [-Math.PI / 2, 0, -Math.atan2(nz - z, nx - x)]))
        x = nx
        z = nz
      }
      break
    }
    case 'fallen_tree': {
      roadTile(batch)
      batch.add(new CylinderGeometry(0.17, 0.24, 2.3, 9), '#5B4634', transform([0, 0.22, 0], [0, 0.4, Math.PI / 2]))
      for (let i = 0; i < 5; i += 1) {
        batch.add(new IcosahedronGeometry(0.35 + rand() * 0.2, 1), LEAF[i % LEAF.length], transform([0.65 + rand() * 0.4, 0.35 + rand() * 0.3, -0.3 + rand() * 0.6], [rand(), rand(), rand()]), { flat: true })
      }
      break
    }
    default: {
      // other: a striped traffic cone on the road
      roadTile(batch)
      batch.add(new CylinderGeometry(0.06, 0.38, 1.0, 20), '#E8892B', transform([0, 0.55, 0]))
      batch.add(new CylinderGeometry(0.15, 0.24, 0.16, 20), '#F4EFE4', transform([0, 0.62, 0]))
      batch.add(new BoxGeometry(0.85, 0.06, 0.85), '#2A2A2A', transform([0, 0.03, 0]))
    }
  }
  const base = new Mesh(batch.build(), materials.matte)
  base.castShadow = true
  base.receiveShadow = true
  group.add(base, ...extra)
  extra.forEach((mesh) => {
    mesh.castShadow = !mesh.material.transparent
    mesh.receiveShadow = true
  })
  return group
}
