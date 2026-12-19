/**
 * StreetScene - the Indian street diorama (layout.js, models.js). Render it inside <SceneCanvas>; it is loaded
 * lazily (imports three.js).
 *
 * Props
 * - stage: 'hero' | 'story' | 'calm' | 'card' (timeline.js).
 *   hero: the establishing shot, issues detected and prioritised, a survey scan now and then; `progress` (the
 *     hero's scroll, a MotionValue or number 0..1) lifts the camera as the page scrolls past.
 *   story: `progress` (0..1) runs the five beats - report, analyse, prioritise, route, verify - and flies the
 *     camera along its path; both are eased, so scrolling never jerks the view.
 *   calm: a slow orbit over the fixed street (login / register).
 *   card: the high three-quarter view with `pins` (the dashboard's "your area"), with pointer / tilt parallax.
 * - pins: [{ id, color }] (card; at most 8, placed on fixed spots along the street, revealed in a stagger).
 * - theme: 'light' | 'dark' (optional; default: the app theme). Day for light, night for dark; a theme change is
 *   a one-second dusk or dawn, not a cut.
 * - framing: 'auto' | 'center' | 'left' | 'top' or "x y zoom" (where the subject sits, in normalised device
 *   coordinates, and how far the camera pulls back) - the calm area for overlaid copy.
 * - interactive: parallax from a fine pointer, or from device tilt on phones that allow it without a prompt.
 *
 * Quality (SceneContext): high = 2048 px soft shadows, 4x MSAA, bloom, grain, edge aberration, near-field
 * defocus; medium = 1024 px shadows, half-resolution bloom; low = no shadow map (the baked contact shadows and
 * vertex AO remain), no bloom. Reduced motion: one composed frame per change (no loops, no camera easing).
 *
 * Start-up: the world is built when the component mounts, then every shader is compiled asynchronously
 * (renderer.compileAsync) before the first frame, so the page's still stays up until a finished frame is ready.
 * Everything this scene creates is disposed on unmount.
 */
import { useThree } from '@react-three/fiber'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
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
  BoxGeometry,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { ThemeContext } from '@/context/contexts'
import { createPostPipeline, usePostPipeline } from '../city/post'
import { SceneContext } from '../sceneContext'
import { TIER_SETTINGS } from '../useSceneQuality'
import { edgeTexture, radialTexture, scanTexture, verticalTexture } from './geometry'
import { DEPARTMENT_COLORS, DETECTED_COLOR, EXTENT, FOOTPATH, FOOTPATH_HEIGHT, ISSUES, RESOLVED_COLOR, SEVERITY_COLORS, getStreet } from './layout'
import { buildAuto, buildHighlights, buildIssues, buildPin, buildStreet, createMaterials, glowMaterial } from './models'
import { BLOOM, DAY, LAMP_COLOR, NIGHT, bloomFor } from './palette'
import { PIN_SPOTS, parseFraming } from './framing'
import { PRIORITY_HEIGHT, STAGES, cameraFor, smoothstep, stageState } from './timeline'

const NIGHT_RATE = 2.4
const CAMERA_RATE = 3.2
const PROGRESS_RATE = 5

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

const _a = new Color()
const _b = new Color()
const mix = (target, from, to, t) => target.copy(_a.set(from)).lerp(_b.set(to), t)
const mixN = (from, to, t) => from + (to - from) * t
const mixArray = (from, to, t, out) => out.setRGB(mixN(from[0], to[0], t), mixN(from[1], to[1], t), mixN(from[2], to[2], t))

/** Everything the scene draws, built once per mount. */
function createWorld() {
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

  // lights: sun / moon key with shadows, a cool rim from behind, sky fill
  const hemi = new HemisphereLight('#ffffff', '#806040', 1)
  const key = new DirectionalLight('#ffffff', 3)
  key.position.set(28, 44, 26)
  key.target.position.set(0, 0, -2)
  key.castShadow = true
  Object.assign(key.shadow.camera, { left: -36, right: 36, top: 26, bottom: -26, near: 10, far: 120 })
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.03
  key.shadow.radius = 3
  const rim = new DirectionalLight('#ffffff', 1)
  rim.position.set(-22, 18, -42)
  scene.add(hemi, key, key.target, rim)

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

  // streetlights: bulbs (bloom) and pools of light on the road at night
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
    scene.add(bulb, pool)
  })

  // auto-rickshaws: two parked, one driving down the near lane (clipped at the diorama's edges)
  const clipping = [new Plane(new Vector3(1, 0, 0), -EXTENT.minX + 1), new Plane(new Vector3(-1, 0, 0), EXTENT.maxX + 1)]
  const autos = street.autos.map((spec) => {
    // the driving auto gets its own materials: all of them are clipped at the diorama's edges
    const own = spec.parked ? materials : { ...materials, canopy: materials.canopy.clone(), rubber: materials.rubber.clone(), glass: materials.glass.clone() }
    if (!spec.parked) disposables.push(own.canopy, own.rubber, own.glass)
    const auto = buildAuto(spec.color, own)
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
  scene.add(headPool)

  const issues = buildIssues(materials)
  scene.add(issues.group)
  const leaningPool = new Mesh(poolGeometry, glowMaterial(LAMP_COLOR, { opacity: 0, map: textures.radial }))
  leaningPool.rotation.x = -Math.PI / 2
  leaningPool.position.set(ISSUES[3].at[0], 0.02, ISSUES[3].at[2] + 2.6)
  disposables.push(leaningPool.material)
  scene.add(leaningPool)
  const highlights = buildHighlights({ cone: textures.cone, scan: textures.scan })
  scene.add(highlights.group)

  const pins = new Group()
  scene.add(pins)

  scene.fog = new Fog('#ffffff', 90, 210)
  scene.background = new Color('#ffffff')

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
    key.shadow.map?.dispose()
  }

  return {
    scene,
    materials,
    hemi,
    key,
    rim,
    bulbMaterial,
    poolMaterial,
    autos,
    headPool,
    issues,
    leaningPool,
    highlights,
    pins,
    pinItems: [],
    dispose,
  }
}

function shadowSize(tier) {
  return tier === 'high' ? 2048 : tier === 'medium' ? 1024 : 0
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
  const invalidate = useThree((state) => state.invalidate)

  const world = useMemo(() => createWorld(), [])
  useEffect(() => () => world.dispose(), [world])

  // environment lighting (a neutral studio room, prefiltered once)
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const target = pmrem.fromScene(room, 0.04)
    world.scene.environment = target.texture
    room.dispose?.()
    pmrem.dispose()
    return () => {
      world.scene.environment = null
      target.dispose()
    }
  }, [gl, world])

  // shadows and clipping follow the tier
  useEffect(() => {
    const mapSize = shadowSize(tier)
    gl.localClippingEnabled = true
    gl.shadowMap.enabled = mapSize > 0
    gl.shadowMap.type = PCFShadowMap
    world.key.castShadow = mapSize > 0
    if (mapSize && world.key.shadow.mapSize.x !== mapSize) {
      world.key.shadow.map?.dispose()
      world.key.shadow.map = null
      world.key.shadow.mapSize.set(mapSize, mapSize)
    }
    gl.shadowMap.needsUpdate = true
    invalidate()
  }, [gl, world, tier, invalidate])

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

  const live = useRef({ time: 0, night: theme === 'dark' ? 1 : 0, p: readValue(progress), cam: null, target: new Vector3(), first: true })
  useEffect(() => {
    invalidate()
  }, [theme, stageKey, framing, invalidate])

  const update = (delta) => {
    const s = live.current
    const dt = Math.min(delta, 0.1)
    if (!reduced) s.time += dt
    const time = reduced ? null : s.time

    // day / night
    const nightTarget = theme === 'dark' ? 1 : 0
    s.night = reduced || s.first ? nightTarget : MathUtils.damp(s.night, nightTarget, NIGHT_RATE, dt)
    if (Math.abs(s.night - nightTarget) < 0.002) s.night = nightTarget
    else invalidate()
    const n = s.night
    const scene = world.scene
    mix(scene.background, DAY.background, NIGHT.background, n)
    scene.fog.color.copy(scene.background)
    mix(world.key.color, DAY.key, NIGHT.key, n)
    world.key.intensity = mixN(DAY.keyIntensity, NIGHT.keyIntensity, n)
    mix(world.rim.color, DAY.rim, NIGHT.rim, n)
    world.rim.intensity = mixN(DAY.rimIntensity, NIGHT.rimIntensity, n)
    mix(world.hemi.color, DAY.hemiSky, NIGHT.hemiSky, n)
    mix(world.hemi.groundColor, DAY.hemiGround, NIGHT.hemiGround, n)
    world.hemi.intensity = mixN(DAY.hemiIntensity, NIGHT.hemiIntensity, n)
    scene.environmentIntensity = mixN(DAY.environment, NIGHT.environment, n)
    world.materials.road.roughness = mixN(DAY.asphaltRoughness, NIGHT.asphaltRoughness, n)
    world.materials.lit.opacity = n * 0.9
    world.materials.lit.color.setScalar(0.75 + n * 0.35)
    world.bulbMaterial.opacity = n
    world.bulbMaterial.color.set(LAMP_COLOR).multiplyScalar(1 + 3 * n)
    world.poolMaterial.opacity = n * 0.5

    // story state (story progress is eased; reduced motion follows it exactly)
    const targetP = readValue(progress)
    s.p = reduced || s.first ? targetP : MathUtils.damp(s.p, targetP, PROGRESS_RATE, dt)
    if (Math.abs(s.p - targetP) > 0.0005) invalidate()
    const state = stageState(stageKey, { progress: s.p, time })
    applyIssues(world, state, { time: time ?? 0, night: n, reduced })
    applyPins(world, { time: time ?? 0, reduced })
    applyAutos(world, state, { time: time ?? 0, night: n })

    // camera along its shot / path, with framing and parallax
    const shot = cameraFor(stageKey, { progress: stageKey === 'hero' ? targetP : s.p, time: time ?? 0 })
    const aspect = size.width / Math.max(1, size.height)
    const frame = parseFraming(framing, aspect)
    // narrow frames pull back so the street still fits across
    const fit = frame.zoom * (aspect < 1.2 ? 1 + (1.2 - aspect) * 0.75 : 1)
    const target = new Vector3(...shot.target)
    const position = new Vector3(...shot.position).sub(target).multiplyScalar(fit).add(target)
    const px = parallax.current
    if (!reduced) {
      px.x = MathUtils.damp(px.x, px.tx, 3, dt)
      px.y = MathUtils.damp(px.y, px.ty, 3, dt)
      position.x += px.x * 1.6
      position.y -= px.y * 0.9
    }
    if (!s.cam || reduced || s.first) {
      s.cam = position.clone()
      s.target.copy(target)
    } else {
      s.cam.x = MathUtils.damp(s.cam.x, position.x, CAMERA_RATE, dt)
      s.cam.y = MathUtils.damp(s.cam.y, position.y, CAMERA_RATE, dt)
      s.cam.z = MathUtils.damp(s.cam.z, position.z, CAMERA_RATE, dt)
      s.target.x = MathUtils.damp(s.target.x, target.x, CAMERA_RATE, dt)
      s.target.y = MathUtils.damp(s.target.y, target.y, CAMERA_RATE, dt)
      s.target.z = MathUtils.damp(s.target.z, target.z, CAMERA_RATE, dt)
    }
    camera.position.copy(s.cam)
    camera.lookAt(s.target)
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
        const bloom = bloomFor(BLOOM[tier] ?? BLOOM.high, n)
        pipeline.bloomPass.threshold = bloom.threshold
        pipeline.bloomPass.strength = bloom.strength
      }
      u.uNearBlur.value = (TIER_SETTINGS[tier] ?? TIER_SETTINGS.high).defocus && stageKey !== 'card' ? 0.45 : 0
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

function applyIssues(world, state, { time, night, reduced }) {
  const { parts } = world.issues
  const [pot, gar, dra, pol] = state.issues
  const ease = (t) => 1 - (1 - t) ** 3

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
  parts.pole.bulb.material.color.set(LAMP_COLOR).multiplyScalar(1 + 3 * night)
  world.leaningPool.material.opacity = 0.42 * night * pol.resolved
  parts.pole.crack.visible = pol.resolved < 0.99

  // highlights
  const beat = reduced ? 0.5 : (Math.sin(time * 3.2) + 1) / 2
  world.highlights.items.forEach((item, i) => {
    const s = state.issues[i]
    const active = s.detected * (1 - s.resolved)
    const flash = s.resolved * (1 - smoothstep(0.55, 1, s.resolved))
    _color.set(DETECTED_COLOR).lerp(_a.set(SEVERITY_COLORS[item.issue.severity]), s.priority)
    _color.lerp(_a.set(DEPARTMENT_COLORS[item.issue.department]), s.routed * 0.55)
    _color.lerp(_a.set(RESOLVED_COLOR), smoothstep(0, 0.4, s.resolved))
    const bright = 1.8 + night * 0.8
    item.ring.material.color.copy(_color).multiplyScalar(bright)
    item.ring.material.opacity = Math.max(active * (0.75 + beat * 0.25), flash)
    const cycle = reduced ? 0.4 : (time * 0.7 + i * 0.25) % 1
    item.pulse.material.color.copy(_color).multiplyScalar(bright)
    item.pulse.material.opacity = active * (1 - cycle) * 0.8
    item.pulse.scale.setScalar(1 + cycle * 0.7)
    item.cone.material.color.copy(_color)
    item.cone.material.opacity = (active * (0.32 + beat * 0.12) + flash * 0.5) * (0.75 + night * 0.25)
    const h = PRIORITY_HEIGHT[item.issue.severity] * s.priority * (1 - s.resolved)
    item.column.visible = h > 0.01
    item.column.scale.y = Math.max(0.001, h * 1.4)
    item.column.material.color.set(SEVERITY_COLORS[item.issue.severity]).multiplyScalar(1.6 + night)
    item.column.material.opacity = s.priority * (1 - s.resolved) * 0.85
    const routed = s.routed * (1 - s.resolved)
    item.beam.visible = routed > 0.01
    item.beam.material.color.set(DEPARTMENT_COLORS[item.issue.department]).multiplyScalar(1.4 + night)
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
  pin.material.color.set('#E8892B').multiplyScalar(1.2 + night * 0.8)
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
    scan.curtain.material.color.set(DETECTED_COLOR).multiplyScalar(1.4 + night)
    scan.trace.material.color.set('#FFE2A6').multiplyScalar(2 + night)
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
