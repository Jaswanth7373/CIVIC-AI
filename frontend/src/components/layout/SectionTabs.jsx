import { LayoutGroup, m as motion } from 'framer-motion'
import { Link, useLocation } from 'react-router-dom'
import { useLatestLocation } from '@/components/motion/hooks'
import { SPRING } from '@/components/motion/tokens'
import { useAuth } from '@/hooks/useAuth'
import { useI18n } from '@/hooks/useI18n'
import { cn } from '@/utils/cn'
import { findActiveNavItem } from './navigation'

/**
 * Tabs for pages merged under one sidebar item (navigation.js `tabs`): e.g. Complaints = All complaints |
 * Duplicates. Rendered by DashboardLayout above the page, so it stays put while the tab's page changes; each tab
 * is a link to its own route (bookmarks and old links keep working). Renders nothing on other pages and on a
 * tab's sub-pages (a complaint's detail page belongs to "All complaints" but needs no tab strip).
 *
 * Keyboard: plain links in a nav landmark, Tab moves between them (route tabs, not an ARIA tablist: each one
 * loads a page). The saffron underline slides to the clicked tab.
 */
export function SectionTabs({ className }) {
  const { role } = useAuth()
  const { t } = useI18n()
  const location = useLocation()
  const latest = useLatestLocation()
  const active = findActiveNavItem(role, location.pathname, location.search)
  const tabs = active?.item?.tabs
  if (!tabs || !tabs.some((tab) => tab.to === location.pathname)) return null
  const pending = findActiveNavItem(role, latest.pathname, latest.search)?.page?.to ?? location.pathname

  return (
    <nav aria-label={t(active.item.label)} className={cn('no-print -mt-1 mb-5 border-b border-line sm:-mt-2', className)}>
      <LayoutGroup id="section-tabs">
        <ul className="scrollbar-none -mb-px flex gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const current = tab.to === location.pathname
            const marked = tab.to === pending
            return (
              <li key={tab.to} className="shrink-0">
                <Link
                  to={tab.to}
                  aria-current={current ? 'page' : undefined}
                  className={cn(
                    'relative inline-flex min-h-10 items-center px-3 text-sm font-semibold transition-colors duration-150 pointer-coarse:min-h-11',
                    marked ? 'text-ink' : 'text-ink-3 hover:text-ink',
                  )}
                >
                  {t(tab.label)}
                  {marked ? (
                    <motion.span
                      aria-hidden
                      layoutId="section-tab-underline"
                      transition={SPRING.indicator}
                      className="absolute inset-x-3 bottom-0 h-[3px] rounded-full bg-marking-500"
                    />
                  ) : null}
                </Link>
              </li>
            )
          })}
        </ul>
      </LayoutGroup>
    </nav>
  )
}

export default SectionTabs
