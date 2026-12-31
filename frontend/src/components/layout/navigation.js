/**
 * Navigation structure for the public site and the three role dashboards.
 * The Sidebar, Topbar title, SectionTabs and the command palette all read from here, so a route is renamed in
 * one place.
 *
 * Content diet (redesign phase 5): citizens see 4 items, officers 5, administrators 7. No route was removed:
 * - `tabs`: pages merged under one item appear as tabs at the top of each of them (SectionTabs), and the
 *   item stays active on every tab.
 * - `children`: the administrators' "More" item opens a short list of rarely used pages.
 * - `also`: other paths that keep an item active (e.g. the citizen's feedback page under "My complaints").
 * - Notifications live behind the bell in the top bar (and in the palette), not in the sidebar.
 * - An item's `to` may carry a query (`/officer/complaints?view=map`): it is active only when that query matches.
 */
import {
  Bell,
  BrainCircuit,
  Building2,
  CircleUserRound,
  ClipboardList,
  Copy,
  Ellipsis,
  FileText,
  HardHat,
  House,
  LayoutDashboard,
  ListChecks,
  Map as MapIcon,
  MapPinned,
  MapPinPlus,
  MessageCircleQuestionMark,
  MessageSquareText,
  ScanEye,
  ScrollText,
  Settings,
  Star,
  Sun,
  Users,
} from 'lucide-react'

export { PUBLIC_NAV_LINKS } from './publicNav'

const notifications = (role) => ({ label: 'Notifications', to: `/${role}/notifications`, icon: Bell, badge: 'notifications' })
const profile = (role) => ({ label: 'Profile', to: `/${role}/profile`, icon: CircleUserRound })

/**
 * Sidebar groups per role. A group's `label` is shown as a small eyebrow over its items; a group without a label
 * is set apart from the one above it by a hairline (citizens and officers: the day's work, then their account).
 * Citizen and officer labels go through t() in the sidebar, so they stay label-less unless a translation exists.
 */
export const NAVIGATION = Object.freeze({
  citizen: [
    {
      label: null,
      items: [
        { label: 'Home', to: '/citizen/dashboard', icon: House },
        { label: 'Report an issue', to: '/citizen/report', icon: MapPinPlus },
        {
          label: 'My complaints',
          to: '/citizen/complaints',
          icon: ClipboardList,
          also: [
            { label: 'Feedback', to: '/citizen/feedback', icon: Star },
            { label: 'Map', to: '/citizen/map', icon: MapIcon },
          ],
        },
      ],
    },
    { label: null, items: [profile('citizen')] },
  ],
  officer: [
    {
      label: null,
      items: [
        { label: 'Today', to: '/officer/dashboard', icon: Sun },
        { label: 'Jobs', to: '/officer/complaints', icon: ListChecks },
        {
          label: 'Map',
          to: '/officer/map',
          icon: MapIcon,
          also: [{ label: 'Jobs on the map', to: '/officer/complaints?view=map', icon: MapIcon }],
        },
        { label: 'Ask', to: '/officer/ask', icon: MessageCircleQuestionMark },
      ],
    },
    { label: null, items: [profile('officer')] },
  ],
  admin: [
    {
      label: 'Workspace',
      items: [
        { label: 'Overview', to: '/admin/dashboard', icon: LayoutDashboard },
        {
          label: 'Complaints',
          to: '/admin/complaints',
          icon: ClipboardList,
          tabs: [
            { label: 'All complaints', to: '/admin/complaints', icon: ClipboardList },
            { label: 'Duplicates', to: '/admin/duplicates', icon: Copy },
            { label: 'Ask', to: '/admin/ask', icon: MessageCircleQuestionMark },
          ],
        },
        {
          label: 'Maps',
          to: '/admin/map',
          icon: MapPinned,
          tabs: [
            { label: 'City map', to: '/admin/map', icon: MapIcon },
            { label: 'Hotspots', to: '/admin/hotspots', icon: MapPinned },
          ],
        },
        {
          label: 'Officers & departments',
          to: '/admin/officers',
          icon: HardHat,
          tabs: [
            { label: 'Officers', to: '/admin/officers', icon: HardHat },
            { label: 'Departments & categories', to: '/admin/departments', icon: Building2 },
          ],
        },
        {
          label: 'Reports',
          to: '/admin/reports',
          icon: FileText,
          tabs: [
            { label: 'Reports', to: '/admin/reports', icon: FileText },
            { label: 'AI analytics', to: '/admin/ai-analytics', icon: BrainCircuit },
            { label: 'Vision AI', to: '/admin/vision', icon: ScanEye },
            { label: 'Feedback', to: '/admin/feedback', icon: MessageSquareText },
          ],
        },
      ],
    },
    {
      label: 'System',
      items: [
        { label: 'Settings', to: '/admin/settings', icon: Settings },
        {
          label: 'More',
          icon: Ellipsis,
          children: [
            { label: 'Users', to: '/admin/users', icon: Users },
            { label: 'Audit logs', to: '/admin/audit-logs', icon: ScrollText },
            profile('admin'),
          ],
        },
      ],
    },
  ],
})

/** Pages reachable from the top bar rather than the sidebar (titles and the palette still need them). */
const EXTRA_PAGES = Object.freeze({
  citizen: [notifications('citizen')],
  officer: [notifications('officer')],
  admin: [notifications('admin')],
})

export const ROLE_PORTAL_LABELS = Object.freeze({
  citizen: 'Citizen portal',
  officer: 'Officer workspace',
  admin: 'Administration',
})

/** Every page of a role, once: `{ page, item, group }` (item = the sidebar entry that owns the page, or null). */
export function rolePages(role) {
  const out = []
  const seen = new Set()
  const add = (page, item, group) => {
    if (!page.to || seen.has(page.to)) return
    seen.add(page.to)
    out.push({ page, item, group })
  }
  for (const group of NAVIGATION[role] ?? []) {
    for (const item of group.items) {
      add(item, item, group.label)
      for (const page of [...(item.tabs ?? []), ...(item.children ?? []), ...(item.also ?? [])]) {
        add(page, item.children ? page : item, group.label)
      }
    }
  }
  for (const page of EXTRA_PAGES[role] ?? []) add(page, null, null)
  return out
}

/** Does `to` (a path, optionally with a query) match this location? Returns the match length (0 = no match). */
function matchLength(to, pathname, search) {
  const [path, query] = to.split('?')
  if (pathname !== path && !pathname.startsWith(`${path}/`)) return 0
  if (query) {
    const wanted = new URLSearchParams(query)
    const actual = new URLSearchParams(search)
    for (const [key, value] of wanted) if (actual.get(key) !== value) return 0
  }
  return to.length
}

/**
 * The page that owns the location (exact match or a sub-path: /admin/complaints/12 -> "All complaints"), with
 * the sidebar item that should be highlighted and the group label: `{ group, item, page }`. `item` is the
 * sidebar entry (for a "More" child, the child itself); null when the page is reached from the top bar. Returns
 * null when nothing matches. The longest match wins, so a query-specific item beats the plain path.
 */
export function findActiveNavItem(role, pathname = '', search = '') {
  let best = null
  let bestLength = 0
  for (const entry of rolePages(role)) {
    const length = matchLength(entry.page.to, pathname, search)
    if (length > bestLength) {
      best = entry
      bestLength = length
    }
  }
  return best
}
