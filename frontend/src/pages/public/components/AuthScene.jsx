/**
 * The side of the login and registration screens, in the landing page's look (Linen design): the same animated
 * street diorama (pin, light paths to the department cards, tags, the repair) on a warm sunrise panel, with the
 * landing's eyebrow, one line of copy and its three short features.
 *
 * - Large screens: a tall rounded panel beside the form, inset from the page edges, sticky while the form scrolls;
 *   the diorama shrinks with the window's height so the copy under it always fits.
 * - Phones and tablets: a short band under the site header with the diorama only; the form sheet overlaps its
 *   lower edge. Landscape phones get a slim band (styles/public.css, section 3).
 * - Reduced motion: the diorama is still, every overlay in its final state (styles/civic.css).
 * - Decorative, so the whole panel is hidden from assistive technology: screen readers go straight to the page
 *   heading and the form.
 *
 * Props: tagline (one line of copy, large screens), className.
 */
import { CircleCheck, Settings2, Users } from 'lucide-react'
import { cn } from '@/utils/cn'
import { Diorama } from './civic/CivicHero'
import { useStill } from './civic/hooks'

const FEATURES = [
  { icon: Users, label: 'People report' },
  { icon: Settings2, label: 'AI routes to departments' },
  { icon: CircleCheck, label: 'Issues get resolved' },
]

export function AuthScene({ tagline, className }) {
  const still = useStill()
  return (
    <div aria-hidden className={cn('pub-auth-window', still && 'civic-still', className)}>
      <div className="civic-auth-sky relative isolate flex h-full flex-col overflow-hidden lg:rounded-[28px] lg:ring-1 lg:ring-line">
        <div className="hidden flex-col gap-3 px-10 pt-10 lg:flex xl:px-12 xl:pt-12">
          <span className="civic-eyebrow">Cleaner cities. Brighter tomorrows.</span>
          <span className="civic-eyebrow-rule" />
        </div>

        <div className="flex min-h-0 flex-1 items-end justify-center px-4 pb-8 pt-3 sm:pb-10 lg:items-center lg:px-8 lg:pb-0 lg:pt-2">
          <div className="flex aspect-[4/3] h-full max-w-full items-center">
            <Diorama still={still} className="max-w-none" sizes="(min-width: 1024px) 40vw, 60vw" />
          </div>
        </div>

        <div className="hidden px-10 pb-10 lg:block xl:px-12 xl:pb-12">
          {tagline ? (
            <p className="civic-display max-w-[30rem] text-[clamp(1.5rem,0.9rem+1vw,2.125rem)] leading-[1.08]">{tagline}</p>
          ) : null}
          <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-3">
            {FEATURES.map(({ icon: Icon, label }) => (
              <li key={label} className="flex items-center gap-2 text-[15px] font-medium text-ink-2">
                <Icon className="size-5 text-primary" strokeWidth={1.8} />
                {label}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

export default AuthScene
