/**
 * CityScene - three.js inside the OpenStreetMap map.
 *
 * MapLibre keeps drawing the map (OpenStreetMap vector tiles, buildings, labels); three.js draws into the same WebGL
 * context through two custom layers with the map's own camera matrix, so everything stands on its real street and moves
 * with every pan, tilt and zoom without any syncing. Shadows share the map's depth buffer (buildings cover them);
 * complaints are drawn over the buildings on purpose: one must never be hidden behind a house.
 *
 * What it draws, and what it means (nothing here is decoration made to look like data):
 * - Zoomed out: one hexagonal tower per area. Height = open complaints, colour = the highest priority among them, the
 *   number on top = the count. Areas where everything is resolved are a low green tile.
 * - Zoomed in (from OBJECTS_FROM): one model per complaint, of its category, on a disc: rim = priority, disc = category
 *   colour (grey when resolved). Emergencies carry a red beam and a pulsing ring.
 * - Building shadows for the chosen time of day (shadows.js), from street zoom.
 *
 * Units: a local frame in metres (x east, y north, z up) around an origin near the first view, so 32-bit vertex data
 * stays exact; the 64-bit map matrix is multiplied in JavaScript.
 *
 * Cost: instanced draw calls (about 20 for the whole scene), rebuilt only when the data, the zoom step or the area
 * changes. Frames are requested only while something moves; the emergency ring repaints at 20 frames a second.
 */
import {
  BufferAttribute,
  Camera,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NormalBlending,
  RingGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
} from 'three'
import { LEVEL_META, LEVEL_ORDER } from '@/utils/constants'
import { maplibregl } from '../engine'
import { isOpen, priorityRank } from '../explorer/analysis'
import { COUNTRY_ZOOM, MODEL_KINDS, hexCells, isEmergency, kindOf, labelledCells, latOf, levelOf, lngOf, metersPerPixel, placeCells, tallestTower, towerHeight } from './cells'
import { buildModel } from './models'
import { createShadowMesh, setShadowGeometry, shadowGeometry } from './shadows'
import { shadowVector } from './sun'

export const OBJECT_LAYER = 'civic-complaints-3d'
export const SHADOW_LAYER = 'civic-shadows-3d'
/** From this zoom each complaint is its own model; below it, areas are towers. */
export const OBJECTS_FROM = 14.4
const SHADOWS_FROM = 15
const MAX_OBJECTS = 1200
const MAX_LABELS = 100 // different numbers in one label atlas (10 x 10)
const RISE_SECONDS = 0.9
const RESOLVED = '#4f9a78'

const levelColor = (index) => LEVEL_META[LEVEL_ORDER[index]]?.color ?? '#6E7A8A'

/** Adds the shared animation (rise or drop at birth, constant screen size) to a built-in material. */
function animated(material, uniforms, body) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aBorn;\nuniform float uTime;\nuniform float uScale;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nfloat age = clamp((uTime - aBorn) / ${RISE_SECONDS.toFixed(1)}, 0.0, 1.0);\nfloat eased = 1.0 - pow(1.0 - age, 3.0);\n${body}`)
  }
  material.customProgramCacheKey = () => body
  return material
}

const DROP = 'transformed *= uScale * min(1.0, age * 5.0);\ntransformed.z += uScale * 5.0 * (1.0 - eased);'
const RISE = 'transformed.z *= eased;'

/** An instanced mesh that grows when needed; `fill(count, write)` calls write(i) with setters for each instance. */
class Instances {
  constructor(scene, geometry, material, { colors = false, order = 0 } = {}) {
    this.scene = scene
    this.geometry = geometry
    this.material = material
    this.colors = colors
    this.order = order
    this.mesh = null
  }

  fill(items, write) {
    if (!this.mesh || this.mesh.instanceMatrix.count < items.length) {
      this.drop()
      const size = Math.max(16, Math.ceil(items.length * 1.4))
      this.mesh = new InstancedMesh(this.geometry, this.material, size)
      this.mesh.frustumCulled = false
      this.mesh.renderOrder = this.order
      this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      this.born = new InstancedBufferAttribute(new Float32Array(size), 1)
      this.geometry.setAttribute('aBorn', this.born)
      this.scene.add(this.mesh)
    }
    const matrix = new Matrix4()
    const color = new Color()
    items.forEach((item, index) => {
      const { x, y, z = 0, scale = [1, 1, 1], turn = 0, born = 0, tint } = write(item)
      const c = Math.cos(turn)
      const s = Math.sin(turn)
      matrix.set(c * scale[0], -s * scale[1], 0, x, s * scale[0], c * scale[1], 0, y, 0, 0, scale[2], z, 0, 0, 0, 1)
      this.mesh.setMatrixAt(index, matrix)
      if (this.colors) this.mesh.setColorAt(index, color.set(tint))
      this.born.array[index] = born
    })
    this.mesh.count = items.length
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    this.born.needsUpdate = true
    this.mesh.visible = items.length > 0
  }

  drop() {
    if (!this.mesh) return
    this.scene.remove(this.mesh)
    this.mesh.dispose()
    this.mesh = null
  }

  dispose() {
    this.drop()
    this.geometry.dispose()
    this.material.dispose()
  }
}

/** Numbers over the towers: camera-facing pills of a constant screen size, from one small canvas atlas. */
class Labels {
  constructor(scene, uniforms) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = this.canvas.height = 640
    this.texture = new CanvasTexture(this.canvas)
    this.material = new ShaderMaterial({
      uniforms: { ...uniforms, uAtlas: { value: this.texture } },
      vertexShader: `
        attribute vec3 aCenter;
        attribute float aBorn;
        attribute float aSlot;
        uniform float uTime;
        uniform vec2 uViewport;
        varying vec2 vUv;
        varying float vShow;
        void main() {
          float eased = 1.0 - pow(1.0 - clamp((uTime - aBorn) / ${RISE_SECONDS.toFixed(1)}, 0.0, 1.0), 3.0);
          vec4 at = projectionMatrix * vec4(aCenter.xy, aCenter.z * eased, 1.0);
          at.xy += (position.xy * 40.0 + vec2(0.0, 15.0)) / uViewport * 2.0 * at.w;
          gl_Position = at;
          vShow = eased;
          vUv = (vec2(mod(aSlot, 10.0), 9.0 - floor(aSlot / 10.0)) + uv) / 10.0;
        }`,
      fragmentShader: `
        uniform sampler2D uAtlas;
        varying vec2 vUv;
        varying float vShow;
        void main() { vec4 c = texture2D(uAtlas, vUv); gl_FragColor = vec4(c.rgb, c.a * vShow); }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.mesh = new Mesh(new InstancedBufferGeometry(), this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 20
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  set(items) {
    const slots = new Map()
    const shown = items.filter(({ text }) => {
      if (!slots.has(text) && slots.size < MAX_LABELS) slots.set(text, slots.size)
      return slots.has(text)
    })
    const context = this.canvas.getContext('2d')
    context.clearRect(0, 0, 640, 640)
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    slots.forEach((slot, text) => {
      const x = (slot % 10) * 64 + 32
      const y = Math.floor(slot / 10) * 64 + 32
      context.font = `700 ${text.length > 3 ? 20 : 26}px "Noto Sans Variable", "Noto Sans", sans-serif`
      const width = Math.min(60, Math.max(40, context.measureText(text).width + 22))
      context.fillStyle = 'rgba(16, 24, 22, 0.92)'
      context.beginPath()
      context.roundRect(x - width / 2, y - 19, width, 38, 19)
      context.fill()
      context.fillStyle = '#ffffff'
      context.fillText(text, x, y + 2)
    })
    this.texture.needsUpdate = true

    const geometry = new InstancedBufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    geometry.setAttribute('aCenter', new InstancedBufferAttribute(new Float32Array(shown.flatMap(({ x, y, z }) => [x, y, z])), 3))
    geometry.setAttribute('aBorn', new InstancedBufferAttribute(new Float32Array(shown.map(({ born }) => born)), 1))
    geometry.setAttribute('aSlot', new InstancedBufferAttribute(new Float32Array(shown.map(({ text }) => slots.get(text))), 1))
    geometry.instanceCount = shown.length
    this.mesh.geometry.dispose()
    this.mesh.geometry = geometry
    this.mesh.visible = shown.length > 0
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.material.dispose()
    this.texture.dispose()
  }
}

/** A tower: six sides that get lighter towards the top, so stacked towers stay readable from any side. */
function towerGeometry() {
  const geometry = new CylinderGeometry(0.94, 1, 1, 6, 1).toNonIndexed()
  geometry.translate(0, 0.5, 0)
  geometry.rotateX(Math.PI / 2)
  geometry.deleteAttribute('uv')
  geometry.computeVertexNormals()
  const { position } = geometry.attributes
  const colors = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i += 1) colors.fill(0.62 + 0.38 * position.getZ(i), i * 3, i * 3 + 3)
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry
}

function disc(radius, height) {
  const geometry = new CylinderGeometry(radius, radius, height, 36)
  geometry.translate(0, height / 2, 0)
  geometry.rotateX(Math.PI / 2)
  return geometry
}

export class CityScene {
  /** @param {import('maplibre-gl').Map} map @param {{reduced?: boolean, onError?: (error: unknown) => void}} options */
  constructor(map, { reduced = false, onError } = {}) {
    this.map = map
    this.reduced = reduced
    this.onError = onError
    this.started = performance.now()
    this.uniforms = { uTime: { value: 0 }, uScale: { value: 1 }, uViewport: { value: new Vector2(1, 1) } }
    this.camera = new Camera()
    this.matrix = null
    this.scene = new Scene()
    this.shadowScene = new Scene()
    this.points = []
    this.categories = {}
    this.cells = []
    this.placed = []
    this.seen = new Set()
    this.mode = null
    this.step = null
    this.movingUntil = 0
    this.selected = null
    this.shadowBox = null
    this.sun = { azimuth: 220, altitude: 45 }
    this.dark = false

    const centre = map.getCenter()
    this.setOrigin(centre.lng, centre.lat)
    this.build()
    this.watch()
  }

  /* ---- Coordinates ---- */

  setOrigin(lng, lat) {
    const at = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0)
    const unit = at.meterInMercatorCoordinateUnits()
    this.origin = { x: at.x, y: at.y, unit, lng, lat }
    this.local = new Matrix4().set(unit, 0, 0, at.x, 0, -unit, 0, at.y, 0, 0, unit, 0, 0, 0, 0, 1)
  }

  toLocal = (lng, lat) => {
    const at = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0)
    return [(at.x - this.origin.x) / this.origin.unit, (this.origin.y - at.y) / this.origin.unit]
  }

  groundAt(lng, lat) {
    return this.map.getTerrain?.() ? (this.map.queryTerrainElevation([lng, lat]) ?? 0) : 0
  }

  /* ---- Building the scene ---- */

  build() {
    this.sky = new HemisphereLight('#ffffff', '#b9b2a4', 2)
    this.sky.position.set(0, 0, 1)
    this.sunlight = new DirectionalLight('#fff4e0', 2.2)
    this.scene.add(this.sky, this.sunlight)

    const lambert = (options) => new MeshLambertMaterial(options)
    this.towers = new Instances(this.scene, towerGeometry(), animated(lambert({ vertexColors: true }), this.uniforms, RISE), { colors: true })
    this.rims = new Instances(this.scene, disc(1, 0.14), animated(lambert({}), this.uniforms, DROP), { colors: true })
    this.plates = new Instances(this.scene, disc(0.86, 0.2), animated(lambert({}), this.uniforms, DROP), { colors: true })
    this.models = new Map()
    const flatRing = (from, to) => new RingGeometry(from, to, 48)
    this.pulses = new Instances(
      this.scene,
      flatRing(0.86, 1),
      animated(new MeshBasicMaterial({ color: '#e23a22', transparent: true, depthWrite: false, side: DoubleSide }), this.uniforms, this.reduced ? 'transformed *= uScale * 1.35;' : 'transformed *= uScale * (1.1 + 1.1 * fract(uTime / 1.8));'),
      { order: 5 },
    )
    this.halo = new Instances(
      this.scene,
      flatRing(1.1, 1.34),
      animated(new MeshBasicMaterial({ color: '#f5a623', depthWrite: false, side: DoubleSide }), this.uniforms, 'transformed *= uScale;'),
      { order: 6 },
    )
    // The emergency beam fades out upwards.
    const beam = new CylinderGeometry(0.16, 0.3, 1, 18, 1, true)
    beam.translate(0, 0.5, 0)
    beam.rotateX(Math.PI / 2)
    this.beams = new Instances(
      this.scene,
      beam,
      new ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          attribute float aBorn;
          uniform float uTime;
          uniform float uScale;
          varying float vUp;
          void main() {
            float age = clamp((uTime - aBorn - 0.4) / 0.8, 0.0, 1.0);
            vUp = position.z;
            vec3 at = position * vec3(uScale, uScale, uScale * 7.0 * age);
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(at, 1.0);
          }`,
        fragmentShader: `
          varying float vUp;
          void main() { gl_FragColor = vec4(0.91, 0.2, 0.12, 0.6 * pow(1.0 - vUp, 1.4)); }`,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: NormalBlending,
      }),
      { order: 8 },
    )
    this.labels = new Labels(this.scene, this.uniforms)
    this.shadows = createShadowMesh()
    this.shadowScene.add(this.shadows)
  }

  modelsOf(kind) {
    if (!this.models.has(kind)) {
      this.modelMaterial ??= animated(new MeshLambertMaterial({ vertexColors: true }), this.uniforms, `transformed.z += 0.2;\n${DROP}`)
      const instances = new Instances(this.scene, buildModel(kind), this.modelMaterial, { colors: true })
      this.models.set(kind, instances)
    }
    return this.models.get(kind)
  }

  /* ---- Map layers ---- */

  /** Adds the custom layers (again after every change of map version). */
  attach() {
    const { map } = this
    const layer = (id, draw) => ({
      id,
      type: 'custom',
      renderingMode: '3d',
      onAdd: (_map, gl) => this.startRenderer(gl),
      render: (_gl, args) => this.guard(() => draw(args)),
    })
    if (!map.getLayer(SHADOW_LAYER)) {
      const label = map.getStyle().layers.find((item) => item.type === 'symbol' && !item.id.startsWith('civic-'))
      map.addLayer(layer(SHADOW_LAYER, (args) => this.drawShadows(args)), label?.id)
    }
    if (!map.getLayer(OBJECT_LAYER)) map.addLayer(layer(OBJECT_LAYER, (args) => this.drawObjects(args)))
    this.shadowBox = null
    this.applyLight()
    this.queueShadows()
  }

  startRenderer(gl) {
    if (this.renderer) return
    this.guard(() => {
      this.renderer = new WebGLRenderer({ canvas: this.map.getCanvas(), context: gl, antialias: true, stencil: true })
      this.renderer.autoClear = false
    })
  }

  /** A failure in the 3D part must never take the map down: report once, then draw nothing. */
  guard(task) {
    if (this.failed) return
    try {
      task()
    } catch (error) {
      this.failed = true
      this.onError?.(error)
    }
  }

  watch() {
    const { map } = this
    this.listeners = [
      ['zoom', () => this.arrange()],
      ['moveend', () => {
        if (this.capped) this.arrange(true)
        this.queueShadows()
      }],
      ['data', (event) => {
        if (event.dataType === 'source' && event.tile && event.sourceId === this.buildingSource()) {
          this.shadowBox = null
          this.queueShadows()
        } else if (event.dataType === 'source' && event.tile && map.getTerrain?.()?.source === event.sourceId) {
          // The relief arrived after the complaints: put them on it.
          window.clearTimeout(this.reliefTimer)
          this.reliefTimer = window.setTimeout(() => this.arrange(true), 400)
        }
      }],
    ]
    this.listeners.forEach(([type, handler]) => map.on(type, handler))
  }

  buildingSource() {
    const layer = this.map.getLayer('civic-base-buildings-3d')
    return layer?.source ?? null
  }

  /* ---- Data ---- */

  setPoints(points, categories) {
    this.points = points ?? []
    this.categories = categories ?? {}
    this.arrange(true)
  }

  setSelected(id) {
    this.selected = id
    this.arrangeHalo()
    this.map.triggerRepaint()
  }

  setSun(sun, dark) {
    this.sun = sun
    this.dark = dark
    this.applyLight()
  }

  now() {
    return (performance.now() - this.started) / 1000
  }

  /** Towers or models for the current zoom. Cheap when nothing changed. */
  arrange(force = false) {
    if (this.failed) return
    const zoom = this.map.getZoom()
    const mode = zoom >= OBJECTS_FROM ? 'objects' : 'towers'
    const step = mode === 'towers' ? Math.floor(zoom) : 0
    const switched = mode !== this.mode || step !== this.step
    if (!switched && !force) return
    if (switched) this.seen = new Set()
    this.mode = mode
    this.step = step
    this.guard(() => {
      const centre = this.map.getCenter()
      if (Math.abs(centre.lng - this.origin.lng) > 0.6 || Math.abs(centre.lat - this.origin.lat) > 0.6) {
        this.setOrigin(centre.lng, centre.lat)
        this.shadowBox = null
      }
      if (mode === 'towers') this.arrangeTowers(step)
      else this.arrangeObjects()
      this.arrangeHalo()
    })
    this.movingUntil = this.reduced ? 0 : performance.now() + 2200
    this.map.triggerRepaint()
  }

  /** When an item appears: now for new ones (nearest to the middle first), long ago for those already shown. */
  birth(key, x, y, middle, reach) {
    if (this.reduced || this.seen.has(key)) return -100
    this.seen.add(key)
    return this.now() + Math.min(1, Math.hypot(x - middle[0], y - middle[1]) / reach) * 0.6
  }

  arrangeTowers(step) {
    const lat = Math.round(this.origin.lat)
    const pixel = metersPerPixel(this.origin.lat, step + 0.5)
    // Seen from the height of the whole country: smaller towers, each on its own city.
    const country = step < COUNTRY_ZOOM
    const size = country ? 0.6 : 1
    const radius = 27 * size * pixel
    this.cells = hexCells(this.points, radius, lat)
    if (country) this.cells = placeCells(this.cells, radius * 1.7, lat)
    const most = this.cells.reduce((max, cell) => Math.max(max, cell.open), 1)
    const tallest = tallestTower(this.cells.filter((cell) => cell.open).length) * size * pixel
    const centre = this.map.getCenter()
    const middle = this.toLocal(centre.lng, centre.lat)
    const reach = 700 * pixel
    this.cells.forEach((cell) => {
      ;[cell.x, cell.y] = this.toLocal(cell.lng, cell.lat)
      cell.base = this.groundAt(cell.lng, cell.lat)
      cell.height = cell.open ? towerHeight(cell.open, most, tallest) : 5 * pixel
      cell.born = this.birth(cell.key, cell.x, cell.y, middle, reach)
      cell.radius = radius
    })
    this.towers.fill(this.cells, (cell) => ({
      x: cell.x,
      y: cell.y,
      z: cell.base,
      scale: [radius * 0.84, radius * 0.84, cell.height],
      born: cell.born,
      tint: cell.open ? levelColor(cell.level) : RESOLVED,
    }))
    this.labels.set(labelledCells(this.cells).map((cell) => ({ x: cell.x, y: cell.y, z: cell.base + cell.height, born: cell.born, text: cell.open > 999 ? `${Math.floor(cell.open / 1000)}k` : String(cell.open) })))
    this.placed = []
    this.capped = false
    ;[this.rims, this.plates, this.pulses, this.beams, ...this.models.values()].forEach((instances) => instances.mesh && instances.fill([], null))
  }

  arrangeObjects() {
    let points = this.points
    this.capped = points.length > MAX_OBJECTS
    if (this.capped) {
      const bounds = this.map.getBounds()
      const inside = points.filter((point) => bounds.contains([lngOf(point), latOf(point)]))
      points = inside.length > MAX_OBJECTS ? inside.sort((a, b) => priorityRank(b) - priorityRank(a)).slice(0, MAX_OBJECTS) : inside
    }
    const centre = this.map.getCenter()
    const middle = this.toLocal(centre.lng, centre.lat)
    this.placed = points.map((point) => {
      const lng = lngOf(point)
      const lat = latOf(point)
      const [x, y] = this.toLocal(lng, lat)
      const category = point.category && typeof point.category === 'object' ? point.category : this.categories[point.category]
      const open = isOpen(point)
      return {
        point,
        x,
        y,
        z: this.groundAt(lng, lat),
        kind: kindOf(category),
        tint: open ? (category?.color ?? '#6a7a77') : '#a9b3ae',
        rim: open ? levelColor(LEVEL_ORDER.indexOf(levelOf(point))) : '#c9d0cc',
        open,
        emergency: isEmergency(point),
        size: open ? 1 : 0.78,
        born: this.birth(point.id, x, y, middle, 900),
      }
    })
    const at = (item) => ({ x: item.x, y: item.y, z: item.z, born: item.born, scale: [item.size, item.size, item.size] })
    this.rims.fill(this.placed, (item) => ({ ...at(item), tint: item.rim }))
    this.plates.fill(this.placed, (item) => ({ ...at(item), tint: item.tint }))
    for (const kind of MODEL_KINDS) {
      const items = this.placed.filter((item) => item.kind === kind)
      if (items.length || this.models.has(kind)) this.modelsOf(kind).fill(items, (item) => ({ ...at(item), turn: ((item.point.id * 137) % 360) * (Math.PI / 180) * 0.12 - 0.35, tint: item.open ? '#ffffff' : '#b9c0bc' }))
    }
    const emergencies = this.placed.filter((item) => item.emergency)
    this.pulses.fill(emergencies, (item) => ({ ...at(item), z: item.z + 0.3 }))
    this.beams.fill(emergencies, at)
    this.cells = []
    if (this.towers.mesh) this.towers.fill([], null)
    this.labels.set([])
  }

  arrangeHalo() {
    const item = this.placed.find((candidate) => candidate.point.id === this.selected)
    if (item || this.halo.mesh) this.halo.fill(item ? [item] : [], ({ x, y, z }) => ({ x, y, z: z + 0.4 }))
  }

  /* ---- Light and shadows ---- */

  applyLight() {
    const { map, dark } = this
    const { azimuth, altitude } = this.sun
    const low = Math.min(1, Math.max(0, 1 - altitude / 35)) // 0 at midday .. 1 at the horizon
    const angle = (azimuth * Math.PI) / 180
    const flat = Math.cos((altitude * Math.PI) / 180)
    const warm = new Color('#ffffff').lerp(new Color('#ffb066'), low * 0.75)
    this.sunlight.position.set(Math.sin(angle) * flat, Math.cos(angle) * flat, Math.max(0.2, Math.sin((altitude * Math.PI) / 180)))
    this.sunlight.color.copy(warm)
    this.sunlight.intensity = dark ? 1.6 : 2.3
    this.sky.intensity = dark ? 1.5 : 2
    const [east, north] = shadowVector(this.sun)
    this.shadows.material.uniforms.uSun.value.set(east, north)
    try {
      map.setLight({ anchor: 'map', position: [1.5, azimuth, Math.min(80, 90 - altitude)], color: `#${new Color('#ffffff').lerp(warm, 0.45).getHexString()}`, intensity: dark ? 0.35 : 0.4 })
      map.setSky(
        dark
          ? { 'sky-color': '#0d1620', 'horizon-color': '#2a3a48', 'fog-color': '#18222b', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0 }
          : {
              'sky-color': `#${new Color('#8fc1e8').lerp(new Color('#7f9cc4'), low).getHexString()}`,
              'horizon-color': `#${new Color('#eaf3f8').lerp(new Color('#ffd2a1'), low).getHexString()}`,
              'fog-color': `#${new Color('#f3f4f2').lerp(new Color('#fbe6cf'), low).getHexString()}`,
              'sky-horizon-blend': 0.7,
              'horizon-fog-blend': 0.6,
              'fog-ground-blend': 0.85,
              'atmosphere-blend': 0,
            },
      )
    } catch {
      // The style is being replaced: attach() applies the light again when it has loaded.
    }
    map.triggerRepaint()
  }

  queueShadows() {
    window.clearTimeout(this.shadowTimer)
    this.shadowTimer = window.setTimeout(() => this.guard(() => this.buildShadows()), 350)
  }

  /** New shadow geometry when the view left the area already covered (or more tiles arrived). */
  buildShadows() {
    const { map } = this
    const source = this.buildingSource()
    const usable = source && map.getZoom() >= SHADOWS_FROM - 0.2 && !map.getTerrain?.()
    this.hasShadows = Boolean(usable)
    if (!usable) return
    const bounds = map.getBounds()
    const view = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]
    const covered = this.shadowBox
    if (covered && view[0] >= covered[0] && view[1] >= covered[1] && view[2] <= covered[2] && view[3] <= covered[3]) return
    const padX = (view[2] - view[0]) * 0.25
    const padY = (view[3] - view[1]) * 0.25
    const box = [view[0] - padX, view[1] - padY, view[2] + padX, view[3] + padY]
    const features = map.querySourceFeatures(source, { sourceLayer: 'building' })
    setShadowGeometry(this.shadows, shadowGeometry(features, this.toLocal, box))
    this.shadowBox = box
    map.triggerRepaint()
  }

  /* ---- Drawing ---- */

  aim(args) {
    const main = new Matrix4().fromArray(args.defaultProjectionData.mainMatrix)
    this.matrix = main.multiply(this.local)
    this.camera.projectionMatrix.copy(this.matrix)
    this.camera.projectionMatrixInverse.copy(this.matrix).invert()
  }

  drawShadows(args) {
    const strength = Math.min(1, Math.max(0, (this.map.getZoom() - SHADOWS_FROM) / 0.5))
    if (!this.renderer || !this.hasShadows || strength <= 0 || this.sun.altitude <= 0) return
    this.aim(args)
    this.shadows.visible = true
    this.shadows.material.uniforms.uOpacity.value = strength * (this.dark ? 0.45 : 0.32)
    this.renderer.resetState()
    this.renderer.clearStencil()
    this.renderer.render(this.shadowScene, this.camera)
    this.renderer.clearStencil()
  }

  drawObjects(args) {
    if (!this.renderer) return
    this.aim(args)
    const canvas = this.map.getCanvas()
    this.uniforms.uTime.value = this.now()
    this.uniforms.uViewport.value.set(canvas.clientWidth, canvas.clientHeight)
    const zoom = this.map.getZoom()
    // A little larger on the way in, so models gain presence as the street fills the screen.
    this.pixelSize = 24 + 10 * Math.min(1, Math.max(0, (zoom - OBJECTS_FROM) / 2.5))
    this.uniforms.uScale.value = this.pixelSize * metersPerPixel(this.origin.lat, zoom)
    this.renderer.resetState()
    this.renderer.clearDepth()
    this.renderer.render(this.scene, this.camera)
    if (performance.now() < this.movingUntil) this.map.triggerRepaint()
    else if (!this.reduced && this.mode === 'objects' && this.pulses.mesh?.count) {
      this.pulseTimer ??= window.setTimeout(() => {
        this.pulseTimer = null
        if (!document.hidden) this.map.triggerRepaint()
      }, 50)
    }
  }

  /* ---- Pointer ---- */

  /** CSS pixels of a local position, or null behind the camera. */
  project(x, y, z) {
    if (!this.matrix) return null
    const e = this.matrix.elements
    const w = e[3] * x + e[7] * y + e[11] * z + e[15]
    if (w <= 0) return null
    const canvas = this.map.getCanvas()
    return {
      x: (((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) / 2) * canvas.clientWidth,
      y: ((1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) / 2) * canvas.clientHeight,
      depth: w,
    }
  }

  /** The tower or complaint under a point of the canvas: `{cell}`, `{item}` or null (the one in front wins). */
  pick({ x, y }) {
    let best = null
    const consider = (hit, depth) => {
      if (!best || depth < best.depth) best = { ...hit, depth }
    }
    if (this.mode === 'towers') {
      for (const cell of this.cells) {
        const foot = this.project(cell.x, cell.y, cell.base)
        const side = this.project(cell.x + cell.radius * 0.84, cell.y, cell.base)
        const top = this.project(cell.x, cell.y, cell.base + cell.height)
        if (!foot || !top || !side) continue
        const reach = Math.max(12, Math.hypot(side.x - foot.x, side.y - foot.y))
        const dy = top.y - foot.y
        const along = Math.abs(dy) < 1 ? 0 : Math.min(1, Math.max(0, (y - foot.y) / dy))
        if (Math.hypot(x - (foot.x + (top.x - foot.x) * along), y - (foot.y + dy * along)) <= reach) consider({ cell }, foot.depth)
      }
    } else {
      const lift = this.uniforms.uScale.value * 0.5
      const reach = Math.max(20, this.pixelSize)
      for (const item of this.placed) {
        const at = this.project(item.x, item.y, item.z + lift)
        if (at && Math.hypot(x - at.x, y - at.y) <= reach) consider({ item }, at.depth)
      }
    }
    return best
  }

  dispose() {
    const { map } = this
    this.failed = true
    window.clearTimeout(this.shadowTimer)
    window.clearTimeout(this.reliefTimer)
    window.clearTimeout(this.pulseTimer)
    this.listeners.forEach(([type, handler]) => map.off(type, handler))
    ;[this.towers, this.rims, this.plates, this.pulses, this.halo, this.beams, ...this.models.values()].forEach((instances) => instances.dispose())
    this.labels.dispose()
    this.shadows.geometry.dispose()
    this.shadows.material.dispose()
    try {
      ;[OBJECT_LAYER, SHADOW_LAYER].forEach((id) => map.getLayer(id) && map.removeLayer(id))
      map.setLight({ anchor: 'viewport', position: [1.15, 210, 30], color: '#ffffff', intensity: 0.5 })
      map.setSky(undefined)
      map.triggerRepaint()
    } catch {
      // The map itself is already gone.
    }
    this.renderer?.dispose()
    this.renderer = null
  }
}
