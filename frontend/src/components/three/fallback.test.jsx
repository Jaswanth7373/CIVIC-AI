/**
 * The 3D fallback rules: which devices get the still image instead of WebGL, and that a scene without WebGL
 * shows its poster and never mounts the canvas content.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SceneCanvas } from './SceneCanvas'
import { detectBaseTier } from './useSceneQuality'
import { getWebGLSupport, supportsWebGL } from './webgl'

function withNavigator(values, run) {
  const saved = {}
  for (const [key, value] of Object.entries(values)) {
    saved[key] = Object.getOwnPropertyDescriptor(window.navigator, key)
    Object.defineProperty(window.navigator, key, { value, configurable: true })
  }
  try {
    return run()
  } finally {
    for (const key of Object.keys(values)) {
      if (saved[key]) Object.defineProperty(window.navigator, key, saved[key])
      else delete window.navigator[key]
    }
  }
}

describe('quality tier from device hints', () => {
  it('gives a strong desktop the high tier', () => {
    expect(withNavigator({ hardwareConcurrency: 8, deviceMemory: 8 }, () => detectBaseTier('desktop|0'))).toBe('high')
  })

  it('gives an ordinary laptop the medium tier', () => {
    expect(withNavigator({ hardwareConcurrency: 4, deviceMemory: 8 }, () => detectBaseTier('desktop|0'))).toBe('medium')
  })

  it('sends low-end phones, two-core machines and Save-Data to the still image', () => {
    expect(withNavigator({ hardwareConcurrency: 4, deviceMemory: 4 }, () => detectBaseTier('phone|1'))).toBe('low')
    expect(withNavigator({ hardwareConcurrency: 8, deviceMemory: 2 }, () => detectBaseTier('phone|1'))).toBe('low')
    expect(withNavigator({ hardwareConcurrency: 2 }, () => detectBaseTier('desktop|0'))).toBe('low')
    expect(
      withNavigator({ hardwareConcurrency: 8, deviceMemory: 8, connection: { saveData: true } }, () => detectBaseTier('desktop|0')),
    ).toBe('low')
  })

  it('gives capable phones the medium tier', () => {
    expect(withNavigator({ hardwareConcurrency: 8, deviceMemory: 6 }, () => detectBaseTier('phone|1'))).toBe('medium')
  })
})

describe('no WebGL', () => {
  afterEach(cleanup)

  it('reports WebGL as unsupported when no context can be created (jsdom has none)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(supportsWebGL()).toBe(false)
    expect(getWebGLSupport().webgl2).toBe(false)
  })

  it('shows the poster and never mounts the 3D content', () => {
    const Scene = vi.fn(() => <span>3D</span>)
    render(
      <SceneCanvas fallback={<img alt="City poster" src="data:," />}>
        <Scene />
      </SceneCanvas>,
    )
    expect(screen.getByAltText('City poster')).toBeTruthy()
    expect(screen.queryByText('3D')).toBeNull()
    expect(Scene).not.toHaveBeenCalled()
  })
})
