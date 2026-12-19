/* eslint-disable react-refresh/only-export-components -- a dev-only page entry, not a hot-reloaded module */
/**
 * Dev-only scene harness (never part of the app build): `npm run dev`, then open
 *   /scripts/three/harness.html?stage=story&progress=0.5&theme=dark&tier=high
 *   /scripts/three/harness.html?object=pothole        (one category object on a transparent background)
 * It mounts the real StreetScene / category models directly in an R3F canvas, without SceneCanvas's checks, so
 * the poster renderer (render-posters.mjs) can capture them. `window.__sceneReady` turns true on the first
 * finished frame. Query: stage, theme, progress, tier, pins (count), framing, object, frozen (time stops at 0).
 */
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { ACESFilmicToneMapping, Box3, DirectionalLight, Sphere, Vector3, HemisphereLight, PCFShadowMap, PMREMGenerator, SRGBColorSpace } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { SceneContext } from '@/components/three/sceneContext'
import { TIER_SETTINGS } from '@/components/three/useSceneQuality'
import { buildCategoryObject, createMaterials } from '@/components/three/street/models'
import StreetScene from '@/components/three/street/StreetScene'

const query = new URLSearchParams(window.location.search)
const tier = query.get('tier') ?? 'high'
const reduced = query.has('frozen')
const PRIORITY = ['#D03B2B', '#C65F33', '#D99A0B', '#6E7A8A', '#C65F33', '#D99A0B']

function ready() {
  requestAnimationFrame(() => requestAnimationFrame(() => (window.__sceneReady = true)))
}

function CategoryObject({ kind }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const group = useMemo(() => buildCategoryObject(kind, createMaterials()), [kind])
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04)
    scene.environment = env.texture
    scene.environmentIntensity = 0.32
    gl.shadowMap.enabled = true
    gl.shadowMap.type = PCFShadowMap
    const key = new DirectionalLight('#FFE6C2', 2.1)
    key.position.set(4, 7, 5)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    key.shadow.radius = 3
    Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 })
    const rim = new DirectionalLight('#BCD3EA', 1.4)
    rim.position.set(-4, 3, -5)
    const hemi = new HemisphereLight('#DCE6EE', '#8F7E60', 0.5)
    scene.add(key, rim, hemi, group)
    // fit the whole object: the encoder crops to its silhouette afterwards
    const sphere = new Box3().setFromObject(group).getBoundingSphere(new Sphere())
    camera.fov = 30
    const distance = (sphere.radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.05
    const direction = new Vector3(3.6, 3.4, 4.4).normalize()
    camera.position.copy(sphere.center).addScaledVector(direction, distance)
    camera.lookAt(sphere.center)
    camera.near = 0.1
    camera.far = distance * 4
    camera.updateProjectionMatrix()
    ready()
    return () => {
      scene.remove(key, rim, hemi, group)
      pmrem.dispose()
    }
  }, [gl, scene, camera, group])
  return null
}

/** Triangles and draw calls of the whole frame (all passes), for the budget check: window.__sceneStats. */
function Stats() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    gl.info.autoReset = false
  }, [gl])
  useFrame(() => gl.info.reset(), -1)
  useFrame(() => {
    window.__sceneStats = { triangles: gl.info.render.triangles, calls: gl.info.render.calls, geometries: gl.info.memory.geometries, textures: gl.info.memory.textures, programs: gl.info.programs?.length }
  }, 2)
  return null
}

function App() {
  const object = query.get('object')
  const pins = Number(query.get('pins') ?? 0)
  const context = useMemo(
    () => ({
      quality: { tier, ...TIER_SETTINGS[tier] },
      reducedMotion: reduced,
      interactive: false,
      claimReady: () => {},
      markReady: ready,
    }),
    [],
  )
  if (object) {
    return (
      <Canvas
        shadows
        gl={{ alpha: true, antialias: true, preserveDrawingBuffer: true }}
        dpr={2}
        onCreated={({ gl }) => {
          gl.toneMapping = ACESFilmicToneMapping
          gl.outputColorSpace = SRGBColorSpace
          gl.setClearColor(0x000000, 0)
        }}
      >
        <CategoryObject kind={object} />
      </Canvas>
    )
  }
  return (
    <SceneContext.Provider value={context}>
      <Canvas gl={{ antialias: false, preserveDrawingBuffer: true }} dpr={Number(query.get('dpr') ?? 1)} frameloop={reduced ? 'demand' : 'always'}>
        <StreetScene
          stage={query.get('stage') ?? 'hero'}
          theme={query.get('theme') ?? 'light'}
          progress={Number(query.get('progress') ?? 0)}
          framing={query.get('framing') ?? 'auto'}
          pins={pins ? Array.from({ length: pins }, (_, i) => ({ id: i, color: PRIORITY[i % PRIORITY.length] })) : undefined}
        />
        <Stats />
      </Canvas>
    </SceneContext.Provider>
  )
}

createRoot(document.getElementById('root')).render(<App />)
