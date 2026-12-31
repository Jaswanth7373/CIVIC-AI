/**
 * Officer dashboard (/officer/dashboard) - page 16 of the requirements, after the Linen role-portal design
 * ("Today's route").
 *
 * One request, GET /api/analytics/dashboard/ (officer shape): totals of the complaints assigned to the
 * signed-in officer, workload, the open-work queue (ten complaints by descending AI priority, then SLA
 * deadline) and the latest timeline events. Every number on the page comes from that response.
 *
 * Reading order: the hero (greeting, one sentence on the open work, the department / category / designation / employee ID /
 * zone strip, "Open work queue") beside the route map of the day's first five stops; the five shift tiles
 * (critical sticks out while anything is critical); then the priority queue as job tickets with one-tap Accept,
 * or the "queue is clear" card. Motion: the route draws itself, critical stops pulse three times, tiles and
 * tickets rise in turn; nothing moves under reduced motion.
 */
import { ArrowRight, IdCard, ListChecks, MapPin, RefreshCw } from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { CategoryBadge } from '@/components/complaints/CategoryBadge'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/ErrorState'
import { useApi } from '@/hooks/useApi'
import { useAuth } from '@/hooks/useAuth'
import { DashboardHero } from '@/pages/shared/components/DashboardHero'
import { firstNameOf, greetingFor, todayLabel } from '@/pages/shared/components/greeting'
import { analyticsService } from '@/services/analyticsService'
import { STATUS_GROUPS } from '@/utils/constants'
import { formatNumber } from '@/utils/format'
import { PriorityTickets, QueueClear, RouteMap, ShiftTiles } from './components/OfficerToday'
import { OPEN_WORK_STATUSES, complaintsLink } from './components/officerUtils'
import { useAcceptComplaint } from './components/useAcceptComplaint'

/** One sentence on the open work, from the dashboard totals. */
function describeWork(totals) {
  if (!totals) return 'Your open complaints ranked by AI priority, with your workload and the latest updates.'
  const open = Number(totals.assigned) || 0
  const critical = Number(totals.critical) || 0
  const overdue = Number(totals.overdue) || 0
  if (!open) return 'Your queue is clear. New complaints routed to you appear here, highest priority first.'
  const orders = open === 1 ? 'one open work order' : `${formatNumber(open)} open work orders`
  const parts = []
  if (critical) parts.push(critical === 1 ? 'one is critical' : `${formatNumber(critical)} are critical`)
  if (overdue) parts.push(`${overdue === 1 ? 'one is' : `${formatNumber(overdue)} are`} past the SLA deadline`)
  if (!parts.length) return `You have ${orders}, all within the SLA deadline.`
  return `You have ${orders}: ${parts.join(' and ')}.`
}

function IdentityRow({ department, profile }) {
  if (!department && !profile) return null
  const parts = [
    department ? (
      <span key="dept" className="inline-flex items-center gap-2 font-semibold text-ink">
        <span aria-hidden className="size-2.5 rounded-full" style={{ background: department.color || '#e8742b' }} />
        {department.name}
      </span>
    ) : null,
    profile?.category ? (
      <span key="category" className="inline-flex">
        <CategoryBadge category={profile.category} />
      </span>
    ) : null,
    profile?.designation ? <span key="role" className="font-medium text-ink">{profile.designation}</span> : null,
    profile?.employee_id ? (
      <span key="id" className="inline-flex items-center gap-1.5">
        <IdCard aria-hidden className="size-4 text-ink-3" />
        <span className="sr-only">Employee ID </span>
        <span className="tabular">{profile.employee_id}</span>
      </span>
    ) : null,
    profile?.zone ? (
      <span key="zone" className="inline-flex min-w-0 items-center gap-1.5">
        <MapPin aria-hidden className="size-4 shrink-0 text-[#0c3f2f] dark:text-primary-ink" />
        <span className="sr-only">Zone </span>
        <span className="min-w-0">{profile.zone}</span>
      </span>
    ) : null,
  ].filter(Boolean)
  return (
    <div className="mt-4 inline-flex max-w-full flex-wrap items-center gap-y-1.5 rounded-xl border border-line bg-surface/70 px-4 py-2.5 text-sm text-ink-2">
      {parts.map((part, index) => (
        <span key={part.key} className="inline-flex items-center">
          {index > 0 ? <span aria-hidden className="mx-3 h-4 w-px bg-line-strong" /> : null}
          {part}
        </span>
      ))}
    </div>
  )
}

export default function OfficerDashboard() {
  const { user } = useAuth()
  const { data, loading, error, refetch } = useApi(() => analyticsService.dashboard(), [])
  const { accept, acceptingId } = useAcceptComplaint({ onAccepted: () => refetch() })

  const totals = data?.totals ?? {}
  const queue = useMemo(() => (Array.isArray(data?.queue) ? data.queue : []), [data])
  const profile = user?.officer_profile ?? null
  const department = data?.department ?? profile?.department ?? null
  const firstLoad = loading && !data
  const openCount = Number(totals.assigned) || 0
  const firstName = firstNameOf(user)

  const hero = (tilesNode, aside) => (
    <DashboardHero
      title={`${greetingFor()}${firstName ? `, ${firstName}` : ''}`}
      documentTitle="Officer dashboard"
      kicker={todayLabel()}
      description={describeWork(data?.totals)}
      loading={firstLoad}
      meta={<IdentityRow department={department} profile={profile} />}
      aside={aside}
      asideClassName="lg:w-[min(48%,42rem)]"
      actions={
        <>
          <Button
            size="lg"
            leftIcon={ListChecks}
            rightIcon={ArrowRight}
            to={complaintsLink({ status: OPEN_WORK_STATUSES })}
            className="flex-1 bg-[#e8742b] text-white hover:bg-[#d4661f] sm:flex-none dark:bg-[#e8742b] dark:hover:bg-[#d4661f]"
          >
            Open work queue
          </Button>
          <Button
            variant="outline"
            size="lg"
            leftIcon={RefreshCw}
            onClick={() => refetch()}
            loading={loading && Boolean(data)}
            disabled={firstLoad}
            className="border-[#0c3f2f] dark:border-line-strong"
          >
            Refresh
          </Button>
        </>
      }
    >
      {tilesNode}
    </DashboardHero>
  )

  if (error && !data) {
    return (
      <>
        {hero(null, null)}
        <ErrorState title="The dashboard could not be loaded" error={error} onRetry={() => refetch()} />
      </>
    )
  }

  const overdue = Number(totals.overdue) || 0
  const tiles = [
    {
      key: 'assigned',
      label: 'Assigned to me',
      value: totals.assigned,
      alert: overdue > 0,
      hint: overdue ? `${overdue === 1 ? 'One' : formatNumber(overdue)} past the SLA deadline` : 'All within the SLA deadline',
      to: complaintsLink({ status: OPEN_WORK_STATUSES }),
    },
    {
      key: 'critical',
      label: 'Critical',
      value: totals.critical,
      hint: 'Highest priority, act first',
      to: complaintsLink({ status: OPEN_WORK_STATUSES, priority_level: 'critical' }),
    },
    {
      key: 'pending',
      label: 'Pending acceptance',
      value: totals.pending,
      hint: 'Assigned or reopened, waiting for you',
      to: complaintsLink({ status: STATUS_GROUPS.pending.filter((status) => OPEN_WORK_STATUSES.includes(status)) }),
    },
    {
      key: 'in_progress',
      label: 'In progress',
      value: totals.in_progress,
      hint: 'Accepted or under way',
      to: complaintsLink({ status: STATUS_GROUPS.in_progress }),
    },
    {
      key: 'resolved',
      label: 'Resolved',
      value: totals.resolved,
      hint: 'Resolved, verified or closed',
      to: complaintsLink({ status: STATUS_GROUPS.resolved, ordering: '-updated_at' }),
    },
  ]

  return (
    <>
      {hero(<ShiftTiles tiles={tiles} loading={firstLoad} />, <RouteMap queue={queue} zone={profile?.zone} />)}

      <section aria-labelledby="priority-queue-title" className="mb-6">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <h2 id="priority-queue-title" className="portal-title font-display text-2xl font-bold sm:text-[1.75rem]">
              Priority queue
            </h2>
            <p className="mt-1 text-sm text-ink-3">Open complaints assigned to you, highest AI priority first, then the nearest SLA deadline.</p>
          </div>
          {openCount ? (
            <Link
              to={complaintsLink({ status: OPEN_WORK_STATUSES })}
              className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[#0c3f2f] hover:underline dark:text-primary-ink"
            >
              View all{openCount > queue.length ? ` ${formatNumber(openCount)}` : ''}
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          ) : null}
        </div>
        {firstLoad || queue.length ? (
          <PriorityTickets queue={queue} loading={firstLoad} userId={user?.id} onAccept={accept} acceptingId={acceptingId} />
        ) : (
          <QueueClear
            departmentLink={complaintsLink({ scope: 'department' })}
            departmentLabel={profile?.category ? 'View all complaints of my category' : undefined}
          />
        )}
        {queue.length && openCount > queue.length ? (
          <p className="mt-3 text-xs text-ink-3">
            Showing the top {formatNumber(queue.length)} of {formatNumber(openCount)} open complaints.
          </p>
        ) : null}
      </section>
    </>
  )
}
