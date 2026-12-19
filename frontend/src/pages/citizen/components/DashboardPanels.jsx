/**
 * Panels of the citizen dashboard (GET /api/analytics/dashboard/, citizen shape):
 * - ActiveComplaintPanel: the complaint still being worked on, with its compact lane-line timeline
 * - ComplaintThumb: a complaint's photo, or a plate in its category colour (also used by the report and feedback
 *   pages)
 */
import { Building2, CalendarClock, MapPin, MapPinPlus, Route, UserRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ComplaintTimeline } from '@/components/complaints/ComplaintTimeline'
import { CategoryBadge } from '@/components/complaints/CategoryBadge'
import { PriorityBadge } from '@/components/complaints/PriorityBadge'
import { SLAIndicator } from '@/components/complaints/SLAIndicator'
import { StatusBadge } from '@/components/complaints/StatusBadge'
import { readableInk, safeColor } from '@/components/charts/palette'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn } from '@/utils/cn'
import { formatDate, formatDateTime } from '@/utils/format'
import { getIcon, renderIcon } from '@/utils/icons'
import { complaintPath, placeLabel, trackingPath } from './complaintHelpers'

/** Complaint photo, or a plate in the category colour with its icon when there is no photo. */
export function ComplaintThumb({ complaint, size = 'md', className }) {
  const sizes = { sm: 'size-11 rounded-lg', md: 'size-20 rounded-xl sm:size-24', lg: 'size-28 rounded-xl' }
  if (complaint?.thumbnail) {
    return (
      <img
        src={complaint.thumbnail}
        alt=""
        loading="lazy"
        decoding="async"
        className={cn('shrink-0 bg-sunken object-cover', sizes[size] ?? sizes.md, className)}
      />
    )
  }
  const fill = safeColor(complaint?.category?.color, '#6a7a77')
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center', sizes[size] ?? sizes.md, className)}
      style={{ backgroundColor: fill, color: readableInk(fill) }}
    >
      {renderIcon(getIcon(complaint?.category?.icon || complaint?.category?.slug), {
        className: size === 'sm' ? 'size-5' : 'size-8',
        strokeWidth: 2,
      })}
    </span>
  )
}

function FactRow({ icon: Icon, label, children }) {
  return (
    <div className="flex items-start gap-2.5 py-1.5">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" />
      <dt className="sr-only">{label}</dt>
      <dd className="min-w-0 text-sm text-ink-2">{children}</dd>
    </div>
  )
}

export function ActiveComplaintPanel({ active, loading }) {
  if (loading) {
    return (
      <Card aria-busy="true">
        <CardHeader title="Active complaint" />
        <CardBody className="grid gap-6 md:grid-cols-2">
          <div className="flex gap-4">
            <Skeleton className="size-20 shrink-0 rounded-xl sm:size-24" />
            <div className="flex-1 space-y-2.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          </div>
          <Skeleton lines={4} />
        </CardBody>
      </Card>
    )
  }

  if (!active?.complaint) {
    return (
      <Card>
        <CardHeader title="Active complaint" />
        <EmptyState
          bordered={false}
          compact
          icon={Route}
          title="Nothing open right now"
          description="When you report an issue, its progress from submission to the fix shows up here."
          action={
            <Button variant="outline" leftIcon={MapPinPlus} to="/citizen/report">
              Report an issue
            </Button>
          }
        />
      </Card>
    )
  }

  const { complaint, timeline } = active
  const location = complaint.location ?? {}
  return (
    // The key card of the page: raised above the flat panels, with the road marking along its top edge.
    <Card className="overflow-hidden elev-raised">
      <div aria-hidden className="lane-line-x h-[3px]" />
      <CardHeader
        title="Active complaint"
        description="Your most recent complaint that is still being worked on."
        actions={
          <Button size="sm" variant="ghost" leftIcon={Route} to={trackingPath(complaint.id)}>
            Track progress
          </Button>
        }
      />
      <CardBody className="grid gap-6 md:grid-cols-2">
        <div className="min-w-0">
          <div className="flex gap-4">
            <ComplaintThumb complaint={complaint} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-ink-3 tabular">{complaint.complaint_number}</span>
                <StatusBadge status={complaint.status} label={complaint.status_display} size="sm" />
              </div>
              <h3 className="mt-1 line-clamp-2 font-display text-base font-bold leading-snug text-ink">
                <Link to={complaintPath(complaint.id)} className="hover:underline">
                  {complaint.title || complaint.description}
                </Link>
              </h3>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <CategoryBadge category={complaint.category} size="sm" />
                <PriorityBadge level={complaint.priority_level} score={complaint.priority_score} size="sm" />
              </div>
            </div>
          </div>
          <dl className="mt-4 divide-y divide-line border-t border-line">
            {placeLabel(location) ? (
              <FactRow icon={MapPin} label="Location">
                {location.address || placeLabel(location)}
              </FactRow>
            ) : null}
            <FactRow icon={Building2} label="Department">
              {complaint.department?.name ?? 'Routing in progress'}
            </FactRow>
            <FactRow icon={UserRound} label="Officer">
              {complaint.assigned_officer ? (
                <>
                  <span className="font-semibold text-ink">{complaint.assigned_officer.full_name}</span> is handling it
                </>
              ) : (
                'An officer will be assigned soon'
              )}
            </FactRow>
            <FactRow icon={CalendarClock} label="Reported">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <time dateTime={complaint.created_at} title={formatDateTime(complaint.created_at)} className="tabular">
                  Reported {formatDate(complaint.created_at)}
                </time>
                <SLAIndicator
                  compact
                  dueAt={complaint.sla_due_at}
                  status={complaint.status}
                  isOverdue={complaint.is_overdue}
                  createdAt={complaint.created_at}
                />
              </span>
            </FactRow>
          </dl>
        </div>
        <div className="min-w-0 border-t border-line pt-5 md:border-l md:border-t-0 md:pl-6 md:pt-0">
          <p className="mb-3 text-xs font-semibold text-ink-3">Latest updates</p>
          <ComplaintTimeline events={timeline} status={complaint.status} compact maxEvents={4} />
        </div>
      </CardBody>
    </Card>
  )
}
