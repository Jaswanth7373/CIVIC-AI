/**
 * DashboardHero - the opening of the citizen and officer dashboards: today's date, the greeting (the page's
 * only h1), one sentence that sums up where the user stands, and the next action. Calm and flat: the live
 * 3D city card (Phase 3 of the redesign) sits beside it on the citizen dashboard, not behind it.
 *
 * Props:
 * - title: the h1 (the greeting); `documentTitle` sets the browser tab title
 * - kicker: small line above the title (today's date)
 * - description: the live summary sentence
 * - meta: extra row under the description (e.g. the officer's department and zone)
 * - actions: buttons (the next action first)
 * - aside: optional content on the right from lg (e.g. the 3D city card)
 * - loading: the summary is still on its way; its lines are held by skeleton bars so nothing below moves
 * - children: content under the header (the key-number tiles)
 * `beaconColor` and `sceneKey` belonged to the old road scene and are accepted but unused.
 */
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn } from '@/utils/cn'

/** Shared by the summary and its placeholder, so `lh` (the line height) is the same in both. */
const DESCRIPTION_CLASS = 'mt-2 min-h-[2lh] text-base leading-relaxed text-ink-2 sm:min-h-[1lh]'

// eslint-disable-next-line no-unused-vars
export function DashboardHero({ title, documentTitle, kicker, description, meta, actions, aside, loading = false, beaconColor, sceneKey, children, className }) {
  useDocumentTitle(documentTitle ?? (typeof title === 'string' ? title : undefined))

  return (
    <div className={cn('mb-8', className)}>
      <header className="flex flex-col gap-6 pb-6 pt-2 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 max-w-2xl">
          {kicker ? <p className="text-sm text-ink-3">{kicker}</p> : null}
          <h1 className="mt-1 font-display text-[clamp(1.875rem,1.4rem+1.6vw,2.75rem)] font-semibold leading-[1.08] tracking-[-0.03em] text-ink">
            {title}
          </h1>
          {loading ? (
            <div aria-hidden className={DESCRIPTION_CLASS}>
              <div className="flex h-[1lh] items-center">
                <Skeleton className="h-3.5 w-full max-w-[26rem]" />
              </div>
            </div>
          ) : description ? (
            <p className={DESCRIPTION_CLASS}>{description}</p>
          ) : null}
          {meta}
          {actions ? <div className="mt-6 flex flex-wrap items-center gap-3">{actions}</div> : null}
        </div>
        {aside ? <div className="w-full shrink-0 lg:w-[22rem]">{aside}</div> : null}
      </header>
      {children}
    </div>
  )
}

export default DashboardHero
