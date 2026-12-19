# Performance: how phones get a fast first screen

This note explains how the public pages reach a Lighthouse mobile score of 90 or more, how to keep it there, and
what was not measured.

The public pages are `/`, `/about`, `/how-it-works`, `/contact`, `/login` and `/register`.

## The idea in one paragraph

Each public page is built into its own HTML file. That file contains a static copy of the page as it first looks
on a phone. The browser paints that copy straight from the HTML, with no JavaScript. Only after that first paint
does the page add the app's script. React then renders the live page in small slices and replaces the copy. The
page's own code is loaded before React replaces the copy, so no loading screen appears in between.

## Who gets the static copy

A visitor gets the copy only when all of these are true:

- the screen is narrower than 640 px (`SHELL_MAX_WIDTH`);
- they are not signed in (no `civicai.refresh` or `civicai.access` in storage);
- the language is English (saved choice, otherwise the browser language, otherwise English);
- the path is one of the six public pages.

Everyone else (desktops, tablets, signed-in users, Hindi and Telugu) starts the app at once, exactly as before.
The copy works in both themes, because the page's CSS handles the theme.

## The pieces

| File | What it does |
|---|---|
| `frontend/scripts/prerender/routes.js` | The six pages, the width limit and the capture size (390 × 844). |
| `frontend/scripts/prerender/capture.mjs` | `npm run prerender`: opens each built page in Edge at phone size and saves its markup to `src/shell/shells.generated.json`. |
| `frontend/scripts/prerender/vitePlugin.js` | At build time, writes `index.html`, `about.html`, `how-it-works.html`, `contact.html`, `login.html` and `register.html`, each with its copy, and replaces Vite's script tags with the start-up script. |
| `frontend/scripts/prerender/start.inline.js` | Inlined in `<head>`. Decides whether this visit gets the copy. If it does not, it starts the app at once. |
| `frontend/scripts/prerender/paint.inline.js` | Inlined after the copy. Waits for the two Latin web fonts (at most 1.2 s) and then puts the copy into `#root`. Fills each 3D still for the device (theme, wide or tall). Starts the app after the first paint (or after 1 s where the browser does not report paint timing). Until the app takes over, it keeps what is typed and stops forms from submitting. |
| `frontend/src/main.jsx` | Loads the page's code first, renders inside `startTransition`, then calls `restoreShellInput`. |
| `frontend/src/shell/handoff.js` | `isShellHandoff()` lets the live page skip entrances the copy already showed. `restoreShellInput()` copies typed values, focus and a pending submit into the live form. |
| `frontend/src/routes/publicPages.js`, `frontend/src/utils/lazyWithPreload.js` | Lazy pages that can be loaded ahead of rendering. |
| `frontend/nginx.conf`, `frontend/vercel.json` | Serve `/about` from `about.html` (`try_files $uri $uri.html …`; on Vercel, `cleanUrls`). |

## Why each detail matters

These were found by measuring; each one alone changed the score.

- **The script is added after the first paint, not in the HTML.** Lighthouse's simulation counts every
  high-priority script or preload that starts before the first paint as blocking it. A `modulepreload` in the
  HTML kept the score in the 70s.
- **The first render is a transition.** One long render task kept total blocking time at 200–700 ms.
- **The copy waits for the web fonts.** Text painted in a fallback font has a smaller box than the same text in
  the web font. The browser then counted React's copy of that paragraph as a new, larger paint, so LCP waited for
  all the app code (About and How it works scored 84–91). Painting the copy in the final font removed that, and the
  visitor no longer sees text change font during hand-over.
- **The page's code is loaded before React renders.** Otherwise a loading screen replaced the copy for a moment.

## Keeping the copies up to date

A copy is a picture of the page at the time it was taken. After changing anything on a public page (text, layout,
header, footer), take the copies again. From PowerShell:

```powershell
Set-Location frontend
npm run build
npm run prerender            # writes src\shell\shells.generated.json
npm run build                # puts the new copies into dist
npm run prerender -- --check # exits with 1 if a copy no longer matches its page
```

Commit `src/shell/shells.generated.json` with the change. A stale copy is not broken, but the visitor sees the
old page for a moment and the layout jumps when the live page replaces it. The visual tests do not catch this,
because they compare the page after hand-over. Run `--check` before a release.

The copies are taken signed out, in English, in the default theme, with API calls left unanswered. A copy
therefore shows the loading state for live data, never numbers that would go stale. The "Play 3D" button is left
out of the copy, and the app adds it.

## Measured

Lighthouse 12, mobile preset (simulated slow 4G and 4× CPU slowdown), `vite preview` build on the dev laptop.
Three runs per page; the median is shown.

| Page | Before | After | LCP before → after | Range of the 3 runs |
|---|---|---|---|---|
| `/` | 67–71 | 98 | 5.2 s → 2.1 s | 90–99 |
| `/about` | 82 | 99 | → 2.0 s | 99 |
| `/how-it-works` | 76 | 97 | → 2.2 s | 97 |
| `/contact` | — | 99 | → 2.0 s | 99 |
| `/login` | 75 | 99 | → 2.0 s | 99 |
| `/register` | — | 99 | → 2.0 s | 99 |

First contentful paint went from 3.5–3.9 s to 1.5–2.0 s. Accessibility and best practices stayed at 100. The
landing page varies the most: one run in three can have a single long task (TBT 370–580 ms), scoring 84–90.

Desktop preset: About 99. The landing page scores 60, held back by about 2.7 s of blocking time from starting the
3D scene. That is unchanged by this work; see [3D_GUIDE.md](3D_GUIDE.md).

Hand-over check: phone at 390 px, with the app's script held back 3 s, then compared with the live page.
- Layout shift is 0 on every page except Log in (0.0105, from the footer: the live page grows once configuration
  arrives).
- The screens differ by under 0.1 % of pixels on About, How it works and Contact (the theme icon).
- Landing differs by about 0.3–1.4 % (the Play 3D button, which only the live page has).
- Log in and Register differ by about 3 %. That is the Play 3D button, plus the same scene still drawn about 3
  colour levels (out of 255) apart on average. Both copies use the same image file at the same size and position,
  so this looks like different image smoothing on the new image element. I could not see it by eye.
- No page errors.

Sign-in on the production build reaches the citizen dashboard in three cases: a normal sign-in; typing before
hand-over and submitting after; and typing and pressing "Log in" before hand-over (the submit is held, then
replayed in the live form).

## Not measured

- Real phones. All numbers come from Lighthouse's simulation and from Edge with phone emulation on a laptop.
- Safari and Firefox. Safari does not report paint timing, so the app starts 1 s after the copy (the fallback
  timer). This path was not run in Safari.
- Vercel's `cleanUrls` serving `about.html` for `/about`. Only nginx's rule and `vite preview` were checked here.
- On a real phone, moving focus from the copy's field to the live field may close and reopen the keyboard. Values
  are kept either way.
- Hindi and Telugu visitors get no copy, so their pages keep the earlier start-up speed.
