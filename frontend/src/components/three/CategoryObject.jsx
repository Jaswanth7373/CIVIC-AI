/**
 * CategoryObject - a tactile 3D object for a complaint category (pothole, garbage, drainage, streetlight, water
 * leak, open manhole, road crack, fallen tree, other): a render of the street's own procedural model
 * (models.js buildCategoryObject), shown as an image so a page of them costs no WebGL context at all.
 *
 * Tactile, not decorative noise:
 * - `interactive`: tilts towards a fine pointer (CSS 3D transform, max 10 degrees) and settles back on leave;
 * - `selected`: lifts and rests at a slight angle, with a soft shadow that stays on the ground;
 * - `bob`: a slow float (empty states). Reduced motion: none of these move, the object simply sits there.
 * The image is decorative (alt=""): the control around it carries the category name.
 *
 * Props: kind (category name or slug; unknown kinds get 'other'), size (px, default 96), interactive, selected,
 * bob, className.
 */
import { useRef } from 'react'
import { CATEGORY_SPRITES } from '@/data/sceneImages.generated'
import { objectKind } from './categoryKinds'
import { cn } from '@/utils/cn'

export function CategoryObject({ kind, size = 96, interactive = false, selected = false, bob = false, className }) {
  const sprite = CATEGORY_SPRITES[objectKind(kind)] ?? CATEGORY_SPRITES.other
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

  if (!sprite) return null
  return (
    <span
      aria-hidden
      className={cn('category-object relative inline-block shrink-0', bob && 'category-object-bob', className)}
      style={{ width: size, height: size }}
      data-selected={selected ? 'true' : undefined}
      onPointerMove={interactive ? onPointerMove : undefined}
      onPointerLeave={interactive ? onPointerLeave : undefined}
    >
      <span className="category-object-shadow" />
      <span ref={tiltRef} className="category-object-tilt block size-full">
        <picture>
          <source type="image/avif" srcSet={sprite.avif} sizes={`${size}px`} />
          <source type="image/webp" srcSet={sprite.webp} sizes={`${size}px`} />
          <img src={sprite.src} alt="" width={size} height={size} loading="lazy" decoding="async" draggable={false} className="size-full object-contain" />
        </picture>
      </span>
    </span>
  )
}

export default CategoryObject
