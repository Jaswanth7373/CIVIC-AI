/**
 * StatusTile - the quiet visual of the error pages: a large status code and one icon on a soft panel.
 * Decorative (the page heading says what happened), so it is hidden from assistive technology.
 * Props: code ("404"), icon (lucide component), tone ('neutral' | 'warning'), className.
 */
import { cn } from '@/utils/cn'
import { renderIcon } from '@/utils/icons'

export function StatusTile({ code, icon, tone = 'neutral', className }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-2xl border border-line bg-surface-2',
        className,
      )}
    >
      <span
        className={cn(
          'pointer-events-none absolute -right-6 -top-6 size-48 rounded-full blur-3xl',
          tone === 'warning' ? 'bg-marking-200/60 dark:bg-marking-500/15' : 'bg-sign-100/70 dark:bg-sign-500/15',
        )}
      />
      <div className="relative flex flex-col items-center gap-4">
        <span
          className={cn(
            'grid size-14 place-items-center rounded-full',
            tone === 'warning' ? 'bg-accent-soft text-accent-ink' : 'bg-primary-soft text-primary-ink',
          )}
        >
          {renderIcon(icon, { className: 'size-6' })}
        </span>
        <span className="font-display text-[clamp(4rem,3rem+5vw,7rem)] font-semibold leading-none tracking-[-0.05em] text-ink">
          {code}
        </span>
      </div>
    </div>
  )
}

export default StatusTile
