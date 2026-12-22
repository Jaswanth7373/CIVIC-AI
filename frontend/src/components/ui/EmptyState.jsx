import { isValidElement } from 'react'
import { Inbox } from 'lucide-react'
import { Illustration } from '@/components/illustrations'
import { CategoryObject } from '@/components/three/CategoryObject'
import { cn } from '@/utils/cn'
import { renderIcon } from '@/utils/icons'

/**
 * Empty state that invites the next action ("No complaints yet" + "Report an issue").
 *
 * Art: by default a small 3D object from the street (a render of its procedural model, components/three
 * CategoryObject) floating gently - `object` picks which ('other' - a traffic cone - unless the context has a
 * better one: 'pothole', 'garbage', 'streetlight' ...). `illustration` still takes an older scene by name
 * ('search', 'roadworks', ...), any element, or `false` for the plain round icon chip. The art is decorative;
 * the title and description carry the message. A faint green glow sits behind the art (the panel's ::before).
 * Copy rule: say what is missing and what to do next - never invent figures to fill the space.
 *
 * @param {object} props
 * @param {import('react').ComponentType} [props.icon=Inbox] pictogram (in the chip, or on an older scene)
 * @param {string} [props.object='other'] which 3D object to show (CategoryObject kind)
 * @param {string|import('react').ReactElement|false} [props.illustration] scene name, element, or false for the chip
 * @param {import('react').ReactNode} props.title
 * @param {import('react').ReactNode} [props.description]
 * @param {import('react').ReactNode} [props.action] usually a <Button>
 * @param {boolean} [props.bordered=true] dashed panel; set false inside cards and tables
 * @param {boolean} [props.compact] less vertical padding, smaller illustration
 * @param {import('react').ElementType} [props.titleAs='h2']
 */
export function EmptyState({
  icon,
  illustration,
  object = 'other',
  title,
  description,
  action,
  bordered = true,
  compact = false,
  titleAs: Title = 'h2',
  className,
}) {
  const size = compact ? 'sm' : 'md'
  let art
  if (illustration === false || illustration === null || illustration === 'none') {
    art = (
      <span className="mb-4 grid size-12 place-items-center rounded-full bg-sunken text-ink-3 ring-1 ring-inset ring-line">
        {renderIcon(icon ?? Inbox, { className: 'size-6' })}
      </span>
    )
  } else if (isValidElement(illustration)) {
    art = <div className={compact ? 'mb-2' : 'mb-3'}>{illustration}</div>
  } else if (typeof illustration === 'string') {
    art = <Illustration name={illustration} icon={icon} size={size} className={compact ? 'mb-2' : 'mb-3'} />
  } else {
    art = <CategoryObject kind={object} size={compact ? 72 : 104} bob className={compact ? 'mb-2' : 'mb-3'} />
  }

  return (
    <div
      className={cn(
        'relative isolate flex flex-col items-center justify-center text-center',
        // The glow: an ellipse fading out from its centre, behind the art.
        'before:pointer-events-none before:absolute before:left-1/2 before:-z-10 before:w-[min(26rem,100%)] before:-translate-x-1/2',
        'before:rounded-full before:bg-[radial-gradient(closest-side,var(--c-primary-soft),transparent)]',
        compact ? 'px-4 py-7 before:top-2 before:h-28' : 'px-6 py-12 before:top-4 before:h-40',
        bordered && 'rounded-xl border border-dashed border-line-strong bg-surface',
        className,
      )}
    >
      {art}
      {title ? <Title className="font-display text-lg font-semibold tracking-[-0.01em] text-ink">{title}</Title> : null}
      {description ? <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-2">{description}</p> : null}
      {action ? <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  )
}

export default EmptyState
