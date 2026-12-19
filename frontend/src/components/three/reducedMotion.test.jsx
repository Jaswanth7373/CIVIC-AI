/**
 * prefers-reduced-motion with `stillOnReducedMotion`: even on a device with hardware WebGL, the page shows the
 * still and never mounts the 3D scene (no WebGL context, no three.js download). Without the flag the scene would
 * load (state 'loading'). WebGL support is mocked: jsdom has none.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./webgl', () => ({
  peekWebGLSupport: () => true,
  probeWebGL: () => Promise.resolve(true),
  supportsWebGL: () => true,
  prepareSpareContext: () => Promise.resolve(),
  drawingBufferSize: () => null,
}))
vi.mock('./lazyScenes', () => {
  const Host = () => null
  Host.preload = () => new Promise(() => {}) // never resolves: the test only looks at the decision
  return { SceneCanvasHost: Host }
})

const { SceneCanvas } = await import('./SceneCanvas')

function mockMatchMedia(reduce) {
  window.matchMedia = (query) => ({
    matches: reduce && query.includes('prefers-reduced-motion: reduce'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })
}

describe('reduced motion', () => {
  beforeEach(() => {
    window.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback
      }
      observe(node) {
        this.callback([{ isIntersecting: true, intersectionRatio: 1, target: node }])
      }
      disconnect() {}
      unobserve() {}
    }
  })
  afterEach(() => {
    cleanup()
    delete window.matchMedia
  })

  it('keeps the still and never mounts the scene', () => {
    mockMatchMedia(true)
    const Scene = vi.fn(() => null)
    const { container } = render(
      <SceneCanvas stillOnReducedMotion fallback={<img alt="Street poster" src="data:," />}>
        <Scene />
      </SceneCanvas>,
    )
    expect(container.firstChild.getAttribute('data-scene')).toBe('still')
    expect(container.querySelector('img[alt="Street poster"]')).toBeTruthy()
    expect(Scene).not.toHaveBeenCalled()
  })

  it('still loads the 3D when motion is allowed', () => {
    mockMatchMedia(false)
    const { container } = render(
      <SceneCanvas stillOnReducedMotion fallback={<img alt="Street poster" src="data:," />}>
        <span />
      </SceneCanvas>,
    )
    expect(container.firstChild.getAttribute('data-scene')).toBe('loading')
  })

  it('without the flag, a data scene keeps rendering its one still frame', () => {
    mockMatchMedia(true)
    const { container } = render(
      <SceneCanvas fallback={<img alt="Poster" src="data:," />}>
        <span />
      </SceneCanvas>,
    )
    expect(container.firstChild.getAttribute('data-scene')).toBe('loading')
  })
})
