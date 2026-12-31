/**
 * CategoryObject - a complaint category (pothole, garbage, drainage, streetlight, water leak, open manhole, road
 * crack, fallen tree, other) as a real photograph of that problem on an Indian street (the licensed photo library,
 * data/photos.generated.js), cropped to a rounded tile. No illustration, no WebGL.
 *
 * Tactile, not decorative noise:
 * - `interactive`: tilts towards a fine pointer (CSS 3D transform, max 10 degrees) and settles back on leave;
 * - `selected`: lifts and rests at a slight angle, with a soft shadow that stays on the ground;
 * - `bob`: a slow float (empty states). Reduced motion: none of these move, the tile simply sits there.
 * The image is decorative (alt=""): the control around it carries the category name.
 *
 * Props: kind (category name or slug; unknown kinds get 'other'), size (px, default 96), interactive, selected,
 * bob, className.
 */
import { useRef } from 'react'
import { PHOTOS } from '@/data/photos.generated'
import { objectKind } from './categoryKinds'
import { cn } from '@/utils/cn'

/** The photo for each kind, and the part of it that fills a square tile. */
const KIND_PHOTO = {
  pothole: { id: 'pothole-road', focus: '55% 70%' },
  road_crack: { id: 'pothole-road', focus: '20% 85%' },
  garbage: { id: 'bins-bilingual', focus: '50% 55%' },
  drainage: { id: 'drain', focus: '50% 60%' },
  streetlight: { id: 'streetlight-night', focus: '50% 35%' },
  water_leak: { id: 'tanker', focus: '45% 55%' },
  open_manhole: { id: 'manhole-covered', focus: '50% 50%' },
  fallen_tree: { id: 'fallen-tree', focus: '50% 55%' },
  other: { id: 'street-autos', focus: '50% 50%' },
}

export function CategoryObject({ kind, size = 96, interactive = false, selected = false, bob = false, className }) {
  const entry = KIND_PHOTO[objectKind(kind)] ?? KIND_PHOTO.other
  const photo = PHOTOS[entry.id]
  const tiltRef = useRef(null)

  const onPointerMove = (event) => {
    if (!interactive || event.pointerType !== 'mouse') return
    const node = tiltRef.current
    const box = node?.getBoundingClientRect()
    if (!box) return
    const x = (event.clientX - box.left) / box.width - 0.5
    const y = (event.clientY - box.top) / box.height - 0.5
    node.style.setProperty('--tilt-x', `${(-y * 20).toFixed(2)}deg`)
    node.style.setProperty('--tilt-y', `${(x * 20).toFixed(2)}deg`)
  }
  const onPointerLeave = () => {
    tiltRef.current?.style.setProperty('--tilt-x', '0deg')
    tiltRef.current?.style.setProperty('--tilt-y', '0deg')
  }

  if (!photo) return null
  return (
    <span
      aria-hidden
      className={cn('category-object category-photo relative inline-block shrink-0', bob && 'category-object-bob', className)}
      style={{ width: size, height: size }}
      data-selected={selected ? 'true' : undefined}
      onPointerMove={interactive ? onPointerMove : undefined}
      onPointerLeave={interactive ? onPointerLeave : undefined}
    >
      <span className="category-object-shadow" />
      <span ref={tiltRef} className="category-object-tilt block size-full overflow-hidden rounded-[22%] bg-sunken">
        <picture>
          <source type="image/avif" srcSet={photo.avif} sizes={`${Math.max(size * 2, 160)}px`} />
          <source type="image/webp" srcSet={photo.webp} sizes={`${Math.max(size * 2, 160)}px`} />
          <img
            src={photo.fallback}
            alt=""
            width={size}
            height={size}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="size-full object-cover"
            style={{ objectPosition: entry.focus, backgroundImage: `url("${photo.placeholder}")`, backgroundSize: 'cover' }}
          />
        </picture>
      </span>
    </span>
  )
}

export default CategoryObject
