/**
 * describePhoto(result, categories) - a draft description of the problem, written only from what the photo
 * analysis (POST /api/ai/classify/, run on our own server) actually returned:
 * - the category and the main detection (its name, where it sits in the picture, how much of it it fills),
 * - the visual severity score, other problems found in the same photo,
 * - the people / vehicles the scene detector counted near it, and the engine's own safety message.
 *
 * Nothing is invented: a field the analysis did not return is simply left out, and no confidence numbers are
 * written into the citizen's text. Returns '' when there is nothing to describe (no vision result).
 */

const capitalise = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '')

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`
}

function categoryName(slug, categories, fallback) {
  const match = (categories ?? []).find((item) => item.slug === slug)
  return match?.name ?? fallback ?? ''
}

/** "on the left" / "in the middle" / "on the right" of the picture, from a normalised [x1, y1, x2, y2] box. */
function placeInPicture(box, areaRatio) {
  if (!Array.isArray(box) || box.length !== 4) return ''
  if (areaRatio >= 0.6) return 'filling most of the picture'
  const centre = (Number(box[0]) + Number(box[2])) / 2
  if (!Number.isFinite(centre)) return ''
  if (centre < 0.36) return 'on the left of the picture'
  if (centre > 0.64) return 'on the right of the picture'
  return 'in the middle of the picture'
}

function sizeInPicture(areaRatio) {
  if (!Number.isFinite(areaRatio) || areaRatio <= 0 || areaRatio >= 0.6) return ''
  if (areaRatio < 0.08) return 'It takes up a small part of the photo.'
  if (areaRatio < 0.3) return 'It takes up a fair part of the photo.'
  return 'It takes up a large part of the photo.'
}

function severityWords(score) {
  if (!Number.isFinite(score)) return ''
  if (score < 0.35) return 'The visible damage looks minor.'
  if (score < 0.65) return 'The visible damage looks moderate.'
  return 'The visible damage looks serious.'
}

export function describePhoto(result, categories) {
  const vision = result?.vision
  if (!vision) return ''
  const slug = result?.category?.slug || vision.primary_category || vision.category
  const name = categoryName(slug, categories, result?.category?.name)
  const defects = (vision.detections ?? [])
    .filter((item) => item && item.is_defect !== false)
    .sort((a, b) => (Number(b.confidence) || 0) - (Number(a.confidence) || 0))
  const main = defects.find((item) => item.category === slug) ?? defects[0]

  const sentences = []
  if (name) sentences.push(`Type of problem: ${name}.`)
  if (main?.name) {
    const where = placeInPicture(main.box ?? main.bbox, Number(main.area_ratio))
    sentences.push(`${capitalise(main.name)} ${where || 'in the photo'}.`)
    const size = sizeInPicture(Number(main.area_ratio))
    if (size) sentences.push(size)
  }
  const severity = severityWords(Number(vision.visual_severity))
  if (severity && main) sentences.push(severity)

  const others = [...new Set(defects.filter((item) => item !== main && item.category !== main?.category).map((item) => item.name).filter(Boolean))]
  if (others.length) sentences.push(`The photo also shows ${others.slice(0, 3).join(', ')}.`)

  const counts = vision.scene?.status === 'ok' ? vision.scene.counts ?? {} : {}
  const near = []
  if (counts.people > 0) near.push(plural(counts.people, 'person', 'people'))
  if (counts.vehicles > 0) near.push(plural(counts.vehicles, 'vehicle', 'vehicles'))
  if (near.length) sentences.push(`There ${counts.people === 1 && !counts.vehicles ? 'is' : 'are'} ${near.join(' and ')} close to it, so it may be a risk to them.`)

  if (vision.is_emergency && vision.safety_message) sentences.push(String(vision.safety_message).trim())
  return sentences.join(' ')
}

export default describePhoto
