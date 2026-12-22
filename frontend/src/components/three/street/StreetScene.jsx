/**
 * StreetScene - the Indian street diorama (layout.js, models.js). Render it inside <SceneCanvas>; it is loaded
 * lazily (imports three.js).
 *
 * Props
 * - stage: 'hero' | 'story' | 'calm' | 'card' (timeline.js).
 *   hero: the establishing shot, issues detected and prioritised, a survey scan now and then; `progress` (the
 *     hero's scroll, a MotionValue or number 0..1) cranes the camera up as the page scrolls past.
 *   story: `progress` (0..1) runs the five beats - report, analyse, prioritise, route, verify - and flies the
 *     camera through its five shots (timeline.js). The progress is eased with a critically damped spring
 *     (frame-rate independent) and the camera always sits exactly on its spline, so a fast scroll never jerks it
 *     and it never cuts a corner.
 *   calm: a slow orbit over the fixed street (login / register).
 *   card: the high three-quarter view with `pins` (the dashboard's "your area"), with pointer / tilt parallax.
 * - pins: [{ id, color }] (card; at most 8, placed on fixed spots along the street, revealed in a stagger).
 * - theme: 'light' | 'dark' (optional; default: the app theme). Light is a warm golden hour, dark is a moonlit
 *   night (palette.js); a theme change is a one-second dusk or dawn, not a cut.
 * - framing: 'auto' | 'center' | 'left' | 'top' or "x y zoom" (where the subject sits, in normalised device
 *   coordinates, and how far the camera pulls back) - the calm area for overlaid copy.
 * - interactive: parallax from a fine pointer, or from device tilt on phones that allow it without a prompt.
 *
 * Look: a gradient sky dome with the sun (or moon), fog in the horizon's colour, image-based light taken from that
 * same sky (so glass and paint reflect the evening), a low raking sun by day and streetlight pools, light cones
 * and lit windows at night. Ambient life: dust drifting in the evening light, moths around the lamps at night (one
 * GPU-animated Points draw call; the tier's particle budget).
 *
 * Quality (SceneContext): high = 2048 px soft shadows, 4x MSAA, bloom, grain, edge aberration, near-field
 * defocus, the full particle share; medium = 1024 px shadows, half-resolution bloom, fewer particles; low = no
 * shadow map (the baked contact shadows and vertex AO remain), no bloom, no particles, no light cones. Reduced
 * motion: one composed frame per change (no loops, no camera easing).
 *
 * Cost: the shadow map is drawn once and again only when the light or a shadow-casting object changes (a theme
 * change, the story fixing the street); the night-only meshes are skipped by day and zero-opacity highlights are
 * skipped; the render loop allocates nothing.
 *
 * Start-up: the world is built when the component mounts, then every shader is compiled asynchronously
 * (renderer.compileAsync) before the first frame, so the page's still stays up until a finished frame is ready.
 * Everything this scene creates is disposed on unmount.
 */
import { useThree } from '@react-three/fiber'
import { useContext, useEffect, useRef, useState } from 'react'
import {
  BoxGeometry,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PMREMGenerator,
  Plane,
  PlaneGeometry,
  Scene,
  Vector3,
} from 'three'
import { ThemeContext } from '@/context/contexts'
import { createPostPipeline, usePostPipeline } from '../city/post'
import { SceneContext } from '../sceneContext'
import { TIER_SETTINGS } from '../useSceneQuality'
import { edgeTexture, radialTexture, scanTexture, verticalTexture } from './geometry'
import { DEPARTMENT_COLORS, DETECTED_COLOR, EXTENT, FOOTPATH, FOOTPATH_HEIGHT, ISSUES, RESOLVED_COLOR, SEVERITY_COLORS, getStreet } from './layout'
import {
  buildAuto,
  buildHighlights,
  buildIssues,
  buildLampCones,
  buildParticles,
  buildPin,
  buildSky,
  buildStreet,
  createMaterials,
  glowMaterial,
} from './models'
import { BLOOM, DAY, LAMP_COLOR, NIGHT, PARTICLE_SHARE, bloomFor } from './palette'
import { PIN_SPOTS, parseFraming } from './framing'
import { PRIORITY_HEIGHT, STAGES, cameraFor, createCameraShot, createStoryState, smoothDamp, smoothstep, stageState } from './timeline'

const NIGHT_RATE = 2.4
/** Seconds the scroll-driven progress takes to catch up (critically damped spring). */
const STORY_SMOOTH = 0.5
const HERO_SMOOTH = 0.35
const PARALLAX_RATE = 3
/** Distance from the street to the sun / moon (the shadow camera's position). */
const LIGHT_DISTANCE = 80
const LIGHT_TARGET = new Vector3(0, 0, -2)

function readValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? MathUtils.clamp(value, 0, 1) : 0
  if (value && typeof value.get === 'function') {
    const v = Number(value.get())
    return Number.isFinite(v) ? MathUtils.clamp(v, 0, 1) : 0
  }
  return 0
}

function resolveTheme(themeProp, themeContext) {
  if (themeProp === 'dark' || themeProp === 'light') return themeProp
  if (themeContext?.resolvedTheme) return themeContext.resolvedTheme
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) return 'dark'
  return 'light'
}

/* ---- Colours, parsed once (the render loop only copies and mixes) ---------------------------------------------- */

const COLOR_KEYS = ['skyZenith', 'skyHorizon', 'skyGround', 'sunColor', 'background', 'fog', 'key', 'rim', 'hemiSky', 'hemiGround', 'dust']
const toColors = (palette) => Object.fromEntries(COLOR_KEYS.map((key) => [key, new Color(palette[key])]))
const DAY_C = toColors(DAY)
const NIGHT_C = toColors(NIGHT)
const LAMP = new Color(LAMP_COLOR)
const DETECTED = new Color(DETECTED_COLOR)
const RESOLVED = new Color(RESOLVED_COLOR)
const SEVERITY = Object.fromEntries(Object.entries(SEVERITY_COLORS).map(([key, hex]) => [key, new Color(hex)]))
const DEPARTMENT = Object.fromEntries(Object.entries(DEPARTMENT_COLORS).map(([key, hex]) => [key, new Color(hex)]))
const PIN_ORANGE = new Color('#E8892B')
const SCAN_TRACE = new Color('#FFE2A6')

const mixN = (from, to, t) => from + (to - from) * t
const mixC = (target, key, t) => target.copy(DAY_C[key]).lerp(NIGHT_C[key], t)
const mixArray = (from, to, t, out) => out.setRGB(mixN(from[0], to[0], t), mixN(from[1], to[1], t), mixN(from[2], to[2], t))
const mixDirection = (from, to, t, out) => out.set(mixN(from[0], to[0], t), mixN(from[1], to[1], t), mixN(from[2], to[2], t)).normalize()

/** Sky uniforms for a light (0 = golden hour, 1 = night); `sun` is the direction to the sun / moon. */
function applySky(uniforms, n, sun) {
  mixC(uniforms.uZenith.value, 'skyZenith', n)
  mixC(uniforms.uHorizon.value, 'skyHorizon', n)
  mixC(uniforms.uGround.value, 'skyGround', n)
  mixC(uniforms.uSunColor.value, 'sunColor', n)
  uniforms.uSunDir.value.copy(sun)
  uniforms.uSunGlow.value = mixN(DAY.sunGlow, NIGHT.sunGlow, n)
  uniforms.uSunDisc.value = mixN(DAY.sunDisc, NIGHT.sunDisc, n)
  uniforms.uStars.value = mixN(DAY.stars, NIGHT.stars, n)
  uniforms.uCity.value = mixN(DAY.cityLights, NIGHT.cityLights, n)
}

/** Particles this tier may draw. */
const particleCount = (tier) => Math.round((TIER_SETTINGS[tier]?.particles ?? 0) * PARTICLE_SHARE)

/** Everything the scene draws, built once per mount (`tier`: the tier at mount, for the particle buffer's size). */
function createWorld(tier) {
  const scene = new Scene()
  const materials = createMaterials()
  const textures = { radial: radialTexture(), cone: verticalTexture(), scan: scanTexture(), edge: edgeTexture() }
  const disposables = []
  const street = getStreet()

  const built = buildStreet(materials)
  built.meshes.forEach((mesh) => {
    mesh.updateMatrix()
    scene.add(mesh)
  })
  const litMesh = built.meshes.find((mesh) => mesh.material === materials.lit) ?? null

  // lights: sun / moon key with shadows, a cool rim from behind, sky fill (directions follow the theme, per frame)
  const hemi = new HemisphereLight('#ffffff', '#806040', 1)
  const key = new DirectionalLight('#ffffff', 3)
  key.target.position.copy(LIGHT_TARGET)
  key.castShadow = true
  Object.assign(key.shadow.camera, { left: -38, right: 38, top: 32, bottom: -30, near: 25, far: 150 })
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.035
  key.shadow.radius = 3
  const rim = new DirectionalLight('#ffffff', 1)
  rim.target.position.copy(LIGHT_TARGET)
  scene.add(hemi, key, key.target, rim, rim.target)

  // sky dome (follows the camera)
  const sky = buildSky()
  disposables.push(sky.material, sky.mesh.geometry)
  scene.add(sky.mesh)

  // baked contact shadows (soft blobs) and wall AO strips on the footpaths
  const blobMaterial = new MeshBasicMaterial({ color: '#000000', map: textures.radial, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })
  const blobGeometry = new PlaneGeometry(1, 1)
  disposables.push(blobMaterial, blobGeometry)
  const blob = (x, y, z, sx, sz, opacity = 1) => {
    const mesh = new Mesh(blobGeometry, opacity === 1 ? blobMaterial : blobMaterial.clone())
    if (opacity !== 1) {
      mesh.material.opacity *= opacity
      disposables.push(mesh.material)
    }
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(x, y + 0.006, z)
    mesh.scale.set(sx, sz, 1)
    scene.add(mesh)
    return mesh
  }
  street.trees.forEach((t) => blob(t.x, FOOTPATH_HEIGHT, t.z, 5 * t.scale, 5 * t.scale))
  street.bins.forEach((b) => blob(b.x, FOOTPATH_HEIGHT, b.z, 1.3, 1.3))
  street.poles.forEach((p) => blob(p.x, FOOTPATH_HEIGHT, p.z, 1.2, 1.2))
  const edgeMaterial = new MeshBasicMaterial({ color: '#000000', map: textures.edge, transparent: true, opacity: 0.38, depthWrite: false })
  disposables.push(edgeMaterial)
  const strip = (z, flip) => {
    const geometry = new PlaneGeometry(EXTENT.maxX - EXTENT.minX + 2, 1.3)
    disposables.push(geometry)
    const mesh = new Mesh(geometry, edgeMaterial)
    mesh.rotation.set(-Math.PI / 2, 0, flip ? Math.PI : 0)
    mesh.position.set(0, FOOTPATH_HEIGHT + 0.004, z)
    scene.add(mesh)
  }
  strip(FOOTPATH.far[0] + 0.65, false)
  strip(FOOTPATH.near[1] - 0.65, true)
  // the diorama's own shadow below its plinth
  blob(0, -2.6, -1.8, 92, 52, 0.9)

  // night only: streetlight bulbs (bloom), pools of light on the road, faint cones of light under the lamps
  const night = new Group()
  scene.add(night)
  const bulbMaterial = glowMaterial(LAMP_COLOR, { opacity: 0 })
  const bulbGeometry = new BoxGeometry(0.28, 0.04, 0.5)
  const poolMaterial = glowMaterial(LAMP_COLOR, { opacity: 0, map: textures.radial })
  const poolGeometry = new PlaneGeometry(9, 9)
  disposables.push(bulbMaterial, bulbGeometry, poolMaterial, poolGeometry)
  built.lamps.forEach((lamp) => {
    const bulb = new Mesh(bulbGeometry, bulbMaterial)
    bulb.position.set(lamp.x, lamp.y - 0.1, lamp.z)
    const pool = new Mesh(poolGeometry, poolMaterial)
    pool.rotation.x = -Math.PI / 2
    pool.position.set(lamp.pool[0], 0.02, lamp.pool[1])
    night.add(bulb, pool)
  })
  const cones = buildLampCones(built.lamps, textures.cone)
  disposables.push(cones.geometry, cones.material)
  night.add(cones)

  // auto-rickshaws: two parked, one driving down the near lane (clipped at the diorama's edges)
  const clipping = [new Plane(new Vector3(1, 0, 0), -EXTENT.minX + 1), new Plane(new Vector3(-1, 0, 0), EXTENT.maxX + 1)]
  const autos = street.autos.map((spec) => {
    // the driving auto gets its own materials: all of them are clipped at the diorama's edges
    const own = spec.parked ? materials : { ...materials, trim: materials.trim.clone(), glass: materials.glass.clone() }
    if (!spec.parked) disposables.push(own.trim, own.glass)
    const auto = buildAuto(spec.color, own, { castShadow: spec.parked })
    auto.group.position.set(spec.x, 0, spec.z)
    auto.group.rotation.y = spec.heading
    scene.add(auto.group)
    const shadow = blob(spec.x, 0, spec.z, 3.6, 2.1)
    disposables.push(auto.body, auto.headlight.material)
    if (!spec.parked) {
      auto.group.traverse((node) => {
        if (node.isMesh) node.material.clippingPlanes = clipping
      })
    }
    return { spec, ...auto, shadow }
  })
  const headPoolMaterial = glowMaterial('#FFE9C4', { opacity: 0, map: textures.radial })
  const headPool = new Mesh(new PlaneGeometry(4.5, 3), headPoolMaterial)
  headPool.rotation.x = -Math.PI / 2
  disposables.push(headPoolMaterial, headPool.geometry)
  night.add(headPool)

  const issues = buildIssues(materials)
  scene.add(issues.group)
  const leaningPool = new Mesh(poolGeometry, glowMaterial(LAMP_COLOR, { opacity: 0, map: textures.radial }))
  leaningPool.rotation.x = -Math.PI / 2
  leaningPool.position.set(ISSUES[3].at[0], 0.02, ISSUES[3].at[2] + 2.6)
  disposables.push(leaningPool.material)
  night.add(leaningPool)
  const highlights = buildHighlights({ cone: textures.cone, scan: textures.scan })
  scene.add(highlights.group)

  // ambient life (none on the low tier)
  const count = particleCount(tier)
  const particles = count > 0 ? buildParticles(count, built.lamps) : null
  if (particles) {
    disposables.push(particles.material, particles.points.geometry)
    scene.add(particles.points)
  }

  const pins = new Group()
  scene.add(pins)

  scene.fog = new Fog('#ffffff', DAY.fogNear, DAY.fogFar)
  scene.background = new Color(DAY.background)

  // every material in the scene, for disposal (shared ones are found once)
  const dispose = () => {
    const seenMaterials = new Set()
    const seenGeometries = new Set()
    scene.traverse((node) => {
      if (node.geometry) seenGeometries.add(node.geometry)
      const list = Array.isArray(node.material) ? node.material : node.material ? [node.material] : []
      list.forEach((m) => seenMaterials.add(m))
    })
    disposables.forEach((d) => (d.isMaterial ? seenMaterials.add(d) : seenGeometries.add(d)))
    Object.values(materials).forEach((m) => seenMaterials.add(m))
    seenGeometries.forEach((g) => g.dispose())
    seenMaterials.forEach((m) => m.dispose())
    Object.values(textures).forEach((t) => t.dispose())
    cones.dispose()
    key.shadow.map?.dispose()
  }

  return {
    scene,
    materials,
    litMesh,
    hemi,
    key,
    rim,
    sky,
    night,
    cones,
    bulbMaterial,
    poolMaterial,
    autos,
    headPool,
    issues,
    leaningPool,
    highlights,
    particles,
    pins,
    pinItems: [],
    dispose,
  }
}

function shadowSize(tier) {
  return tier === 'high' ? 2048 : tier === 'medium' ? 1024 : 0
}

/** What the render loop keeps from frame to frame (preallocated: a frame allocates nothing). */
function createLive(theme, progress) {
  const p = readValue(progress)
  return {
    time: 0,
    night: theme === 'dark' ? 1 : 0,
    story: { value: p, velocity: 0 },
    first: true,
    state: createStoryState(),
    shot: createCameraShot(),
    position: new Vector3(),
    target: new Vector3(),
    sun: new Vector3(),
    rim: new Vector3(),
    bloom: { threshold: 1, strength: 0 },
    shadowKey: NaN,
  }
}

export default function StreetScene({ stage = 'hero', progress, pins, theme: themeProp, framing = 'auto', interactive = false }) {
  const context = useContext(SceneContext)
  const themeContext = useContext(ThemeContext)
  const tier = context?.quality?.tier ?? 'high'
  const reduced = Boolean(context?.reducedMotion)
  const theme = resolveTheme(themeProp, themeContext)
  const stageKey = STAGES.includes(stage) ? stage : 'hero'
  context?.claimReady?.()

  const gl = useThree((state) => state.gl)
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const dpr = useThree((state) => state.viewport.dpr)
  const invalidate = useThree((state) => state.invalidate)

  // built once, at the tier the scene starts on (the particle buffer's size); later tiers only draw fewer
  const [world] = useState(() => createWorld(tier))
  useEffect(() => () => world.dispose(), [world])

  // image-based light from the scene's own sky (golden hour and night, prefiltered once): glass and paint reflect
  // the evening sky and the street is filled by it. Both maps have the same size, so swapping them (the render loop
  // does, with the theme) never changes a shader. Set before the shaders compile (the next effect).
  const envMaps = useRef({ day: null, night: null })
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl)
    const envScene = new Scene()
    const sky = buildSky()
    sky.mesh.scale.setScalar(50)
    envScene.add(sky.mesh)
    const direction = new Vector3()
    applySky(sky.uniforms, 0, direction.fromArray(DAY.keyDirection).normalize())
    const day = pmrem.fromScene(envScene, 0, 0.1, 100)
    applySky(sky.uniforms, 1, direction.fromArray(NIGHT.keyDirection).normalize())
    const nightMap = pmrem.fromScene(envScene, 0, 0.1, 100)
    sky.material.dispose()
    sky.mesh.geometry.dispose()
    pmrem.dispose()
    envMaps.current = { day: day.texture, night: nightMap.texture }
    world.scene.environment = day.texture
    invalidate()
    return () => {
      world.scene.environment = null
      envMaps.current = { day: null, night: null }
      day.dispose()
      nightMap.dispose()
    }
  }, [gl, world, invalidate])

  // shadows and clipping follow the tier; the shadow map is drawn only when something in it changes
  useEffect(() => {
    const mapSize = shadowSize(tier)
    gl.localClippingEnabled = true
    gl.shadowMap.enabled = mapSize > 0
    gl.shadowMap.type = PCFShadowMap
    gl.shadowMap.autoUpdate = false
    world.key.castShadow = mapSize > 0
    if (mapSize && world.key.shadow.mapSize.x !== mapSize) {
      world.key.shadow.map?.dispose()
      world.key.shadow.map = null
      world.key.shadow.mapSize.set(mapSize, mapSize)
    }
    gl.shadowMap.needsUpdate = true
    invalidate()
  }, [gl, world, tier, invalidate])

  // tier switches: particles and light cones
  useEffect(() => {
    const settings = TIER_SETTINGS[tier] ?? TIER_SETTINGS.high
    if (world.particles) {
      const count = Math.min(particleCount(tier), world.particles.points.geometry.attributes.position.count)
      world.particles.points.geometry.setDrawRange(0, count)
      world.particles.points.visible = count > 0
    }
    world.cones.userData.allowed = Boolean(settings.cones)
    invalidate()
  }, [world, tier, invalidate])

  // pins of the dashboard card
  useEffect(() => {
    const list = (pins ?? []).slice(0, PIN_SPOTS.length)
    world.pinItems.forEach((item) => {
      world.pins.remove(item.group)
      item.group.traverse((node) => {
        node.geometry?.dispose()
        node.material?.dispose()
      })
    })
    world.pinItems = list.map((pin, i) => {
      const built = buildPin(pin.color ?? '#E8892B')
      built.group.position.set(...PIN_SPOTS[i])
      built.group.scale.setScalar(2.2) // read from the card's distant camera
      world.pins.add(built.group)
      return { ...built, spot: PIN_SPOTS[i], index: i, born: null }
    })
    invalidate()
  }, [world, pins, invalidate])

  // the post chain for this tier, then every shader compiled before the first frame
  const [pipeline, setPipeline] = useState(null)
  const [compiled, setCompiled] = useState(false)
  useEffect(() => {
    const settings = TIER_SETTINGS[tier] ?? TIER_SETTINGS.high
    const next = createPostPipeline({ gl, scene: world.scene, camera, settings, bloom: BLOOM[tier] ?? BLOOM.high })
    setPipeline(next)
    let cancelled = false
    const compile = typeof gl.compileAsync === 'function' ? gl.compileAsync(world.scene, camera) : Promise.resolve()
    compile
      .catch(() => undefined)
      .then(() => {
        if (!cancelled) setCompiled(true)
        invalidate()
      })
    return () => {
      cancelled = true
      next.dispose()
    }
  }, [gl, camera, world, tier, invalidate])

  // camera lens
  useEffect(() => {
    camera.fov = 30
    camera.near = 0.5
    camera.far = 420
    camera.updateProjectionMatrix()
  }, [camera])

  // parallax input (fine pointer anywhere on the page; device tilt on phones that allow it without a prompt)
  const parallax = useRef({ x: 0, y: 0, tx: 0, ty: 0 })
  useEffect(() => {
    if (!interactive || reduced) return undefined
    const fine = window.matchMedia?.('(pointer: fine)').matches
    const onPointer = (event) => {
      parallax.current.tx = (event.clientX / window.innerWidth) * 2 - 1
      parallax.current.ty = (event.clientY / window.innerHeight) * 2 - 1
    }
    const onTilt = (event) => {
      if (event.gamma == null) return
      parallax.current.tx = MathUtils.clamp(event.gamma / 30, -1, 1)
      parallax.current.ty = MathUtils.clamp((event.beta - 45) / 30, -1, 1)
    }
    const tiltAllowed = typeof window.DeviceOrientationEvent !== 'undefined' && typeof window.DeviceOrientationEvent.requestPermission !== 'function'
    if (fine) window.addEventListener('pointermove', onPointer, { passive: true })
    else if (tiltAllowed && stageKey === 'card') window.addEventListener('deviceorientation', onTilt, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('deviceorientation', onTilt)
    }
  }, [interactive, reduced, stageKey])

  // reduced motion renders on demand: a new scroll position or theme asks for a frame
  useEffect(() => {
    if (!progress || typeof progress.on !== 'function') return undefined
    return progress.on('change', () => invalidate())
  }, [progress, invalidate])

  const live = useRef(null)
  if (live.current === null) live.current = createLive(theme, progress)
  useEffect(() => {
    invalidate()
  }, [theme, stageKey, framing, invalidate])

  const update = (delta) => {
    const s = live.current
    const dt = Math.min(delta, 0.1)
    if (!reduced) s.time += dt
    const time = reduced ? null : s.time
    const settings = TIER_SETTINGS[tier] ?? TIER_SETTINGS.high

    // day / night
    const nightTarget = theme === 'dark' ? 1 : 0
    s.night = reduced || s.first ? nightTarget : MathUtils.damp(s.night, nightTarget, NIGHT_RATE, dt)
    if (Math.abs(s.night - nightTarget) < 0.002) s.night = nightTarget
    else invalidate()
    const n = s.night
    const scene = world.scene
    mixDirection(DAY.keyDirection, NIGHT.keyDirection, n, s.sun)
    mixDirection(DAY.rimDirection, NIGHT.rimDirection, n, s.rim)
    world.key.position.copy(LIGHT_TARGET).addScaledVector(s.sun, LIGHT_DISTANCE)
    world.rim.position.copy(LIGHT_TARGET).addScaledVector(s.rim, LIGHT_DISTANCE)
    mixC(scene.background, 'background', n)
    mixC(scene.fog.color, 'fog', n)
    scene.fog.near = mixN(DAY.fogNear, NIGHT.fogNear, n)
    scene.fog.far = mixN(DAY.fogFar, NIGHT.fogFar, n)
    mixC(world.key.color, 'key', n)
    world.key.intensity = mixN(DAY.keyIntensity, NIGHT.keyIntensity, n)
    mixC(world.rim.color, 'rim', n)
    world.rim.intensity = mixN(DAY.rimIntensity, NIGHT.rimIntensity, n)
    mixC(world.hemi.color, 'hemiSky', n)
    mixC(world.hemi.groundColor, 'hemiGround', n)
    world.hemi.intensity = mixN(DAY.hemiIntensity, NIGHT.hemiIntensity, n)
    const env = n < 0.5 ? envMaps.current.day : envMaps.current.night
    if (env && scene.environment !== env) scene.environment = env
    scene.environmentIntensity = mixN(DAY.environment, NIGHT.environment, n)
    applySky(world.sky.uniforms, n, s.sun)
    world.sky.uniforms.uTime.value = s.time
    world.materials.road.roughness = mixN(DAY.asphaltRoughness, NIGHT.asphaltRoughness, n)
    world.materials.lit.opacity = n * 0.9
    world.materials.lit.color.setScalar(0.75 + n * 0.45)
    if (world.litMesh) world.litMesh.visible = n > 0.002
    world.night.visible = n > 0.002
    world.bulbMaterial.opacity = n
    world.bulbMaterial.color.copy(LAMP).multiplyScalar(1 + 3 * n)
    world.poolMaterial.opacity = n * 0.5
    world.cones.visible = world.cones.userData.allowed !== false
    world.cones.material.opacity = n * 0.06
    if (world.particles) {
      const u = world.particles.uniforms
      u.uTime.value = s.time
      u.uNight.value = n
      u.uScale.value = (size.height * dpr * 0.5) / Math.tan(MathUtils.degToRad(camera.fov / 2))
      mixC(u.uDust.value, 'dust', n)
      // by day the dust only catches the light faintly (on dark asphalt it would read as noise)
      u.uOpacity.value = 0.45 + 0.55 * n
    }

    // story state (the progress is eased by a critically damped spring; reduced motion follows it exactly)
    const targetP = readValue(progress)
    const smooth = stageKey === 'hero' ? HERO_SMOOTH : STORY_SMOOTH
    if (reduced || s.first) {
      s.story.value = targetP
      s.story.velocity = 0
    } else smoothDamp(s.story, targetP, smooth, dt)
    if (Math.abs(s.story.value - targetP) > 0.0002) invalidate()
    const p = s.story.value
    const state = stageState(stageKey, { progress: p, time }, s.state)
    const shot = cameraFor(stageKey, { progress: p, time: time ?? 0 }, s.shot)
    // the highlight cones read as soft light seen from above; side-on at kerb height they would be solid boxes
    const sp = shot.position
    const st = shot.target
    const lookDown = (sp[1] - st[1]) / Math.max(0.001, Math.hypot(sp[0] - st[0], sp[1] - st[1], sp[2] - st[2]))
    applyIssues(world, state, { time: time ?? 0, night: n, reduced, coneView: smoothstep(0.08, 0.42, lookDown) })
    applyPins(world, { time: time ?? 0, reduced })
    applyAutos(world, state, { time: time ?? 0, night: n })

    // the shadow map is redrawn only when the light or a shadow-casting object has changed: the theme's dusk or
    // dawn, and the street being fixed (the heap, the drain slabs, the pole); nothing else that moves casts one
    if (gl.shadowMap.enabled) {
      let fixed = 0
      for (let i = 0; i < state.issues.length; i += 1) fixed += state.issues[i].resolved
      const shadowKey = Math.round(n * 500) + Math.round(fixed * 400) * 1000
      if (shadowKey !== s.shadowKey) {
        s.shadowKey = shadowKey
        gl.shadowMap.needsUpdate = true
      }
    }

    // camera on its shot / path, with framing, a slow breathing drift and pointer parallax
    const aspect = size.width / Math.max(1, size.height)
    const frame = parseFraming(framing, aspect)
    // narrow frames pull back so the street still fits across
    const fit = frame.zoom * (aspect < 1.2 ? 1 + (1.2 - aspect) * 0.75 : 1)
    const target = s.target.fromArray(shot.target)
    const position = s.position.fromArray(shot.position).sub(target).multiplyScalar(fit).add(target)
    if (!reduced) {
      const px = parallax.current
      px.x = MathUtils.damp(px.x, px.tx, PARALLAX_RATE, dt)
      px.y = MathUtils.damp(px.y, px.ty, PARALLAX_RATE, dt)
      position.x += px.x * 1.6
      position.y -= px.y * 0.9
      if (stageKey === 'hero' || stageKey === 'story') {
        // breathing: a few centimetres per metre of distance, starting from zero (the still is the frame at t = 0)
        const reach = position.distanceTo(target) * 0.012
        position.x += Math.sin(s.time * 0.21) * reach
        position.y += Math.sin(s.time * 0.13) * reach * 0.5
      }
    }
    camera.position.copy(position)
    camera.lookAt(target)
    world.sky.mesh.position.copy(position)
    const w = size.width
    const h = size.height
    camera.setViewOffset(w, h, (-frame.x * w) / 2, (frame.y * h) / 2, w, h)
    camera.updateProjectionMatrix()

    // grade
    if (pipeline) {
      const u = pipeline.gradeMaterial.uniforms
      u.uTime.value = s.time
      u.uExposure.value = mixN(DAY.exposure, NIGHT.exposure, n)
      u.uContrast.value = mixN(DAY.contrast, NIGHT.contrast, n)
      u.uSaturation.value = mixN(DAY.saturation, NIGHT.saturation, n)
      u.uVignette.value = mixN(DAY.vignette, NIGHT.vignette, n)
      mixArray(DAY.shadowTint, NIGHT.shadowTint, n, u.uShadowTint.value)
      mixArray(DAY.highlightTint, NIGHT.highlightTint, n, u.uHighlightTint.value)
      mixArray(DAY.vignetteColor, NIGHT.vignetteColor, n, u.uVignetteColor.value)
      u.uVignetteCenter.value.set(0.5 + frame.x / 2, 0.5 + frame.y / 2)
      u.uGrain.value = 0.025
      if (pipeline.bloomPass) {
        const bloom = bloomFor(BLOOM[tier] ?? BLOOM.high, n, s.bloom)
        pipeline.bloomPass.threshold = bloom.threshold
        pipeline.bloomPass.strength = bloom.strength
      }
      u.uNearBlur.value = settings.defocus && stageKey !== 'card' ? 0.45 : 0
    }
    s.first = false
  }

  usePostPipeline({
    pipeline,
    overlay: null,
    enabled: compiled,
    onBeforeRender: update,
    onAfterFirstRender: () => requestAnimationFrame(() => context?.markReady?.()),
  })
  useEffect(() => {
    if (pipeline && compiled) invalidate()
  }, [pipeline, compiled, invalidate])

  return null
}

const _color = new Color()
const ease = (t) => 1 - (1 - t) ** 3

function applyIssues(world, state, { time, night, reduced, coneView = 1 }) {
  const { parts } = world.issues
  const [pot, gar, dra, pol] = state.issues

  // physical fixes
  parts.pothole.hole.visible = pot.resolved < 0.98
  parts.pothole.patch.material.opacity = pot.resolved
  parts.pothole.patch.visible = pot.resolved > 0.001
  const g = 1 - ease(gar.resolved)
  parts.garbage.heap.visible = g > 0.01
  parts.garbage.heap.scale.set(g, g, g)
  parts.drain.slabs.forEach((slab, i) => {
    const t = MathUtils.clamp(dra.resolved * 1.6 - i * 0.25, 0, 1)
    slab.visible = t > 0
    slab.position.y = slab.userData.restY + (1 - ease(t)) * 1.6
    slab.scale.setScalar(Math.min(1, 0.3 + t))
  })
  parts.drain.channel.visible = dra.resolved < 0.99
  parts.drain.sludge.visible = dra.resolved < 0.99
  parts.pole.pivot.rotation.x = parts.pole.lean * (1 - ease(pol.resolved))
  parts.pole.pivot.rotation.z = -0.05 * (1 - ease(pol.resolved))
  // a broken lamp flickers at night until it is fixed
  const flicker = reduced ? 0.25 : Math.sin(time * 23) * Math.sin(time * 7.3) > 0.55 ? 0.6 : 0.05
  const lampOn = night * (pol.resolved + (1 - pol.resolved) * flicker)
  parts.pole.bulb.material.opacity = lampOn
  parts.pole.bulb.visible = lampOn > 0.002
  parts.pole.bulb.material.color.copy(LAMP).multiplyScalar(1 + 3 * night)
  world.leaningPool.material.opacity = 0.42 * night * pol.resolved
  parts.pole.crack.visible = pol.resolved < 0.99

  // highlights (a highlight with nothing to show is skipped, not drawn at zero opacity)
  const beat = reduced ? 0.5 : (Math.sin(time * 3.2) + 1) / 2
  world.highlights.items.forEach((item, i) => {
    const s = state.issues[i]
    const active = s.detected * (1 - s.resolved)
    const flash = s.resolved * (1 - smoothstep(0.55, 1, s.resolved))
    _color.copy(DETECTED).lerp(SEVERITY[item.issue.severity], s.priority)
    _color.lerp(DEPARTMENT[item.issue.department], s.routed * 0.55)
    _color.lerp(RESOLVED, smoothstep(0, 0.4, s.resolved))
    const bright = 1.8 + night * 0.8
    item.ring.material.color.copy(_color).multiplyScalar(bright)
    item.ring.material.opacity = Math.max(active * (0.75 + beat * 0.25), flash)
    item.ring.visible = item.ring.material.opacity > 0.002
    const cycle = reduced ? 0.4 : (time * 0.7 + i * 0.25) % 1
    item.pulse.material.color.copy(_color).multiplyScalar(bright)
    item.pulse.material.opacity = active * (1 - cycle) * 0.8
    item.pulse.visible = item.pulse.material.opacity > 0.002
    item.pulse.scale.setScalar(1 + cycle * 0.7)
    item.cone.material.color.copy(_color)
    item.cone.material.opacity = (active * (0.32 + beat * 0.12) + flash * 0.5) * (0.75 + night * 0.25) * coneView
    item.cone.visible = item.cone.material.opacity > 0.002
    const h = PRIORITY_HEIGHT[item.issue.severity] * s.priority * (1 - s.resolved)
    item.column.visible = h > 0.01
    item.column.scale.y = Math.max(0.001, h * 1.4)
    item.column.material.color.copy(SEVERITY[item.issue.severity]).multiplyScalar(1.6 + night)
    item.column.material.opacity = s.priority * (1 - s.resolved) * 0.85
    const routed = s.routed * (1 - s.resolved)
    item.beam.visible = routed > 0.01
    item.beam.material.color.copy(DEPARTMENT[item.issue.department]).multiplyScalar(1.4 + night)
    item.beam.material.opacity = routed * 0.75
    item.beam.scale.y = Math.max(0.001, routed)
    const climb = reduced ? 0.5 : (time * 0.45 + i * 0.3) % 1
    item.spark.visible = routed > 0.5
    item.spark.position.y = item.issue.at[1] + climb * 14 * routed
    item.spark.material.color.copy(item.beam.material.color).multiplyScalar(1.6)
    item.spark.material.opacity = routed * (1 - climb)
  })

  // the citizen's pin drops onto the pothole (a small bounce), then bobs gently
  const pin = world.highlights.pin
  const drop = state.pin
  const bounce = drop < 1 ? (1 - ease(drop)) * 9 : 0
  const bob = reduced ? 0 : Math.sin(time * 2) * 0.12
  pin.group.position.y = 0.4 + bounce + bob + 0.02 * Math.sin(drop * Math.PI)
  pin.group.visible = drop > 0.01 && pot.resolved < 0.99
  pin.material.opacity = Math.min(1, drop * 2) * (1 - pot.resolved)
  pin.material.color.copy(PIN_ORANGE).multiplyScalar(1.2 + night * 0.8)
  pin.dot.material.opacity = pin.material.opacity

  // survey scan
  const scan = world.highlights.scan
  const on = state.scan != null
  scan.group.visible = on
  if (on) {
    scan.group.position.x = state.scan
    const edge = smoothstep(-34, -28, state.scan) * (1 - smoothstep(28, 34, state.scan))
    scan.curtain.material.opacity = (0.55 - 0.25 * night) * edge
    scan.band.material.opacity = (0.7 - 0.2 * night) * edge
    scan.trace.material.opacity = edge
    scan.curtain.material.color.copy(DETECTED).multiplyScalar(1.4 + night)
    scan.trace.material.color.copy(SCAN_TRACE).multiplyScalar(2 + night)
  }
}

/**
 * Signature moment 5 (dashboard card): the area's open complaints drop onto the street one after another. The
 * drop waits for the canvas to finish fading in over its poster (PIN_DELAY), lands with a slight overshoot, and
 * each pin's halo starts rippling only once that pin has landed. Reduced motion: never reaches here (the card
 * shows its still), and if it did the pins simply stand in place.
 */
const PIN_DELAY = 0.7
const PIN_STAGGER = 0.12
const PIN_DROP = 0.7

function easeOutBack(t, overshoot = 1.25) {
  const c3 = overshoot + 1
  return 1 + c3 * (t - 1) ** 3 + overshoot * (t - 1) ** 2
}

function applyPins(world, { time, reduced }) {
  world.pinItems.forEach((item) => {
    if (item.born == null) item.born = time
    const local = reduced ? PIN_DROP : time - item.born - PIN_DELAY - item.index * PIN_STAGGER
    const t = MathUtils.clamp(local / PIN_DROP, 0, 1)
    const fall = 1 - easeOutBack(t)
    const landed = local - PIN_DROP
    const hover = reduced || landed < 0 ? 0 : Math.sin(landed * 1.8) * 0.15 * Math.min(1, landed)
    item.group.position.y = item.spot[1] + fall * 3.5 + hover
    item.material.opacity = MathUtils.clamp(local / (PIN_DROP * 0.35), 0, 1)
    if (reduced || landed < 0) {
      item.halo.material.opacity = reduced ? 0.6 : 0
      item.halo.scale.setScalar(reduced ? 1.4 : 1)
      return
    }
    const cycle = (landed * 0.6) % 1
    item.halo.material.opacity = (1 - cycle) * 0.9
    item.halo.scale.setScalar(1 + cycle * 1.2)
  })
}

function applyAutos(world, state, { time, night }) {
  const potholeOpen = 1 - state.issues[0].resolved
  world.autos.forEach((auto) => {
    auto.headlight.material.opacity = 0.35 + night
    if (auto.spec.parked) return
    const span = EXTENT.maxX - EXTENT.minX + 8
    const x = EXTENT.minX - 4 + ((time * auto.spec.speed) % span)
    // it swerves around the open pothole, and drives straight once it is patched
    const dx = x - ISSUES[0].at[0]
    const swerve = Math.exp(-(dx * dx) / 9) * 1.25 * potholeOpen
    const slope = (-2 * dx / 9) * swerve
    auto.group.position.set(x, 0, auto.spec.z + swerve)
    auto.group.rotation.y = -Math.atan(slope)
    auto.shadow.position.set(x, 0.006, auto.spec.z + swerve)
    world.headPool.position.set(x + 3.2, 0.03, auto.spec.z + swerve)
    world.headPool.material.opacity = night * 0.35 * smoothstep(EXTENT.minX, EXTENT.minX + 3, x) * (1 - smoothstep(EXTENT.maxX - 3, EXTENT.maxX, x))
  })
}

/** Builds the scene once and prepares nothing ahead (the world is small); kept for the lazy loader's contract. */
StreetScene.prepare = () => Promise.resolve()

