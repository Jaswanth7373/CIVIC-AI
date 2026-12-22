# 3D guide

How CivicAI's 3D works, when it turns itself off, and how to change it without breaking the pages that use it.
Everything lives in `frontend/src/components/three`. The models are built in code: no downloaded models or
textures, so there is nothing to credit (see [IMAGE_CREDITS.md](IMAGE_CREDITS.md)).

## Where it is used

| Place | What shows | Component |
|---|---|---|
| Landing hero | Live street scene, still on phones until "Play 3D" | `pages/public/components/landing/HeroScene.jsx` |
| Landing scroll story | The camera follows the scroll through report, analyse, prioritise, route and verify | `landing/StoryScene.jsx` |
| Log in / Register | Calm street scene, still on phones until "Play 3D" | `pages/public/components/AuthScene.jsx` |
| Citizen dashboard, "Your area" | Street with the citizen's complaint pins, at most `medium` tier | `pages/citizen/components/AreaCard3D.jsx` |
| Admin insights, "City pulse" | Hotspot clusters as columns (with a list and a map view as alternatives) | `pages/admin/insights/CityPulseCard.jsx` → `CityPulse3D` |
| Category picker, empty states, error pages, report received | A pre-rendered image of the category's 3D object (no WebGL at all) | `CategoryObject` |

## The one rule: go through `SceneCanvas`

A page never creates a `<Canvas>` itself. It writes:

```jsx
<SceneCanvas className="absolute inset-0" stillOnReducedMotion fallback={<StreetPoster shot="hero" priority />}>
  <StreetScene stage="hero" interactive />
</SceneCanvas>
```

`SceneCanvas` paints the fallback (a still) first, then cross-fades to the canvas after the canvas has drawn its
first frame. The layout does not change. The still stays, and the canvas never appears, when any of these are true:

| Condition | Where it is decided |
|---|---|
| No hardware WebGL2 (missing, software renderer such as SwiftShader, or blocked GPU) | `webgl.js` `probeWebGL()` |
| Device tier `low`: Save-Data, 2 cores or fewer, 2 GB or less, small phones (under 4 GB, or fewer than 6 cores) | `useSceneQuality.js` `detectBaseTier()` |
| On battery below 20 % (Battery Status API, Chromium only). The 3D comes back once the device is charging | `useSceneQuality.js` |
| `prefers-reduced-motion` with `stillOnReducedMotion` | `SceneCanvas` |
| A phone that has not tapped "Play 3D" yet (`hold`) | `usePlay3D.js` |
| The frame rate stays under 30 fps for 3 s on the `low` tier, so 3D is switched off for the session | `SceneCanvas` frame monitor |
| The scene throws, a chunk fails to load, or the WebGL context is lost | `SceneCanvas` error boundary |

three.js (about 944 KB minified) is downloaded only when a scene is about to be shown (`lazyScenes.js`). Importing
`@/components/three` never pulls it in. Keep it that way: anything that imports `three` or `@react-three/fiber` must
be reached through a `lazyComponent` wrapper in `lazyScenes.js`.

## Quality tiers

| Tier | Who gets it | What it has |
|---|---|---|
| `high` | Non-touch, 8+ cores and 8 GB+ (unknown memory counts as enough) | Full post-processing, 4x MSAA, reflections, light cones, 1,300 particles; DPR up to 1.5 |
| `medium` | Other laptops, tablets, capable phones | Bloom at half resolution, lighter reflections, 520 particles; DPR up to 1.25 (1.5 on touch) |
| `low` | See the table above | The still. A scene that started higher and drops to `low` keeps rendering with grade and vignette only, at DPR 1 |

At runtime, under 40 fps for 2 s drops one tier. The drop applies to every scene in the tab and is remembered for
the session (`civicai.scene.cap` in sessionStorage). A scene can be capped lower with `maxTier` (the dashboard
card uses `medium`).

## Phones: "Play 3D" (option B)

On a touch screen narrower than 768 px that would otherwise get the 3D, the landing and login pages show the
still with a "Play 3D" button (`ScenePlayButton`, `usePlay3D`). Until it is tapped, the page runs no WebGL probe
and does not download three.js. After the tap, the scene loads and goes live. The choice is remembered for the
tab session (`civicai:play-3d`), so the next page plays on its own. Desktops and tablets are unchanged.

Why: on a phone, evaluating three.js and starting the scene is a long main-thread task. That task is what kept
mobile Lighthouse performance in the 40s.

## Stills (posters)

Every scene has pre-rendered stills in `public/images/scene/` (AVIF and WebP, light and dark, wide and tall). The
category objects are in `public/images/objects/`. `src/data/sceneImages.generated.js` lists them and must not be
edited by hand. To re-render after changing a model, palette or camera:

```powershell
# terminal 1
Set-Location frontend; npm run dev
# terminal 2 (uses the installed Edge and this machine's GPU)
Set-Location frontend
node e2e/render-posters.mjs $env:TEMP\posters            # add --only=hero,calm to render a few
..\backend\venv\Scripts\python.exe scripts\three\build_posters.py $env:TEMP\posters
```

`index.html` preloads the first-screen still: the landing hero on screens 400 px and wider, and the calm still for
login and register under 1024 px. If you rename a still, update that inline script too.

## Dev tools

- `scripts/three/harness.html?stage=story&progress=0.5&theme=dark&tier=high`: the real scene without
  `SceneCanvas`'s checks (dev server only, never in the build). `?object=pothole` shows one category object.
- `node e2e/scene-shot.mjs out.png "stage=hero"`: screenshot of the harness.
- `node e2e/scene-perf.mjs "stage=hero" 1440 900 1`: frame rate, triangles, draw calls on this machine.

## Tests

- `npm test` runs `three/fallback.test.jsx`, `three/reducedMotion.test.jsx` and `three/street/street.test.jsx`. These
  check the fallback rules, reduced motion and the scene timeline. They run in jsdom, so no real WebGL.
- `e2e/visual.spec.js` (Playwright) compares the public pages with reduced motion, so it compares the stills. It
  does not compare live 3D frames, which differ by GPU and driver.

## Measured, and not measured

Measured on this project's dev laptop (6 cores, 8 GB, integrated GPU, Edge/Chrome, Windows 11):

- Lighthouse desktop preset, live 3D: the landing page scores 57 and login scores 64. Total blocking time is about
  2.5 s and 2.0 s, almost all of it evaluating three.js and starting R3F. LCP is 1.6 s and 1.3 s, because the still
  is the LCP and paints first. CLS is 0.
- Lighthouse mobile (simulated), with "Play 3D" not tapped: the landing page scored 67 and login 75 before the
  pre-rendered first paint; now 98 and 99 (median of 3). See [PERFORMANCE.md](PERFORMANCE.md).

Not measured: real frame rate or heat on a low-end Android phone, iOS Safari (no Battery API, memory hidden, so the
tier logic guesses generously), Firefox, and GPUs other than this laptop's. Treat the tier thresholds as starting
values to tune on real devices.

## The street's look and camera (cinematic pass)

- **Time of day follows the theme.** Light: golden hour (a low warm key from the west-front, a cool rim, a gradient
  sky dome with the sun's glow, warm fog). Dark: night (a cool moon key from the front-right, lit windows, streetlight
  pools and faint light cones, stars and a warm town glow under the horizon). Both skies are also baked into PMREM
  environment maps, swapped as the theme changes. Palette and grade: `street/palette.js`.
- **Bloom** only where the tier allows it, with a high threshold (bulbs, pins, rings).
- **Ambient life:** one `Points` object animated in its vertex shader - dust by day (faint), moths round the lamps at
  night - sized from the tier's particle budget (`PARTICLE_SHARE`); none on the low tier.
- **Static shadows:** the shadow map is redrawn only when the light or a shadow-casting object changes (the theme's
  dusk/dawn, the street being fixed), never per frame. The driving auto has a blob shadow.
- **Camera:** one deliberate shot per story beat - kerb height for the report (from the east end of the street,
  into the low sun), a high arc across the front while the AI analyses, a crane up at the east end for the
  priorities, a near top-down map view for the routing, and a settle from the west for the verification. The knots
  (`STORY_KNOTS` in `street/timeline.js`) are a centripetal Catmull-Rom spline, sampled by arc length, with progress
  mapped through a monotone cubic; the scene eases progress with `smoothDamp` (frame-rate independent). The big
  banyan in the open plot blocks low frontal views, so low shots come from the street's ends. Keep camera travel
  under 5 m per half-percent of scroll (`street.test.jsx`).
- **Highlight cones** fade out when the camera looks at them side-on (kerb height), where they would read as boxes.
- The render loop allocates nothing: `stageState` and `cameraFor` write into reused objects.

Measured on the development machine (harness, 1440x900, DPR 1, `e2e/scene-perf.mjs`): draw calls per frame fell from
184 to 90-103 (hero, high tier) and from 142-154 to 64-79 (story, calm); triangles from 56k to 33-35k. p95 frame time
for the hero fell from 14.6 ms to 4.4-8.5 ms (high) and 10-10.7 ms to 7.1-7.6 ms (medium). The low tier measured
3.3-5.1 ms p95 (4.2 ms before). Frame-rate counts are noisy on this machine.

## Changing the 3D safely

1. Change the model, palette or camera in `street/` or `city/`.
2. Check it in the harness, then run `npm test`.
3. Re-render the stills so the fallback matches the live scene.
4. Run `npm run build` and check that the `three` chunk is still loaded only by scene pages. In the built
   `index.html`, only `index`, `react` and `vendor` should be module-preloaded.
