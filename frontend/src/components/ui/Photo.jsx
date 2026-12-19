/**
 * Photo - one of CivicAI's real, licensed photographs (src/data/photos.generated.js, built by
 * frontend/scripts/images/build_images.py; credits in docs/IMAGE_CREDITS.md).
 *
 * - <picture> with AVIF and WebP srcsets; the browser picks the smallest file that fills `sizes`.
 * - Explicit width / height from the fixed crop ratio, so the layout never shifts while it loads.
 * - A blurred 24px placeholder is painted underneath until the photo has decoded (blur-up).
 * - Lazy by default; `priority` loads it eagerly with fetchpriority="high" (the one hero photo of a page).
 * - `alt` comes from the selection (meaningful, describes the scene); pass alt="" when the photo is decorative
 *   next to text that already says the same.
 *
 * Props: id (key of PHOTOS), sizes (default "100vw"), priority, alt (override), className (the frame),
 * imgClassName, rounded (default true).
 */
import { useState } from 'react'
import { PHOTOS } from '@/data/photos.generated'
import { cn } from '@/utils/cn'

export function Photo({ id, sizes = '100vw', priority = false, alt, className, imgClassName, rounded = true }) {
  const photo = PHOTOS[id]
  const [loaded, setLoaded] = useState(false)
  if (!photo) return null
  return (
    <div
      className={cn('relative overflow-hidden bg-sunken', rounded && 'rounded-xl', className)}
      style={{ aspectRatio: photo.ratio.replace(':', ' / ') }}
    >
      {!loaded ? (
        <img
          aria-hidden="true"
          alt=""
          src={photo.placeholder}
          className="absolute inset-0 size-full scale-110 object-cover blur-xl"
        />
      ) : null}
      <picture>
        <source type="image/avif" srcSet={photo.avif} sizes={sizes} />
        <source type="image/webp" srcSet={photo.webp} sizes={sizes} />
        <img
          src={photo.fallback}
          alt={alt ?? photo.alt}
          width={photo.width}
          height={photo.height}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding="async"
          // A photo already in the cache can finish before React attaches onLoad: check `complete` too.
          ref={(node) => {
            if (node?.complete && node.naturalWidth) setLoaded(true)
          }}
          onLoad={() => setLoaded(true)}
          className={cn(
            'relative size-full object-cover transition-opacity duration-300 ease-standard',
            loaded ? 'opacity-100' : 'opacity-0',
            imgClassName,
          )}
        />
      </picture>
    </div>
  )
}

export default Photo
