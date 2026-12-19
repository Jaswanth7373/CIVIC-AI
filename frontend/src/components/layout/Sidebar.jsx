import { LayoutGroup, m as motion } from 'framer-motion'
import { ChevronDown, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useLatestLocation } from '@/components/motion/hooks'
import { SPRING } from '@/components/motion/tokens'
import { Avatar, IconButton, Logo, Tooltip } from '@/components/ui'
import { useAuth } from '@/hooks/useAuth'
import { useI18n } from '@/hooks/useI18n'
import { useNotifications } from '@/hooks/useNotifications'
import { useScrollEdges } from '@/hooks/useScrollEdges'
import { cn } from '@/utils/cn'
import { ROLE_LABELS } from '@/utils/constants'
import { NAVIGATION, findActiveNavItem } from './navigation'

const SIDEBAR_BUTTON = 'text-ink-3 hover:bg-sidebar-2 hover:text-ink'

/** Fade at the top / bottom of the nav while more items are scrolled out of view there. */
function NavFade({ side }) {
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-0 z-10 h-8 from-sidebar to-transparent',
        side === 'start' ? 'top-0 bg-linear-to-b' : 'bottom-0 bg-linear-to-t',
      )}
    />
  )
}

function SidebarLink({ item: source, active, current, collapsed, badgeCount, onNavigate, nested = false }) {
  const { t } = useI18n()
  const item = { ...source, label: t(source.label) }
  const Icon = item.icon
  const badge = item.badge === 'notifications' ? badgeCount : 0
  const link = (
    <Link
      to={item.to}
      onClick={onNavigate}
      aria-current={current ? 'page' : undefined}
      aria-label={collapsed ? (badge ? `${item.label}, ${badge} unread` : item.label) : undefined}
      className={cn(
        'group relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors duration-150 ease-standard pointer-coarse:min-h-11',
        nested && !collapsed && 'pl-9',
        active ? 'text-ink' : 'text-ink-2 hover:bg-sidebar-2 hover:text-ink',
        collapsed && 'justify-center px-0',
      )}
    >
      {active ? (
        <>
          {/* Both slide to the clicked item (shared layout, scoped to this sidebar by its LayoutGroup). The pill
              sits on layer 0 and every label / icon on layer 1, so while it travels it passes UNDER the other
              items instead of covering them. */}
          <motion.span
            aria-hidden
            layoutId="sidebar-active-pill"
            transition={SPRING.indicator}
            style={{ borderRadius: 12 }}
            className="absolute inset-0 z-0 bg-primary-soft"
          />
          <motion.span
            aria-hidden
            layoutId="sidebar-active-lane"
            transition={SPRING.indicator}
            className="absolute -left-3 top-1/2 -mt-2.5 h-5 w-[3px] rounded-full bg-accent"
          />
        </>
      ) : null}
      <Icon
        aria-hidden
        className={cn(
          'relative z-[1] size-[18px] shrink-0 transition-colors duration-150',
          active ? 'text-primary-ink' : 'text-ink-3 group-hover:text-ink-2',
        )}
      />
      {!collapsed ? <span className="relative z-[1] min-w-0 flex-1 truncate">{item.label}</span> : null}
      {badge > 0 ? (
        collapsed ? (
          <span aria-hidden className="absolute right-2.5 top-1.5 z-[1] size-2 rounded-full bg-signal-500 ring-2 ring-sidebar" />
        ) : (
          <span className="relative z-[1] rounded-full bg-signal-500 px-1.5 py-px text-[11px] font-bold text-white tabular">
            <span className="sr-only">, </span>
            {badge > 99 ? '99+' : badge}
            <span className="sr-only"> unread</span>
          </span>
        )
      ) : null}
    </Link>
  )
  return collapsed ? (
    <Tooltip content={item.label} side="right" className="w-full">
      {link}
    </Tooltip>
  ) : (
    link
  )
}

/**
 * "More" (administrators): a disclosure for the rarely used pages. It starts open while one of its pages is shown. In the icon-only rail its pages are listed as icons under a hairline instead (a disclosure with no
 * label would only hide them).
 */
function MoreItem({ item, activeTo, currentTo, collapsed, badgeCount, onNavigate }) {
  const { t } = useI18n()
  const listId = useId()
  const holdsActive = item.children.some((child) => child.to === activeTo)
  const [openByUser, setOpenByUser] = useState(null)
  const open = openByUser ?? holdsActive
  const links = item.children.map((child) => (
    <li key={child.to}>
      <SidebarLink
        item={child}
        active={child.to === activeTo}
        current={child.to === currentTo}
        collapsed={collapsed}
        badgeCount={badgeCount}
        onNavigate={onNavigate}
        nested
      />
    </li>
  ))
  if (collapsed) {
    return (
      <>
        <li aria-hidden className="mx-auto my-2 h-px w-8 bg-line" />
        {links}
      </>
    )
  }
  const Icon = item.icon
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpenByUser(!open)}
        className="group flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-ink-2 transition-colors duration-150 hover:bg-sidebar-2 hover:text-ink pointer-coarse:min-h-11"
      >
        <Icon aria-hidden className="size-[18px] shrink-0 text-ink-3 group-hover:text-ink-2" />
        <span className="min-w-0 flex-1 truncate text-left">{t(item.label)}</span>
        <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-ink-3 transition-transform duration-150', open && 'rotate-180')} />
      </button>
      <ul id={listId} hidden={!open} className="mt-0.5 space-y-0.5">
        {links}
      </ul>
    </li>
  )
}

/**
 * Dashboard navigation rail on the paper surface: role-specific groups from navigation.js, the active item on a
 * soft green pill with a short saffron marker, unread notification count, and the signed-in user.
 * Short lists (citizens 4 items, officers 4, administrators 7 with a "More" disclosure); on short screens the list
 * scrolls and a fade at its edge shows that there is more.
 *
 * Motion: the active pill and its marker slide to the
 * clicked item on a critically damped spring. They follow the location being navigated to, so they move the
 * moment a link is clicked, even while the next page is still loading (`aria-current` keeps describing the
 * page on screen). The rail and the drawer animate independently (separate layout groups).
 *
 * @param {object} props
 * @param {'rail'|'drawer'} [props.variant='rail'] `rail` = persistent desktop sidebar, `drawer` = mobile panel
 * @param {boolean} [props.collapsed] icon-only rail (desktop)
 * @param {() => void} [props.onToggleCollapse] desktop collapse button
 * @param {() => void} [props.onNavigate] called after a link is followed (closes the mobile drawer)
 * @param {() => void} [props.onClose] mobile drawer close button
 */
export function Sidebar({ variant = 'rail', collapsed = false, onToggleCollapse, onNavigate, onClose, className }) {
  const { user, role, homePath } = useAuth()
  const { unreadCount } = useNotifications()
  const latest = useLatestLocation()
  const location = useLocation()
  const groups = NAVIGATION[role] ?? []
  // The pill follows the location being navigated to; aria-current describes the page on screen.
  const activeTo = findActiveNavItem(role, latest.pathname, latest.search)?.item?.to
  const currentTo = findActiveNavItem(role, location.pathname, location.search)?.item?.to
  const isCollapsed = variant === 'rail' && collapsed
  const [navRef, navEdges] = useScrollEdges({ axis: 'y' })

  return (
    <div
      className={cn(
        'flex h-full flex-col border-r border-line bg-sidebar text-ink-2',
        className,
      )}
    >
      <div className={cn('flex h-16 shrink-0 items-center gap-2 border-b border-line', isCollapsed ? 'justify-center px-2' : 'px-5')}>
        <Link
          to={homePath}
          onClick={onNavigate}
          className="inline-flex items-center rounded-md pointer-coarse:min-h-11"
          aria-label="CivicAI dashboard"
        >
          <Logo variant={isCollapsed ? 'mark' : 'full'} size={isCollapsed ? 'sm' : 'md'} />
        </Link>
        {variant === 'drawer' ? (
          <IconButton icon={X} label="Close navigation" onClick={onClose} className={cn('ml-auto', SIDEBAR_BUTTON)} />
        ) : null}
      </div>

      <div className="relative min-h-0 flex-1">
        <LayoutGroup id={`sidebar-${variant}`}>
          <motion.nav
            ref={navRef}
            layoutScroll
            aria-label="Main navigation"
            // In the phone drawer a sideways swipe closes the drawer, so only vertical pans scroll the list.
            className={cn('scrollbar-thin h-full overflow-y-auto px-3 py-3', variant === 'drawer' && 'touch-pan-y')}
          >
            {groups.map((group, index) => (
              <div key={group.label ?? index} className={cn(index > 0 && 'mt-3')}>
                {group.label && !isCollapsed ? (
                  <p className="px-3 pb-1 text-xs font-medium text-ink-3">{group.label}</p>
                ) : null}
                {group.label && isCollapsed && index > 0 ? <div aria-hidden className="mx-auto mb-3 h-px w-8 bg-line" /> : null}
                <ul className="space-y-0.5">
                  {group.items.map((item) =>
                    item.children ? (
                      <MoreItem
                        key={item.label}
                        item={item}
                        activeTo={activeTo}
                        currentTo={currentTo}
                        collapsed={isCollapsed}
                        badgeCount={unreadCount}
                        onNavigate={onNavigate}
                      />
                    ) : (
                      <li key={item.to}>
                        <SidebarLink
                          item={item}
                          active={item.to === activeTo}
                          current={item.to === currentTo}
                          collapsed={isCollapsed}
                          badgeCount={unreadCount}
                          onNavigate={onNavigate}
                        />
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ))}
          </motion.nav>
        </LayoutGroup>
        {navEdges.start ? <NavFade side="start" /> : null}
        {navEdges.end ? <NavFade side="end" /> : null}
      </div>

      <div className={cn('flex shrink-0 items-center gap-2 border-t border-line p-3', isCollapsed && 'justify-center px-2')}>
        {user && !isCollapsed ? (
          <div className="flex min-w-0 flex-1 items-center gap-3 px-2 py-1">
            <Avatar src={user.avatar} name={user.full_name} size="sm" decorative />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{user.full_name}</p>
              <p className="truncate text-xs text-ink-3">{ROLE_LABELS[role] ?? role}</p>
            </div>
          </div>
        ) : null}
        {variant === 'rail' && onToggleCollapse ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!isCollapsed}
            className={cn('pressable grid size-9 shrink-0 place-items-center rounded-lg [--press-scale:0.9] pointer-coarse:size-11', SIDEBAR_BUTTON)}
          >
            {isCollapsed ? <PanelLeftOpen aria-hidden className="size-[18px]" /> : <PanelLeftClose aria-hidden className="size-[18px]" />}
          </button>
        ) : null}
      </div>
    </div>
  )
}

export default Sidebar
