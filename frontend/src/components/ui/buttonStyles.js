/**
 * Button class maps shared by Button and IconButton (kept in a .js module so the component files export
 * components only, as React Fast Refresh requires).
 *
 * Shape: pill buttons (fully rounded), medium weight, one filled primary per screen.
 * Motion (one language: expo-out, 160 ms): `pressable` (index.css) gives every button the same press feedback - a
 * quick 3% squeeze - in CSS only. Filled buttons carry a hairline top highlight; on hover the primary and accent
 * settle onto a soft coloured glow while one band of light glints across them (`sheen`, mouse only, never with
 * reduced motion). A right-hand icon nudges forward on hover (Button). Text links don't squeeze (--press-scale: 1).
 * No variant moves the button itself: primary and accent buttons are magnetic (components/motion/magnetic.js
 * owns their `translate`).
 */
export const BUTTON_BASE =
  'group/button pressable relative inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap font-medium ' +
  'disabled:pointer-events-none disabled:opacity-55 aria-disabled:pointer-events-none aria-disabled:opacity-55'

export const BUTTON_VARIANTS = {
  primary:
    'sheen bg-primary text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(9_70_50/0.22)] ' +
    'hover:bg-primary-hover hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.16),0_14px_30px_-14px_rgb(15_107_79/0.8)] ' +
    'active:bg-sign-800 active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.2)]',
  secondary: 'bg-primary-soft text-primary-ink hover:bg-sign-100 dark:hover:bg-sign-500/25',
  outline:
    'border border-line-strong bg-surface text-ink shadow-[0_1px_2px_rgb(20_24_31/0.04)] hover:border-field hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-sunken hover:text-ink',
  danger:
    'bg-signal-600 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12)] hover:bg-signal-700 ' +
    'hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_14px_30px_-14px_rgb(180_47_32/0.7)] active:bg-signal-800',
  // Amber: a cautionary action (reopen a complaint, confirm a duplicate).
  warning: 'bg-amber-400 text-asphalt-950 shadow-[inset_0_1px_0_rgb(255_255_255/0.3)] hover:bg-amber-300 active:bg-amber-500',
  // Saffron: the one highlighted action over imagery or 3D (the landing hero). Use at most once per screen.
  accent:
    'sheen bg-marking-500 text-asphalt-950 shadow-[inset_0_1px_0_rgb(255_255_255/0.28)] hover:bg-marking-400 ' +
    'hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_14px_30px_-14px_rgb(232_137_43/0.85)] active:bg-marking-600',
  link: 'h-auto px-0 text-primary-ink underline-offset-4 [--press-scale:1] hover:underline',
}

/** Heights grow to 44px on touch screens (pointer: coarse) so every button is an easy tap target. */
export const BUTTON_SIZES = {
  sm: 'h-8 rounded-full px-3.5 text-[13px] pointer-coarse:min-h-11',
  md: 'h-10 rounded-full px-5 text-sm pointer-coarse:min-h-11',
  lg: 'h-12 rounded-full px-6 text-base [--press-scale:0.98]',
  icon: 'size-10 rounded-full p-0 pointer-coarse:size-11',
}

export const BUTTON_ICON_SIZES = { sm: 'size-4', md: 'size-[18px]', lg: 'size-5', icon: 'size-5' }

/** The right-hand icon of a Button leans forward 2px while the button is hovered (not with reduced motion). */
export const BUTTON_TRAILING_ICON =
  'transition-[translate] duration-160 ease-expo group-hover/button:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/button:translate-x-0'
