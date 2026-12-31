/**
 * StreetPhoto - a real photograph of an Indian city street, filling its box: the background of the landing hero,
 * the scroll story, the sign-in window, the page intros, error screens and the signed-in home screens (the citizen's
 * postcard, the officer's route card and queue-clear panel, the administrator's city picture, the sidebars).
 *
 * Real, licensed photographs only (data/photos.generated.js, credits in docs/IMAGE_CREDITS.md): nothing is drawn,
 * rendered or generated. Each `shot` names a photo and the part of it that should stay in frame.
 *
 * - Responsive AVIF / WebP sources; the blurred placeholder fills the box until the photo arrives.
 * - `drift`: a slow cinematic push-in (CSS only, compositor), off with reduced motion.
 * - Dark theme: the same photo graded down to dusk in CSS (index.css), so light copy and glass stay readable. The
 *   markup is the same in both themes, so a pre-rendered copy of the page needs no change.
 * - Decorative (alt="", aria-hidden): the copy around it carries the meaning.
 *
 * Props: shot ('hero' | 'calm' | 'card' | 'report' | 'analyze' | 'prioritize' | 'route' | 'verify' | 'zone' | 'city'), theme ('light' |
 * 'dark' forces that grade; default: the page theme), sizes (default '100vw'), priority (eager, high fetch priority - the landing
 * hero's LCP image), drift (default true), className.
 */
import { photoForShot } from './streetShots'
import { cn } from '@/utils/cn'

export function StreetPhoto({ shot = 'hero', theme, sizes = '100vw', priority = false, drift = true, className }) {
  const { id, focus, photo } = photoForShot(shot)

  return (
    <div
      aria-hidden
      className={cn('street-photo absolute inset-0 overflow-hidden bg-sunken', theme === 'dark' && 'street-photo-dark', theme === 'light' && 'street-photo-light', className)}
      style={{ backgroundImage: `url("${photo.placeholder}")`, backgroundSize: 'cover', backgroundPosition: focus }}
    >
      <picture>
        <source type="image/avif" srcSet={photo.avif} sizes={sizes} />
        <source type="image/webp" srcSet={photo.webp} sizes={sizes} />
        <img
          src={photo.fallback}
          alt=""
          width={photo.width}
          height={photo.height}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding="async"
          className={cn('size-full object-cover', drift && 'street-photo-drift')}
          style={{ objectPosition: focus, transformOrigin: focus }}
          data-photo={`${shot}-${id}`}
        />
      </picture>
    </div>
  )
}

export default StreetPhoto
