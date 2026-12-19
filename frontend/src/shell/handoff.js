/**
 * The hand-over from a page's pre-rendered first paint to the React app (see docs/PERFORMANCE.md).
 *
 * On phones, the public pages first paint from static HTML; the startup script in index.html (built by
 * scripts/prerender/vitePlugin.js) then starts the app and marks `<html data-shell-handoff="/path">`. The page
 * React renders over that static copy must not replay its entrance (the copy already shows the final state):
 * `isShellHandoff()` is true while the URL is still the page that was pre-rendered, and landing.css switches the
 * hero's CSS entrance off under the same attribute.
 */
export function isShellHandoff() {
  if (typeof document === 'undefined') return false
  const path = document.documentElement.getAttribute('data-shell-handoff')
  if (path === null) return false
  return (window.location.pathname.replace(/\/+$/, '') || '/') === path
}

const PROTOTYPES = { INPUT: 'HTMLInputElement', TEXTAREA: 'HTMLTextAreaElement', SELECT: 'HTMLSelectElement' }

/** Sets a field's value so React's onChange sees it (React tracks the value through the prototype setter). */
function setFieldValue(element, value) {
  const proto = window[PROTOTYPES[element.tagName]]?.prototype
  const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (!setter) return
  setter.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

/**
 * Carries what a visitor did in the static copy into the live page once React has replaced it: the paint script
 * (scripts/prerender/paint.inline.js) keeps typed values, the focused field and a submitted form in
 * `window.__civicaiApp.shellInput`. Fields are matched by their order in the page and only when the type is the
 * same; a form the visitor submitted is submitted again in the live page. Gives up after 5 s.
 *
 * @param {HTMLElement} container the React root
 */
export function restoreShellInput(container) {
  const kept = window.__civicaiApp?.shellInput
  if (!kept) return
  const deadline = performance.now() + 5000
  const apply = () => {
    const live = container.querySelectorAll('input, textarea, select')
    let matched = true
    for (const [index, saved] of Object.entries(kept.values)) {
      const element = live[Number(index)]
      if (!element || element.type !== saved.type) {
        matched = false
        continue
      }
      if (saved.type === 'checkbox' || saved.type === 'radio') {
        if (element.checked !== saved.checked) element.click()
      } else if (element.value !== saved.value) setFieldValue(element, saved.value)
    }
    const focused = kept.focus === null ? null : live[Number(kept.focus)]
    if (focused && (document.activeElement === document.body || !document.activeElement?.isConnected)) {
      focused.focus({ preventScroll: true })
    }
    const form = kept.submit === null ? null : container.querySelectorAll('form')[Number(kept.submit)]
    // Submit after React has applied the restored values (the input events above update its state).
    if (form && matched) requestAnimationFrame(() => setTimeout(() => form.requestSubmit(), 0))
  }
  const wait = () => {
    const replaced = !container.querySelector('[data-shell-field], [data-shell-form]')
    if (replaced && container.querySelector('input, textarea, select, form')) apply()
    else if (performance.now() < deadline) requestAnimationFrame(wait)
  }
  requestAnimationFrame(wait)
}

export default isShellHandoff
