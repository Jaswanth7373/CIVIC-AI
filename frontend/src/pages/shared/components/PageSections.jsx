/**
 * PageSections - the first-load entrance for the blocks of a page (components/motion Stagger).
 *
 * Each child is wrapped in a StaggerItem: alerts, cards and panels rise 8 px and fade in one after another
 * the first time the page shows its content. Blocks that mount later (an alert after an action, a refetch,
 * a filter change) simply appear, and with reduced motion everything is there at once. Null children are
 * skipped and keep their slot, so a block that comes and goes never shifts the others' keys.
 *
 * Every child gets a wrapper element: keep sticky elements, fixed docks and modals outside (a sticky child
 * would be stuck inside a wrapper of its own height), and pass `itemClassName` when the parent is a grid
 * whose items need `min-w-0`.
 *
 * @param {object} props
 * @param {import('react').ElementType} [props.as='div']
 * @param {string} [props.className] classes of the container (spacing, grid)
 * @param {string} [props.itemClassName] classes of every item wrapper
 * @param {number} [props.step=0.07] seconds between blocks
 * @param {number} [props.delay=0] seconds before the first block
 */
import { Children, isValidElement } from 'react'
import { Stagger, StaggerItem } from '@/components/motion/Stagger'

export function PageSections({ as = 'div', className, itemClassName, step = 0.07, delay = 0, children }) {
  const blocks = Children.toArray(children).filter(isValidElement)
  return (
    <Stagger as={as} className={className} step={step} delay={delay} y={8}>
      {blocks.map((block, index) => (
        <StaggerItem key={block.key} index={index} className={itemClassName}>
          {block}
        </StaggerItem>
      ))}
    </Stagger>
  )
}

export default PageSections
