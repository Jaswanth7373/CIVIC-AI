import { createElement, lazy } from 'react'

/**
 * React.lazy with a `preload()`: `const Page = lazyWithPreload(() => import('./Page'))`.
 *
 * `Page.preload()` starts (or joins) the download and resolves with the component. Once it has loaded, `<Page />`
 * renders it directly, without suspending, so a page whose code was preloaded never shows its Suspense fallback.
 * The app uses this to take over from a page's static first paint (see main.jsx) without a loading flash.
 * A failed download can be retried.
 */
export function lazyWithPreload(load) {
  let Loaded = null
  let pending = null

  const preload = () => {
    if (Loaded) return Promise.resolve(Loaded)
    if (!pending) {
      pending = load().then(
        (module) => {
          Loaded = module.default
          return Loaded
        },
        (error) => {
          pending = null
          throw error
        },
      )
    }
    return pending
  }

  const Suspending = lazy(() => preload().then((component) => ({ default: component })))

  function LazyPage(props) {
    return createElement(Loaded ?? Suspending, props)
  }
  LazyPage.preload = preload
  return LazyPage
}

export default lazyWithPreload
