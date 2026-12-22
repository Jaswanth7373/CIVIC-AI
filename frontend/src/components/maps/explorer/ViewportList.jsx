/**
 * ViewportList - the complaints in the visible part of the map as a list of buttons (synced to the viewport):
 * the keyboard and screen-reader way to reach every pin, and the admin's "what am I looking at" list.
 * Sorted most urgent first, then nearest to `me` (when the position is known). Shows up to 200.
 */
import { X } from 'lucide-react'
import { useMemo } from 'react'
import { LEVEL_META } from '@/utils/constants'
import { formatDistance, timeAgo } from '@/utils/format'
import { sortJobs } from './analysis'

const LIMIT = 200

export function ViewportList({ points, categories, onPick, onClose, me }) {
  const rows = useMemo(() => sortJobs(points, me), [points, me])
  return (
    <section aria-label="Complaints in view" className="flex max-h-[min(55vh,26rem)] w-[min(22rem,calc(100vw-5rem))] flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow-overlay)]">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <h2 className="m-0 flex-1 text-sm font-semibold">
          {rows.length} complaint{rows.length === 1 ? '' : 's'} in view
        </h2>
        <button type="button" onClick={onClose} aria-label="Close the list" className="grid size-9 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 pointer-coarse:size-11">
          <X aria-hidden className="size-4" />
        </button>
      </header>
      {rows.length ? (
        <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-1">
          {rows.slice(0, LIMIT).map((row) => {
            const category = categories?.[row.category]
            const level = LEVEL_META[row.priority]
            return (
              <li key={row.id}>
                <button type="button" onClick={() => onPick(row)} className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11">
                  <span aria-hidden className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: category?.color ?? '#6a7a77' }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      #{row.id} {category?.name ?? 'Complaint'}
                    </span>
                    <span className="block truncate text-xs text-ink-3">
                      {String(row.status ?? '').replace(/_/g, ' ')}
                      {level ? ` · ${level.label}` : ''}
                      {row.emergency ? ' · emergency' : ''}
                      {row.overdue ? ' · overdue' : ''}
                      {row.created ? ` · ${timeAgo(new Date(row.created * 1000))}` : ''}
                    </span>
                  </span>
                  {row.distance != null ? <span className="shrink-0 text-xs text-ink-3 tabular">{formatDistance(row.distance)}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="m-0 px-3 py-3 text-sm text-ink-2">No complaints in this part of the map. Zoom out or change the filters.</p>
      )}
      {rows.length > LIMIT ? <p className="m-0 border-t border-line px-3 py-1.5 text-xs text-ink-3">Showing the first {LIMIT}. Zoom in to see the rest.</p> : null}
    </section>
  )
}

export default ViewportList
