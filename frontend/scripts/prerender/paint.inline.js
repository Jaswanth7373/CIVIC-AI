/*
 * First-paint script, inlined by vitePlugin.js right after the page's <template id="civicai-shell"> (only in the
 * HTML files of pages that have a pre-rendered copy). When start.inline.js chose the copy for this visit:
 * 1. the copy goes into #root (marked data-shell), so the browser paints the page without waiting for the app;
 * 2. each 3D still gets the image StreetPoster would pick (theme, and wide or tall from its box), with the same
 *    srcset, so the app later reuses the download;
 * 3. the app starts right after that first paint (or after 1 s where paint timing is not reported), and marks
 *    <html data-shell-handoff> so the live page does not replay entrances the copy already showed.
 * The copy goes in once the two Latin web fonts have loaded (at most FONT_WAIT ms). Painted in a fallback font,
 * its text boxes would be smaller than the app's copies of the same text, and the browser would then report the
 * app's paint as the page's largest paint (LCP), waiting for all of the app's code. It also avoids a font swap.
 * Until the app takes over, the copy's forms do not submit and what is typed is kept in app.shellInput (values by
 * field index, focused field, form submitted); the app puts it into the live page (src/shell/handoff.js).
 * Anything unexpected falls back to starting the app at once, as if there were no copy.
 * `posters` is filled in by the build: { "<shot>-<theme>-<shape>": { avif, webp, src, width, height } }.
 */
;(function () {
  var app = window.__civicaiApp
  if (!app || app.started || !app.waiting) return
  var d = document
  var root = d.getElementById('root')
  var template = d.getElementById('civicai-shell')
  if (!root || !template || template.getAttribute('data-route') !== app.path) {
    app.start()
    return
  }
  var FONT_WAIT = 1200
  var painted = false
  var paint = function () {
    if (painted || app.started) return
    painted = true
    try {
      var posters = {} /* @inject posters */
      var theme = d.documentElement.classList.contains('dark') ? 'dark' : 'light'
      root.innerHTML = template.innerHTML
      root.setAttribute('data-shell', '')
      var slots = root.querySelectorAll('picture[data-shell-poster]')
      for (var i = 0; i < slots.length; i++) {
        var slot = slots[i]
        var box = slot.parentNode.getBoundingClientRect()
        var shape = box.width && box.height ? (box.width / box.height < 0.95 ? 'tall' : 'wide') : 'wide'
        var shot = slot.getAttribute('data-shell-poster')
        var key = shot + '-' + theme + '-' + shape
        if (!posters[key]) key = shot + '-' + theme + '-wide'
        var entry = posters[key]
        if (!entry) continue
        var sizes = slot.getAttribute('data-sizes') || '100vw'
        var eager = slot.hasAttribute('data-priority')
        slot.innerHTML =
          '<source type="image/avif" srcset="' + entry.avif + '" sizes="' + sizes + '">' +
          '<source type="image/webp" srcset="' + entry.webp + '" sizes="' + sizes + '">' +
          '<img alt="" width="' + entry.width + '" height="' + entry.height + '" loading="' + (eager ? 'eager' : 'lazy') + '"' +
          (eager ? ' fetchpriority="high"' : '') +
          ' decoding="async" class="size-full object-cover" data-poster="' + key + '" src="' + entry.src + '">'
      }
      var fields = root.querySelectorAll('input, textarea, select')
      for (var k = 0; k < fields.length; k++) fields[k].setAttribute('data-shell-field', k)
      var forms = root.querySelectorAll('form')
      for (var f = 0; f < forms.length; f++) forms[f].setAttribute('data-shell-form', f)
      var kept = (app.shellInput = { values: {}, focus: null, submit: null })
      var field = function (event) {
        var target = event.target
        return target && target.getAttribute && target.getAttribute('data-shell-field') !== null ? target : null
      }
      root.addEventListener('input', function (event) {
        var target = field(event)
        if (target) kept.values[target.getAttribute('data-shell-field')] = { type: target.type, value: target.value, checked: target.checked }
      }, true)
      root.addEventListener('focusin', function (event) {
        var target = field(event)
        if (target) kept.focus = target.getAttribute('data-shell-field')
      }, true)
      root.addEventListener('submit', function (event) {
        var form = event.target
        if (!form || !form.getAttribute || form.getAttribute('data-shell-form') === null) return
        event.preventDefault()
        kept.submit = form.getAttribute('data-shell-form')
      }, true)
    } catch {
      root.innerHTML = ''
      root.removeAttribute('data-shell')
      app.start()
      return
    }
    var go = function () {
      if (app.started) return
      d.documentElement.setAttribute('data-shell-handoff', app.path)
      app.start()
    }
    try {
      new PerformanceObserver(function (list) {
        var entries = list.getEntries()
        for (var j = 0; j < entries.length; j++) if (entries[j].name === 'first-contentful-paint') setTimeout(go, 0)
      }).observe({ type: 'paint', buffered: true })
    } catch {
      // No paint timing: the fallback below starts the app.
    }
    setTimeout(go, 1000)
  }
  var fonts = d.fonts
  if (!fonts || !fonts.load) {
    paint()
    return
  }
  Promise.all([fonts.load('400 1em "Noto Sans Variable"', 'a'), fonts.load('700 1em "Bricolage Grotesque Variable"', 'a')]).then(paint, paint)
  setTimeout(paint, FONT_WAIT)
})()
