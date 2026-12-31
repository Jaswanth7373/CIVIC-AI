/**
 * The citizen home's three pieces (Linen "Citizen Portal Home" design):
 * - Postcard: a real street as a tilted postcard (a licensed photograph of a Hyderabad street, StreetPhoto
 *   'calm'; decorative). The three status markers on the road come from the citizen's real totals: an orange
 *   flag while something waits, a cone while an officer is working, a green sparkle once something was fixed.
 *   A light tint follows the greeting's time of day; the dark theme grades the photo to dusk.
 * - Journey: the three counts as stepping stones on a dotted lane (pending -> in progress -> resolved), each a
 *   link to the filtered list. Kept as `section[aria-label="Complaint counts"] a` with label, value and hint
 *   paragraphs, the contract of the e2e suite.
 * - RecentUpdates: the five newest complaints from the same dashboard response, each with where it stands.
 * Motion: the postcard settles, the photo slowly pushes in, the cone bobs, the sparkle twinkles, a leaf drifts
 * along the lane once; all of it stops under reduced motion (styles/portal.css, index.css).
 */
import { ArrowRight, ChevronRight, Clock, Flag, Leaf, MapPinPlus, Sparkles, TrafficCone, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { CountUp } from '@/components/motion/CountUp'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn } from '@/utils/cn'
import { STATUS_GROUPS, STATUS_META } from '@/utils/constants'
import { timeAgo } from '@/utils/format'
import { STATUS_GROUP_LINKS, trackingPath } from './complaintHelpers'

function lightFor(date = new Date()) {
  const hour = date.getHours()
  if (hour < 11) return 'morning'
  if (hour < 17) return 'day'
  return 'evening'
}

function Marker({ kind, x, y, delay, children }) {
  return (
    <span data-kind={kind} className="portal-marker" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${delay}ms` }}>
      {children}
    </span>
  )
}

export function Postcard({ totals }) {
  const pending = Number(totals?.pending) || 0
  const progress = Number(totals?.in_progress) || 0
  const resolved = Number(totals?.resolved) || 0
  return (
    <div aria-hidden className="relative px-2 pb-3 pt-4 lg:pl-6">
      <div data-light={lightFor()} className="portal-postcard">
        <span className="portal-tape" />
        <div className="portal-postcard-window">
          <StreetPhoto shot="calm" sizes="(min-width: 1024px) 40vw, 92vw" priority />
          <span className="portal-light" />
          {progress ? (
            <Marker kind="progress" x={31} y={74} delay={500}>
              <TrafficCone className="size-[clamp(1.5rem,4.2vw,2.6rem)] fill-[#f07a2a] text-[#7a3510]" strokeWidth={1.6} />
            </Marker>
          ) : null}
          {pending ? (
            <Marker kind="pending" x={58} y={66} delay={700}>
              <Flag className="size-[clamp(1.4rem,3.8vw,2.4rem)] fill-[#f08a2a] text-[#6b3a12]" strokeWidth={1.8} />
            </Marker>
          ) : null}
          {resolved ? (
            <Marker kind="resolved" x={93} y={68} delay={900}>
              <Sparkles className="size-[clamp(1.4rem,3.8vw,2.4rem)] fill-[#3fbf76] text-[#1d6b41]" strokeWidth={1.6} />
            </Marker>
          ) : null}
        </div>
      </div>
      {/* A sprig of leaves tucked behind the card's left edge. */}
      <Leaf className="absolute -left-1 bottom-10 hidden size-10 -rotate-[30deg] fill-[#8fb98a] text-[#4f7d55] lg:block" strokeWidth={1.4} />
    </div>
  )
}

const STONES = [
  {
    key: 'pending',
    tone: 'pending',
    label: 'Pending',
    hint: 'Received, work not started',
    icon: Clock,
    chip: 'bg-[#f0a531] text-white',
  },
  {
    key: 'in_progress',
    tone: 'progress',
    label: 'In progress',
    hint: 'An officer is on it',
    icon: TrafficCone,
    chip: 'bg-[#e8742b] text-white',
  },
  {
    key: 'resolved',
    tone: 'resolved',
    label: 'Resolved',
    hint: 'Fixed, verified or closed',
    icon: Sparkles,
    chip: 'bg-[#3d9a63] text-white',
  },
]

function Lane({ delay }) {
  return (
    <div aria-hidden className="relative hidden w-10 self-center sm:block lg:w-16">
      <div className="portal-lane">
        <Leaf className="portal-drifter fill-[#a7cf9f]" style={{ animationDelay: `${delay}s` }} />
      </div>
    </div>
  )
}

export function Journey({ totals, loading }) {
  return (
    <section
      aria-label="Complaint counts"
      className="portal-journey grid grid-cols-3 gap-2 p-2.5 sm:flex sm:items-stretch sm:gap-0 sm:p-5 lg:px-10 lg:py-7"
    >
      {STONES.map((stone, index) => {
        const Icon = stone.icon
        return (
          <div key={stone.key} className="contents">
            {index > 0 ? <Lane delay={0.8 + (index - 1) * 3.2} /> : null}
            <Link
              to={STATUS_GROUP_LINKS[stone.key]}
              data-tone={stone.tone}
              className="portal-stone flex min-w-0 flex-col gap-2 p-3 sm:flex-1 sm:flex-row sm:items-start sm:gap-4 sm:p-5"
            >
              <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-full shadow-sm sm:size-14', stone.chip)}>
                <Icon className="size-5 sm:size-7" strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-bold text-ink sm:text-lg">{stone.label}</p>
                {loading ? (
                  <div aria-hidden className="mt-1 h-10">
                    <Skeleton className="h-8 w-12" />
                  </div>
                ) : (
                  <CountUp
                    as="p"
                    value={Number(totals?.[stone.key]) || 0}
                    className="font-display text-3xl font-bold leading-tight text-[#0c3f2f] tabular sm:text-[2.6rem] dark:text-ink"
                  />
                )}
                <p className="mt-0.5 hidden text-sm text-ink-2 sm:block">{stone.hint}</p>
              </div>
            </Link>
          </div>
        )
      })}
    </section>
  )
}

function groupOf(status) {
  if (STATUS_GROUPS.resolved.includes(status)) return 'resolved'
  if (STATUS_GROUPS.in_progress.includes(status)) return 'in_progress'
  if (status === 'rejected') return 'rejected'
  return 'pending'
}

const UPDATE_STYLE = {
  resolved: { icon: Sparkles, chip: 'bg-[#3d9a63] text-white', pill: 'bg-[#e3f0e1] text-[#2a6b45] dark:bg-[#3d9a63]/20 dark:text-[#8fd6a8]', phrase: 'has been resolved' },
  in_progress: { icon: TrafficCone, chip: 'bg-[#e8742b] text-white', pill: 'bg-[#fde8d6] text-[#a4550e] dark:bg-[#e8742b]/20 dark:text-[#f3b27a]', phrase: 'is in progress' },
  pending: { icon: Clock, chip: 'bg-[#f0a531] text-white', pill: 'bg-[#fbf0d9] text-[#8a5a08] dark:bg-[#f0a531]/20 dark:text-[#f3cd7f]', phrase: 'is waiting for an officer' },
  rejected: { icon: X, chip: 'bg-[#8b8f8a] text-white', pill: 'bg-sunken text-ink-2', phrase: 'was not accepted' },
}

export function RecentUpdates({ complaints, loading }) {
  const rows = Array.isArray(complaints) ? complaints.filter(Boolean) : []
  return (
    <section aria-labelledby="recent-updates-title" className="mt-10">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 id="recent-updates-title" className="portal-title font-display text-2xl font-bold">
          Recent updates
        </h2>
        <Link to={STATUS_GROUP_LINKS.all} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0c3f2f] hover:underline dark:text-primary-ink">
          View all
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
      <div className="overflow-hidden rounded-[20px] border border-line bg-surface">
        {loading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : rows.length ? (
          <ul className="divide-y divide-line">
            {rows.map((row, index) => {
              const group = groupOf(row.status)
              const style = UPDATE_STYLE[group]
              const Icon = style.icon
              return (
                <li key={row.id} className="portal-rise" style={{ animationDelay: `${150 + index * 70}ms` }}>
                  <Link
                    to={trackingPath(row.id)}
                    className="group flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface-2 sm:gap-4 sm:px-5"
                  >
                    <span aria-hidden className={cn('grid size-11 shrink-0 place-items-center rounded-full sm:size-12', style.chip)}>
                      <Icon className="size-5" strokeWidth={2} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-[15px] font-bold text-ink sm:text-base">{row.title || 'Complaint'}</span>
                      <span className="block truncate text-sm text-ink-2">
                        Your complaint <span className="tabular underline decoration-line-strong underline-offset-2">{row.complaint_number}</span>{' '}
                        {style.phrase}.
                      </span>
                    </span>
                    <span className="hidden shrink-0 text-xs text-ink-3 sm:block">{timeAgo(row.updated_at || row.created_at)}</span>
                    <span className={cn('hidden shrink-0 rounded-full px-3 py-1 text-xs font-semibold sm:inline', style.pill)}>
                      {STATUS_META[row.status]?.label ?? row.status}
                    </span>
                    <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-ink-2">No complaints yet. When you report one, every step shows up here.</p>
            <Button leftIcon={MapPinPlus} to="/citizen/report">
              Report an issue
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
