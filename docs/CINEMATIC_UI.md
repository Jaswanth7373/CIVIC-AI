# Cinematic UI: art direction and rules

This is the brief for the December 2026 end-to-end UI pass. Everyone who changes the UI follows it. It adds to
[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) and [3D_GUIDE.md](3D_GUIDE.md) and does not replace them.

## The idea: "The city, answered"

CivicAI's public site should feel like a short film about one street getting fixed, told as you scroll. The
logged-in app should feel like the calm control room behind that film: the same materials and type, but no
spectacle.

- **Public pages: cinematic.** Full-bleed 3D, pinned scroll scenes, very large type, slow and deliberate motion,
  and dark "night" bands set against warm paper.
- **Dashboards: premium and quiet.** Crisp hierarchy, depth on hover, numbers that count up, charts that draw
  in, smooth state changes. Motion never delays work: anything a person waits on stays under 300 ms.
- **One motion language.** Easing is expo-out, `cubic-bezier(0.16, 1, 0.3, 1)`. Durations are 160 ms for small
  things, 320 ms for panels and 700–1200 ms for cinematic reveals. Nothing bounces. Nothing loops in a person's
  face, apart from an ambient 3D scene or a marquee.

## Visual language

| Element | Rule |
|---|---|
| Type | Bricolage Grotesque for display, Noto Sans for text. No new web fonts. Mega display sizes (up to about 11rem) on public pages only, set tight (`leading-[0.9]`, `tracking-[-0.04em]`). Eyebrows are small caps labels with an index, e.g. `01 — Report`, in uppercase, tracked `0.14em`, `text-ink-3`. |
| Colour | Stay with the existing tokens: warm paper / night ink, civic green as the one action colour, saffron as a rare highlight. A "night band" (`scheme-night`) is a section that uses the dark palette while the page is in the light theme. Public pages alternate paper and night bands for rhythm. |
| Texture | A very light film grain over night bands and the hero (`grain` utility). Hairlines (1px `border-line`) carry structure; heavy shadows do not. |
| Layout | A 12-column editorial grid, generous margins (`max-w-[1440px]`, gutters at `clamp(1rem, 4vw, 4rem)`), asymmetric compositions. Numbered sections. |
| 3D | The low-poly Indian street is the signature. The camera tells the story. Lighting moves from dusk to night in the dark theme, with windows and streetlights glowing (bloom only where the tier allows it). Phones still get the still image plus "Play 3D". |
| Imagery | Only existing assets in `public/images/` and things drawn in code (CSS, SVG, three.js). No stock photos, logos, partner names or testimonials that are not real. |

## Honesty rules for copy

- No invented numbers. Figures come from the public API (`GET /api/analytics/public/`) or are left out.
- No fake confidence values. The "what the AI sees" illustration shows labels without percentages and says that it
  is an illustration. The real result comes from the existing demo ("Try the AI with a photo").
- No accuracy claims ("100% accurate", "never wrong"). The footer line "AI results support decisions; officers and
  administrators make the final call." stays.
- No made-up partners, cities, testimonials or awards.

## Accessibility and performance (not negotiable)

- `prefers-reduced-motion`: every scroll-linked or timed animation renders its final state. Pinned scenes become
  ordinary stacked sections. 3D falls back to the still image (this already happens through `SceneCanvas`).
- Never hijack scrolling. Lenis smoothing stays as it is. Pinned sections use `position: sticky` inside a tall
  wrapper. No wheel interception and no scroll snapping on the page.
- Every interactive element is reachable by keyboard with a visible focus ring. Focus never lands inside a hidden
  panel.
- Ancestors of a sticky element use `overflow: clip`, never `overflow: hidden` (hidden breaks sticky). No page may
  scroll horizontally by more than 1px at 390px or 1440px.
- three.js is reached only through `components/three/lazyScenes.js`. A page never imports `three` or
  `@react-three/*`.
- framer-motion: import `m as motion` (the app uses `LazyMotion`). Do not call `useScroll({ target })`, which leaks
  detached DOM. Use the motion hooks in `components/motion`.
- No preloader or intro screen. The hero heading must paint immediately (phone first paint is prerendered).
- Text contrast stays at WCAG AA in both themes, including text over 3D, where a scrim or glass panel is required.

## Contracts the redesign must keep

These are taken from the tests. The full list is in the audit notes of the redesign task.

- Landing hero: `section[aria-labelledby="hero-title"]`, then `h1#hero-title`, whose first two `span`s read
  `CivicAI` and `AI-Powered Civic Issue Management`. Do not word-split this `h1`. The first `<p>` in that section is
  the subtitle. There is one "Report an Issue" link and one "Explore Dashboard" link. The demo opener
  "Try the AI with a photo, no account needed" stays. `data-hero-overlay` stays.
- `HowSection` keeps `#how-civicai-works`, the "How CivicAI Works" heading and the five chapters from
  `storyChapters.js`.
- Exactly one visible `h1` per page. `#main-content` stays. `img[data-poster]` stills stay.
- Form field ids, button names, dialog names and toast texts listed in the audit stay exactly as they are
  (`#login-email`, "Log in", "Create account", "Send message", "Try the AI on your own photo", and the rest).
- Dashboard markup contracts stay:
  - `StatCard`: the value is the second `<p>`.
  - `section[aria-label="Complaint counts"]` and `section[aria-label="Key numbers"]`.
  - `ul[aria-label="Complaint key figures"]`.
  - Sidebar item counts (citizen 4, officer ≤5, admin 7).
  - `SectionTabs`.
  - `data-magnetic` only on primary and accent buttons that are not full width.
- Strings passed to `t()` are translation keys. Rewording one drops its Hindi and Telugu versions, so leave them
  unchanged.

## Foundation API (motion primitives and utilities)

Page code builds on these. Everything is exported from `@/components/motion`. Under reduced motion, and during
the prerendered shell hand-off, each one renders its final, static state.

| Export | Contract |
|---|---|
| `<PinnedScene length={3} as="section" className stageClassName pinFrom="(min-width: 768px)">` + `usePinProgress()` | A tall wrapper (`length` × 100svh) around a sticky stage of height 100svh. `usePinProgress()`, called inside it, returns a MotionValue from 0 (the wrapper top reaches the viewport top) to 1 (the wrapper bottom reaches the viewport bottom). It is built on the document scroll plus the measured box, like `useElementScrollProgress`. When the media query does not match, or under reduced motion, it renders an ordinary section; progress is fixed at 1 and `usePinState()` returns `{ pinned: false }`. |
| `<ScrubText as="p" text className>` | Words go from dim (0.18 opacity) to full as the paragraph crosses the viewport (from its top at 85% of the viewport height to its bottom at 45%). Screen readers get the sentence once. |
| `<RevealText as="h2" text className delay>` | Word-masked rise on first view (expo-out, about 900 ms, 40 ms stagger). The parent carries `aria-label`; fragments are `aria-hidden`. May wrap `MaskReveal`. |
| `<Parallax speed={0.15} className>` | Moves its child along Y by `(progress − 0.5) × speed × viewport height` as it crosses the viewport. Transform only. |
| `<Marquee label speed reverse className>` | An endless CSS row. The duplicate copy is `aria-hidden`. It pauses on hover and on focus and has a visible pause/play button (WCAG 2.2.2). Under reduced motion it is a static wrapped row. |
| `<HorizontalTrack className>` | A pinned horizontal scroll of its children, from 1024px up, with a fine pointer and motion allowed. Anywhere else it is a vertical stack. When a control inside a panel takes focus, the window scrolls so that the panel is on screen. |
| `useSpotlight(ref)` + `spotlight` utility | Fine pointer only: sets `--spot-x` and `--spot-y` on pointer move. The CSS draws a soft radial highlight that follows the cursor. |
| CSS utilities in `index.css` | `grain` (static SVG noise layer, about 6% opacity, not animated); `scheme-night` (dark `--c-*` values scoped to one section); `eyebrow` (small uppercase index label); `display-mega` (clamp up to about 11rem, tight); `link-draw` (underline that draws in on hover or focus); `shimmer` (a calmer skeleton); `spotlight`. |
| Tokens in `tokens.css` | `--ease-expo: cubic-bezier(0.16, 1, 0.3, 1)`; `--dur-cinematic: 900ms`; `--text-mega`; `--grad-dusk` (night ink to deep green to a faint saffron glow). |

## Landing scroll script

| # | Beat | What you see | Technique |
|---|---|---|---|
| 0 | Hero | Full-bleed live street (golden hour in light, night with lit windows in dark). A giant `CivicAI` wordmark, the subtitle, two calls to action and the demo opener. A scroll cue. | The h1 is static (it is the LCP and must never fade in from 0). As you scroll, the camera lifts and the copy drifts up with parallax. |
| 1 | Manifesto | A night band with grain and one large paragraph about everyday problems that the city should hear about. | `ScrubText` |
| 2 | The story (`#how-civicai-works`) | Full-bleed pinned 3D with five chapters: report, analyse, prioritise, route, verify. Glass chapter cards cross-fade over the scene; a numbered rail shows progress. | Shots on a spline, damped; `PinnedScene`. Phones get stacked chapters with stills. |
| 3 | What the AI looks at | A pinned sample photo from `public/images`: a scan line sweeps across it, a box draws itself and label chips appear (category, severity, department, with no numbers). Caption: "Illustration". A button opens the real demo. | Clip-path and stroke draw, both driven by progress |
| 4 | Three desks | Citizen, officer and administrator panels, each with a small UI vignette drawn in code and a way in. | `HorizontalTrack` (vertical on phones) |
| 5 | Live numbers | Very large figures from `GET /api/analytics/public/` that count up. Nothing shows on error. | `CountUp`, `tabular-nums` |
| 6 | Desks marquee | The real department names from `GET /api/departments/`. | `Marquee` with a pause button |
| 7 | Finale | A night band with the calm street at night, "Your street. Fixed." and the calls to action. Then the footer with a giant wordmark. | `Parallax`, a reveal |

Other calls to action on the landing page must not be called exactly "Report an Issue". That name belongs to the
hero link, which a test finds by name. Use "Start a report" or similar.

## Who owns which files during the pass

| Owner | Files |
|---|---|
| Foundation | `src/styles/tokens.css`, `src/index.css`, `src/components/motion/**`, `src/components/ui/**`, `src/context/ToastContext.jsx` (look only), `docs/DESIGN_SYSTEM.md` |
| Landing and 3D | `src/pages/public/LandingPage.jsx`, `src/pages/public/components/landing/**`, `src/styles/landing.css`, `src/components/three/**`, `public/images/scene/**`, `src/data/sceneImages.generated.js`, `index.html` (preloads only), `e2e/fixtures/public-api.json`, `docs/3D_GUIDE.md` |
| Public pages | the other `src/pages/public/*.jsx`, `src/pages/public/components/*` (not `landing/`), `src/styles/public.css`, `src/components/layout/{PublicLayout,publicNav,SkipLink,LanguageSwitcher}*` |
| Dashboards | `src/components/layout/*` (not those above), `src/styles/app.css`, `src/styles/admin.css`, `src/pages/{citizen,officer,admin,shared}/**`, `src/components/{complaints,ai,charts,command}/**` |
| Nobody (leave alone) | `src/components/maps/**`, `src/services/**`, `src/context/**` (apart from the toast look), `src/App.jsx` routes, `src/hooks/**`, backend |

## Workflow

- Dev servers are already running: the frontend on http://127.0.0.1:5173 and the API on :8000. Do not start or
  stop them.
- Look at your work. The scratchpad tool `shoot.mjs` takes viewport shots at scroll positions:
  - `--gpu --motion` gives live 3D;
  - leave both off to see the reduced-motion stills;
  - add `--dark` for the dark theme, `--mobile` for a phone, `--role=` to sign in.
- Check before you finish:
  - `npx eslint <your files>`;
  - `npx vitest run` (the whole suite, about 20 s).
  - Do not run `vite build`, `npm run prerender` or `test:visual:update`. The integrator runs those once at the end.
- Never run `git checkout`, `restore`, `stash`, `reset` or `clean`, and never commit. Other agents' uncommitted
  work is in the same tree.
