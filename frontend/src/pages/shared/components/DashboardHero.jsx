/**
 * DashboardHero - the opening of the citizen and officer dashboards: today's date, the greeting (the page's
 * only h1), one sentence that sums up where the user stands, and the next action. Calm and flat: the live
 * 3D city card (Phase 3 of the redesign) sits beside it on the citizen dashboard, not behind it.
 *
 * Props:
 * - title: the h1 (the greeting); `documentTitle` sets the browser tab title
 * - kicker: small line above the title (today's date), set as the house eyebrow with a time-of-day glyph
 * - description: the live summary sentence
 * - meta: extra row under the description (e.g. the officer's department and zone)
 * - actions: buttons (the next action first)
 * - aside: optional content on the right from lg (the citizen's postcard, the officer's route map);
 *   `asideClassName` sets its width
 * - loading: the summary is still on its way; its lines are held by skeleton bars so nothing below moves
 * - children: content under the header (the key-number tiles)
 * `beaconColor` and `sceneKey` belonged to the old road scene and are accepted but unused.
 *
 * Look: a faint wash of light behind the greeting - golden hour on the paper theme, a green street-light haze at
 * night (`app-hero-glow`, styles/app.css) - so the first screen feels like a welcome rather than a report. The
 * text itself never animates in: it is readable at once.
 */
import { Moon, Sun, Sunrise } from 'lucide-react'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn } from '@/utils/cn'
import '@/styles/app.css'

/** Shared by the summary and its placeholder, so `lh` (the line height) is the same in both. */
const DESCRIPTION_CLASS = 'mt-3 min-h-[2lh] text-base leading-relaxed text-ink-2 sm:min-h-[1lh] sm:text-[17px]'

/** Morning, day or evening glyph for the eyebrow (the greeting's own time of day). */
function TimeGlyph() {
  const hour = new Date().getHours()
  const Icon = hour < 12 ? Sunrise : hour < 17 ? Sun : Moon
  return (
    <span aria-hidden className="grid size-6 place-items-center rounded-full bg-accent-soft text-accent-ink">
      <Icon className="size-3.5" strokeWidth={2.2} />
    </span>
  )
}

// eslint-disable-next-line no-unused-vars
export function DashboardHero({ title, documentTitle, kicker, description, meta, actions, aside, asideClassName, loading = false, beaconColor, sceneKey, children, className }) {
  useDocumentTitle(documentTitle ?? (typeof title === 'string' ? title : undefined))

  return (
    <div className={cn('mb-8', className)}>
      <header className="app-hero-glow relative flex flex-col gap-6 pb-6 pt-2 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
        <div className="min-w-0 max-w-2xl">
          {kicker ? (
            <p className="eyebrow flex items-center gap-2.5">
              <TimeGlyph />
              {kicker}
            </p>
          ) : null}
          <h1 className="portal-title mt-3 text-balance font-display text-[clamp(2.1rem,1.45rem+2.1vw,3.6rem)] font-bold leading-[1.04] tracking-[-0.035em]">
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
          {actions ? <div className="mt-7 flex flex-wrap items-center gap-3">{actions}</div> : null}
        </div>
        {aside ? <div className={cn('w-full shrink-0 lg:w-[24rem]', asideClassName)}>{aside}</div> : null}
      </header>
      {children}
    </div>
  )
}

export default DashboardHero
