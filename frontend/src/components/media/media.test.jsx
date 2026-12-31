/**
 * The real photographs that replace every drawing and 3D render: StreetPhoto (backgrounds), CategoryObject (category
 * tiles) and the category picker built on them.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PHOTOS } from '@/data/photos.generated'
import { CategoryPicker } from '@/pages/citizen/components/report/CategoryPicker'
import { objectKind } from '@/components/media/categoryKinds'
import { CategoryObject } from '@/components/media/CategoryObject'
import { StreetPhoto } from './StreetPhoto'
import { SHOT_PHOTOS } from './streetShots'

afterEach(cleanup)

describe('<StreetPhoto>', () => {
  it('has a real photograph for every shot', () => {
    for (const shot of ['hero', 'calm', 'card', 'report', 'analyze', 'prioritize', 'route', 'verify', 'zone', 'city']) {
      expect(PHOTOS[SHOT_PHOTOS[shot].id]).toBeTruthy()
    }
  })

  it('renders the photo, eager when it is the priority image, and is decorative', () => {
    const { container } = render(<StreetPhoto shot="hero" priority />)
    const img = container.querySelector('img')
    expect(img.getAttribute('src')).toBe(PHOTOS['hero-skyline'].fallback)
    expect(img.getAttribute('loading')).toBe('eager')
    expect(img.getAttribute('fetchpriority')).toBe('high')
    expect(img.getAttribute('alt')).toBe('')
    expect(container.firstChild.getAttribute('aria-hidden')).toBe('true')
  })

  it('forces the dusk grade only when asked', () => {
    const { container } = render(<StreetPhoto shot="calm" theme="dark" />)
    expect(container.firstChild.className).toContain('street-photo-dark')
  })
})

describe('category objects', () => {
  it('shows a real photograph for every category the platform seeds', () => {
    for (const kind of ['pothole', 'garbage', 'drainage', 'streetlight', 'water_leak', 'open_manhole', 'road_crack', 'fallen_tree', 'other']) {
      const { container, unmount } = render(<CategoryObject kind={kind} />)
      const img = container.querySelector('img')
      expect(Object.values(PHOTOS).some((photo) => photo.fallback === img?.getAttribute('src'))).toBe(true)
      unmount()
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
