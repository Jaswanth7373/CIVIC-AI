/**
 * The photo pipeline's guarantees: every generated photo has alt text, AVIF + WebP sources, a placeholder and a
 * credit with a licence; <Photo> reserves its space (width/height) and lazy-loads unless it is the priority photo.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PHOTO_CREDITS, PHOTOS } from '@/data/photos.generated'
import { PhotoCredits } from '@/pages/public/components/PhotoCredits'
import { Photo } from './Photo'

afterEach(cleanup)

describe('generated photo data', () => {
  it('gives every photo alt text, both formats, a placeholder and a credit', () => {
    const ids = Object.keys(PHOTOS)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      const photo = PHOTOS[id]
      expect(photo.alt.length).toBeGreaterThan(10)
      expect(photo.avif).toMatch(/\.avif \d+w/)
      expect(photo.webp).toMatch(/\.webp \d+w/)
      expect(photo.placeholder).toMatch(/^data:image\/jpeg;base64,/)
      expect(photo.credit).toMatch(/ by .+, CC/)
      expect(PHOTO_CREDITS.some((credit) => credit.id === id)).toBe(true)
    }
  })

  it('records a reusable licence and a source for every credit', () => {
    for (const credit of PHOTO_CREDITS) {
      expect(credit.license).toMatch(/^(CC0|CC BY(-SA)? \d\.\d|Public domain)/)
      expect(credit.source_url).toMatch(/^https:\/\//)
      expect(credit.author).toBeTruthy()
    }
  })
})

describe('<Photo>', () => {
  it('renders AVIF and WebP sources and a lazy image with explicit size', () => {
    const { container } = render(<Photo id="street-autos" sizes="50vw" />)
    const img = screen.getByRole('img', { name: PHOTOS['street-autos'].alt })
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('width')).toBe(String(PHOTOS['street-autos'].width))
    expect(img.getAttribute('height')).toBe(String(PHOTOS['street-autos'].height))
    const types = [...container.querySelectorAll('source')].map((source) => source.getAttribute('type'))
    expect(types).toEqual(['image/avif', 'image/webp'])
  })

  it('loads the priority photo eagerly with high fetch priority', () => {
    render(<Photo id="hero-skyline" priority />)
    const img = screen.getByRole('img', { name: PHOTOS['hero-skyline'].alt })
    expect(img.getAttribute('loading')).toBe('eager')
    expect(img.getAttribute('fetchpriority')).toBe('high')
  })

  it('renders nothing for an unknown id', () => {
    const { container } = render(<Photo id="missing" />)
    expect(container.innerHTML).toBe('')
  })
})

describe('<PhotoCredits>', () => {
  it('lists every credit with links to its source and licence', () => {
    render(<PhotoCredits />)
    expect(screen.getAllByRole('listitem')).toHaveLength(PHOTO_CREDITS.length)
    const first = PHOTO_CREDITS[0]
    expect(screen.getAllByRole('link', { name: first.title })[0].getAttribute('href')).toBe(first.source_url)
  })
})
