import { describe, expect, it } from 'vitest'
import { photoObjects } from './aiUtils'

describe('photoObjects', () => {
  const area = { label: 'garbage', box: [0.1, 0.5, 0.8, 0.7] }
  const bag = { label: 'plastic bag', box: [0.2, 0.5, 0.3, 0.6], source: 'description' }

  it('adds the described things, without the category area a second time', () => {
    const grounding = { objects: [{ label: 'garbage pile', box: area.box, source: 'category' }, bag] }
    expect(photoObjects({ detected_objects: [area], analysis_report: { grounding } })).toEqual([area, bag])
  })

  it('works for complaints without a photo check or without an analysis', () => {
    expect(photoObjects({ detected_objects: [area], analysis_report: {} })).toEqual([area])
    expect(photoObjects(null)).toEqual([])
  })
})
