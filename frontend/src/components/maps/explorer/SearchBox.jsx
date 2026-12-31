/**
 * SearchBox - one search field over the map for places, landmarks, wards / zones and complaint numbers.
 *
 * GET /geo/suggest/ (our backend: complaints scoped to the user, jurisdictions, risk-zone landmarks, and a
 * Nominatim proxy biased to the visible area). A WAI-ARIA combobox: typing is debounced (300 ms, 2+ characters),
 * every request can be cancelled so a slow old answer never replaces a newer one, arrow keys move, Enter picks,
 * Escape closes. With an empty field it offers the recent searches (last 6, this device only, localStorage).
 *
 * Props: onPick(result) with result `{kind: 'complaint'|'area'|'landmark'|'place', id?, label, lat?, lng?,
 * bbox?, raw}`; placeholder; className.
 */
import { Clock3, Hash, Landmark, MapPin, Search, Shapes, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Spinner } from '@/components/ui/Spinner'
import { useDebounce } from '@/hooks/useDebounce'
import { mapService } from '@/services/mapService'
import { cn } from '@/utils/cn'
import { isCancelError } from '@/utils/errors'
import { useMapContext } from '../mapContext'
import { readRecent, rememberRecent, suggestionOptions } from './helpers'

const MIN_QUERY = 2
/** From this zoom on, results near the middle of the map come first. */
const NEARBY_ZOOM = 8

const ICONS = { complaint: Hash, area: Shapes, landmark: Landmark, place: MapPin, recent: Clock3 }
const GROUP_LABEL = { complaint: 'Complaints', area: 'Wards and zones', landmark: 'Landmarks', place: 'Places' }

export function SearchBox({ onPick, placeholder = 'Search places, wards or complaint numbers', className }) {
  const { map } = useMapContext()
  const listId = useId()
  const inputRef = useRef(null)
  const [query, setQuery] = useState('')
  const term = useDebounce(query.trim(), 300)
  const [result, setResult] = useState({ term: '', status: 'idle', options: [] })
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [recent, setRecent] = useState(readRecent)

  useEffect(() => {
    if (term.length < MIN_QUERY) return undefined
    const controller = new AbortController()
    // Zoomed out to the country, the middle of the map says nothing about where the person is searching.
    const centre = map && map.getZoom() >= NEARBY_ZOOM ? map.getCenter() : null
    setResult((current) => ({ ...current, term, status: 'loading' }))
    mapService
      .suggest(term, centre ? { lat: centre.lat, lng: centre.lng } : null, { signal: controller.signal })
      .then((data) => {
        setResult({ term, status: 'done', options: suggestionOptions(data) })
        setActive(-1)
      })
      .catch((error) => {
        if (!isCancelError(error)) setResult({ term, status: 'error', options: [] })
      })
    return () => controller.abort()
  }, [term, map])

  const typed = query.trim()
  const showRecent = typed.length < MIN_QUERY
  const current = !showRecent && result.term === term && typed === term ? result : null
  const searching = !showRecent && (typed !== term || result.status === 'loading')
  const options = useMemo(() => (showRecent ? recent.map((item) => ({ ...item, recent: true })) : current?.options ?? []), [showRecent, recent, current])
  const expanded = open && (options.length > 0 || searching || current?.status === 'done' || current?.status === 'error')

  const pick = (option) => {
    if (!option) return
    rememberRecent(option)
    setRecent(readRecent())
    setQuery('')
    setOpen(false)
    setActive(-1)
    inputRef.current?.blur()
    onPick?.(option)
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setActive((index) => (options.length ? (index + 1) % options.length : -1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => (options.length ? (index <= 0 ? options.length - 1 : index - 1) : -1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(options[active] ?? (options.length === 1 || !showRecent ? options[0] : null))
    } else if (event.key === 'Escape') {
      if (open) {
        event.stopPropagation()
        setOpen(false)
      } else setQuery('')
    }
  }

  let lastGroup = null
  return (
    <div
      className={cn('relative w-[min(22rem,calc(100vw-7rem))]', className)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label="Search the map"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && options[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        enterKeyHint="search"
        value={query}
        placeholder={placeholder}
        onChange={(event) => {
          setQuery(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="h-11 w-full rounded-xl border border-line bg-surface pl-9 pr-9 text-sm text-ink shadow-[var(--shadow-overlay)] placeholder:text-ink-3 focus:outline-2 focus:outline-offset-1 focus:outline-focus [&::-webkit-search-cancel-button]:appearance-none"
      />
      {searching ? (
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-3">
          <Spinner size="sm" label="Searching" />
        </span>
      ) : query ? (
        <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-ink-3 hover:bg-surface-2">
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
      {expanded ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-[var(--shadow-overlay)]">
          <ul id={listId} role="listbox" aria-label={showRecent ? 'Recent searches' : 'Search results'} className="scrollbar-thin max-h-80 overflow-y-auto py-1">
            {options.map((option, index) => {
              const Icon = option.recent ? ICONS.recent : ICONS[option.kind] ?? MapPin
              const group = option.recent ? 'Recent' : GROUP_LABEL[option.kind]
              const header = group !== lastGroup ? group : null
              lastGroup = group
              return (
                <li key={`${option.kind}-${option.id ?? option.label}-${index}`} role="presentation">
                  {header ? <p className="m-0 px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{header}</p> : null}
                  <div
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pick(option)}
                    onMouseEnter={() => setActive(index)}
                    className={cn('flex cursor-pointer items-start gap-2 px-3 py-2 text-sm pointer-coarse:py-3', index === active ? 'bg-primary-soft' : 'hover:bg-surface-2')}
                  >
                    <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{option.label}</span>
                      {option.detail ? <span className="block truncate text-xs text-ink-3">{option.detail}</span> : null}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
          {current?.status === 'done' && !options.length ? <p className="m-0 px-3 py-2.5 text-sm text-ink-2">Nothing found for “{current.term}”.</p> : null}
          {current?.status === 'error' ? <p className="m-0 px-3 py-2.5 text-sm text-hazard-700 dark:text-hazard-300">Search is not available right now.</p> : null}
        </div>
      ) : null}
    </div>
  )
}

export default SearchBox
