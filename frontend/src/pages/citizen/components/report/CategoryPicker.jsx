/**
 * CategoryPicker - the report form's category choice as tactile photo tiles (components/media CategoryObject: real photographs):
 * one tile per category plus "Let the AI decide". Each object tilts towards the pointer, and the chosen one lifts
 * with a small spring.
 *
 * It is a native radio group (fieldset + legend, one radio per tile), so the keyboard works as for any radio
 * group (Tab into it, arrows to move, Space to choose) and assistive technology announces the name and state.
 * The objects are decorative; each tile's text is the category name. Value: the category slug, '' for "let the
 * AI decide" - the same value the old select produced.
 *
 * Props: categories (CategoryOut[]), value, onChange(slug), error, hint, legend, className.
 */
import { Sparkles } from 'lucide-react'
import { useId } from 'react'
import { CategoryObject } from '@/components/media/CategoryObject'
import { cn } from '@/utils/cn'

function Tile({ name, value, checked, onChange, label, kind, describedBy }) {
  const object = kind ? (
    <CategoryObject kind={kind} size={64} interactive selected={checked} />
  ) : (
    // "Let the AI decide": no object to pick, the AI's mark instead (same footprint as an object)
    <span aria-hidden className="grid size-16 place-items-center">
      <span className={cn('grid size-11 place-items-center rounded-full transition-transform duration-300 ease-spring', checked ? 'scale-110 bg-primary text-white' : 'bg-primary-soft text-primary')}>
        <Sparkles className="size-5" />
      </span>
    </span>
  )
  return (
    <label
      className={cn(
        'group relative flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border px-2 pb-2.5 pt-2 text-center transition-colors duration-150',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
        checked ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        aria-describedby={describedBy}
        className="sr-only"
      />
      {object}
      <span className={cn('text-[13px] leading-tight', checked ? 'font-semibold text-primary-ink' : 'font-medium text-ink-2')}>{label}</span>
    </label>
  )
}

export function CategoryPicker({ categories, value = '', onChange, error, hint, legend = 'Category', className }) {
  const id = useId()
  const name = `category-${id}`
  const hintId = hint ? `${name}-hint` : undefined
  const errorId = error ? `${name}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  const list = Array.isArray(categories) ? categories : []

  return (
    <fieldset id="report-category" aria-invalid={error ? true : undefined} className={cn('min-w-0', className)}>
      <legend className="mb-1.5 text-sm font-semibold text-ink">
        {legend} <span className="font-normal text-ink-3">(optional)</span>
      </legend>
      {hint ? (
        <p id={hintId} className="mb-3 text-xs text-ink-3">
          {hint}
        </p>
      ) : null}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        <Tile name={name} value="" checked={!value} onChange={onChange} label="Let the AI decide" kind={null} describedBy={describedBy} />
        {list.map((category) => (
          <Tile
            key={category.slug}
            name={name}
            value={category.slug}
            checked={value === category.slug}
            onChange={onChange}
            label={category.name}
            kind={category.slug}
            describedBy={describedBy}
          />
        ))}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-2 text-xs font-medium text-signal-600 dark:text-signal-300">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}

export default CategoryPicker
