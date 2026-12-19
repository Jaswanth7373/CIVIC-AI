/**
 * Vite plugin (build only): pre-rendered first paint for the public pages on phones (docs/PERFORMANCE.md).
 *
 * 1. In every built HTML file, Vite's <script type="module"> and <link rel="modulepreload"> tags are replaced by
 *    start.inline.js, which starts the app at once - unless this visit first paints from a pre-rendered copy.
 * 2. For each page in routes.js that has a snapshot in src/shell/shells.generated.json (made by capture.mjs),
 *    an HTML file is written for the page (dist/about.html, served at /about; "/" is dist/index.html itself) with the
 *    snapshot in a <template>, the page's stylesheets, and paint.inline.js.
 * A page without a snapshot simply has no copy: it loads as before. The snapshot holds no asset file names (only
 * the class names and the stable /images paths), so it stays valid across builds until the page itself changes;
 * `npm run prerender -- --check` tells when it has.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SHELL_MAX_WIDTH, SHELL_ROUTES } from './routes.js'

const HERE = new URL('.', import.meta.url)
const read = (name) => readFileSync(new URL(name, HERE), 'utf8')

/** Minimal script minifier for the two inline scripts: drops comments and indentation (no renaming). */
function compact(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => (match.includes('@inject') ? match : ''))
    .split('\n')
    .map((line) => line.replace(/^\s+/, '').replace(/\s+\/\/ .*$/, ''))
    .filter((line) => line && !line.startsWith('//'))
    .join('\n')
}

const inject = (source, name, value) => {
  const marker = `{} /* @inject ${name} */`
  if (!source.includes(marker)) throw new Error(`prerender: ${marker} missing`)
  return source.replace(marker, () => JSON.stringify(value))
}

export function prerenderShells() {
  let root = process.cwd()
  return {
    name: 'civicai-prerender-shells',
    apply: 'build',
    configResolved(config) {
      root = config.root
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const indexAsset = bundle['index.html']
        if (!indexAsset) return
        let html = String(indexAsset.source)

        // Vite's entry tags -> startup script.
        const entryTag = html.match(/<script type="module" crossorigin src="([^"]+)"><\/script>/)
        if (!entryTag) throw new Error('prerender: entry <script> not found in index.html')
        const preload = [...html.matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)">/g)].map((m) => m[1])
        html = html.replace(/\s*<link rel="modulepreload" crossorigin href="[^"]+">/g, '')

        // Per page: its chunk and the chunks it imports (preloaded with the app), and its stylesheets.
        const chunks = Object.values(bundle).filter((item) => item.type === 'chunk')
        const entryChunk = chunks.find((chunk) => chunk.isEntry)
        const shared = new Set([entryChunk?.fileName, ...preload.map((href) => href.replace(/^\//, ''))])
        const pageFiles = {}
        const pageCss = {}
        for (const route of SHELL_ROUTES) {
          const pagePath = resolve(root, route.page).replace(/\\/g, '/')
          const chunk = chunks.find((item) => item.facadeModuleId?.replace(/\\/g, '/') === pagePath)
          if (!chunk) continue
          const js = []
          const css = new Set()
          const seen = new Set()
          const walk = (fileName) => {
            if (seen.has(fileName)) return
            seen.add(fileName)
            const item = bundle[fileName]
            if (!item || item.type !== 'chunk') return
            if (!shared.has(fileName)) js.push(`/${fileName}`)
            item.viteMetadata?.importedCss?.forEach((file) => css.add(`/${file}`))
            item.imports.forEach(walk)
          }
          walk(chunk.fileName)
          pageFiles[route.path] = js
          pageCss[route.path] = [...css]
        }

        const shellsFile = resolve(root, 'src/shell/shells.generated.json')
        const shells = existsSync(shellsFile) ? JSON.parse(readFileSync(shellsFile, 'utf8')) : {}
        const withShell = SHELL_ROUTES.filter((route) => shells[route.path]?.html && pageFiles[route.path])

        const app = {
          entry: entryTag[1],
          preload,
          pages: pageFiles,
          shells: withShell.map((route) => route.path),
          maxWidth: SHELL_MAX_WIDTH,
        }
        const start = `<script>${inject(compact(read('start.inline.js')), 'app', app)}</script>`
        html = html.replace(entryTag[0], start)
        indexAsset.source = html

        if (!withShell.length) return
        const { SCENE_POSTERS } = await import(pathToFileURL(resolve(root, 'src/data/sceneImages.generated.js')).href)
        const paint = compact(read('paint.inline.js'))

        for (const route of withShell) {
          const shell = shells[route.path]
          // The stills this copy shows, in both themes and both shapes (the script picks one on the device).
          const shots = [...new Set([...shell.html.matchAll(/data-shell-poster="([a-z]+)"/g)].map((m) => m[1]))]
          const posters = {}
          for (const key of Object.keys(SCENE_POSTERS)) {
            if (shots.includes(key.split('-')[0])) {
              const { avif, webp, src, width, height } = SCENE_POSTERS[key]
              posters[key] = { avif, webp, src, width, height }
            }
          }
          const links = pageCss[route.path]
            .filter((href) => !html.includes(href))
            .map((href) => `<link rel="stylesheet" crossorigin href="${href}">`)
            .join('')
          const page = html
            .replace('</head>', `${links}</head>`)
            .replace(
              '<div id="root"></div>',
              `<div id="root"></div><template id="civicai-shell" data-route="${route.path}">${shell.html}</template>` +
                `<script>${inject(paint, 'posters', posters)}</script>`,
            )
          if (route.path === '/') indexAsset.source = page
          else this.emitFile({ type: 'asset', fileName: `${route.path.slice(1)}.html`, source: page })
        }
      },
    },
  }
}

export default prerenderShells
