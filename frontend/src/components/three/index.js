/**
 * components/three - CivicAI's 3D layer.
 *
 * Importing this module never downloads three.js: every module that imports `three` / `@react-three/fiber` is
 * reached only through the lazy wrappers in lazyScenes.js, which SceneCanvas loads when a scene is about to be shown.
 *
 * - supportsWebGL() / getWebGLSupport(): hardware WebGL2 probe (software rasterisers count as "no"; synchronous,
 *   cached, remembered for the tab session). probeWebGL() / peekWebGLSupport(): the same answer asynchronously /
 *   without probing (null while unknown) - prefer these during a render.
 * - useSceneQuality({ max }): device tier ('high' | 'medium' | 'low'), DPR range and feature switches; lowered at
 *   runtime when the frame rate drops.
 * - <SceneCanvas className fallback label onReady frameloop interactive maxTier>: the only place a canvas is made.
 * - <StreetScene stage progress pins theme framing interactive />: the Indian street diorama (inside SceneCanvas;
 *   street/). <StreetPoster shot theme />: its pre-rendered still (the fallback). <CategoryObject kind />: a
 *   tactile render of a category's 3D model (an image: no WebGL).
 * - <CityPulse3D clusters onSelect loading className />: the admin "City pulse" of real hotspot clusters.
 *
 * Start-up never produces a long main-thread task: the world is built in idle slices before the canvas mounts, the
 * WebGL context is made ready ahead, and every shader, texture and first draw is primed in small steps behind GPU
 * fences while the still is on screen (gpuTasks.js, city/prime.js). Session storage keys: `civicai.city.intro`,
 * `civicai.scene.cap`, `civicai.webgl`.
 */
export { getWebGLSupport, peekWebGLSupport, probeWebGL, supportsWebGL } from './webgl'
export { useSceneQuality } from './useSceneQuality'
export { SceneCanvas } from './SceneCanvas'
export { ScenePlayButton } from './ScenePlayButton'
export { usePlay3D } from './usePlay3D'
export { StreetScene } from './lazyScenes'
export { StreetPoster } from './StreetPoster'
export { CategoryObject } from './CategoryObject'
export { objectKind } from './categoryKinds'
export { CityPulse3D } from './CityPulse3D'
