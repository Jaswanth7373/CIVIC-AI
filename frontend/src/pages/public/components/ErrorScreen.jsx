import { CategoryObject } from '@/components/media/CategoryObject'
import { StreetPhoto } from '@/components/media/StreetPhoto'
import { cn } from '@/utils/cn'
import { MUTED_TEXT_AA } from './contrast'
import { PAGE_TITLE_CLASS } from './Section'

/**
 * Error screens (not found, no access): expressive type, one heading, one line, one main action and at most one
 * quiet secondary link. Public pages: a two-column scene - an aerial still of the city at dusk or night (the landing
 * scene's own pre-rendered render, no WebGL) in a tall frame, the giant outlined status code over it, beside the
 * large heading. Inside the dashboard shell (`compact`): the quiet centred version with one small category photo tile
 * (a pre-rendered image; it floats gently and sits still with reduced motion).
 *
 * Props: object (category kind for CategoryObject, e.g. 'other' = a street of autos), code (status code shown large,
 * decorative), title, children (the line), action (the main Button), secondary (a link or button), compact.
 */
export function ErrorScreen({ object = 'other', code, title, children, action, secondary, compact = false }) {
  if (compact) {
    return (
      <div className={cn(MUTED_TEXT_AA, 'py-10 sm:py-16')}>
        <div className="mx-auto flex w-full max-w-xl flex-col items-center px-4 text-center">
          <CategoryObject kind={object} size={112} bob />
          <h1 className={cn(PAGE_TITLE_CLASS, 'mt-6 text-ink')}>{title}</h1>
          <p className="lead-fluid mt-3 text-ink-2">{children}</p>
          <div className="mt-8 flex flex-col items-center gap-4">
            {action}
            {secondary}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={cn(MUTED_TEXT_AA, 'pub-intro relative overflow-clip bg-bg')}>
      <div className="mx-auto grid w-full max-w-7xl items-center gap-10 px-4 py-16 sm:px-6 sm:py-20 lg:min-h-[calc(100svh-var(--public-header-h))] lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16 lg:px-8">
        <div className="min-w-0">
          {code ? (
            <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink-2">
              <span aria-hidden className="block size-1.5 rounded-full bg-accent" />
              Error {code}
            </p>
          ) : null}
          <h1 className="pub-error-title mt-6 text-ink">{title}</h1>
          <p className="mt-6 max-w-xl text-pretty text-[17px] leading-relaxed text-ink-2 sm:text-lg">{children}</p>
          <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">
            {action}
            {secondary}
          </div>
        </div>
        <div aria-hidden="true" className="relative order-first grid min-h-56 place-items-center sm:min-h-72 lg:order-none lg:min-h-[26rem]">
          <div className="absolute inset-0 overflow-hidden rounded-[28px] shadow-[var(--elev-floating)] ring-1 ring-line">
            <StreetPhoto shot="calm" sizes="(min-width: 1024px) 36vw, 92vw" />
            <div className="absolute inset-0 bg-black/30" />
          </div>
          {code ? <span className="pub-error-code pub-error-code-over relative select-none">{code}</span> : null}
        </div>
      </div>
    </div>
  )
}

export default ErrorScreen
