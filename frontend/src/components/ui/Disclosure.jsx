import { ChevronDown } from 'lucide-react'
import { cn } from '@/utils/cn'

/**
 * A card that starts closed: the detail behind "Learn more" (content diet, redesign phase 5). A native
 * <details>/<summary>, so keyboard (Enter / Space), screen readers ("collapsed / expanded") and find-in-page
 * (Chrome opens it on a match) work without script.
 *
 * Props: id (an anchor target), title, description (one line under it, shown while closed too), icon (lucide component), defaultOpen,
 * className, children (the hidden detail).
 */
export function Disclosure({ id, title, description, icon: Icon, defaultOpen = false, className, children }) {
  return (
    <details id={id} open={defaultOpen || undefined} className={cn('group/disclosure rounded-xl border border-line bg-surface', className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 rounded-xl px-5 py-4 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        {Icon ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
            <Icon aria-hidden className="size-4" />
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block font-display text-base font-bold text-ink">{title}</span>
          {description ? <span className="mt-0.5 block text-sm text-ink-2">{description}</span> : null}
        </span>
        <ChevronDown
          aria-hidden
          className="mt-1 size-4 shrink-0 text-ink-3 transition-transform duration-150 group-open/disclosure:rotate-180"
        />
      </summary>
      <div className="border-t border-line px-5 py-5">{children}</div>
    </details>
  )
}

export default Disclosure
