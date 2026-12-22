import { LayoutGroup, m as motion } from 'framer-motion'
import { ArrowUp, LayoutDashboard, MapPinPlus, Menu } from 'lucide-react'
import { Suspense, lazy, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useLatestLocation, useScrolled } from '@/components/motion/hooks'
import { RouteTransition } from '@/components/motion/RouteTransition'
import { SmoothScroll } from '@/components/motion/SmoothScroll'
import { Stagger, StaggerItem } from '@/components/motion/Stagger'
import { SPRING } from '@/components/motion/tokens'
import { Button, IconButton, Logo, PageLoader, ThemeToggle } from '@/components/ui'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/utils/cn'
import { LanguageSwitcher } from './LanguageSwitcher'
import { PUBLIC_NAV_LINKS } from './publicNav'
import { RouteAnnouncer } from './RouteAnnouncer'
import { RouteViewTransitionGate } from './RouteViewTransitionGate'
import { useRouteViewTransitions } from './routeViewTransition'
import { SkipLink } from './SkipLink'
import '@/styles/public.css'

// The phone menu's drawer is fetched when the menu is first opened, not with every public page.
const Drawer = lazy(() => import('@/components/ui/Drawer').then((module) => ({ default: module.Drawer })))

const ROLE_AREA = /^\/(citizen|officer|admin)(\/|$)/
/** Paths rendered by this layout: everything outside the role dashboards. */
const isPublicPath = (pathname) => !ROLE_AREA.test(pathname)

const isActivePath = (pathname, to) => pathname === to || pathname.startsWith(`${to}/`)

/**
 * The page area while a page is loading: the rest of the first screen under the header. `svh` (the viewport
 * with the browser's toolbars shown) keeps the loader centred in what a phone actually shows and never
 * re-lays it out as the address bar slides away. Shared with GuestRoute's session check.
 */
export const PAGE_LOADING_AREA = 'min-h-[calc(100svh-var(--public-header-h))]'

/**
 * Side gutters of the header and footer rows: 16 / 24 / 32px, and never less than the safe-area inset, so on a
 * notched phone in landscape the logo, the menu button and the links stay clear of the sensor housing.
 */
const SITE_GUTTER = 'safe-px [--safe-gutter:1rem] sm:[--safe-gutter:1.5rem] lg:[--safe-gutter:2rem]'

/** Back to the top: smooth with motion allowed, then focus the page so the keyboard starts over from the top. */
function scrollToTop(event) {
  event.preventDefault()
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
  document.getElementById('main-content')?.focus({ preventScroll: true })
}

/**
 * The site's closing scene, on every public page and in both themes: a night band (dusk gradient, film grain)
 * with a one-line sign-off, the link columns, the line on who makes the final call, a back-to-top link, the giant
 * CivicAI wordmark (decorative, cropped by the band's foot) and the small print.
 */
function SiteFooter() {
  const { isAuthenticated, homePath, role } = useAuth()
  const year = new Date().getFullYear()
  const columns = [
    {
      title: 'Platform',
      links: [
        { label: 'How it works', to: '/how-it-works' },
        { label: 'Report an issue', to: '/citizen/report' },
      ],
    },
    {
      title: 'Organisation',
      links: [
        { label: 'About', to: '/about' },
        { label: 'Contact', to: '/contact' },
        { label: 'Photo credits', to: '/about#credits' },
      ],
    },
    {
      title: 'Account',
      links: isAuthenticated
        ? [
            { label: 'Dashboard', to: homePath },
            { label: 'Profile', to: `/${role}/profile` },
            { label: 'Notifications', to: `/${role}/notifications` },
          ]
        : [
            { label: 'Log in', to: '/login' },
            { label: 'Create an account', to: '/register' },
          ],
    },
  ]

  return (
    // Out of the layout while <main> (its `peer/page` sibling) holds a page loader: see PublicLayout's notes.
    <footer className="pub-footer scheme-night grain no-print overflow-clip border-t border-line bg-[image:var(--grad-dusk)] peer-has-[[data-page-loader]]/page:hidden">
      <div className={cn('relative mx-auto max-w-7xl pt-16 sm:pt-20 lg:pt-24', SITE_GUTTER)}>
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)] lg:gap-16">
          <div className="max-w-md">
            <Logo />
            <p className="mt-6 font-display text-[clamp(1.75rem,1.2rem+2vw,2.75rem)] font-bold leading-[1.05] tracking-[-0.03em] text-ink">
              Your street, reported, routed and fixed.
            </p>
            <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
              Report civic issues with a photo, a description and your location. CivicAI classifies, prioritizes and
              routes every complaint to the right department.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3">
            {columns.map((column) => (
              <nav key={column.title} aria-label={column.title}>
                <h2 className="eyebrow">{column.title}</h2>
                {/* Touch screens: every link is a full 44px row (the rows touch, so the list keeps its rhythm). */}
                <ul className="mt-4 space-y-2.5 pointer-coarse:mt-2 pointer-coarse:space-y-0">
                  {column.links.map((link) => (
                    <li key={link.to}>
                      <Link
                        to={link.to}
                        className="pub-draw-host inline-flex items-center rounded-sm text-[15px] text-ink-2 transition-colors duration-150 hover:text-ink focus-visible:text-ink pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                      >
                        <span className="link-draw">{link.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="mt-16 flex items-center justify-between gap-4 border-t border-line pt-5 sm:mt-20">
          <p className="max-w-xl text-sm text-ink-2">AI results support decisions; officers and administrators make the final call.</p>
          <a
            href="#main-content"
            onClick={scrollToTop}
            className="pub-draw-host group/top inline-flex shrink-0 items-center gap-3 rounded-full text-sm font-semibold text-ink"
          >
            <span className="link-draw max-sm:sr-only">Back to top</span>
            <span
              aria-hidden
              className="grid size-11 place-items-center rounded-full border border-line-strong transition-transform duration-300 ease-[var(--ease-expo)] group-hover/top:-translate-y-1"
            >
              <ArrowUp className="size-4" />
            </span>
          </a>
        </div>
      </div>

      {/* The closing wordmark: decorative (the logo already names the site). */}
      <p aria-hidden="true" className="pub-footer-mark">
        CivicAI
      </p>

      <div className="relative border-t border-line">
        <div className={cn('mx-auto flex max-w-7xl flex-col gap-1 py-5 text-xs text-ink-3 sm:flex-row sm:items-center sm:justify-between', SITE_GUTTER)}>
          <p>© {year} CivicAI. Built as a B.Tech final-year project.</p>
        </div>
      </div>
    </footer>
  )
}

/**
 * Shell for the public pages (landing, features, about, contact, login, register): top navigation with the
 * logo, section links, theme picker, "Log in" and the "Report an issue" call to action; a drawer menu below
 * lg (where the section links would have to wrap next to the buttons); and a footer with real internal
 * links, closed by a night-band footer with the giant wordmark. Marketing pages use a generous 16px base size. "Report an issue" is the one filled primary (civic green).
 *
 * Header contract (the landing hero depends on it):
 * - Height: `--public-header-h` (index.css, 4rem).
 * - On "/" the header is fixed and overlays the page, so the hero can start at the very top: transparent over
 *   the scene (only a soft wash from the top edge keeps the links readable), refined glass with a hairline after
 *   8px of scroll. The page area keeps a header-high top padding until the hero marks itself with
 *   `data-hero-overlay` (then the padding drops and the hero sits under the glass header; it must offset its
 *   own content by var(--public-header-h)).
 * - Everywhere else the header is sticky in the page flow (no overlap): glass with a hairline, and a soft
 *   shadow once content scrolls under it.
 *
 * Motion: wheel scrolling is smoothed with Lenis (SmoothScroll: mouse/trackpad only, off with reduced motion);
 * the saffron underline slides between section links (it follows the link just clicked, even while
 * that page loads) and the labels draw a link-draw underline on hover / focus; the menu (below lg) is a full-height
 * night panel whose large numbered links rise one after another, with the calls to action and the language below. Page changes
 * cross-fade with the View Transitions API where available while the header stays put (routeViewTransition.js);
 * otherwise, or when the next page is not ready at once, RouteTransition gives the page a short entrance and a
 * lane-line loading bar. After each page change RouteAnnouncer moves focus to the new page's heading and
 * announces its title.
 *
 * Cold load (no layout shift): while a page's code downloads, the Suspense fallback fills the first screen
 * under the header and the footer is out of the layout (it follows `<main>`, the `peer/page`, and hides while
 * `<main>` holds a `[data-page-loader]` - CSS only). Otherwise the footer would sit in view under the loader
 * and jump off-screen when the page arrives (0.12-0.33 CLS at 1440px, 0.4 at 390px). The page and the footer
 * now appear together as new boxes, which never count as a shift - also on pages shorter than the screen.
 * Later navigations keep the current page (and its footer) on screen until the next one is ready.
 */
export function PublicLayout() {
  const { isAuthenticated, role, homePath } = useAuth()
  const location = useLocation()
  const { pathname: latestPath } = useLatestLocation()
  const [menuKey, setMenuKey] = useState(null)
  // Mount the drawer from the first opening on (it stays mounted so closing it animates).
  const [menuUsed, setMenuUsed] = useState(false)
  const scrolled = useScrolled(8)
  const menuOpen = menuKey === location.key
  const showReport = !isAuthenticated || role === 'citizen'
  const overlay = location.pathname === '/'
  useRouteViewTransitions(isPublicPath)

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-base text-ink">
      <SkipLink />
      <SmoothScroll />
      <header
        data-vt-part="site-header"
        data-overlay={overlay || undefined}
        data-scrolled={scrolled || undefined}
        className={cn(
          // Exactly --public-header-h tall, hairline included (border-box), so a hero offset by that height meets it.
          'no-print z-30 h-[var(--public-header-h)] border-b transition-[background-color,border-color,box-shadow] duration-300 ease-standard',
          overlay ? 'fixed inset-x-0 top-0' : 'sticky top-0',
          // Over the landing hero: no panel at all, only a soft wash from the top edge (pub-header-wash) that keeps
          // the links readable over the live street. Scrolled, and on every other page: refined glass and a hairline.
          overlay && !scrolled && 'pub-header-wash border-transparent bg-transparent',
          (!overlay || scrolled) && 'border-line bg-bg/90 backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-bg/78',
          scrolled && 'shadow-[0_12px_32px_-24px_rgb(0_0_0/0.35)]',
        )}
      >
        <div className={cn('mx-auto flex h-full max-w-7xl items-center gap-3', SITE_GUTTER)}>
          <Link to="/" aria-label="CivicAI home" className="inline-flex shrink-0 items-center rounded-md pointer-coarse:min-h-11">
            <Logo />
          </Link>
          <LayoutGroup id="public-nav">
            <nav aria-label="Primary" className="ml-6 hidden items-center gap-1 lg:flex">
              {PUBLIC_NAV_LINKS.map((link) => {
                const active = isActivePath(latestPath, link.to)
                return (
                  <NavLink
                    key={link.to}
                    to={link.to}
                    className={cn(
                      'pub-draw-host relative whitespace-nowrap rounded-md px-3 py-2 text-sm font-semibold transition-colors duration-150 ease-standard',
                      active ? 'text-ink' : 'text-ink-2 hover:text-ink',
                    )}
                  >
                    <span className="link-draw">{link.label}</span>
                    {active ? (
                      <motion.span
                        aria-hidden
                        layoutId="public-nav-underline"
                        transition={SPRING.indicator}
                        className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-marking-500"
                      />
                    ) : null}
                  </NavLink>
                )
              })}
            </nav>
          </LayoutGroup>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <LanguageSwitcher className="hidden md:inline-flex" />
            <ThemeToggle />
            {isAuthenticated ? (
              <Button variant="ghost" to={homePath} leftIcon={LayoutDashboard} className="hidden sm:inline-flex">
                Dashboard
              </Button>
            ) : (
              <Button variant="ghost" to="/login" className="hidden sm:inline-flex">
                Log in
              </Button>
            )}
            {showReport ? (
              <Button to="/citizen/report" leftIcon={MapPinPlus} className="hidden sm:inline-flex">
                Report an issue
              </Button>
            ) : null}
            <IconButton
              icon={Menu}
              label="Open menu"
              className="lg:hidden"
              aria-expanded={menuOpen}
              onClick={() => {
                setMenuUsed(true)
                setMenuKey(location.key)
              }}
            />
          </div>
        </div>
      </header>

      {menuUsed ? (
        <Suspense fallback={null}>
          <Drawer
            open={menuOpen}
            onClose={() => setMenuKey(null)}
            side="right"
            sheet={false}
            title="Menu"
            className="pub-menu scheme-night grain w-[calc(100vw+var(--drawer-inset,0px))] border-line bg-[image:var(--grad-dusk)] sm:w-[calc(30rem+var(--drawer-inset,0px))]"
            bodyClassName="flex flex-col"
          >
            <nav aria-label="Mobile" className="pt-2">
              <Stagger as="ul" className="flex flex-col" y={28} step={0.07}>
                {PUBLIC_NAV_LINKS.map((link, index) => (
                  <StaggerItem as="li" key={link.to} index={index} className="border-b border-line">
                    <NavLink
                      to={link.to}
                      className={({ isActive }) =>
                        cn(
                          'group/menu flex min-h-11 items-baseline gap-4 py-4 font-display text-[clamp(2.25rem,9vw,3.25rem)] font-bold leading-none tracking-[-0.03em] transition-colors',
                          isActive ? 'text-ink' : 'text-ink-2 hover:text-ink',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span aria-hidden className="eyebrow w-7 shrink-0 tracking-[0.08em]">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span className="min-w-0 flex-1">{link.label}</span>
                          {isActive ? <span aria-hidden className="size-2.5 self-center rounded-full bg-marking-500" /> : null}
                        </>
                      )}
                    </NavLink>
                  </StaggerItem>
                ))}
              </Stagger>
            </nav>
            <div className="mt-auto flex flex-col gap-2 pt-10">
              {showReport ? (
                <Button to="/citizen/report" leftIcon={MapPinPlus} size="lg" fullWidth>
                  Report an issue
                </Button>
              ) : null}
              {isAuthenticated ? (
                <Button variant="outline" to={homePath} leftIcon={LayoutDashboard} size="lg" fullWidth>
                  Dashboard
                </Button>
              ) : (
                <>
                  <Button variant="outline" to="/login" size="lg" fullWidth>
                    Log in
                  </Button>
                  <Button variant="ghost" to="/register" size="lg" fullWidth>
                    Create an account
                  </Button>
                </>
              )}
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-5">
                <p className="eyebrow">Language</p>
                <LanguageSwitcher />
              </div>
            </div>
          </Drawer>
        </Suspense>
      ) : null}

      <main
        id="main-content"
        tabIndex={-1}
        className={cn(
          // Pages bring their own gutters; on a notched phone in landscape the content still clears the insets.
          'peer/page safe-px flex-1 outline-hidden [--safe-gutter:0px]',
          overlay && 'pt-[var(--public-header-h)] has-[[data-hero-overlay]]:pt-0',
        )}
      >
        <Suspense fallback={<PageLoader className={PAGE_LOADING_AREA} />}>
          <RouteViewTransitionGate />
          <RouteTransition>
            <Outlet />
          </RouteTransition>
        </Suspense>
      </main>
      <SiteFooter />
      <RouteAnnouncer />
    </div>
  )
}

export default PublicLayout
