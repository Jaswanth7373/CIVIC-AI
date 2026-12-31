/**
 * Citizen dashboard (/citizen/dashboard), after the Linen "Citizen Portal Home" design.
 * - The hero: greeting, one sentence on what is open, "Report an issue" (the screen's one primary action) and one
 *   secondary action (rate waiting fixes, else follow the active complaint, else the list). Beside it, the
 *   citizen's lane as a postcard whose status markers follow their real totals (CitizenHome.Postcard).
 * - The journey: pending -> in progress -> resolved as stepping stones, each a link to the filtered list.
 * - Recent updates: the five newest complaints and where each stands; then the active complaint's timeline.
 * Civic points live on the profile, notifications behind the bell, the full list under "My complaints".
 *
 * One request: GET /api/analytics/dashboard/ (citizen shape). Reduced motion: everything is simply there.
 */
import { ClipboardList, Route, Send, Star } from 'lucide-react'
import { StaggerItem } from '@/components/motion/Stagger'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/ErrorState'
import { Skeleton } from '@/components/ui/Skeleton'
import { useApi } from '@/hooks/useApi'
import { useAuth } from '@/hooks/useAuth'
import { Cascade } from '@/pages/shared/components/Cascade'
import { DashboardHero } from '@/pages/shared/components/DashboardHero'
import { firstNameOf, greetingFor, todayLabel } from '@/pages/shared/components/greeting'
import { useSkeletonGate } from '@/pages/shared/components/useSkeletonGate'
import { analyticsService } from '@/services/analyticsService'
import { cn } from '@/utils/cn'
import { STATUS_GROUP_LINKS, trackingPath } from './components/complaintHelpers'
import { Journey, Postcard, RecentUpdates } from './components/CitizenHome'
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
      <Button variant="outline" size="lg" leftIcon={Star} to={to} className="w-full rounded-full border-[#0c3f2f] sm:w-auto dark:border-line-strong">
        {requests.length === 1 ? 'Rate the fix' : `Rate ${requests.length} fixes`}
      </Button>
    )
  }
  const active = data?.active_complaint?.complaint
  if (active) {
    return (
      <Button variant="outline" size="lg" leftIcon={Route} to={trackingPath(active.id)} className="w-full rounded-full border-[#0c3f2f] sm:w-auto dark:border-line-strong">
        Track active complaint
      </Button>
    )
  }
  return (
    <Button variant="outline" size="lg" leftIcon={ClipboardList} to={STATUS_GROUP_LINKS.all} className="w-full rounded-full border-[#0c3f2f] sm:w-auto dark:border-line-strong">
      My complaints
    </Button>
  )
}

export default function CitizenDashboard() {
  const { user } = useAuth()
  const { data, loading, error, refetch } = useApi(() => analyticsService.dashboard(), [])
  const firstName = firstNameOf(user)
  const pending = !data && loading
  const totals = data?.totals
  const failed = Boolean(error && !data)
  const gate = useSkeletonGate(pending)

  return (
    <>
      <DashboardHero
        title={`${greetingFor()}${firstName ? `, ${firstName}` : ''}`}
        documentTitle="Dashboard"
        kicker={todayLabel()}
        description={describeTotals(totals)}
        loading={pending}
        sceneKey="citizen"
        aside={failed ? null : <Postcard totals={totals} />}
        asideClassName="lg:w-[min(46%,40rem)]"
        actions={
          <>
            <Button size="lg" leftIcon={Send} to="/citizen/report" className="w-full rounded-full bg-[#0d4434] hover:bg-[#0a382a] sm:w-auto dark:bg-primary dark:hover:bg-primary/90">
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
        {failed ? null : <Journey totals={totals} loading={pending} />}
      </DashboardHero>

      {failed ? (
        <ErrorState title="Your dashboard could not be loaded" error={error} onRetry={refetch} />
      ) : (
        <Cascade ready={gate.cascade} className={cn('space-y-6', gate.waiting && 'invisible')} delay={0.12}>
          <StaggerItem index={0}>
            <RecentUpdates complaints={data?.recent_complaints} loading={pending} />
          </StaggerItem>
          <StaggerItem index={1}>
            <ActiveComplaintPanel active={data?.active_complaint} loading={pending} />
          </StaggerItem>
          {data && !pending ? (
            <StaggerItem index={2} className="flex justify-end">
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
