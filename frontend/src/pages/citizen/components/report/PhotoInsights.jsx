/**
 * What the AI saw in the photo, shown under the photo while the citizen is still reporting
 * (POST /api/ai/classify/ - nothing is stored yet):
 *
 * - EmergencyBanner: a danger to life (live wire, fallen pole, open manhole, fire ...) found in the photo or the
 *   description. Safety advice with 112 comes first; the report still goes through and is marked critical.
 * - QualityAdvice: the photo-quality gate's retake / warning messages (blurry, dark, too small, screenshot), and
 *   "No problem found in this photo" when everything in it looks in good order.
 * - DetectionPreview: the photo with the AI's issue regions drawn on it (boxes are approximate CLIP regions or
 *   detector boxes, normalised 0..1). Context objects (an intact pole, a car) are never drawn as issues.
 * - SecondaryIssues: other issues in the same photo that belong to another department; ticking one files a
 *   linked complaint (same photos, shared group id) when the report is submitted.
 * - ExtraPhotos: up to four more photos of the same problem (other angles, a close-up).
 */
import { AlertTriangle, Camera, ImagePlus, Phone, X } from 'lucide-react'
import { useId } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Checkbox } from '@/components/ui/Checkbox'
import { useI18n } from '@/hooks/useI18n'
import { cn } from '@/utils/cn'
import { formatPercent } from '@/utils/format'
import { MAX_EXTRA_PHOTOS } from './reportForm'
import { useObjectUrl } from './useObjectUrl'

function categoryName(slug, categories) {
  const match = (categories ?? []).find((category) => category.slug === slug)
  return match?.name ?? String(slug ?? '').replace(/_/g, ' ')
}

export function EmergencyBanner({ emergency, className }) {
  const { t } = useI18n()
  if (!emergency?.is_emergency) return null
  return (
    <Alert tone="danger" icon={AlertTriangle} title={t('This looks dangerous')} className={className}>
      <p>{emergency.safety_message || 'Stay away from the hazard and keep others away.'}</p>
      <p className="mt-1.5 flex items-center gap-1.5 font-semibold text-ink">
        <Phone aria-hidden className="size-4" />
        <a href="tel:112" className="underline">
          {t('If anyone is in danger, call 112 now.')}
        </a>
      </p>
      {emergency.reasons?.length ? (
        <p className="mt-1.5 text-xs text-ink-3">Why: {emergency.reasons.join('; ')}</p>
      ) : null}
    </Alert>
  )
}

export function QualityAdvice({ gate, className }) {
  const { t } = useI18n()
  const issues = Array.isArray(gate?.issues) ? gate.issues : []
  if (!issues.length) return null
  const retake = issues.some((issue) => issue.level === 'retake')
  const nothingFound = !retake && issues.some((issue) => issue.code === 'no_issue')
  const sorted = nothingFound ? [...issues].sort((a, b) => (b.code === 'no_issue') - (a.code === 'no_issue')) : issues
  return (
    <Alert
      tone={retake ? 'warning' : 'info'}
      icon={Camera}
      title={t(retake ? 'Please take the photo again' : nothingFound ? 'No problem found in this photo' : 'The photo could be clearer')}
      className={className}
    >
      <ul className="list-disc space-y-0.5 pl-4">
        {sorted.map((issue) => (
          <li key={issue.code}>{issue.message}</li>
        ))}
      </ul>
      {retake ? (
        <p className="mt-1.5 text-xs text-ink-3">
          You can still submit. An officer will then check the photo instead of the AI routing it.
        </p>
      ) : null}
    </Alert>
  )
}

export function DetectionPreview({ src, detections, categories, className }) {
  const boxes = (Array.isArray(detections) ? detections : []).filter(
    (detection) => Array.isArray(detection.box) && detection.box.length === 4,
  )
  if (!src || !boxes.length) return null
  return (
    <figure className={cn('space-y-1.5', className)}>
      <div className="relative overflow-hidden rounded-xl border border-line bg-surface-2">
        <img src={src} alt="Your photo with the issues the AI found outlined" className="block h-auto w-full" />
        {boxes.slice(0, 6).map((detection, index) => {
          const [x1, y1, x2, y2] = detection.box
          return (
            <div
              key={`${detection.label}-${index}`}
              className={cn(
                'pointer-events-none absolute rounded-md border-2',
                detection.emergency ? 'border-hazard-500' : index === 0 ? 'border-sign-500' : 'border-marking-500',
              )}
              style={{
                left: `${x1 * 100}%`,
                top: `${y1 * 100}%`,
                width: `${Math.max(0, x2 - x1) * 100}%`,
                height: `${Math.max(0, y2 - y1) * 100}%`,
              }}
            >
              <span className="absolute left-0 top-0 max-w-full truncate rounded-br-md bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white">
                {detection.name || categoryName(detection.category, categories)} {formatPercent(detection.confidence)}
              </span>
            </div>
          )
        })}
      </div>
      <figcaption className="text-xs text-ink-3">
        Outlined areas are approximate. Things that are not a problem (an intact pole, a parked car) are not
        marked.
      </figcaption>
    </figure>
  )
}

export function SecondaryIssues({ secondary, primary, linked, onToggle, categories, className }) {
  const { t } = useI18n()
  const items = (Array.isArray(secondary) ? secondary : []).filter(
    (item) => item.category && item.category !== primary && item.category !== 'other',
  )
  if (!items.length) return null
  return (
    <fieldset className={cn('rounded-xl border border-line px-4 py-3', className)}>
      <legend className="px-1 text-sm font-semibold text-ink">{t('Also in this photo')}</legend>
      <p className="text-xs text-ink-2">
        Tick an issue to report it to its department as well. It is filed as a linked complaint with the same photos.
      </p>
      <div className="mt-2 space-y-1">
        {items.slice(0, 3).map((item) => (
          <Checkbox
            key={item.category}
            checked={linked.includes(item.category)}
            onCheckedChange={(checked) => onToggle(item.category, checked)}
            label={categoryName(item.category, categories)}
            description={`${item.label ? `${String(item.label).replace(/_/g, ' ')}, ` : ''}${formatPercent(item.confidence)} confidence`}
          />
        ))}
      </div>
    </fieldset>
  )
}

function ExtraThumb({ file, onRemove }) {
  const url = useObjectUrl(file)
  return (
    <li className="relative size-20 overflow-hidden rounded-lg border border-line bg-surface-2">
      {url ? <img src={url} alt="" className="size-full object-cover" /> : null}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${file.name || 'photo'}`}
        className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-black/70 text-white"
      >
        <X aria-hidden className="size-3.5" />
      </button>
    </li>
  )
}

export function ExtraPhotos({ files, onChange, accept, maxSizeMB, className }) {
  const { t } = useI18n()
  const inputId = useId()
  const list = Array.isArray(files) ? files : []
  const room = MAX_EXTRA_PHOTOS - list.length
  const add = (event) => {
    const picked = Array.from(event.target.files ?? []).filter(
      (file) => file.type.startsWith('image/') && (!maxSizeMB || file.size <= maxSizeMB * 1024 * 1024),
    )
    event.target.value = ''
    if (picked.length) onChange([...list, ...picked].slice(0, MAX_EXTRA_PHOTOS))
  }
  return (
    <div className={cn('space-y-2', className)}>
      <p className="text-sm font-medium text-ink">
        {t('More photos')} <span className="font-normal text-ink-3">(optional, up to {MAX_EXTRA_PHOTOS})</span>
      </p>
      <ul className="flex flex-wrap gap-2">
        {list.map((file, index) => (
          <ExtraThumb
            key={`${file.name}:${file.size}:${file.lastModified}:${index}`}
            file={file}
            onRemove={() => onChange(list.filter((_, position) => position !== index))}
          />
        ))}
        {room > 0 ? (
          <li>
            <label
              htmlFor={inputId}
              className="grid size-20 cursor-pointer place-items-center rounded-lg border border-dashed border-line-strong text-ink-3 hover:text-ink"
            >
              <ImagePlus aria-hidden className="size-5" />
              <span className="sr-only">Add another photo</span>
            </label>
            <input id={inputId} type="file" accept={accept} multiple capture="environment" className="sr-only" onChange={add} />
          </li>
        ) : null}
      </ul>
      <p className="text-xs text-ink-3">Another angle or a close-up helps the officer, and the AI checks every photo.</p>
    </div>
  )
}
