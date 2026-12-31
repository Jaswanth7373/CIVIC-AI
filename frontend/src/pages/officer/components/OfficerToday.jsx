/**
 * The officer's "Today" screen pieces (Linen role-portal design, "Field kit"):
 * - RouteMap: the day's route drawn over a real aerial photograph of a city neighbourhood (Periamet, Chennai;
 *   StreetPhoto 'zone', licensed, credited in docs/IMAGE_CREDITS.md). The numbered stops are the first five
 *   complaints of the real priority queue, in that order, each a link to its work order; critical ones burn
 *   orange and pulse three times. The stops sit on fixed streets of the photo - the card shows the ORDER of the
 *   day, not where each complaint is and not the officer's own zone (the caption says so; the Map page has the
 *   real positions). No compass: the photo is not north-up.
 * - ShiftTiles: the five dashboard totals as clipboard tabs, `section[aria-label="Key numbers"] a` with label,
 *   value and hint paragraphs (the e2e contract); the Critical tab sticks out while anything is critical.
 * - PriorityTickets: the priority queue as job tickets with a perforated priority edge - a table (caption
 *   "Priority queue") from sm, a list on phones. Accept appears on rows waiting for this officer.
 * - QueueClear: the empty queue, beside a photograph of a covered manhole (StreetPhoto 'verify': a fix, done).
 */
import { ArrowRight, CircleCheck, ClipboardCheck, Clock, FileText, Map as MapIcon, MapPin, TriangleAlert, Wrench } from 'lucide-react'
import { Link } from 'react-router-dom'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { CountUp } from '@/components/motion/CountUp'
import { CategoryBadge } from '@/components/complaints/CategoryBadge'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn } from '@/utils/cn'
import { LEVEL_META } from '@/utils/constants'
import { formatDate, timeAgo, toDate } from '@/utils/format'
import { canAcceptRow, complaintPath, locationSummary } from './officerUtils'

/* ---- Route map ---------------------------------------------------------------------------------------------- */
const MAP_RATIO = 9 / 16
const DEPOT = [6, 88]
// Points on the photo's streets, in % of its width / height, in visiting order: along the main road, the
// junction beside the masjid, back to the main road, then up the street to its right.
const STOP_SPOTS = [
  [22, 87],
  [42, 79],
  [58, 87],
  [70, 70],
  [65, 38],
]

/** A smooth path through the points (Catmull-Rom as cubic Béziers), in the SVG's 100 x 61.5 space. */
function smoothPath(points) {
  const p = points.map(([x, y]) => [x, y * MAP_RATIO])
  let d = `M ${p[0][0]} ${p[0][1]}`
  for (let i = 0; i < p.length - 1; i += 1) {
    const p0 = p[i - 1] ?? p[i]
    const p1 = p[i]
    const p2 = p[i + 1]
    const p3 = p[i + 2] ?? p2
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C ${c1[0].toFixed(2)} ${c1[1].toFixed(2)}, ${c2[0].toFixed(2)} ${c2[1].toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`
  }
  return d
}

export function RouteMap({ queue, zone }) {
  const stops = (Array.isArray(queue) ? queue : []).slice(0, STOP_SPOTS.length)
  const path = stops.length ? smoothPath([DEPOT, ...STOP_SPOTS.slice(0, stops.length)]) : null
  return (
    <figure className="relative px-1 pb-2 pt-3 lg:pl-4">
      <div className="portal-mapcard">
        <div className="portal-mapcard-window">
          <StreetPhoto shot="zone" sizes="(min-width: 1024px) 44vw, 94vw" priority drift={false} />
          {path ? (
            <svg aria-hidden viewBox={`0 0 100 ${(100 * MAP_RATIO).toFixed(2)}`} className="absolute inset-0 size-full">
              <path d={path} fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="1.3" strokeLinecap="round" className="portal-route-draw" />
              <path d={path} fill="none" stroke="#e8742b" strokeWidth="0.7" strokeLinecap="round" className="portal-route" />
            </svg>
          ) : null}
          {stops.map((row, index) => {
            const [x, y] = STOP_SPOTS[index]
            const critical = row.priority_level === 'critical'
            return (
              <Link
                key={row.id}
                to={complaintPath(row.id)}
                aria-label={`Stop ${index + 1}: ${row.title || row.complaint_number}${critical ? ', critical' : ''}`}
                className="portal-stop grid size-[clamp(1.75rem,3.4vw,2.6rem)] place-items-center"
                style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${900 + index * 280}ms` }}
              >
                {critical ? <span aria-hidden className="portal-stop-ring" style={{ animationDelay: `${1300 + index * 280}ms` }} /> : null}
                <span
                  aria-hidden
                  className={cn(
                    'relative grid size-full place-items-center rounded-full border-[3px] border-white font-display text-[clamp(0.8rem,1.5vw,1.1rem)] font-bold text-white shadow-[0_6px_14px_rgb(0_0_0/0.35)] transition-transform hover:scale-110',
                    critical ? 'bg-[#e0602b]' : 'bg-[#0d4434]',
                  )}
                >
                  {index + 1}
                </span>
              </Link>
            )
          })}
          {zone ? (
            <span title={zone} className="absolute left-2 top-2 max-w-[58%] truncate rounded-lg bg-[#fbf3e2]/95 px-2.5 py-1 font-display text-xs font-bold text-[#0c3f2f] shadow-sm sm:left-3 sm:top-3 sm:px-3 sm:text-sm">{zone}</span>
          ) : null}
          {path ? (
            <span className="absolute bottom-3 left-3 hidden rounded-lg bg-[#fbf3e2]/95 px-3 py-1 font-display text-sm font-bold text-[#0c3f2f] shadow-sm sm:block">Start</span>
          ) : null}
        </div>
        <p aria-hidden className="portal-note portal-hand absolute -bottom-3 right-4 hidden w-36 rounded-sm px-3 py-2 text-lg leading-[1.1] text-[#3d3320] sm:block">
          Same streets,
          <br />
          stronger communities
        </p>
      </div>
      <figcaption className="mt-4 text-xs text-ink-3">
        {stops.length
          ? 'Your next stops in priority order, drawn over an aerial photo of Chennai (not your zone). The Map page shows exact places.'
          : 'No stops today. New work orders appear here in priority order.'}
      </figcaption>
    </figure>
  )
}

/* ---- Shift tiles -------------------------------------------------------------------------------------------- */
const TILE_ICONS = {
  assigned: { icon: FileText, chip: 'bg-[#f6d9bf] text-[#b45a1c]' },
  critical: { icon: TriangleAlert, chip: 'bg-[#fde6d7] text-[#d4561f]' },
  pending: { icon: Clock, chip: 'bg-[#dbe8fb] text-[#2f6fc4]' },
  in_progress: { icon: Wrench, chip: 'bg-[#e1efe3] text-[#3d8a5c]' },
  resolved: { icon: CircleCheck, chip: 'bg-[#3d9a63] text-white' },
}

export function ShiftTiles({ tiles, loading }) {
  return (
    <section aria-label="Key numbers" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
      {tiles.map((tile, index) => {
        const style = TILE_ICONS[tile.key]
        const Icon = style.icon
        const hot = tile.key === 'critical' && Number(tile.value) > 0
        return (
          <Link
            key={tile.key}
            to={tile.to}
            data-hot={hot || undefined}
            className={cn('portal-tile portal-rise flex min-w-0 gap-3 p-3.5 sm:p-4', index === 0 && 'col-span-2 sm:col-span-1')}
            style={{ animationDelay: `${index * 70}ms` }}
          >
            <span
              aria-hidden
              className={cn('grid size-10 shrink-0 place-items-center rounded-full', hot ? 'bg-white/20 text-white' : style.chip)}
            >
              <Icon className="size-5" strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <p className={cn('text-sm font-semibold', hot ? 'text-white' : 'text-ink')}>{tile.label}</p>
              {loading ? (
                <div aria-hidden className="my-1 h-9">
                  <Skeleton className="h-8 w-10" />
                </div>
              ) : (
                <CountUp
                  as="p"
                  value={Number(tile.value) || 0}
                  className={cn('font-display text-[2.1rem] font-bold leading-tight tabular', hot ? 'text-white' : 'text-[#0c3f2f] dark:text-ink')}
                />
              )}
              <p className={cn('text-xs leading-snug', hot ? 'text-white/90' : tile.alert ? 'font-medium text-[#c2410c] dark:text-[#f3a06a]' : 'text-ink-3')}>
                {tile.hint}
              </p>
            </div>
          </Link>
        )
      })}
    </section>
  )
}

/* ---- Priority tickets ------------------------------------------------------------------------------------- */
const HOUR_MS = 3_600_000

/** Deadline words for a ticket: overdue, due within a day, or days left. */
function slaWords(row, now = Date.now()) {
  const due = toDate(row.sla_due_at)
  if (!due) return { tone: 'none', title: 'No deadline set', sub: '' }
  const left = (due.getTime() - now) / HOUR_MS
  const overdue = typeof row.is_overdue === 'boolean' ? row.is_overdue : left < 0
  if (overdue) return { tone: 'late', title: 'Past deadline', sub: `SLA was ${timeAgo(due)}` }
  if (left < 24) return { tone: 'soon', title: 'Due soon', sub: `${timeAgo(due, { addSuffix: false })} left` }
  return { tone: 'ok', title: `${timeAgo(due, { addSuffix: false })} left`, sub: `Due ${formatDate(due, 'd MMM')}` }
}

const SLA_TONES = {
  late: 'bg-[#fde3df] text-[#c2261b] dark:bg-[#c2261b]/20 dark:text-[#f59a8f]',
  soon: 'bg-[#fdebd5] text-[#b45a1c] dark:bg-[#e8742b]/20 dark:text-[#f3b27a]',
  ok: 'bg-[#e3f0e1] text-[#2a6b45] dark:bg-[#3d9a63]/20 dark:text-[#8fd6a8]',
  none: 'bg-sunken text-ink-3',
}
const SLA_SUB = { late: 'text-[#c2261b] dark:text-[#f59a8f]', soon: 'text-ink-2', ok: 'text-ink-2', none: 'text-ink-3' }

function LevelIcon({ level, className }) {
  if (level === 'critical') return <TriangleAlert className={cn('fill-[#d93025] text-white', className)} strokeWidth={2} />
  if (level === 'high') return <TriangleAlert className={cn('fill-[#ec8a2f] text-white', className)} strokeWidth={2} />
  return <Wrench className={cn('text-white', className)} strokeWidth={2.2} />
}

function Thumb({ row, className }) {
  return row.thumbnail ? (
    <img src={row.thumbnail} alt="" loading="lazy" className={cn('rounded-lg object-cover', className)} />
  ) : (
    <span aria-hidden className={cn('grid place-items-center rounded-lg bg-sunken text-ink-3', className)}>
      <Wrench className="size-6" />
    </span>
  )
}

function TicketAction({ row, userId, onAccept, acceptingId }) {
  if (canAcceptRow(row, userId)) {
    return (
      <Button
        size="md"
        leftIcon={ClipboardCheck}
        loading={acceptingId === row.id}
        disabled={acceptingId != null && acceptingId !== row.id}
        onClick={() => onAccept(row)}
        className="rounded-xl bg-[#e8742b] px-5 text-white hover:bg-[#d4661f] dark:bg-[#e8742b] dark:hover:bg-[#d4661f]"
      >
        Accept
        <span className="sr-only"> complaint {row.complaint_number}</span>
      </Button>
    )
  }
  return (
    <Button size="md" variant="outline" to={complaintPath(row.id)} className="rounded-xl">
      Open
      <span className="sr-only"> complaint {row.complaint_number}</span>
    </Button>
  )
}

export function PriorityTickets({ queue, loading, userId, onAccept, acceptingId }) {
  const rows = Array.isArray(queue) ? queue : []
  if (loading && !rows.length) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    )
  }
  return (
    <>
      <table className="portal-tickets hidden w-full sm:table">
        <caption className="sr-only">Priority queue</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Priority</th>
            <th scope="col">Complaint</th>
            <th scope="col">Deadline</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const place = locationSummary(row.location)
            const sla = slaWords(row)
            const level = LEVEL_META[row.priority_level]?.label ?? 'Not scored'
            return (
              <tr key={row.id} data-level={row.priority_level} className="portal-ticket portal-rise" style={{ animationDelay: `${index * 80}ms` }}>
                <td className="w-14 text-center">
                  <span className="grid place-items-center">
                    <LevelIcon level={row.priority_level} className="size-6" />
                  </span>
                  <span className="sr-only">{level}</span>
                </td>
                <td className="py-3 pl-4 pr-3">
                  <div className="flex items-center gap-4">
                    <Thumb row={row} className="hidden h-[4.5rem] w-28 shrink-0 md:block" />
                    <div className="min-w-0">
                      <Link to={complaintPath(row.id)} className="line-clamp-1 font-display text-base font-bold text-ink hover:underline">
                        {row.title || 'Complaint'}
                      </Link>
                      {place ? (
                        <p className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-ink-2">
                          <MapPin aria-hidden className="size-4 shrink-0 text-[#0c3f2f] dark:text-primary-ink" />
                          <span className="truncate" title={place.full}>
                            {place.primary}
                          </span>
                        </p>
                      ) : null}
                      <p className="mt-0.5 truncate text-xs text-ink-3">
                        <span className="tabular">{row.complaint_number}</span>
                        {row.category?.name ? ` · ${row.category.name}` : ''}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="w-48 border-l border-dashed border-line px-4">
                  <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold', SLA_TONES[sla.tone])}>
                    <Clock aria-hidden className="size-4" />
                    {sla.title}
                  </span>
                  {sla.sub ? <p className={cn('mt-1.5 pl-1 text-xs', SLA_SUB[sla.tone])}>{sla.sub}</p> : null}
                </td>
                <td className="w-40 pr-4 text-right">
                  <TicketAction row={row} userId={userId} onAccept={onAccept} acceptingId={acceptingId} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <ul className="portal-ticket-list space-y-2.5 sm:hidden" aria-label="Priority queue">
        {rows.map((row) => {
          const place = locationSummary(row.location)
          const sla = slaWords(row)
          return (
            <li key={row.id} data-level={row.priority_level} className="rounded-xl border border-line bg-surface p-3">
              <div className="flex gap-3">
                <Thumb row={row} className="size-16 shrink-0" />
                <div className="min-w-0 flex-1">
                  <Link to={complaintPath(row.id)} className="line-clamp-2 font-display font-bold text-ink">
                    {row.title || 'Complaint'}
                  </Link>
                  <p className="mt-0.5 truncate text-xs text-ink-3">
                    <span className="tabular">{row.complaint_number}</span>
                    {place ? ` · ${place.primary}` : ''}
                  </p>
                  <span className={cn('mt-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', SLA_TONES[sla.tone])}>
                    <Clock aria-hidden className="size-3.5" />
                    {sla.title}
                  </span>
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <TicketAction row={row} userId={userId} onAccept={onAccept} acceptingId={acceptingId} />
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export function QueueClear({ departmentLink, departmentLabel = 'View department complaints' }) {
  return (
    <div className="relative grid items-center gap-6 overflow-hidden rounded-[20px] border border-line bg-surface p-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] sm:p-8">
      <div className="portal-rise relative mx-auto aspect-[4/3] w-full max-w-md overflow-hidden rounded-2xl">
        <StreetPhoto shot="verify" sizes="(min-width: 640px) 40vw, 90vw" drift={false} />
      </div>
      <div>
        <h3 className="portal-title font-display text-2xl font-bold sm:text-3xl">Your queue is clear</h3>
        <p className="mt-2 max-w-sm text-ink-2">Great work! No immediate assignments. Check back soon or explore the map.</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button variant="outline" leftIcon={MapIcon} to="/officer/map" className="rounded-full">
            View map
          </Button>
          <Button variant="ghost" rightIcon={ArrowRight} to={departmentLink}>
            {departmentLabel}
          </Button>
        </div>
      </div>
      <p aria-hidden className="portal-hand absolute bottom-4 right-6 hidden -rotate-6 text-3xl leading-[0.95] text-ink-3 lg:block">
        Small fixes,
        <br />
        big change
      </p>
    </div>
  )
}
