/**
 * "Try a demo account" on the login page, closed by default (a native disclosure: keyboard and screen readers
 * work as-is): seeded accounts to try each role, grouped by role - citizens, one officer per complaint category,
 * the administrator. Each account is one button: pressing it copies the email and password into the login form - it
 * does not log in by itself, so the visitor still sees and submits the real form. The login page then flashes the
 * two fields it filled, so the eye follows the values. The account currently in the form is marked with the yellow
 * lane marker and a tick. The login page renders it only when `demoAccountsFrom()` (authUtils) returns
 * accounts: a deployment whose API publishes them, or the development server.
 *
 * Props: accounts ([{role, email, password, description, label, icon, color}]), onPick(account), activeEmail (the
 * email currently in the form, to mark the chosen account).
 */
import { Building2, Check, ChevronDown, HardHat, UserRound } from 'lucide-react'
import { readableInk, safeColor } from '@/components/charts/palette'
import { cn } from '@/utils/cn'
import { ROLE_LABELS } from '@/utils/constants'
import { getIcon, renderIcon } from '@/utils/icons'

const ROLE_ICONS = { citizen: UserRound, officer: HardHat, admin: Building2 }
const GROUPS = [
  { role: 'citizen', title: 'Citizens' },
  { role: 'officer', title: 'Officers' },
  { role: 'admin', title: 'Administrator' },
]

function AccountButton({ account, active, onPick }) {
  const label = account.label || ROLE_LABELS[account.role] || account.role
  const fill = account.color ? safeColor(account.color, '#6a7a77') : null
  return (
    <button
      type="button"
      onClick={() => onPick(account)}
      aria-label={`Fill in the demo account ${label}, ${account.email}`}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'pressable group relative flex h-full min-h-14 w-full items-center gap-3 overflow-hidden rounded-xl border py-2 pl-3.5 pr-3 text-left [--press-scale:0.985]',
        'transition-[border-color,background-color,box-shadow] duration-200 ease-standard',
        active ? 'border-sign-300 bg-primary-soft dark:border-sign-500/40' : 'border-line bg-surface hover:border-line-strong hover:elev-raised',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'lane-line absolute inset-y-2 left-0 w-[3px] rounded-full transition-[opacity,scale] duration-300 ease-spring',
          active ? 'scale-y-100 opacity-100' : 'scale-y-50 opacity-0',
        )}
      />
      <span
        aria-hidden
        className={cn('grid size-9 shrink-0 place-items-center rounded-lg', fill ? null : 'bg-sunken text-ink-2')}
        style={fill ? { backgroundColor: fill, color: readableInk(fill) } : undefined}
      >
        {renderIcon(getIcon(account.icon, ROLE_ICONS[account.role] ?? UserRound), { className: 'size-[18px]' })}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-5 text-ink">{label}</span>
        {/* a long address wraps before the @, not in the middle of a word */}
        <span className="block break-words text-xs leading-4 text-ink-2">
          {account.email.split('@')[0]}
          <wbr />@{account.email.split('@')[1]}
        </span>
      </span>
      {active ? <Check aria-hidden className="size-4 shrink-0 animate-pop-in text-primary-ink" strokeWidth={3} /> : null}
    </button>
  )
}

export function DemoAccounts({ accounts, onPick, activeEmail }) {
  const list = Array.isArray(accounts) ? accounts : []
  if (!list.length) return null
  const chosen = activeEmail?.trim().toLowerCase()
  const groups = GROUPS.map((group) => ({ ...group, accounts: list.filter((account) => account.role === group.role) })).filter(
    (group) => group.accounts.length,
  )

  return (
    <details className="group/demo rounded-xl border border-line bg-surface">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 font-display text-base font-bold text-ink [&::-webkit-details-marker]:hidden">
        <span id="demo-accounts-title">Try a demo account</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-3 transition-transform duration-150 group-open/demo:rotate-180" />
      </summary>
      <p className="px-4 text-sm text-ink-2">Pick an account to fill in the form, then log in.</p>
      {groups.map((group) => (
        <section key={group.role} aria-label={group.title} className="mt-5 px-4">
          <h3 className="text-sm font-bold text-ink">{group.title}</h3>
          <p className="mt-0.5 text-xs text-ink-3">
            {group.role === 'officer' && group.accounts.length > 1
              ? 'One officer per category. Each sees only the complaints of that category.'
              : group.accounts[0].description}
          </p>
          <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
            {group.accounts.map((account) => (
              <li key={account.email}>
                <AccountButton account={account} active={chosen === account.email.toLowerCase()} onPick={onPick} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="mt-5 px-4 pb-4 text-xs leading-relaxed text-ink-3">
        Shown because this deployment runs with demo data. Officer and administrator accounts are created by the city
        administration, never by sign-up.
      </p>
    </details>
  )
}

export default DemoAccounts
