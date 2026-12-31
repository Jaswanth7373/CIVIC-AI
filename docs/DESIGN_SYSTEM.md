# CivicAI design system

**Personality:** calm, confident, trustworthy. It should feel like a premium public service, not a government portal and not a startup template.

**Rule of thumb:** neutral first, one accent, colour only when it means something.

Source of truth:
- `frontend/src/styles/tokens.css`: every token (CSS variables plus the Tailwind theme).
- `frontend/src/components/motion/tokens.js`: motion, for framer-motion.

This page explains the tokens and when to use each one.

## Colour

### Semantic tokens

Use these utilities, never raw hex values. Each one has a light and a dark value; the dark theme is designed separately, not inverted.

| Token | Utility | Light | Dark | Use |
|---|---|---|---|---|
| `--c-bg` | `bg-bg` | `#F7F4EE` warm paper | `#0E1217` night ink | Page |
| `--c-surface` | `bg-surface` | `#FFFFFF` | `#151A21` | Cards, panels |
| `--c-surface-2` | `bg-surface-2` | `#FBF9F5` | `#1A2029` | Quiet fills, table headers, sidebar |
| `--c-sunken` | `bg-sunken` | `#EFEBE3` | `#0A0D11` | Wells, skeletons, icon chips |
| `--c-elevated` | `bg-elevated` | `#FFFFFF` | `#1D242E` | Menus, dialogs, toasts |
| `--c-line` | `border-line` | `#E6E0D5` | `#252C36` | 1px hairlines (decorative) |
| `--c-line-strong` | `border-line-strong` | `#D3CBBE` | `#333B47` | Outline buttons, dividers that matter |
| `--c-field` | `border-field` | `#8C857A` | `#677080` | Input borders (at least 3:1, WCAG 1.4.11) |
| `--c-ink` / `-2` / `-3` | `text-ink`, `text-ink-2`, `text-ink-3` | 16.2 / 7.8 / 5.2 : 1 on bg | 15.6 / 8.8 / 5.7 : 1 on bg | Text: primary, secondary, meta |
| `--c-primary` | `bg-primary`, `text-primary-ink`, `bg-primary-soft` | `#0F6B4F` civic green | `#17805E` (ink `#5CCB9F`) | The one filled action per screen, links, selection |
| `--c-accent` | `bg-accent`, `text-accent-ink`, `bg-accent-soft` | `#E8892B` saffron | `#F0A35A` | Sparingly: the selected marker, a key figure, 3D glints |
| `--c-glass` | `glass` utility | white 72% plus blur | ink 70% plus blur | Only for panels that sit over 3D |

**Contrast:**
- White text on primary: 6.5:1 (light), 4.9:1 (dark).
- Ink text on saffron: 6.8:1.
- Every text token passes WCAG AA on every surface of its theme. The calculation is in `frontend/src/styles/tokens.css` comments and was re-run for this redesign.

### Ramps

The ramp names are kept from the first design so that existing utilities keep working; their values are new.

| Ramp | Now means |
|---|---|
| `sign-*` | Civic green |
| `marking-*` | Saffron |
| `asphalt-*` | Warm ink neutrals |
| `signal-*` | Critical red |
| `hazard-*` | Terracotta (high priority) |
| `guide-*` | Information blue |

Medium priority uses Tailwind's `amber-*` ramp; low uses `slate-*`.

### Meaning

Always shown with an icon or a label, never with colour alone.

| Priority | Tone | Hex |
|---|---|---|
| Low | slate | `#6E7A8A` |
| Medium | amber | `#D99A0B` |
| High | terracotta | `#C65F33` |
| Critical | red | `#D03B2B` |

The badge tones are in `components/ui/tones.js`: `neutral`, `green`, `yellow` (= amber), `orange` (= terracotta), `red`, `blue`, `violet`, `teal`, `magenta`, `slate`.

**Not allowed:** purple-blue gradients, neon glows, tricolour bands. India shows in the content (streets, wires, autos, bilingual signs), not in flag colours.

## Type

**Faces:**
- **Bricolage Grotesque** for display: headings and the wordmark.
- **Noto Sans** for text. It includes Devanagari.
- **Noto Sans Telugu** for Telugu.

The fonts are self-hosted through `@fontsource-variable` and imported in `main.jsx`. No font CDN is used. Each file has a `unicode-range`, so the Hindi and Telugu files download only when such text is on screen; `font-display: swap`.

**Six sizes** (rem, so they scale with the browser setting; text stays usable at 200% zoom):

| Utility | Size | Use |
|---|---|---|
| `text-caption` | 13px | Meta, table headers |
| `text-body` | 15px | Default |
| `text-lead` | 18px | Intro sentences |
| `text-title` | 22px | Card and section titles |
| `text-headline` | 32px | Page titles |
| `text-hero` | 40–80px, fluid | Landing only |

`display-*` and `lead-fluid` remain for the public pages.

**Rules:**
- Sentence case everywhere.
- Headings use weight 600–700, never 800–900.
- Numbers use `tabular` in tables and counters.

## Space, shape, depth

- **Spacing:** 8-point grid (Tailwind steps 2, 4, 6, 8, 12, 16 …). Cards get 20–24px padding; sections are 48px apart or more.
- **Radii:**

  | Token | Size | Use |
  |---|---|---|
  | `rounded-lg` | 12 | Controls |
  | `rounded-xl` | 20 | Cards |
  | `rounded-2xl` | 28 | Sheets and hero panels |
  | `rounded-full` | — | Buttons, badges, chips |
- **Elevation:** use `elev-base` (flat, the default), `elev-raised` (hover on clickable cards, sticky bars), `elev-floating` (menus, popovers, toasts) or `elev-overlay` (dialogs, drawers). Shadows are tinted with ink, not black.
- **Borders:** 1px hairlines only; no heavy borders and no gradients on cards.
- **Layers:**

  | Token | Value |
  |---|---|
  | `--z-sticky` | 20 |
  | `--z-header` | 30 |
  | `--z-dock` | 40 |
  | `--z-drawer` | 60 |
  | `--z-modal` | 70 |
  | `--z-toast` | 80 |
  | `--z-tooltip` | 90 |
  | `--z-progress` | 95 |

## Motion

**Durations** (CSS `--dur-*`, JS `DURATION` in `components/motion/tokens.js`; Tailwind `duration-160` / `duration-320`):
- **fast**: 160 ms (hover, checks, exits, small things).
- **base**: 320 ms (menus, dialogs, panels, route changes, lists).
- **slow**: 700 ms (signature moments only).
- **cinematic**: 900 ms (scroll reveals on public pages only).

**Easings:** one language - expo-out for everything that arrives:
- `--ease-expo` / `ease-expo` / `EASE.expo`: `cubic-bezier(0.16, 1, 0.3, 1)`. `--ease-standard`, `--ease-enter` and `--ease-out-soft` are older names of the same curve.
- `--ease-move`: ease-in-out, for moves between resting states (and the shimmer band).
- `--ease-spring`: tactile feedback.

`--ease-exit` is used only for elements leaving.

**Rules:**
- Animate `transform` and `opacity` only.
- Content is readable at once: no animation delays text.
- `prefers-reduced-motion`: every animation and transition stops (`index.css` guard), the view transitions are off, and the 3D scenes show their still image.
- Press feedback: the `pressable` utility, a 3% squeeze. No cursor followers on touch devices.

**Signature moments (five, and only five, use `slow` / the spring):**
1. **Landing scroll story:** the 3D street camera follows the scroll through report → analyse → prioritise → route → verify (`StoryScene`).
2. **Page changes:** View Transitions cross-fade between pages while the header stays put; otherwise a short rise-in (`RouteTransition`).
3. **Choosing a category:** the category's photo tile lifts and tilts on a spring (`CategoryPicker`, `CategoryObject`).
4. **Report received:** after the AI replay, the category object drops in, two rings ripple out and a check stamps on (`ReportReceived`).
5. **Your area:** on the citizen dashboard, counters count up and the complaint pins drop onto the 3D street one after another (`StatCard`, `AreaCard3D`).

Anything else that moves is a micro-interaction (`fast` / `base`), never a show.

**Smooth scrolling:** Lenis on the public pages only (`SmoothScroll` in `PublicLayout`). It smooths the mouse wheel only; touch, keyboard and scrollbar stay native. It is off with reduced motion, paused while a dialog locks the page, and dialogs, maps and nested scrollers keep native wheel scrolling. Dashboards never use it.

**Micro-interactions:**
- Magnetic primary and accent buttons: they lean up to 4 px toward a mouse (`magnetic.js`, one listener for the whole page). Never with touch, a pen without hover, keyboard focus, or reduced motion.
- Press squeeze (`pressable`).
- Input focus glow (a 4px halo grows out of the border; red on an invalid field).
- Button sheen (`sheen`): one band of light glints across primary and accent buttons as the mouse arrives.
- Skeleton shimmer (`shimmer`).
- The status timeline's lane line filling step by step.
- Pointer tilt on large cards (`TiltCard`).

## Components

All components live in `components/ui`, `components/layout` and `components/complaints`. Each one has hover, focus-visible, active, disabled, loading and error states where they apply.

- **Button:**
  - `primary`: filled green, one per screen.
  - `secondary`: soft green.
  - `outline`, `ghost`.
  - `danger`.
  - `warning`: amber, for cautionary actions (reopen, confirm a duplicate).
  - `accent`: saffron, only over imagery or 3D.
  - `link`.

  Buttons are pills; on touch screens they are at least 44px high.
- **Fields:** 44px, 12px radius, a `field` border, and a soft green focus glow plus the two-band focus ring. Fields have no box-shadow at rest (the autofill fix in `index.css` needs it). A Select's chevron turns primary on focus.
- **Card:** surface, hairline, 20px radius; clickable cards (`interactive`, or with `onClick` / `href` / `to`) lift 2px onto `elev-raised`, darken their hairline and get a cursor spotlight (`useSpotlight`). Don't add `before:` classes to an interactive card.
- **Modal / Drawer:** the dialog grows from 96% and rises 16px (320 ms expo-out) over a dimmed, blurred page; drawers slide from their edge (an edge-anchored panel slides, it does not scale). Reduced motion: both appear and go at once.
- **DataTable:** every row tints on hover; clickable rows also grow a 3px primary bar at their leading edge (hover and keyboard focus). Header text is never upper-cased (the e2e tests read it).
- **PageHeader:** optional `eyebrow` (small uppercase label above the h1, not part of it).
- **StatCard:** linked cards tilt, lift 2px and nudge their icon chip. The value stays the second `<p>`.
- **Toasts:** elevated card, tone icon in a soft round chip, time-left line in the tone colour.
- **Badge:** pill, medium weight, soft tone with an inset ring.
- **Focus ring:** a 2px green outline with a 2px halo in the page colour, so it reads on any fill.
- **Sidebar rail:** paper surface with a hairline edge. The active item is a soft green pill with a short saffron marker.
- **Mobile tab bar:** raised green "Report" button; saffron marker on the active tab.
- **Language:** the interface is English only (the Hindi / Telugu interface and its picker were removed). Citizens can still type or dictate a complaint in English or ten Indian languages on the report form.

## Cinematic layer (public pages)

See `docs/CINEMATIC_UI.md` for where these are used. Everything here renders its final, static state with reduced motion and over the pre-rendered first paint, and works without IntersectionObserver / matchMedia / ResizeObserver.

**Tokens** (`styles/tokens.css`):
- `--text-mega`: `clamp(3.25rem, 1rem + 10.5vw, 11rem)`, line height 0.9. Through `cn()` use the `display-mega` utility: tailwind-merge does not know `text-mega` and would drop it as a colour.
- `--grad-dusk`: night ink to deep green with a faint saffron glow from the bottom edge. Night-palette `ink-3` stays at 4.8:1 or more on it (4.6:1 under grain), `ink-2` at 7:1.
- `--dur-cinematic`, `--ease-expo` (above); `--sheen-color`, `--shimmer-color`, `--spot-color`, `--spot-size`, `--grain-opacity` (theme-aware).

**Utilities** (`index.css`):
- `scheme-night`: one section in the dark palette while the page is light (`.dark, .scheme-night` share one palette; the `dark:` variant applies inside it). Plain CSS elsewhere should write `:is(.dark, .scheme-night)`.
- `grain`: static film grain over the element (`::after`); `spotlight`: cursor light under the content (`::before`, needs `useSpotlight`).
- `eyebrow`: 12px, 600, 0.14em tracking, uppercase, `ink-3` (natural spacing in Hindi / Telugu).
- `display-mega`, `link-draw` (underline draws in on hover / focus / `aria-current`), `shimmer` (`skeleton` is the old name), `sheen`.

```jsx
<section className="scheme-night grain bg-[image:var(--grad-dusk)]">
  <p className="eyebrow">02 · Route</p>
  <h2 className="display-mega">Every report reaches a desk.</h2>
</section>
```

**Primitives** (`import { … } from '@/components/motion'`):
- `PinnedScene({ length = 3, as, pinFrom = '(min-width: 768px)', className, stageClassName })`: a tall wrapper (`length` × 100svh) around a sticky, clipped stage. Inside, `usePinProgress()` gives a MotionValue 0 → 1 and `usePinState()` gives `{ pinned }`. Not pinned (progress 1) on narrow screens, with reduced motion and over the first paint. The wrapper carries `data-pinned`.
- `ScrubText({ as = 'p', text })`: words light up (opacity 0.18 → 1) as the paragraph crosses the window. Screen readers get the sentence once (an sr-only copy; the words are aria-hidden).
- `RevealText({ as = 'h2', text, delay, stagger = 0.04, duration = 0.9, wordClassName })`: words rise out of a mask on first view. Headings are named with `aria-label`, other tags get an sr-only copy.
- `Parallax({ speed = 0.15, media = '(hover: hover) and (pointer: fine)', as, innerClassName })`: content drifts on Y as it crosses the window (mouse / trackpad only by default).
- `Marquee({ label, speed = 40, reverse, gap = '3rem', pauseLabel, playLabel })`: endless CSS row with a visible pause / play button; copies are `aria-hidden` and `inert`; stops on hover and focus.
- `HorizontalTrack({ as, stageClassName, trackClassName })`: pinned sideways row of panels from 1024px with a mouse; a vertical stack otherwise. A focused control in an off-screen panel scrolls that panel to the centre.
- `useSpotlight(ref, { enabled })`: drives the `spotlight` utility (mouse only, never with reduced motion).

```jsx
<PinnedScene length={4} className="scheme-night" stageClassName="grid place-items-center">
  <Chapters /> {/* const progress = usePinProgress() */}
</PinnedScene>
<ScrubText className="text-title" text="Every street has a story the city should hear." />
<Marquee label="Departments">{departments.map((d) => <span key={d}>{d}</span>)}</Marquee>
```

Rules: sticky ancestors use `overflow: clip`, never `hidden`; never `useScroll({ target })` (scroll code lives in `documentScroll.js` / `elementScrollProgress.js`); no scroll hijacking or snapping.

Public page building blocks (in `pages/public/components`):

- `PageIntro`: props `index` and `eyebrow` give an eyebrow such as "01 — How it works"; `shot` picks the aerial still of the 3D city shown in a tall frame on a parallax layer (large screens only). Keeps the single h1.
- `AuthShell`: an `eyebrow` above the title ("Welcome back", "New to CivicAI").
- `ErrorScreen`: a `code` ("404", "403") drawn as a giant outlined numeral on public pages.
- The landing beats and their order are described in [CINEMATIC_UI.md](CINEMATIC_UI.md).


## Indian formats

`frontend/src/utils/format.js`, covered by `format.test.js`:

| Function | Output | Notes |
|---|---|---|
| `formatNumber` | 1,20,000 | Indian digit grouping |
| `formatCurrency` | ₹1,20,000 | `compact` gives ₹1.5 lakh / ₹2.5 crore |
| `formatDate` | 18-12-2026 | DD-MM-YYYY |
| `formatDateTime` | 18-12-2026, 2:30 PM | |

All dates and times are shown in **IST (Asia/Kolkata)** whatever the device's time zone. Text is never baked into images.

## Tests and screenshots

- `npm test`: Vitest unit tests (`src/**/*.test.js(x)`): Indian formats and the 3D fallback rules.
- `npm run test:visual`: Playwright visual regression of the public pages, in both themes and at both widths. See
  [TESTING.md](TESTING.md#frontend-checks). How the 3D behaves is in [3D_GUIDE.md](3D_GUIDE.md).
- `npm run screenshots -- <out-dir> [--only=citizen-dashboard] [--viewport=desktop|mobile]`: full-page screenshots of every main screen for each role, through the Edge or Chrome already installed. It needs the backend on :8000 with the demo data and `npm run dev`.
