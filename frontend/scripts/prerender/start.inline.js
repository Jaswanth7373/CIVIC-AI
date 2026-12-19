/*
 * Startup script, inlined into <head> by vitePlugin.js in place of Vite's <script type="module"> and
 * <link rel="modulepreload"> tags. It decides whether this visit first paints from the page's pre-rendered copy
 * (docs/PERFORMANCE.md):
 * - yes on a page that has one, on a screen narrower than SHELL_MAX_WIDTH, signed out, in English (the copy is
 *   the signed-out English page): the app starts once that copy has painted (paint.inline.js);
 * - otherwise the app starts now, exactly as Vite's tags would have started it.
 * `app` is filled in by the build: { entry, preload, pages: { path: [chunk files] }, shells: [paths], maxWidth }.
 */
;(function () {
  var app = {} /* @inject app */
  var d = document
  var path = location.pathname.replace(/\/+$/, '') || '/'
  app.path = path
  app.started = false
  app.start = function () {
    if (app.started) return
    app.started = true
    var files = app.preload.concat(app.pages[path] || [])
    for (var i = 0; i < files.length; i++) {
      var link = d.createElement('link')
      link.rel = 'modulepreload'
      link.crossOrigin = ''
      link.href = files[i]
      d.head.appendChild(link)
    }
    var script = d.createElement('script')
    script.type = 'module'
    script.crossOrigin = ''
    script.src = app.entry
    d.head.appendChild(script)
  }
  var wanted = false
  try {
    var languages = ['en', 'hi', 'te']
    var saved = localStorage.getItem('civicai:language')
    var browser = String(navigator.language || 'en').slice(0, 2)
    var language = languages.indexOf(saved) >= 0 ? saved : languages.indexOf(browser) >= 0 ? browser : 'en'
    var signedIn = localStorage.getItem('civicai.refresh') || localStorage.getItem('civicai.access')
    wanted =
      !window.__civicaiNoShell &&
      app.shells.indexOf(path) >= 0 &&
      window.innerWidth < app.maxWidth &&
      !signedIn &&
      language === 'en'
  } catch {
    wanted = false
  }
  app.waiting = wanted
  window.__civicaiApp = app
  if (!wanted) app.start()
})()
