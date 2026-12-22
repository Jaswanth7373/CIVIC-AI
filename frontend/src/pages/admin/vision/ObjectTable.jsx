/**
 * ObjectTable - the object-level results with human verification. Selecting a row highlights the object on the
 * photo (and clicking a shape on the photo selects its row). Each object can be confirmed, rejected or given the
 * correct label; the whole analysis gets an overall verdict and note. Reviews are stored and feed the field
 * precision shown in the statistics.
 */
import { Check, Pencil, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Select, Textarea } from '@/components/ui'
import { cn } from '@/utils/cn'
import { REVIEW_STATUS, STATUS, domainColour, objectOptions, percent, score } from './visionUtils'

const HUMAN = {
  confirmed: { label: 'Confirmed', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  relabelled: { label: 'Relabelled', tone: 'violet' },
}

export function ObjectTable({ analysis, models, selected, onSelect, onReview, saving }) {
  const report = analysis.report
  const human = Object.fromEntries((analysis.objects ?? []).map((row) => [row.object_id, row]))
  const [relabel, setRelabel] = useState(null) // object id being relabelled
  const [labelKey, setLabelKey] = useState('')
  const [verdict, setVerdict] = useState(analysis.review_status)
  const [note, setNote] = useState(analysis.review_note ?? '')
  const rowRefs = useRef({})
  const options = objectOptions(models)

  useEffect(() => {
    if (selected) rowRefs.current[selected]?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const review = (objectId, status, key) => onReview({ objects: [{ object_id: objectId, status, ...(key ? { key } : {}) }] })

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[56rem] text-left text-sm">
          <caption className="sr-only">Detected objects. Select a row to highlight the object on the photo.</caption>
          <thead className="bg-surface-2 text-xs uppercase tracking-wide text-ink-3">
            <tr>
              <th scope="col" className="px-3 py-2">Id</th>
              <th scope="col" className="px-3 py-2">Object</th>
              <th scope="col" className="px-3 py-2">Status</th>
              <th scope="col" className="px-3 py-2 text-right">Score</th>
              <th scope="col" className="px-3 py-2 text-right" title="CLIP cross-check probability for this label">Check</th>
              <th scope="col" className="px-3 py-2">Box (x1, y1, x2, y2)</th>
              <th scope="col" className="px-3 py-2 text-right">Area</th>
              <th scope="col" className="px-3 py-2">Reason</th>
              <th scope="col" className="px-3 py-2">Verification</th>
            </tr>
          </thead>
          <tbody>
            {report.objects.map((object) => {
              const row = human[object.id]
              const isSelected = selected === object.id
              return (
                <tr
                  key={object.id}
                  ref={(node) => {
                    rowRefs.current[object.id] = node
                  }}
                  aria-selected={isSelected}
                  className={cn('border-t border-line align-top', isSelected ? 'bg-primary-soft' : 'hover:bg-surface-2')}
                >
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => onSelect(isSelected ? null : object.id)}
                      aria-pressed={isSelected}
                      className="min-h-9 rounded px-1 font-mono font-semibold text-ink underline-offset-2 hover:underline"
                    >
                      {object.id}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: domainColour(object.domain) }} aria-hidden="true" />
                      <span className="text-ink">
                        {object.label}
                        {object.status === 'unidentified' && <span className="block text-xs text-ink-3">Possibly: {object.candidate_label}</span>}
                        {object.kind === 'damage' && object.status !== 'unidentified' && <span className="block text-xs text-ink-3">Damage{object.parent ? ` of ${object.parent}` : ''}</span>}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={STATUS[object.status]?.tone} size="sm">{object.status_label}</Badge>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{score(object.confidence)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{object.cross_check ? percent(object.cross_check.probability) : '-'}</td>
                  <td className="px-3 py-2 font-mono text-xs text-ink-2">{object.box.map((v) => Math.round(v)).join(', ')}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{percent(object.area_ratio, 1)}</td>
                  <td className="max-w-[16rem] px-3 py-2 text-xs text-ink-2">{object.reasons.join('; ')}</td>
                  <td className="px-3 py-2">
                    {row?.human_status ? (
                      <span className="flex flex-wrap items-center gap-1">
                        <Badge tone={HUMAN[row.human_status]?.tone} size="sm">{HUMAN[row.human_status]?.label}</Badge>
                        {row.human_key && <span className="text-xs text-ink-3">{options.find((o) => o.value === row.human_key)?.label}</span>}
                        <Button size="sm" variant="link" disabled={saving} onClick={() => review(object.id, '')}>Undo</Button>
                      </span>
                    ) : relabel === object.id ? (
                      <span className="flex items-center gap-1">
                        <Select size="sm" aria-label={`Correct label for ${object.id}`} value={labelKey} onChange={(event) => setLabelKey(event.target.value)} options={options} placeholder="Choose a label" />
                        <Button size="sm" disabled={!labelKey || saving} onClick={() => { review(object.id, 'relabelled', labelKey); setRelabel(null) }}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setRelabel(null)}>Cancel</Button>
                      </span>
                    ) : (
                      <span className="flex gap-1">
                        <Button size="sm" variant="outline" leftIcon={Check} disabled={saving} onClick={() => review(object.id, 'confirmed')} aria-label={`Confirm ${object.id}`}>Confirm</Button>
                        <Button size="sm" variant="outline" leftIcon={X} disabled={saving} onClick={() => review(object.id, 'rejected')} aria-label={`Reject ${object.id}`}>Reject</Button>
                        <Button size="sm" variant="ghost" leftIcon={Pencil} disabled={saving} onClick={() => { setRelabel(object.id); setLabelKey(object.key) }} aria-label={`Relabel ${object.id}`}>Relabel</Button>
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
            {report.objects.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-ink-3">No objects were detected in this photo.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <form
        className="flex flex-col gap-3 rounded-xl border border-line p-4 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault()
          onReview({ review_status: verdict, note })
        }}
      >
        <label className="flex flex-col gap-1 text-sm text-ink-2">
          Overall verification
          <Select
            value={verdict}
            onChange={(event) => setVerdict(event.target.value)}
            options={Object.entries(REVIEW_STATUS).map(([value, item]) => ({ value, label: item.label }))}
          />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-sm text-ink-2">
          Note
          <Textarea rows={1} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
        </label>
        <Button type="submit" loading={saving}>Save verification</Button>
      </form>
    </div>
  )
}
