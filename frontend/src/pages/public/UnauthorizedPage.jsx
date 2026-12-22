/**
 * Access denied - ProtectedRoute sends a logged-in user here when they open another role's area (the
 * attempted path arrives as `location.state.from`). The page says who they are signed in as and which
 * kind of account the area needs, then offers their own dashboard, or logging in with another account (which
 * returns them to the page they wanted). Guests get "Log in" (and come back here afterwards).
 */
import { LayoutDashboard, LogIn } from 'lucide-react'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ROLE_PORTAL_LABELS } from '@/components/layout/navigation'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/hooks/useAuth'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useToast } from '@/hooks/useToast'
import { ROLE_LABELS } from '@/utils/constants'
import { getErrorMessage } from '@/utils/errors'
import { ErrorScreen } from './components/ErrorScreen'
import { withNext } from './components/authUtils'

const ARTICLE = { citizen: 'a', officer: 'an', admin: 'an' }

function UnauthorizedPage() {
  useDocumentTitle('Access denied')
  const location = useLocation()
  const navigate = useNavigate()
  const toast = useToast()
  const { user, role, homePath, logout } = useAuth()
  const [leaving, setLeaving] = useState(false)
  const from = typeof location.state?.from === 'string' ? location.state.from : null
  const area = /^\/(citizen|officer|admin)(\/|$)/.exec(from ?? '')?.[1] ?? null

  const switchAccount = async () => {
    setLeaving(true)
    try {
      await logout()
      toast.success('Logged out', 'Log in with the account that has access.')
      navigate(withNext('/login', from), { replace: true })
    } catch (error) {
      toast.error('Could not log out', getErrorMessage(error))
      setLeaving(false)
    }
  }

  let explanation = 'Log in with an account that has access to this page.'
  if (user) {
    const who = `You're signed in as ${user.full_name || user.email}, ${ARTICLE[role] ?? 'a'} ${(ROLE_LABELS[role] ?? 'user').toLowerCase()} account.`
    explanation = area
      ? `${who} The ${ROLE_PORTAL_LABELS[area].toLowerCase()} is only for ${ROLE_LABELS[area].toLowerCase()} accounts.`
      : `${who} This page belongs to another kind of account.`
  }

  return (
    <ErrorScreen
      code="403"
      object="open_manhole"
      title="You don't have access to this page"
      action={
        user ? (
          <Button to={homePath} leftIcon={LayoutDashboard} size="lg">
            Go to your dashboard
          </Button>
        ) : (
          <Button to={withNext('/login', from)} leftIcon={LogIn} size="lg">
            Log in
          </Button>
        )
      }
      secondary={
        user ? (
          <Button variant="link" loading={leaving} onClick={switchAccount}>
            Log in with another account
          </Button>
        ) : null
      }
    >
      {explanation}
    </ErrorScreen>
  )
}

export default UnauthorizedPage
