/**
 * Links in the public site's header and phone menu. Kept apart from ./navigation.js (re-exported there): that
 * module holds the role dashboards' menus and their icons, which public pages should not download.
 */
export const PUBLIC_NAV_LINKS = Object.freeze([
  { label: 'How it works', to: '/how-it-works' },
  { label: 'About', to: '/about' },
  { label: 'Contact', to: '/contact' },
])
