/**
 * ResolveSteps / ResolveStep - the numbered steps of the resolution form (Before photo, After photo, Remarks).
 *
 * <ResolveSteps>
 *   <ResolveStep title="Before photo" done={...} status="Citizen's photo in use">...</ResolveStep>
 * </ResolveSteps>
 *
 * A vertical stepper: every step stays open (an officer on site often takes both photos first, and nothing is
 * hidden behind a Next button), each asks for one thing, and its disc turns into a green tick once that thing is
 * there. The current step is the first one not done: it wears the yellow ring, like the report wizard's
 * ReportStepper. A hairline joins the steps and turns green below a done step. ResolveSteps numbers the steps;
 * each step's heading spells out its state for screen readers.
 */
import { Children, cloneElement, isValidElement } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/utils/cn'

export function ResolveSteps({ className, children }) {
  const steps = Children.toArray(children).filter(isValidElement)
  const current = steps.findIndex((step) => !step.props.done)
  return (
    <ol aria-label="Steps to resolve" className={cn('grid', className)}>
      {steps.map((step, index) =>
        cloneElement(step, { number: index + 1, total: steps.length, current: index === current, last: index === steps.length - 1 }),
      )}
    </ol>
  )
}

export function ResolveStep({ number, total, title, status, done = false, current = false, last = false, children }) {
  const state = done ? 'done' : current ? 'current step' : 'to do'
  const headingId = `resolve-step-${number}`
  return (
    <li className="relative grid grid-cols-[30px_minmax(0,1fr)] gap-x-3 sm:gap-x-4">
      {!last ? (
        <span
          aria-hidden
          className={cn('absolute bottom-1 left-[14px] top-[34px] w-[2px] rounded-full', done ? 'bg-sign-600' : 'bg-line-strong')}
        />
      ) : null}
      <span
        aria-hidden
        className={cn(
          'relative z-10 grid size-[30px] place-items-center rounded-full font-display text-sm font-bold tabular',
          done && 'bg-sign-600 text-white',
          !done && current && 'bg-surface text-ink ring-[3px] ring-marking-500',
          !done && !current && 'bg-surface text-ink-3 ring-1 ring-line-strong',
        )}
      >
        {done ? <Check className="size-4" strokeWidth={3} /> : number}
      </span>
      <section className={cn('min-w-0', !last && 'pb-6')}>
        <h3 id={headingId} className="flex min-h-[30px] flex-wrap items-baseline gap-x-2 pt-1 text-sm font-semibold text-ink">
          {title}
          {status ? <span className="text-xs font-medium text-ink-3">{status}</span> : null}
          <span className="sr-only">{`, step ${number} of ${total}, ${state}`}</span>
        </h3>
        <div className="mt-2.5">{children}</div>
      </section>
    </li>
  )
}

export default ResolveSteps
