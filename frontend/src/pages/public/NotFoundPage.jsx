/**
 * Page not found - for unknown public paths (inside the public layout) and unknown paths inside a role area
 * (inside the dashboard shell, `compact`). One line, one button: the visitor's dashboard when logged in,
 * otherwise the home page; How it works as the one quiet link.
 */
import { House, LayoutDashboard } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/hooks/useAuth'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { isProtectedPath } from '@/utils/navigation'
import { ErrorScreen } from './components/ErrorScreen'

export default function NotFoundPage() {
  useDocumentTitle('Page not found')
  const location = useLocation()
  const { isAuthenticated, homePath } = useAuth()

  return (
    <ErrorScreen
      code="404"
      object="other"
      title="Page not found"
      compact={isProtectedPath(location.pathname)}
      action={
        isAuthenticated ? (
          <Button to={homePath} leftIcon={LayoutDashboard} size="lg">
            Go to your dashboard
          </Button>
        ) : (
          <Button to="/" leftIcon={House} size="lg">
            Go home
          </Button>
        )
      }
      secondary={
        <Link to="/how-it-works" className="text-sm font-semibold text-primary-ink underline-offset-4 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          How CivicAI works
        </Link>
      }
    >
      Nothing lives at <span className="font-semibold text-ink break-all">{location.pathname}</span>. It may have moved,
      or the address may have a typo.
    </ErrorScreen>
  )
}
