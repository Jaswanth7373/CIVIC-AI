/**
 * Beat 1 - the manifesto: a night band straight after the hero, one statement that lights up word by word as it
 * crosses the window (ScrubText; static with reduced motion). The hero's street fades into this band, and a real
 * street film loops quietly behind the words (StreetVideo: a still frame with reduced motion or data saver).
 */
import { ScrubText } from '@/components/motion'
import { Container } from '../Section'
import { StreetVideo } from './StreetVideo'

export function ManifestoBand() {
  return (
    <section aria-labelledby="manifesto-title" className="landing-manifesto scheme-night grain relative isolate overflow-x-clip bg-[image:var(--grad-dusk)] text-ink">
      <StreetVideo />
      <Container className="py-28 sm:py-36 lg:py-48">
        <h2 id="manifesto-title" className="eyebrow">
          Why CivicAI
        </h2>
        <ScrubText
          className="mt-8 max-w-5xl font-display text-[clamp(1.75rem,1rem+3vw,3.75rem)] font-bold leading-[1.08] tracking-[-0.025em]"
          text="Every broken streetlight, open drain and pothole is a report waiting to be heard. CivicAI reads it, ranks it and puts it on the right desk, so the people who can fix it know what to fix first."
        />
      </Container>
    </section>
  )
}

export default ManifestoBand
