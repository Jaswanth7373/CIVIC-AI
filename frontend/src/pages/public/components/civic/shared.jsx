/**
 * Small pieces shared by the landing sections built from the Linen design (see LandingPage.jsx).
 *
 * - CivicImage: a local, pre-sized WebP render (public/images/civic, generated with Linen; docs/IMAGE_CREDITS.md).
 * - Eyebrow: the spaced uppercase label with the short orange rule under it. `as` lets a section make it its
 *   heading (the required section names are headings; the big display line under them is not).
 */
import { cn } from '@/utils/cn'

export function CivicImage({ name, widths, sizes, alt = '', className, priority = false, ...props }) {
  const largest = widths[widths.length - 1]
  return (
    <img
      src={`/images/civic/${name}-${largest}.webp`}
      srcSet={widths.map((width) => `/images/civic/${name}-${width}.webp ${width}w`).join(', ')}
      sizes={sizes}
      alt={alt}
      decoding="async"
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
      draggable={false}
      className={className}
      {...props}
    />
  )
}

export function Eyebrow({ as: Tag = 'p', id, children, duo = false, center = false, className }) {
  return (
    <div className={cn('flex flex-col gap-3', center && 'items-center text-center', className)}>
      <Tag id={id} className="civic-eyebrow">
        {children}
      </Tag>
      <span aria-hidden className={cn('civic-eyebrow-rule', duo && 'civic-eyebrow-rule--duo')} />
    </div>
  )
}
