import { CategoryObject } from '@/components/three/CategoryObject'
import { cn } from '@/utils/cn'
import { MUTED_TEXT_AA } from './contrast'
import { PAGE_TITLE_CLASS } from './Section'

/**
 * Error screens (not found, no access): one small 3D object, one heading, one line, one main action and at most
 * one quiet secondary link (content diet, redesign phase 5). The object is a pre-rendered image of the street's
 * own model (no WebGL); it floats gently, and sits still with reduced motion.
 *
 * Props: object (category kind for CategoryObject, e.g. 'other' = a traffic cone), title, children (the line),
 * action (the main Button), secondary (a link or button), compact (inside the dashboard shell).
 */
export function ErrorScreen({ object = 'other', title, children, action, secondary, compact = false }) {
  return (
    <div className={cn(MUTED_TEXT_AA, compact ? 'py-10 sm:py-16' : 'bg-bg')}>
      <div
        className={cn(
          'mx-auto flex w-full max-w-xl flex-col items-center px-4 text-center',
          compact ? '' : 'py-16 sm:py-24 lg:min-h-[calc(100svh-var(--public-header-h)-4rem)] lg:justify-center',
        )}
      >
        <CategoryObject kind={object} size={compact ? 112 : 144} bob />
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

export default ErrorScreen
