/**
 * Shared helpers of the Vision workspace. Domain colours match the server-rendered panels
 * (backend ai/vision_v2/render.py, converted from BGR), so the interactive view and the downloads agree.
 */
export const DOMAIN_COLOURS = {
  roads: '#E87020',
  electricity: '#FFC800',
  streetlight: '#FAE65A',
  drainage: '#0B8EA8',
  water_supply: '#3B5BDB',
  waste: '#9C6B30',
  trees: '#2F9E44',
  public_infrastructure: '#9C36B5',
  flooding: '#00BFFF',
  traffic: '#DC3C3C',
  construction: '#808080',
  pollution: '#5A5A5A',
}

export const STATUS = {
  high_confidence: { label: 'High confidence', tone: 'green' },
  needs_review: { label: 'Needs review', tone: 'yellow' },
  unidentified: { label: 'Unidentified', tone: 'slate' },
}

export const ANALYSIS_STATUS = {
  queued: { label: 'Queued', tone: 'blue' },
  running: { label: 'Analysing', tone: 'blue' },
  done: { label: 'Done', tone: 'green' },
  failed: { label: 'Failed', tone: 'red' },
}

export const REVIEW_STATUS = {
  pending: { label: 'Not reviewed', tone: 'neutral' },
  verified: { label: 'Verified', tone: 'green' },
  corrected: { label: 'Corrected', tone: 'violet' },
  rejected: { label: 'Rejected', tone: 'red' },
}

export const PANEL_LABELS = {
  original: 'Original',
  boxes: 'Bounding boxes',
  segmentation: 'Segmentation',
  damage: 'Damage regions',
  ground_truth: 'Ground truth',
}

export function domainColour(domain) {
  return DOMAIN_COLOURS[domain] ?? '#AAAAAA'
}

export function percent(value, digits = 0) {
  if (value == null || Number.isNaN(Number(value))) return '-'
  return `${(Number(value) * 100).toFixed(digits)}%`
}

export function score(value) {
  if (value == null || Number.isNaN(Number(value))) return '-'
  return Number(value).toFixed(2)
}

/** `{domain key: label}` from the /vision/models/ taxonomy. */
export function domainLabels(models) {
  return Object.fromEntries((models?.domains ?? []).map((domain) => [domain.key, domain.label]))
}

/** Every object of the taxonomy as select options, grouped by domain label. */
export function objectOptions(models) {
  return (models?.domains ?? []).flatMap((domain) =>
    domain.objects.map((object) => ({ value: object.key, label: `${domain.label}: ${object.label}` })),
  )
}

export function isFinished(analysis) {
  return analysis?.status === 'done' || analysis?.status === 'failed'
}
