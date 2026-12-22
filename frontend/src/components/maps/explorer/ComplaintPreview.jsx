/**
 * ComplaintPreview - the popup body for a complaint pin of the explorer. Pins from /complaints/geo/ carry only
 * the fields the map draws, so the details (number, title, badges, photo) are fetched when the pin is opened.
 * Resolved complaints show their before / after photos side by side (from the resolution evidence).
 *
 * Props: point (a decoded geo row `{id, lat, lng, status, ...}`), basePath (link to the complaint page),
 * onDirections(point) (optional "Directions" button).
 */
import { Navigation } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Spinner } from '@/components/ui/Spinner'
import { complaintService } from '@/services/complaintService'
import { isCancelError } from '@/utils/errors'
import { ComplaintPopupContent } from '../ComplaintMap'

const CLOSED = new Set(['resolved', 'closed', 'verified'])

export function ComplaintPreview({ point, basePath, onDirections }) {
  const [state, setState] = useState({ id: null, detail: null, failed: false })
  useEffect(() => {
    const controller = new AbortController()
    complaintService
      .get(point.id, { signal: controller.signal })
      .then((detail) => setState({ id: point.id, detail, failed: false }))
      .catch((error) => {
        if (!isCancelError(error)) setState({ id: point.id, detail: null, failed: true })
      })
    return () => controller.abort()
  }, [point.id])

  const ready = state.id === point.id
  const detail = ready ? state.detail : null
  const evidence = (detail?.evidence ?? []).find((item) => item.after_image)
  const before = evidence?.before_image || detail?.images?.[0]?.url || detail?.thumbnail
  const after = evidence?.after_image

  return (
    <div className="w-64 max-w-full space-y-2">
      {!ready ? (
        <p className="m-0! flex items-center gap-2 text-sm text-ink-3">
          <Spinner size="xs" decorative /> Loading complaint…
        </p>
      ) : null}
      {ready && state.failed ? <p className="m-0! text-sm text-ink-2">This complaint could not be loaded.</p> : null}
      {detail ? (
        <>
          {after && CLOSED.has(detail.status) ? (
            <figure className="m-0! grid grid-cols-2 gap-1">
              {[
                ['Before', before],
                ['After', after],
              ].map(([label, src]) => (
                <div key={label} className="relative">
                  {src ? <img src={src} alt={`${label} the repair`} loading="lazy" className="h-20 w-full rounded-md bg-sunken object-cover" /> : <div className="h-20 rounded-md bg-sunken" />}
                  <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[10px] font-semibold text-white">{label}</span>
                </div>
              ))}
            </figure>
          ) : null}
          <ComplaintPopupContent point={after && CLOSED.has(detail.status) ? { ...detail, thumbnail: null } : detail} basePath={basePath} />
        </>
      ) : null}
      {onDirections ? (
        <button
          type="button"
          onClick={() => onDirections(point)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-semibold text-ink hover:bg-surface-2 pointer-coarse:min-h-11"
        >
          <Navigation aria-hidden className="size-3.5" /> Directions
        </button>
      ) : null}
    </div>
  )
}

export default ComplaintPreview
