/**
 * Filters for the map explorer, and the time slider.
 *
 * - FiltersPanel({filters, onChange, categories, onClose}): status groups, priority, category, emergency / overdue,
 *   reported between two dates. Every control is a real form control (keyboard and screen readers).
 * - TimeSlider({points, value, onChange}): scrub through the reporting dates of the complaints loaded; the map
 *   shows complaints reported up to the chosen day. Play steps a day at a time (not with reduced motion).
 */
import { Pause, Play, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { usePrefersReducedMotion } from '@/components/motion/hooks'
import { Switch } from '@/components/ui/Switch'
import { cn } from '@/utils/cn'
import { LEVEL_META, LEVEL_ORDER, STATUS_GROUPS } from '@/utils/constants'
import { formatDate } from '@/utils/format'
import { activeFilterCount } from './useUrlFilters'

const STATUS_CHOICES = [
  { id: 'open', label: 'Open', statuses: STATUS_GROUPS.open },
  { id: 'pending', label: 'Waiting', statuses: STATUS_GROUPS.pending },
  { id: 'in_progress', label: 'In progress', statuses: STATUS_GROUPS.in_progress },
  { id: 'resolved', label: 'Resolved', statuses: STATUS_GROUPS.resolved },
]

const same = (a, b) => a.length === b.length && a.every((value) => b.includes(value))

function Chip({ pressed, onClick, children, color }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold pointer-coarse:min-h-11',
        pressed ? 'border-primary bg-primary-soft text-primary-ink' : 'border-line text-ink-2 hover:bg-surface-2',
      )}
    >
      {color ? <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: color }} /> : null}
      {children}
    </button>
  )
}

export function FiltersPanel({ filters, onChange, categories, onClose }) {
  const status = filters.status ?? []
  const priority = filters.priority ?? []
  const categoryList = useMemo(() => Object.values(categories ?? {}).sort((a, b) => String(a.name).localeCompare(String(b.name))), [categories])
  const set = (patch) => onChange({ ...filters, ...patch })

  return (
    <section aria-label="Map filters" className="w-[min(20rem,calc(100vw-5rem))] rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow-overlay)]">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <SlidersHorizontal aria-hidden className="size-4 text-ink-3" />
        <h2 className="m-0 flex-1 text-sm font-semibold">Filters</h2>
        {activeFilterCount(filters) ? (
          <button type="button" onClick={() => onChange({})} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-primary-ink hover:underline">
            Clear all
          </button>
        ) : null}
        <button type="button" onClick={onClose} aria-label="Close filters" className="grid size-9 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 pointer-coarse:size-11">
          <X aria-hidden className="size-4" />
        </button>
      </header>
      <div className="max-h-[min(60vh,28rem)] space-y-3 overflow-y-auto px-3 py-3">
        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold text-ink-2">Status</legend>
          <div className="flex flex-wrap gap-1.5">
            {STATUS_CHOICES.map((choice) => {
              const pressed = same(status, choice.statuses)
              return (
                <Chip key={choice.id} pressed={pressed} onClick={() => set({ status: pressed ? [] : [...choice.statuses] })}>
                  {choice.label}
                </Chip>
              )
            })}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-xs font-semibold text-ink-2">Priority</legend>
          <div className="flex flex-wrap gap-1.5">
            {[...LEVEL_ORDER].reverse().map((level) => {
              const pressed = priority.includes(level)
              return (
                <Chip key={level} color={LEVEL_META[level].color} pressed={pressed} onClick={() => set({ priority: pressed ? priority.filter((item) => item !== level) : [...priority, level] })}>
                  {LEVEL_META[level].label}
                </Chip>
              )
            })}
          </div>
        </fieldset>
        <label className="block text-xs font-semibold text-ink-2">
          Category
          <select value={filters.category ?? ''} onChange={(event) => set({ category: event.target.value || undefined })} className="mt-1 block h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink pointer-coarse:h-11">
            <option value="">All categories</option>
            {categoryList.map((category) => (
              <option key={category.slug} value={category.slug}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs font-semibold text-ink-2">
            Reported from
            <input type="date" value={filters.from ?? ''} max={filters.to || undefined} onChange={(event) => set({ from: event.target.value || undefined })} className="mt-1 block h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink pointer-coarse:h-11" />
          </label>
          <label className="block text-xs font-semibold text-ink-2">
            to
            <input type="date" value={filters.to ?? ''} min={filters.from || undefined} onChange={(event) => set({ to: event.target.value || undefined })} className="mt-1 block h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink pointer-coarse:h-11" />
          </label>
        </div>
        <div className="space-y-1">
          <Switch label="Emergencies only" checked={Boolean(filters.emergency)} onCheckedChange={(checked) => set({ emergency: checked || undefined })} />
          <Switch label="Past their deadline (SLA)" checked={Boolean(filters.overdue)} onCheckedChange={(checked) => set({ overdue: checked || undefined })} />
        </div>
      </div>
    </section>
  )
}

const DAY = 86_400

export function TimeSlider({ points, value, onChange }) {
  const reduced = usePrefersReducedMotion()
  const [playing, setPlaying] = useState(false)
  const range = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    for (const point of points ?? []) {
      if (!point.created) continue
      min = Math.min(min, point.created)
      max = Math.max(max, point.created)
    }
    if (!Number.isFinite(min)) return null
    return { min: Math.floor(min / DAY) * DAY, max: Math.ceil(max / DAY) * DAY }
  }, [points])
  const current = value == null || !range ? range?.max : Math.min(Math.max(value, range.min), range.max)

  useEffect(() => {
    if (!playing || !range) return undefined
    const timer = window.setInterval(() => {
      const next = (current ?? range.min) + DAY
      if (next >= range.max) {
        onChange(null)
        setPlaying(false)
      } else onChange(next)
    }, 450)
    return () => window.clearInterval(timer)
  }, [playing, range, current, onChange])

  if (!range || range.max - range.min < DAY) return null
  const days = Math.round((range.max - range.min) / DAY)
  const visible = (points ?? []).filter((point) => !point.created || point.created <= current).length

  return (
    <div className="flex w-[min(26rem,calc(100vw-5rem))] items-center gap-2 rounded-xl border border-line bg-surface/95 px-3 py-2 text-ink shadow-[var(--shadow-overlay)]">
      {!reduced ? (
        <button
          type="button"
          aria-label={playing ? 'Pause the timeline' : 'Play the timeline day by day'}
          onClick={() => {
            if (!playing && (value == null || value >= range.max)) onChange(range.min + DAY)
            setPlaying((state) => !state)
          }}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-white pointer-coarse:size-11"
        >
          {playing ? <Pause aria-hidden className="size-4" /> : <Play aria-hidden className="size-4" />}
        </button>
      ) : null}
      <label className="min-w-0 flex-1">
        <span className="flex justify-between text-[11px] text-ink-3">
          <span>Reported up to</span>
          <span className="font-semibold text-ink tabular">{formatDate(new Date(current * 1000))}</span>
        </span>
        <input
          type="range"
          min={0}
          max={days}
          step={1}
          value={Math.round((current - range.min) / DAY)}
          aria-valuetext={`${formatDate(new Date(current * 1000))}, ${visible} complaints`}
          onChange={(event) => {
            setPlaying(false)
            const day = Number(event.target.value)
            onChange(day >= days ? null : range.min + day * DAY)
          }}
          className="mt-0.5 block w-full accent-[var(--c-primary)]"
        />
      </label>
      <span className="shrink-0 text-xs text-ink-2 tabular">{visible}</span>
    </div>
  )
}
