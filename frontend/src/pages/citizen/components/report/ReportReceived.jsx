import { Check } from 'lucide-react'
import { CategoryObject } from '@/components/media/CategoryObject'
import { cn } from '@/utils/cn'

/**
 * Signature moment 4 (of 5): the report has landed. Shown once the AI replay has finished, above the work order.
 *
 * The category's photo tile drops onto the page and settles on a spring, two rings ripple out from where it lands
 * (green, then saffron) and a check stamps on: 700 ms in all, CSS only (index.css "Report received"), transform
 * and opacity only. With reduced motion everything is simply there.
 *
 * The art is decorative; the words are the confirmation (the page heading already says "Complaint submitted",
 * and the replay's live region has announced the result), so this adds the one thing not yet said: what
 * happens next.
 *
 * `routed`: the AI sent it straight to a department (otherwise the page's own notice explains the human check).
 *
 * @param {{category?: string|{name?: string, slug?: string}|null, routed?: boolean, className?: string}} props
 */
export function ReportReceived({ category, routed = false, className }) {
  const kind = category && typeof category === 'object' ? category.slug || category.name : category
  return (
    <div className={cn('flex items-center gap-4 rounded-xl border border-line bg-surface px-4 py-3', className)} data-report-received>
      <div aria-hidden className="report-received-art relative grid size-20 shrink-0 place-items-center">
        <span className="report-received-ring" />
        <span className="report-received-ring report-received-ring-late" />
        <span className="report-received-drop">
          <CategoryObject kind={kind || 'other'} size={76} />
        </span>
        <span className="report-received-check absolute right-0.5 bottom-1.5 grid size-6 place-items-center rounded-full bg-primary text-white ring-2 ring-surface">
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      </div>
      <div className="min-w-0">
        <p className="font-display text-lg font-bold text-ink">Thank you. Your report is in.</p>
        <p className="text-sm text-ink-2">
          {routed ? 'The department has it now. ' : ''}You will get a notification at every step.
        </p>
      </div>
    </div>
  )
}

export default ReportReceived
