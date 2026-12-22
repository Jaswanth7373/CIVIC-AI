/**
 * ComplaintHero - the header of a complaint's own pages (the citizen's complaint, the officer's work order and its
 * resolve / verify steps): the complaint's photo (or a plate in its category colour), the complaint number as a
 * small eyebrow, the title (the page's only h1), one row of badges that says where it stands - status, priority,
 * severity, category, the SLA clock - an optional meta line, and the page's actions.
 *
 * It keeps PageHeader's contracts: the h1 is the morph target of route view transitions
 * (`data-vt-morph-target`), the browser tab title follows `documentTitle` (else a string `title`), and the back
 * link or breadcrumb trail sits above everything.
 *
 * Layout: the photo leads on the left (64px on phones, 112px from sm), the text block beside it; actions sit on
 * the right from lg and wrap under the text below that. The photo is decorative here (alt=""): the same photo is
 * shown, described, further down the page.
 *
 * @param {object} props
 * @param {string|null} [props.photo] image URL
 * @param {boolean} [props.thumb=true] false: no photo or plate (a page that already shows the photo large)
 * @param {{color?: string, icon?: string, slug?: string}|null} [props.category] plate colour and icon without a photo
 * @param {import('react').ReactNode} [props.eyebrow] e.g. the complaint number
 * @param {import('react').ReactNode} props.title
 * @param {string|false} [props.documentTitle]
 * @param {{to: string, label?: string}} [props.back]
 * @param {Array<{label: string, to?: string}>} [props.breadcrumbs] the last item is the current page
 * @param {import('react').ReactNode} [props.badges]
 * @param {import('react').ReactNode} [props.meta]
 * @param {import('react').ReactNode} [props.description]
 * @param {import('react').ReactNode} [props.actions]
 */
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { readableInk, safeColor } from '@/components/charts/palette'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { cn } from '@/utils/cn'
import { getIcon, renderIcon } from '@/utils/icons'

const THUMB = 'size-16 shrink-0 rounded-xl sm:size-28 sm:rounded-2xl'

function HeroThumb({ photo, category }) {
  if (photo) {
    return (
      <span className={cn(THUMB, 'relative overflow-hidden bg-sunken shadow-[0_10px_24px_-14px_rgb(20_24_31/0.5)] ring-1 ring-line')}>
        <img src={photo} alt="" decoding="async" className="size-full object-cover" />
        <span aria-hidden className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]" />
      </span>
    )
  }
  const fill = safeColor(category?.color, '#6a7a77')
  return (
    <span
      aria-hidden
      className={cn(THUMB, 'grid place-items-center shadow-[0_10px_24px_-14px_rgb(20_24_31/0.5)]')}
      style={{ backgroundColor: fill, color: readableInk(fill) }}
    >
      {renderIcon(getIcon(category?.icon || category?.slug), { className: 'size-7 sm:size-10', strokeWidth: 1.9 })}
    </span>
  )
}

const CRUMB_LINK =
  'rounded-sm font-medium transition-colors hover:text-ink pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

export function ComplaintHero({
  photo,
  thumb = true,
  category,
  eyebrow,
  title,
  documentTitle,
  back,
  breadcrumbs,
  badges,
  meta,
  description,
  actions,
  className,
}) {
  useDocumentTitle(documentTitle === false ? false : (documentTitle ?? (typeof title === 'string' ? title : undefined)))

  return (
    <header className={cn('mb-6', className)}>
      {back ? (
        <Link
          to={back.to}
          className="mb-3 inline-flex items-center gap-1 rounded-md text-sm font-semibold text-ink-2 transition-colors hover:text-ink pointer-coarse:min-h-11"
        >
          <ChevronLeft aria-hidden className="size-4" />
          {back.label ?? 'Back'}
        </Link>
      ) : null}
      {breadcrumbs?.length ? (
        <nav aria-label="Breadcrumb" className="mb-3">
          <ol className="flex flex-wrap items-center gap-1 text-sm text-ink-3">
            {breadcrumbs.map((crumb, index) => {
              const last = index === breadcrumbs.length - 1
              return (
                <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
                  {crumb.to && !last ? (
                    <Link to={crumb.to} className={CRUMB_LINK}>
                      {crumb.label}
                    </Link>
                  ) : (
                    <span aria-current={last ? 'page' : undefined} className={cn(last && 'text-ink-2')}>
                      {crumb.label}
                    </span>
                  )}
                  {!last ? <ChevronRight aria-hidden className="size-3.5" /> : null}
                </li>
              )
            })}
          </ol>
        </nav>
      ) : null}

      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 items-start gap-4 sm:gap-5">
          {thumb ? <HeroThumb photo={photo} category={category} /> : null}
          <div className="min-w-0 sm:pt-1">
            {eyebrow ? (
              <p className="eyebrow">{eyebrow}</p>
            ) : null}
            <h1
              data-vt-morph-target=""
              className="mt-1.5 text-balance break-words font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink sm:text-[1.875rem]"
            >
              {title}
            </h1>
            {description ? <p className="mt-1.5 max-w-3xl text-sm text-ink-2 sm:text-[15px]">{description}</p> : null}
            {badges ? <div className="mt-3 flex flex-wrap items-center gap-1.5">{badges}</div> : null}
            {meta ? <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-ink-2">{meta}</div> : null}
          </div>
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  )
}

export default ComplaintHero
