import { PHOTOS } from '@/data/photos.generated'
import { cn } from '@/utils/cn'
import { renderIcon } from '@/utils/icons'

/*
 * RoadScene - the art of the empty, error and "road closed" states: a real photograph of an Indian street (the
 * licensed photo library, data/photos.generated.js) in a rounded frame, with the state's pictogram on a small
 * glass chip in its corner. No drawn or cartoon art. Decorative (aria-hidden): the heading beside it says what
 * happened. The boxes keep the size of the drawings they replace, so no layout moves.
 *
 * Which photograph:
 * - guide (empty, no results): a quiet street under its lamps at night;
 * - warning with a barrier (something failed, retry): a road of water-filled potholes;
 * - warning without one (take another way: reload): a street of parked auto-rickshaws;
 * - deadEnd (page not found): an unfinished drain beside the road;
 * - noEntry (no access): a tree fallen across the road.
 */
const SIZES = {
  md: { className: 'aspect-[280/160] w-[15.5rem]', sizes: '496px', chip: 'left-2.5 top-2.5 size-8 rounded-lg', icon: 16 },
  sm: { className: 'aspect-[96/64] w-24', sizes: '192px', chip: 'left-1.5 top-1.5 size-5 rounded-md', icon: 11 },
}

const PHOTO = {
  guide: { id: 'streetlight-night', focus: '50% 62%' },
  warning: { id: 'pothole-road', focus: '50% 60%' },
  detour: { id: 'street-autos', focus: '50% 55%' },
  deadEnd: { id: 'drain', focus: '50% 55%' },
  noEntry: { id: 'fallen-tree', focus: '50% 50%' },
}

export function RoadScene({ sign = 'guide', icon, barrier = false, size = 'md', className }) {
  const spec = SIZES[size] ?? SIZES.md
  const entry = sign === 'warning' && !barrier ? PHOTO.detour : (PHOTO[sign] ?? PHOTO.guide)
  const photo = PHOTOS[entry.id]
  if (!photo) return null
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative block max-w-full shrink-0 overflow-hidden rounded-xl bg-sunken shadow-[0_18px_40px_-22px_rgb(0_0_0/0.55)] ring-1 ring-line',
        spec.className,
        className,
      )}
    >
      <picture>
        <source type="image/avif" srcSet={photo.avif} sizes={spec.sizes} />
        <source type="image/webp" srcSet={photo.webp} sizes={spec.sizes} />
        <img
          src={photo.fallback}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="size-full object-cover"
          style={{ objectPosition: entry.focus, backgroundImage: `url("${photo.placeholder}")`, backgroundSize: 'cover' }}
        />
      </picture>
      <span className="absolute inset-0 bg-[linear-gradient(180deg,rgb(0_0_0/0.28),transparent_45%,rgb(0_0_0/0.18))]" />
      {icon ? (
        <span className={cn('absolute grid place-items-center bg-black/45 text-white ring-1 ring-white/20 backdrop-blur-sm', spec.chip)}>
          {renderIcon(icon, { width: spec.icon, height: spec.icon, strokeWidth: 2.25 })}
        </span>
      ) : null}
    </span>
  )
}

export default RoadScene
