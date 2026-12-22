/**
 * The report explains itself: review reasons, safety, photo quality, other issues and the two image checks come from
 * `analysis_report`; an older prediction without it still shows the generic review notice.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AIAnalysisPanel } from './AIAnalysisPanel'

beforeAll(() => {
  // jsdom has no IntersectionObserver (used by the grow-in animations)
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return [] }
  }
})
afterEach(cleanup)

const BASE = {
  image_category: 'water_leak', image_confidence: 0.82, text_category: 'drainage', text_confidence: 0.6,
  final_category: { id: 1, name: 'Water leak', slug: 'water_leak' }, final_category_slug: 'water_leak',
  multimodal_confidence: 0.55, severity: 'medium', severity_score: 0.5, probabilities: {}, needs_review: true,
  model_mode: 'production', is_demo: false,
}

const renderPanel = (prediction) => render(
  <MemoryRouter>
    <AIAnalysisPanel prediction={prediction} />
  </MemoryRouter>,
)

describe('<AIAnalysisPanel> analysis report', () => {
  it('lists why it needs review and what the photo check found', () => {
    renderPanel({
      ...BASE,
      analysis_report: {
        review_reasons: ['image and text disagree'],
        photo: {
          quality_issues: [{ code: 'blurry', level: 'retake', message: 'The photo is blurry.' }],
          other_issues: [{ category: 'garbage', confidence: 0.41 }],
          safety: { is_emergency: true, reasons: ['open manhole'], message: 'Keep a safe distance.' },
          checks: { agrees: false, learned_top: 'water_leak', zero_shot_top: 'drainage' },
          review_reasons: ['image confidence 40% is below 75%'],
          photos: 1, photos_consistent: true,
        },
      },
    })
    expect(screen.getByText('image and text disagree')).toBeTruthy()
    expect(screen.getByText('Possible safety risk')).toBeTruthy()
    expect(screen.getByText('Keep a safe distance.', { exact: false })).toBeTruthy()
    expect(screen.getByText('The photo is blurry.')).toBeTruthy()
    expect(screen.getByText('Retake')).toBeTruthy()
    expect(screen.getByText('Garbage', { exact: false })).toBeTruthy()
    expect(screen.getByText(/Labelled example photos point to Water leak, text descriptions to Drainage/)).toBeTruthy()
    expect(screen.getByText('image confidence 40% is below 75%')).toBeTruthy()
  })

  it('falls back to the generic notice for predictions without a report', () => {
    renderPanel(BASE)
    expect(screen.getByText(/The photo and the description disagree, or the confidence is low/)).toBeTruthy()
    expect(screen.queryByText('Photo check')).toBeNull()
    expect(screen.queryByText('Possible safety risk')).toBeNull()
  })
})
