/**
 * Content diet for navigation: citizens 4 sidebar items, officers 4 (at most 5), administrators 7, and no page
 * lost - every role page is still reachable from the sidebar, a tab, "More", the bell or the command palette.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pageCommands } from '@/components/command/commands'
import { NAVIGATION, findActiveNavItem, rolePages } from './navigation'
import { SectionTabs } from './SectionTabs'

let mockRole = 'admin'
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ role: mockRole }) }))

afterEach(cleanup)

const topLevel = (role) => NAVIGATION[role].flatMap((group) => group.items)

/** Every page route of the role areas (App.jsx), detail pages excluded. */
const ROLE_ROUTES = {
  citizen: ['dashboard', 'report', 'complaints', 'map', 'feedback', 'notifications', 'profile'],
  officer: ['dashboard', 'complaints', 'map', 'ask', 'notifications', 'profile'],
  admin: [
    'dashboard',
    'complaints',
    'duplicates',
    'ask',
    'users',
    'officers',
    'departments',
    'ai-analytics',
    'vision',
    'hotspots',
    'map',
    'feedback',
    'reports',
    'settings',
    'audit-logs',
    'notifications',
    'profile',
  ],
}

describe('navigation', () => {
  it('keeps the sidebar short', () => {
    expect(topLevel('citizen')).toHaveLength(4)
    expect(topLevel('officer').length).toBeLessThanOrEqual(5)
    expect(topLevel('admin')).toHaveLength(7)
  })

  it('still reaches every page, and the palette lists them all', () => {
    for (const [role, routes] of Object.entries(ROLE_ROUTES)) {
      const paths = rolePages(role).map(({ page }) => page.to.split('?')[0])
      const palette = pageCommands(role).map((command) => command.to.split('?')[0])
      for (const route of routes) {
        expect(paths, `${role} ${route}`).toContain(`/${role}/${route}`)
        expect(palette, `${role} ${route} in palette`).toContain(`/${role}/${route}`)
      }
    }
  })

  it('finds the owning item: tabs, sub-pages, "More", queries and the bell', () => {
    expect(findActiveNavItem('admin', '/admin/duplicates').item.label).toBe('Complaints')
    expect(findActiveNavItem('admin', '/admin/duplicates').page.label).toBe('Duplicates')
    expect(findActiveNavItem('admin', '/admin/complaints/12').item.label).toBe('Complaints')
    expect(findActiveNavItem('admin', '/admin/ai-analytics').item.label).toBe('Reports')
    expect(findActiveNavItem('admin', '/admin/users').item.label).toBe('Users')
    expect(findActiveNavItem('officer', '/officer/complaints', '').item.label).toBe('Jobs')
    expect(findActiveNavItem('officer', '/officer/complaints', '?view=map&page=2').item.label).toBe('Map')
    expect(findActiveNavItem('officer', '/officer/complaints/7', '').item.label).toBe('Jobs')
    expect(findActiveNavItem('citizen', '/citizen/feedback').item.label).toBe('My complaints')
    expect(findActiveNavItem('citizen', '/citizen/notifications').item).toBeNull()
    expect(findActiveNavItem('citizen', '/citizen/notifications').page.label).toBe('Notifications')
    expect(findActiveNavItem('citizen', '/nowhere')).toBeNull()
  })
})

describe('<SectionTabs>', () => {
  it('links the merged pages and marks the current one', () => {
    mockRole = 'admin'
    render(
      <MemoryRouter initialEntries={['/admin/ai-analytics']}>
        <SectionTabs />
      </MemoryRouter>,
    )
    const nav = screen.getByRole('navigation', { name: 'Reports' })
    const links = nav.querySelectorAll('a')
    expect([...links].map((link) => link.textContent)).toEqual(['Reports', 'AI analytics', 'Vision AI', 'Feedback'])
    expect(screen.getByRole('link', { name: 'AI analytics' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Reports' }).getAttribute('aria-current')).toBeNull()
  })

  it('is absent on pages without tabs and on detail pages', () => {
    mockRole = 'admin'
    const { container } = render(
      <MemoryRouter initialEntries={['/admin/complaints/4']}>
        <SectionTabs />
      </MemoryRouter>,
    )
    expect(container.innerHTML).toBe('')
  })
})
