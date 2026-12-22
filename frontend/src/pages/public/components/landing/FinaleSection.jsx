/**
 * Beat 7 - the finale: a night band over the street at night (the pre-rendered still, drifting slowly behind the
 * words with Parallax on a mouse or trackpad), one line - "Your street. Fixed." - and the calls to action. It flows
 * straight into the site footer (PublicLayout), so it has no footer of its own.
 *
 * The calls to action are named differently from the hero's ("Start a report", "Try the AI on a photo"): the hero
 * keeps the one "Report an Issue" link of the page.
 */
import { Camera, MapPinPlus } from 'lucide-react'
import { Parallax, RevealText } from '@/components/motion'
import { StreetPoster } from '@/components/three'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/hooks/useAuth'
import { Container } from '../Section'

export function FinaleSection({ onTry, onTryIntent }) {
  const { isAuthenticated, role, homePath } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  return (
    <section aria-labelledby="finale-title" className="landing-finale scheme-night grain relative isolate overflow-clip bg-bg text-ink">
      <Parallax speed={0.12} aria-hidden className="finale-art absolute inset-0 -z-10" innerClassName="absolute inset-x-0 -inset-y-[12%]">
        <StreetPoster shot="hero" theme="dark" sizes="100vw" className="size-full object-cover" />
      </Parallax>
      <div aria-hidden className="finale-shade absolute inset-0 -z-10" />

      <Container className="flex min-h-[min(100svh,56rem)] flex-col justify-end pb-24 pt-40 sm:pb-32">
        <p className="eyebrow">Start with one photo</p>
        <RevealText as="h2" id="finale-title" className="display-mega mt-6 max-w-5xl text-ink" text="Your street. Fixed." />
        <p className="mt-8 max-w-xl text-lg leading-relaxed text-ink-2">
          Report what you see, follow it to the desk that owns it, and have the last word when it is done.
        </p>
        <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          {canReport ? (
            <Button size="lg" variant="accent" to="/citizen/report" leftIcon={MapPinPlus} className="w-full sm:w-auto">
              Start a report
            </Button>
          ) : (
            <Button size="lg" variant="accent" to={homePath} className="w-full sm:w-auto">
              Open your dashboard
            </Button>
          )}
          <Button size="lg" variant="outline" leftIcon={Camera} onClick={onTry} onPointerEnter={onTryIntent} onFocus={onTryIntent} className="w-full sm:w-auto">
            Try the AI on a photo
          </Button>
        </div>
      </Container>
    </section>
  )
}

export default FinaleSection
