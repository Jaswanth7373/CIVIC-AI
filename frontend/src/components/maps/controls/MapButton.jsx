/**
 * Square map button (zoom, compass, fullscreen, locate, layers...): 40 px with a mouse, 44 px on touch screens,
 * a visible focus ring, an accessible name and a tooltip-style title. `pressed` sets aria-pressed.
 */
import { cn } from '@/utils/cn'

export function MapButton({ label, icon: Icon, pressed, onClick, className, children, disabled, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed === undefined ? undefined : Boolean(pressed)}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'grid size-10 place-items-center text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:size-11',
        pressed && 'bg-primary-soft text-primary-ink hover:bg-primary-soft',
        className,
      )}
      {...props}
    >
      {Icon ? <Icon aria-hidden className="size-[18px]" /> : null}
      {children}
    </button>
  )
}

/** A vertical group of MapButtons in one card. */
export function MapButtonGroup({ className, children, label }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface/95 shadow-[var(--shadow-overlay)] backdrop-blur-sm', className)}
    >
      {children}
    </div>
  )
}

export default MapButton
