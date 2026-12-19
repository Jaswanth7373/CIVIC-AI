import { MapPinPlus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/hooks/useAuth'
import { Container } from '../Section'
import { LiveNumbers } from './LiveNumbers'

/**
 * The landing's one trust strip: three live figures from the CivicAI database (GET /api/analytics/public/) and one
 * call to action. Hidden figures when the endpoint is unavailable (LiveNumbers renders nothing), never made-up ones.
 *
 * Props: stats, loading, error (the public stats request).
 */
export function TrustStrip({ stats, loading, error }) {
  const { isAuthenticated, role } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  return (
    <section aria-labelledby="trust-title" className="border-t border-line bg-surface">
      <Container className="grid gap-10 py-16 sm:py-20 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:gap-16">
        <div>
          <h2 id="trust-title" className="display-sm text-ink">
            Seen something that needs fixing?
          </h2>
          <p className="mt-3 max-w-xl text-lg leading-relaxed text-ink-2">
            Take a photo, add a line and drop a pin. You can follow every step until it is fixed.
          </p>
          <div className="mt-8">
            <LiveNumbers stats={stats} loading={loading} error={error} />
          </div>
        </div>
        {canReport ? (
          <Button size="lg" to="/citizen/report" leftIcon={MapPinPlus} className="w-full sm:w-auto">
            Report an Issue
          </Button>
        ) : null}
      </Container>
    </section>
  )
}

export default TrustStrip
