import { useOwnRef } from '@/components/motion/refs'
import { useSpotlight } from '@/components/motion/spotlight'
import { cn } from '@/utils/cn'
import { renderIcon } from '@/utils/icons'

/**
 * Hover depth for clickable cards: the card lifts 2px onto the "raised" elevation, its hairline darkens and a soft
 * light follows the mouse under the content (`spotlight`, index.css). 320 ms expo-out; a press settles it at
 * once. No lift with reduced motion, no light on touch screens.
 */
const INTERACTIVE =
  'spotlight cursor-pointer transition-[translate,box-shadow,border-color] duration-320 ease-expo ' +
  'hover:-translate-y-0.5 hover:border-line-strong hover:elev-raised active:translate-y-0 active:duration-160 ' +
  'motion-reduce:hover:translate-y-0'

/**
 * Panel container: `bg-surface`, a 1px hairline and a 20px radius, deliberately flat (elevation "base"): static
 * panels never get a shadow. A card that IS the click target - `interactive`, or automatically when it has
 * `onClick`, `href` or `to` - rises onto the "raised" elevation on hover, with a cursor spotlight (it uses the
 * card's ::before, so don't add `before:` classes to an interactive card). Compose with CardHeader / CardBody /
 * CardFooter. `ref` reaches the element.
 * @param {{as?: import('react').ElementType, interactive?: boolean, className?: string, children?: import('react').ReactNode}} props
 */
export function Card({ as: Component = 'section', interactive, className, children, ref: forwardedRef, ...props }) {
  const isInteractive = interactive ?? Boolean(props.onClick || props.href || props.to)
  const [ref, setRef] = useOwnRef(forwardedRef)
  useSpotlight(ref, { enabled: isInteractive })
  return (
    <Component
      ref={setRef}
      className={cn('min-w-0 rounded-xl border border-line bg-surface', isInteractive && INTERACTIVE, className)}
      {...props}
    >
      {children}
    </Component>
  )
}

/**
 * Card heading row: optional icon chip, title, description and right-aligned actions.
 * The heading keeps at least 13rem: when the actions do not fit beside it (filter selects or a chart / table
 * toggle on a phone), they wrap onto their own row under the title instead of squeezing it to a sliver.
 * @param {{title?: import('react').ReactNode, description?: import('react').ReactNode, actions?: import('react').ReactNode,
 *          icon?: import('react').ComponentType, titleAs?: import('react').ElementType, className?: string}} props
 */
export function CardHeader({ title, description, actions, icon, titleAs: Title = 'h2', className, children }) {
  return (
    <div className={cn('flex flex-wrap items-start gap-3 px-5 pb-2 pt-5 sm:px-6', className)}>
      {icon ? (
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-sunken text-ink-2">
          {renderIcon(icon, { className: 'size-4' })}
        </span>
      ) : null}
      <div className="min-w-0 flex-[1_1_13rem]">
        {title ? <Title className="font-display text-[1.0625rem] font-semibold leading-snug text-ink">{title}</Title> : null}
        {description ? <p className="mt-0.5 text-sm text-ink-2">{description}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export function CardBody({ className, children, ...props }) {
  return (
    <div className={cn('px-5 py-4 sm:px-6', className)} {...props}>
      {children}
    </div>
  )
}

export function CardFooter({ className, children, ...props }) {
  return (
    <div
      className={cn('flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t border-line px-5 py-3.5 sm:px-6', className)}
      {...props}
    >
      {children}
    </div>
  )
}

export default Card
