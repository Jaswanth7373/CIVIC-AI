/**
 * Step 2 helpers: the photo description is built only from the analysis result, "Describe from photo" fills or
 * appends and can be undone, and voice input dictates in the language the citizen picks.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DescribeFromPhoto } from './DescribeFromPhoto'
import { describePhoto } from './describePhoto'
import { firstErrorElementId, initialReport, validateStep, STEP_INDEX } from './reportForm'
import { SPEECH_LANGUAGES } from './speechLanguages'
import { QualityAdvice } from './PhotoInsights'
import { VoiceInput } from './VoiceInput'

afterEach(cleanup)

const CATEGORIES = [
  { slug: 'pothole', name: 'Potholes' },
  { slug: 'garbage', name: 'Garbage / Waste' },
]

const RESULT = {
  is_demo: false,
  category: { slug: 'pothole', name: 'Potholes' },
  vision: {
    primary_category: 'pothole',
    visual_severity: 0.72,
    detections: [
      { category: 'pothole', name: 'pothole', confidence: 0.81, box: [0.05, 0.4, 0.3, 0.9], area_ratio: 0.12, is_defect: true },
      { category: 'garbage', name: 'garbage heap', confidence: 0.4, box: [0.7, 0.5, 0.95, 0.9], area_ratio: 0.05, is_defect: true },
    ],
    scene: { status: 'ok', counts: { people: 2, vehicles: 1 } },
    is_emergency: false,
  },
}

describe('firstErrorElementId', () => {
  it('names the topmost missing field: the description first, then the map pin', () => {
    const form = initialReport()
    expect(firstErrorElementId(validateStep(STEP_INDEX.details, form))).toBe('report-description')
    const described = { ...form, description: 'Deep pothole near the bus stop' }
    expect(firstErrorElementId(validateStep(STEP_INDEX.details, described))).toBe('report-location')
  })

  it('follows the order on the page, not the order of the errors, and ignores unknown fields', () => {
    expect(firstErrorElementId({ pincode: 'x', title: 'x', incident_at: 'x' })).toBe('report-incident')
    expect(firstErrorElementId({ non_field_errors: 'x' })).toBeNull()
    expect(firstErrorElementId({})).toBeNull()
  })
})

describe('describePhoto', () => {
  it('describes the category, place, size, severity, other issues and people nearby', () => {
    expect(describePhoto(RESULT, CATEGORIES)).toBe(
      'Type of problem: Potholes. Pothole on the left of the picture. It takes up a fair part of the photo. '
        + 'The visible damage looks serious. The photo also shows garbage heap. '
        + 'There are 2 people and 1 vehicle close to it, so it may be a risk to them.',
    )
  })

  it('leaves out what the analysis did not return and invents nothing', () => {
    const text = describePhoto({ category: { slug: 'pothole', name: 'Potholes' }, vision: { detections: [] } }, CATEGORIES)
    expect(text).toBe('Type of problem: Potholes.')
    expect(text).not.toMatch(/%|\d/)
  })

  it('adds the safety message only for an emergency, and is empty without a vision result', () => {
    const emergency = { ...RESULT, vision: { ...RESULT.vision, is_emergency: true, safety_message: 'Keep people away from the open manhole.' } }
    expect(describePhoto(emergency, CATEGORIES)).toMatch(/Keep people away from the open manhole\.$/)
    expect(describePhoto(null, CATEGORIES)).toBe('')
    expect(describePhoto({ category: RESULT.category }, CATEGORIES)).toBe('')
  })
})

describe('DescribeFromPhoto', () => {
  const photo = new File(['x'], 'p.jpg', { type: 'image/jpeg' })

  it('is hidden without a photo and waits while the photo is read', () => {
    const { rerender } = render(<DescribeFromPhoto image={null} suggestion={{ status: 'idle' }} description="" maxLength={2000} onDescription={() => {}} />)
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<DescribeFromPhoto image={photo} suggestion={{ status: 'waiting' }} description="" maxLength={2000} onDescription={() => {}} />)
    expect(screen.getByRole('button', { name: /Reading the photo/ }).disabled).toBe(true)
  })

  it('fills an empty description, appends to text, says it is a draft and can undo', () => {
    const onDescription = vi.fn()
    const props = { image: photo, suggestion: { status: 'done', result: { ...RESULT, is_demo: true } }, categories: CATEGORIES, maxLength: 2000, onDescription }
    const { rerender } = render(<DescribeFromPhoto {...props} description="" />)
    fireEvent.click(screen.getByRole('button', { name: 'Describe from photo' }))
    expect(onDescription).toHaveBeenLastCalledWith(expect.stringMatching(/^Type of problem: Potholes\./))
    expect(screen.getByRole('status').textContent).toMatch(/Check it and change anything that is wrong.*Demo AI Mode is on/)

    rerender(<DescribeFromPhoto {...props} description="Near the bus stop." />)
    fireEvent.click(screen.getByRole('button', { name: 'Describe from photo' }))
    expect(onDescription).toHaveBeenLastCalledWith(expect.stringMatching(/^Near the bus stop\.\n\nType of problem/))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onDescription).toHaveBeenLastCalledWith('Near the bus stop.')
  })

  it('offers to read the photo again after a failure', () => {
    const retry = vi.fn()
    render(<DescribeFromPhoto image={photo} suggestion={{ status: 'error', retry }} description="" maxLength={2000} onDescription={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Read the photo again' }))
    expect(retry).toHaveBeenCalled()
  })
})

describe('VoiceInput', () => {
  let instances
  beforeEach(() => {
    instances = []
    window.localStorage.clear()
    window.webkitSpeechRecognition = class {
      constructor() {
        instances.push(this)
      }
      start() {}
      stop() {
        this.onend?.()
      }
      abort() {}
    }
  })
  afterEach(() => {
    delete window.webkitSpeechRecognition
  })

  it('offers English and ten Indian languages', () => {
    render(<VoiceInput onText={() => {}} />)
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(11)
    expect(SPEECH_LANGUAGES.filter((item) => item.code !== 'en-IN')).toHaveLength(10)
    expect(options.map((option) => option.value)).toEqual(expect.arrayContaining(['hi-IN', 'te-IN', 'ta-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'bn-IN', 'gu-IN', 'pa-IN', 'ur-IN']))
  })

  it('listens in the chosen language, shows words live and appends finished phrases', () => {
    const onText = vi.fn()
    render(<VoiceInput onText={onText} />)
    fireEvent.change(screen.getByLabelText('I will speak in'), { target: { value: 'ta-IN' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speak' }))
    const recognition = instances.at(-1)
    expect(recognition.lang).toBe('ta-IN')
    expect(window.localStorage.getItem('civicai:speech-language')).toBe('ta-IN')

    const result = (text, isFinal) => Object.assign([{ transcript: text }], { isFinal })
    act(() => recognition.onresult({ resultIndex: 0, results: [result('சாலையில் பெரிய', false)] }))
    expect(screen.getByText('சாலையில் பெரிய')).toBeTruthy()
    act(() => recognition.onresult({ resultIndex: 0, results: [result('சாலையில் பெரிய குழி', true)] }))
    expect(onText).toHaveBeenCalledWith('சாலையில் பெரிய குழி')
  })

  it('explains an unsupported language in words', () => {
    render(<VoiceInput onText={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Speak' }))
    act(() => instances.at(-1).onerror({ error: 'language-not-supported' }))
    expect(screen.getByRole('alert').textContent).toMatch('This browser cannot recognise that language')
  })

  it('is hidden where the browser has no speech recognition', () => {
    delete window.webkitSpeechRecognition
    const { container } = render(<VoiceInput onText={() => {}} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('QualityAdvice', () => {
  const small = { code: 'low_resolution', level: 'warning', message: 'The photo has a low resolution.' }
  const nothing = { code: 'no_issue', level: 'warning', message: 'No civic problem is clearly visible.' }

  it('says first that nothing is wrong when no problem was found, also next to a quality hint', () => {
    render(<QualityAdvice gate={{ issues: [small, nothing] }} />)
    expect(screen.getByText('No problem found in this photo')).toBeTruthy()
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([nothing.message, small.message])
  })

  it('asks for a new photo instead when the photo cannot be judged', () => {
    render(<QualityAdvice gate={{ issues: [{ ...small, level: 'retake' }, nothing] }} />)
    expect(screen.getByText('Please take the photo again')).toBeTruthy()
    expect(screen.queryByText('No problem found in this photo')).toBeNull()
  })
})
