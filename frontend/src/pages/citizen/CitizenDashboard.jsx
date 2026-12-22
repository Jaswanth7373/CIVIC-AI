/**
 * Citizen dashboard (/citizen/dashboard). Content diet (redesign phase 5): one main action and one glance.
 * - The hero: greeting, one sentence on what is open, "Report an issue" (the screen's one primary action) and one
 *   secondary action (rate waiting fixes, else follow the active complaint, else the list).
 * - Your area: the 3D street with your open complaints as pins (AreaCard3D), and three counters (pending, in
 *   progress, resolved), each a link to the filtered list. Counters and pins are signature moment 5.
 * - Your latest complaint and where it stands (ActiveComplaintPanel), then a link to all of them.
 * Civic points live on the profile, notifications behind the bell, the full list under "My complaints".
 *
 * One request: GET /api/analytics/dashboard/ (citizen shape). Reduced motion: everything is simply there.
 */
import { CircleCheck, ClipboardList, Construction, Hourglass, MapPinPlus, Route, Star } from 'lucide-react'
import { StaggerItem } from '@/components/motion/Stagger'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/ErrorState'
import { Skeleton } from '@/components/ui/Skeleton'
import { StatCard } from '@/components/ui/StatCard'
import { useApi } from '@/hooks/useApi'
import { useAuth } from '@/hooks/useAuth'
import { BREAKPOINTS, useMediaQuery } from '@/hooks/useMediaQuery'
import { Cascade } from '@/pages/shared/components/Cascade'
import { DashboardHero } from '@/pages/shared/components/DashboardHero'
import { firstNameOf, greetingFor, todayLabel } from '@/pages/shared/components/greeting'
import { useSkeletonGate } from '@/pages/shared/components/useSkeletonGate'
import { analyticsService } from '@/services/analyticsService'
import { cn } from '@/utils/cn'
import { STATUS_GROUP_LINKS, trackingPath } from './components/complaintHelpers'
import { AreaCard3D } from './components/AreaCard3D'
import { ActiveComplaintPanel } from './components/DashboardPanels'

function describeTotals(totals) {
  if (!totals) return 'Your reports, where each one stands, and what needs your attention.'
  const open = (Number(totals.pending) || 0) + (Number(totals.in_progress) || 0)
  if (!totals.total) {
    return 'Spotted a pothole, an overflowing bin or a dark streetlight? Report it with a photo and the AI routes it to the right department.'
  }
  if (!open) return 'None of your complaints are open right now. New updates will appear here as they happen.'
  return `${open === 1 ? '1 complaint is' : `${open} complaints are`} still open. Every step is shown here as it happens.`
}

/** The second hero action: rate waiting fixes first, else follow the active complaint, else the list. */
function SecondaryAction({ data }) {
  const requests = Array.isArray(data?.feedback_requests) ? data.feedback_requests.filter((item) => item?.complaint) : []
  if (requests.length) {
    const to = requests.length === 1 ? `/citizen/feedback?complaint=${requests[0].complaint.id}` : '/citizen/feedback'
    return (
      <Button variant="outline" size="lg" leftIcon={Star} to={to} className="w-full sm:w-auto">
        {requests.length === 1 ? 'Rate the fix' : `Rate ${requests.length} fixes`}
      </Button>
    )
  }
  const active = data?.active_complaint?.complaint
  if (active) {
    return (
      <Button variant="outline" size="lg" leftIcon={Route} to={trackingPath(active.id)} className="w-full sm:w-auto">
        Track active complaint
      </Button>
    )
  }
  return (
    <Button variant="outline" size="lg" leftIcon={ClipboardList} to={STATUS_GROUP_LINKS.all} className="w-full sm:w-auto">
      My complaints
    </Button>
  )
}

const TILE_CLASS = 'h-full elev-floating hover:elev-overlay'

export default function CitizenDashboard() {
  const { user } = useAuth()
  const { data, loading, error, refetch } = useApi(() => analyticsService.dashboard(), [])
  const firstName = firstNameOf(user)
  const pending = !data && loading
  const totals = data?.totals
  const failed = Boolean(error && !data)
  const gate = useSkeletonGate(pending)
  // Three tiles share a phone's width: there they show the label and the number only (the icon chip would push
  // "In progress" onto two lines); from sm the icon and the hint come back.
  const roomy = useMediaQuery(BREAKPOINTS.sm)

  return (
    <>
      <DashboardHero
        title={`${greetingFor()}${firstName ? `, ${firstName}` : ''}`}
        documentTitle="Dashboard"
        kicker={todayLabel()}
        description={describeTotals(totals)}
        loading={pending}
        sceneKey="citizen"
        aside={failed ? null : <AreaCard3D complaints={data?.recent_complaints} />}
        actions={
          <>
            <Button size="lg" leftIcon={MapPinPlus} to="/citizen/report" className="w-full sm:w-auto">
              Report an issue
            </Button>
            {data ? (
              <SecondaryAction data={data} />
            ) : pending ? (
              // Holds the second action's slot (full width on phones), so the row never grows when it arrives.
              <div className="app-hero-pending w-full sm:w-44">
                <Skeleton className="h-12 w-full rounded-lg" />
              </div>
            ) : null}
          </>
        }
      >
        {failed ? null : (
          <section aria-label="Complaint counts" className="app-tiles grid grid-cols-3 gap-2.5 sm:gap-3">
            <div className="min-w-0">
              <StatCard
                label="Pending"
                value={totals?.pending ?? null}
                icon={roomy ? Hourglass : undefined}
                tone="blue"
                to={STATUS_GROUP_LINKS.pending}
                loading={pending}
                hint="Received, work not started"
                className={TILE_CLASS}
              />
            </div>
            <div className="min-w-0">
              <StatCard
                label="In progress"
                value={totals?.in_progress ?? null}
                icon={roomy ? Construction : undefined}
                tone="yellow"
                to={STATUS_GROUP_LINKS.in_progress}
                loading={pending}
                hint="An officer is on it"
                className={TILE_CLASS}
              />
            </div>
            <div className="min-w-0">
              <StatCard
                label="Resolved"
                value={totals?.resolved ?? null}
                icon={roomy ? CircleCheck : undefined}
                tone="green"
                to={STATUS_GROUP_LINKS.resolved}
                loading={pending}
                hint="Fixed, verified or closed"
                className={TILE_CLASS}
              />
            </div>
          </section>
        )}
      </DashboardHero>

      {failed ? (
        <ErrorState title="Your dashboard could not be loaded" error={error} onRetry={refetch} />
      ) : (
        <Cascade ready={gate.cascade} className={cn('space-y-3', gate.waiting && 'invisible')} delay={0.12}>
          <StaggerItem index={0}>
            <ActiveComplaintPanel active={data?.active_complaint} loading={pending} />
          </StaggerItem>
          {data && !pending ? (
            <StaggerItem index={1} className="flex justify-end">
              <Button variant="link" size="sm" to={STATUS_GROUP_LINKS.all}>
                View all your complaints
              </Button>
            </StaggerItem>
          ) : null}
        </Cascade>
      )}
    </>
  )
}
