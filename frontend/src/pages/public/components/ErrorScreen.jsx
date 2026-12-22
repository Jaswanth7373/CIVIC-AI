import { CategoryObject } from '@/components/three/CategoryObject'
import { cn } from '@/utils/cn'
import { MUTED_TEXT_AA } from './contrast'
import { PAGE_TITLE_CLASS } from './Section'

/**
 * Error screens (not found, no access): expressive type with one small 3D object, one heading, one line, one main
 * action and at most one quiet secondary link. Public pages: a two-column scene - the giant outlined status code
 * (decorative) with the object resting on it beside the large heading. Inside the dashboard shell (`compact`): the
 * quiet centred version. The object is a pre-rendered image of the street's own model (no WebGL); it floats gently,
 * and sits still with reduced motion.
 *
 * Props: object (category kind for CategoryObject, e.g. 'other' = a traffic cone), code (status code shown large,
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
            <p className="eyebrow flex items-center gap-3">
              <span className="text-ink">{code}</span>
              <span aria-hidden className="h-px w-10 bg-marking-500" />
              <span>Error</span>
            </p>
          ) : null}
          <h1 className="pub-error-title mt-6 text-ink">{title}</h1>
          <p className="lead-fluid mt-6 max-w-xl text-ink-2">{children}</p>
          <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">
            {action}
            {secondary}
          </div>
        </div>
        <div aria-hidden="true" className="relative order-first grid min-h-48 place-items-center lg:order-none">
          {code ? <span className="pub-error-code select-none">{code}</span> : null}
          <div className="absolute inset-x-0 bottom-[6%] flex justify-center">
            <CategoryObject kind={object} size={176} bob className="max-sm:size-32!" />
          </div>
        </div>
      </div>
    </div>
  )
}

export default ErrorScreen
