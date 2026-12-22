/**
 * Shared look of text inputs, selects and textareas. Font size is 16px on small screens (iOS Safari zooms
 * into inputs smaller than 16px) and 14px from the `sm` breakpoint. Touch screens get 44px tall controls.
 * The read-only tint applies to inputs and textareas only: a <select> always matches `:read-only` (it has no
 * editable text), so a bare `read-only:` variant painted every select grey as if it were disabled.
 *
 * Focus: the border turns primary and a soft 4px halo grows out of it (160 ms expo-out; in red on an invalid
 * field), inside the global two-band focus outline. At rest a field has no box-shadow at all - the autofill rule
 * in index.css paints autofilled fields with an inset box-shadow, which a resting shadow would override.
 */
export const FIELD_BASE =
  'w-full min-w-0 rounded-xl border border-field bg-surface text-base text-ink placeholder:text-ink-3 ' +
  'transition-[border-color,box-shadow,background-color] duration-160 ease-expo hover:border-ink-3 ' +
  'focus:border-primary focus:shadow-[0_0_0_4px_var(--c-primary-soft)] sm:text-sm ' +
  'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-3 [&:is(input,textarea):read-only]:bg-surface-2'

export const FIELD_INVALID =
  'border-signal-500 hover:border-signal-500 focus:border-signal-500 focus:shadow-[0_0_0_4px_rgb(208_59_43/0.16)] ' +
  'dark:border-signal-400 dark:hover:border-signal-400 dark:focus:border-signal-400 dark:focus:shadow-[0_0_0_4px_rgb(223_84_69/0.22)]'

export const FIELD_SIZES = {
  sm: 'h-8 px-3 text-sm pointer-coarse:h-11',
  md: 'h-11 px-3.5',
  lg: 'h-12 px-4',
}

/** True when an aria-invalid prop value means "invalid". */
export function isInvalidFlag(value) {
  return value === true || value === 'true'
}
