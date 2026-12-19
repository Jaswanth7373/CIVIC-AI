import { Play } from 'lucide-react'
import { Spinner } from '@/components/ui/Spinner'
import { cn } from '@/utils/cn'

/**
 * The "Play 3D" control over a scene's still (phones, see usePlay3D). `state`: 'idle' shows the button,
 * 'loading' a short status while the scene starts; render nothing once the scene is live or cannot start.
 * A real button (keyboard, screen readers) with a 44 px target; the status is announced politely.
 */
export function ScenePlayButton({ state = 'idle', onPlay, className }) {
  const loading = state === 'loading'
  return (
    <div className={cn('pointer-events-auto', className)} aria-live="polite" data-scene-play>
      {loading ? (
        <span className="glass inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink ring-1 ring-white/30 dark:ring-white/10">
          <Spinner size="sm" decorative />
          Loading 3D…
        </span>
      ) : (
        <button
          type="button"
          onClick={onPlay}
          className="glass inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink ring-1 ring-white/30 transition-transform hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:scale-95 dark:ring-white/10"
        >
          <Play aria-hidden className="size-4 fill-current" />
          Play 3D
          <span className="sr-only"> street scene</span>
        </button>
      )}
    </div>
  )
}

export default ScenePlayButton
