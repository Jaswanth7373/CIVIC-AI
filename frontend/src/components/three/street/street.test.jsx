/**
 * The street's pure parts (layout, story timeline, camera path, framing), the category object mapping, the poster
 * fallback and the report form's category picker. The WebGL scene itself is checked by rendering it in a real
 * browser (e2e/scene-shot.mjs, e2e/scene-perf.mjs), not here: jsdom has no WebGL.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PerspectiveCamera, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CATEGORY_SPRITES, SCENE_POSTERS } from '@/data/sceneImages.generated'
import { CategoryPicker } from '@/pages/citizen/components/report/CategoryPicker'
import { objectKind } from '../categoryKinds'
import { CategoryObject } from '../CategoryObject'
import { posterFor } from '../posters'
import { StreetPoster } from '../StreetPoster'
import { PIN_SPOTS } from './framing'
import { EXTENT, FOOTPATH, ISSUES, ROAD, getStreet, seeded } from './layout'
import { BEATS, beatAt, beatCenter, cameraFor, cameraOnPath, stageState, storyState } from './timeline'

afterEach(cleanup)

describe('street layout', () => {
  it('is deterministic', () => {
    const a = seeded(5)
    const b = seeded(5)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
    expect(getStreet()).toBe(getStreet())
  })

  it('keeps buildings off the road and inside the diorama', () => {
    const { buildings } = getStreet()
    expect(buildings.length).toBeGreaterThan(10)
    for (const b of buildings) {
      expect(b.x - b.width / 2).toBeGreaterThanOrEqual(EXTENT.minX - 0.01)
      expect(b.x + b.width / 2).toBeLessThanOrEqual(EXTENT.maxX + 0.01)
      if (b.side === 'far') expect(b.z + b.depth / 2).toBeLessThanOrEqual(FOOTPATH.far[0] + 0.01)
      else expect(b.z - b.depth / 2).toBeGreaterThanOrEqual(FOOTPATH.near[1] - 0.01)
    }
  })

  it('places every issue on the street, the pothole on the road', () => {
    expect(ISSUES.map((i) => i.kind)).toEqual(['pothole', 'garbage', 'drain', 'streetlight'])
    expect(ISSUES[0].at[2]).toBeGreaterThan(ROAD.far)
    expect(ISSUES[0].at[2]).toBeLessThan(ROAD.near)
    ISSUES.forEach((issue) => {
      expect(issue.at[0]).toBeGreaterThan(EXTENT.minX)
      expect(issue.at[0]).toBeLessThan(EXTENT.maxX)
    })
  })
})

describe('story timeline', () => {
  it('maps progress to the five beats in order', () => {
    expect(BEATS).toEqual(['report', 'analyze', 'prioritize', 'route', 'verify'])
    expect(beatAt(0)).toBe('report')
    expect(beatAt(0.3)).toBe('analyze')
    expect(beatAt(0.5)).toBe('prioritize')
    expect(beatAt(0.7)).toBe('route')
    expect(beatAt(1)).toBe('verify')
    BEATS.forEach((beat) => expect(beatAt(beatCenter(beat))).toBe(beat))
  })

  it('runs report -> detect -> prioritise -> route -> resolve', () => {
    const start = storyState(0)
    expect(start.pin).toBe(0)
    expect(start.issues.every((s) => s.detected === 0 && s.resolved === 0)).toBe(true)
    expect(storyState(0.15).pin).toBe(1)
    expect(storyState(0.3).scan).not.toBeNull()
    const prioritised = storyState(0.6)
    expect(prioritised.scan).toBeNull()
    expect(prioritised.issues.every((s) => s.detected === 1 && s.priority === 1 && s.routed === 0)).toBe(true)
    expect(storyState(0.8).issues.every((s) => s.routed === 1 && s.resolved === 0)).toBe(true)
    expect(storyState(1).issues.every((s) => s.resolved === 1)).toBe(true)
  })

  it('never goes backwards within a channel as progress grows', () => {
    let previous = storyState(0)
    for (let p = 0.01; p <= 1; p += 0.01) {
      const next = storyState(p)
      next.issues.forEach((s, i) => {
        for (const key of ['detected', 'priority', 'routed', 'resolved']) expect(s[key]).toBeGreaterThanOrEqual(previous.issues[i][key] - 1e-9)
      })
      previous = next
    }
  })

  it('gives each stage its fixed state; reduced motion (time null) has no scan', () => {
    expect(stageState('hero', { time: null }).scan).toBeNull()
    expect(stageState('hero', { time: 1 }).scan).not.toBeNull()
    expect(stageState('calm').issues.every((s) => s.resolved === 1)).toBe(true)
    expect(stageState('card').issues.every((s) => s.resolved === 1)).toBe(true)
  })

  it('moves the camera smoothly along the story path (no jumps)', () => {
    let previous = cameraOnPath(0)
    for (let p = 0.005; p <= 1; p += 0.005) {
      const next = cameraOnPath(p)
      const jump = Math.hypot(...next.position.map((v, k) => v - previous.position[k]))
      // at most 5 m per half-percent of scroll (the scene eases the camera on top of this)
      expect(jump).toBeLessThan(5)
      previous = next
    }
    const calm0 = cameraFor('calm', { time: 0 })
    const calm1 = cameraFor('calm', { time: 1 })
    expect(calm0.position).not.toEqual(calm1.position)
    expect(cameraFor('hero', { progress: 1 }).position[1]).toBeGreaterThan(cameraFor('hero', { progress: 0 }).position[1])
  })
})

describe('dashboard card pins', () => {
  it('puts every pin spot inside the card view (16:10, centred framing), foot and head', () => {
    const shot = cameraFor('card', {})
    const camera = new PerspectiveCamera(30, 16 / 10, 0.1, 400)
    camera.position.set(...shot.position)
    camera.lookAt(new Vector3(...shot.target))
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
    PIN_SPOTS.forEach((spot) => {
      for (const lift of [0, 3.2]) {
        const p = new Vector3(spot[0], spot[1] + lift, spot[2]).project(camera)
        expect(Math.abs(p.x), `spot ${spot} x`).toBeLessThan(0.9)
        expect(Math.abs(p.y), `spot ${spot} y`).toBeLessThan(0.9)
      }
    })
  })

  it('keeps pins apart', () => {
    PIN_SPOTS.forEach((a, i) =>
      PIN_SPOTS.slice(i + 1).forEach((b) => expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeGreaterThan(4.5)),
    )
  })
})

describe('category objects', () => {
  it('has a render for every category the platform seeds', () => {
    for (const kind of ['pothole', 'garbage', 'drainage', 'streetlight', 'water_leak', 'open_manhole', 'road_crack', 'fallen_tree', 'other']) {
      expect(CATEGORY_SPRITES[kind]?.avif).toMatch(/\.avif 256w/)
    }
  })

  it('maps category names and slugs to objects', () => {
    expect(objectKind('pothole')).toBe('pothole')
    expect(objectKind('Street Light')).toBe('streetlight')
    expect(objectKind('Water Leak')).toBe('water_leak')
    expect(objectKind('open-manhole')).toBe('open_manhole')
    expect(objectKind('Sewage overflow')).toBe('drainage')
    expect(objectKind('Noise')).toBe('other')
    expect(objectKind(undefined)).toBe('other')
  })

  it('is decorative', () => {
    const { container } = render(<CategoryObject kind="pothole" size={64} />)
    expect(container.firstChild.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('img').getAttribute('alt')).toBe('')
  })
})

describe('<StreetPoster>', () => {
  it('has a day and a night still for every shot', () => {
    for (const shot of ['hero', 'calm', 'card', ...BEATS]) {
      for (const theme of ['light', 'dark']) expect(posterFor(shot, theme, 'wide')).toBeTruthy()
    }
    expect(Object.values(SCENE_POSTERS).every((p) => p.bytes < 200 * 1024)).toBe(true)
  })

  it('renders the themed still, eager when it is the priority image', () => {
    const { container } = render(<StreetPoster shot="hero" theme="dark" priority />)
    const img = container.querySelector('img')
    expect(img.getAttribute('data-poster')).toBe('hero-dark-wide')
    expect(img.getAttribute('loading')).toBe('eager')
    expect(img.getAttribute('fetchpriority')).toBe('high')
  })
})

describe('<CategoryPicker>', () => {
  const categories = [
    { slug: 'pothole', name: 'Pothole' },
    { slug: 'garbage', name: 'Garbage' },
  ]

  it('is a radio group with "let the AI decide" chosen by default', () => {
    render(<CategoryPicker categories={categories} value="" onChange={() => {}} />)
    expect(screen.getByRole('group', { name: /category/i })).toBeTruthy()
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(screen.getByRole('radio', { name: 'Let the AI decide' }).checked).toBe(true)
  })

  it('reports the slug of the chosen category', () => {
    const onChange = vi.fn()
    render(<CategoryPicker categories={categories} value="" onChange={onChange} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Garbage' }))
    expect(onChange).toHaveBeenCalledWith('garbage')
  })

  it('links the hint and the error to every choice', () => {
    render(<CategoryPicker categories={categories} value="pothole" onChange={() => {}} hint="A hint" error="Pick one" />)
    const radio = screen.getByRole('radio', { name: 'Pothole' })
    expect(radio.checked).toBe(true)
    const describedBy = radio.getAttribute('aria-describedby').split(' ')
    expect(describedBy).toHaveLength(2)
    expect(screen.getByRole('alert').textContent).toBe('Pick one')
  })
})
