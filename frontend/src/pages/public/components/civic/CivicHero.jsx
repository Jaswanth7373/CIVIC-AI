/**
 * Landing hero (Linen design): the copy on the left, the floating street diorama on the right, animated in a
 * 12 s loop drawn in code over the still render: a location pin drops onto the pothole, a ring pulses around it,
 * tags pop up over the broken streetlight and the overflowing bin, light paths run to the Roads, Electricity and
 * Sanitation department cards, then the pothole is patched, the lamp glows and a check mark rises.
 * The diorama floats, and tilts a few degrees toward a mouse or trackpad. Off screen the loop rests.
 *
 * The copy is the required one (docs/REQUIREMENTS.md section 10) set in the design's places.
 * Contract (e2e/test_public.py): `section[aria-labelledby='hero-title']`; `h1#hero-title` whose two spans read
 * "CivicAI" and "AI-Powered Civic Issue Management"; the first `<p>` in the section is the subtitle; exactly one
 * "Report an Issue" link (guests and citizens) and one "Explore Dashboard" link; the demo opener.
 */
import { ArrowRight, Camera, Check, CircleCheck, LayoutDashboard, Lightbulb, Settings2, Trash2, TriangleAlert, Users, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useFinePointer } from '@/components/motion/hooks'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/utils/cn'
import { Container } from '../Section'
import { useStill } from './hooks'
import { CivicImage } from './shared'

/** Where things are in the render (fractions of its width and height). */
const SPOTS = {
  pothole: { x: 51.8, y: 73 },
  lamp: { x: 34.6, y: 28.6 },
  bin: { x: 76.8, y: 62 },
}

const DEPARTMENTS = [
  { key: 'roads', label: 'Roads', icon: RoadIcon, x: 42, d: '0s', to: SPOTS.pothole },
  { key: 'power', label: 'Electricity', icon: Zap, x: 55.5, d: '0.25s', to: SPOTS.lamp },
  { key: 'sanitation', label: 'Sanitation', icon: Trash2, x: 69, d: '0.5s', to: SPOTS.bin },
]
const DEPT_Y = 9

function RoadIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" {...props}>
      <path d="M8 3 4 21M16 3l4 18M12 4v3M12 11v3M12 18v2" />
    </svg>
  )
}

const FEATURES = [
  { icon: Users, label: 'People report' },
  { icon: Settings2, label: 'AI routes to departments' },
  { icon: CircleCheck, label: 'Issues get resolved' },
]

/** Light paths: from each department card down to the problem it owns (viewBox matches the 4:3 render). */
function LightPaths() {
  return (
    <svg aria-hidden viewBox="0 0 1000 750" className="pointer-events-none absolute inset-0 size-full overflow-visible">
      <defs>
        <linearGradient id="civic-path-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2fd38a" stopOpacity="0.95" />
          <stop offset="1" stopColor="#0f6b4f" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      {DEPARTMENTS.map((dept) => {
        const x1 = dept.x * 10
        const y1 = (DEPT_Y + 6.5) * 7.5
        const x2 = dept.to.x * 10
        const y2 = dept.to.y * 7.5 - 26
        const d = `M${x1} ${y1} C ${x1} ${y1 + 150}, ${x2} ${y2 - 170}, ${x2} ${y2}`
        return (
          <path
            key={dept.key}
            d={d}
            pathLength="1"
            fill="none"
            stroke="url(#civic-path-grad)"
            strokeWidth="3"
            strokeLinecap="round"
            className="civic-path civic-path-glow"
            style={{ '--d': dept.d }}
          />
        )
      })}
    </svg>
  )
}

/**
 * The animated diorama on its own, also used beside the login and registration forms (AuthScene).
 * Props: still (reduced motion), className (the stage's width and placement), sizes (the render's `sizes`).
 */
export function Diorama({ still, className = 'max-w-[52rem] lg:-mr-10 xl:-mr-20', sizes = '(min-width: 1024px) 56vw, 100vw', priority = true }) {
  const fine = useFinePointer()
  const stageRef = useRef(null)
  const [visible, setVisible] = useState(true)

  // Rest the loop while the hero is off screen.
  useEffect(() => {
    const node = stageRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // A few degrees of tilt toward the pointer (mouse / trackpad only).
  const onPointerMove = (event) => {
    if (still || !fine) return
    const box = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - box.left) / box.width - 0.5
    const py = (event.clientY - box.top) / box.height - 0.5
    event.currentTarget.style.setProperty('--tilt-y', `${(px * 6).toFixed(2)}deg`)
    event.currentTarget.style.setProperty('--tilt-x', `${(-py * 4).toFixed(2)}deg`)
  }
  const onPointerLeave = (event) => {
    event.currentTarget.style.setProperty('--tilt-y', '0deg')
    event.currentTarget.style.setProperty('--tilt-x', '0deg')
  }

  return (
    <div
      ref={stageRef}
      aria-hidden
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className={cn('civic-stage relative mx-auto w-full', className, !visible && 'civic-paused')}
    >
      <div className="civic-diorama-shadow absolute inset-x-[12%] bottom-[2%] h-[9%]" />
      <div className="civic-diorama @container relative aspect-[4/3]">
        <CivicImage
          name="hero-diorama"
          widths={[960, 1600]}
          sizes={sizes}
          priority={priority}
          className="absolute inset-0 size-full object-contain"
        />

        <LightPaths />

        {/* Fixes: fresh asphalt over the pothole, the lamp lit. */}
        <span className="civic-patch civic-at block h-[7.5%] w-[15%]" style={{ '--x': `${SPOTS.pothole.x}%`, '--y': `${SPOTS.pothole.y + 0.6}%` }} />
        <span className="civic-lamp civic-at block size-[13%]" style={{ '--x': `${SPOTS.lamp.x + 2.2}%`, '--y': `${SPOTS.lamp.y + 1}%` }} />

        {/* The scan ring around the pothole and the pin. */}
        <span className="civic-ring civic-at block h-[9%] w-[21%]" style={{ '--x': `${SPOTS.pothole.x}%`, '--y': `${SPOTS.pothole.y + 0.4}%` }}>
          <span className="absolute inset-0 rounded-[50%] border-2 border-[#2fd38a] shadow-[0_0_18px_rgb(47_211_138/0.7)]" />
          <span className="civic-ring-pulse absolute inset-0 rounded-[50%] border border-[#2fd38a]/70" />
        </span>
        <span className="civic-pin civic-at block w-[6.5%]" style={{ '--x': `${SPOTS.pothole.x}%`, '--y': `${SPOTS.pothole.y}%` }}>
          <svg viewBox="0 0 48 64" className="w-full drop-shadow-[0_10px_12px_rgb(10_60_40/0.35)]">
            <path d="M24 2C12 2 3 11 3 23c0 15 21 39 21 39s21-24 21-39C45 11 36 2 24 2Z" fill="#0f6b4f" />
            <circle cx="24" cy="23" r="9" fill="#fff" />
          </svg>
        </span>
        <span className="civic-check civic-at grid size-[8%] place-items-center rounded-full bg-[#0f6b4f] text-white shadow-[0_10px_24px_-8px_rgb(15_107_79/0.7)] ring-4 ring-white/80" style={{ '--x': `${SPOTS.pothole.x}%`, '--y': `${SPOTS.pothole.y}%` }}>
          <Check className="size-[55%]" strokeWidth={3.2} />
        </span>

        {/* Problem tags. */}
        <span className="civic-tag civic-at flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#e8892b] px-[clamp(0.3rem,1.2cqw,0.625rem)] py-[clamp(0.2rem,0.75cqw,0.375rem)] text-[clamp(0.5rem,1.5cqw,0.8rem)] font-semibold text-white shadow-lg ring-2 ring-white/70" style={{ '--x': `${SPOTS.lamp.x + 9}%`, '--y': `${SPOTS.lamp.y + 25}%`, '--d': '0s' }}>
          <Lightbulb className="size-[1.2em]" />
          Broken Streetlight
        </span>
        <span className="civic-tag civic-at flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#e8892b] px-[clamp(0.3rem,1.2cqw,0.625rem)] py-[clamp(0.2rem,0.75cqw,0.375rem)] text-[clamp(0.5rem,1.5cqw,0.8rem)] font-semibold text-white shadow-lg ring-2 ring-white/70" style={{ '--x': `${SPOTS.bin.x + 9}%`, '--y': `${SPOTS.bin.y - 9}%`, '--d': '0.4s' }}>
          <Trash2 className="size-[1.2em]" />
          Overflowing Bin
        </span>
        <span className="civic-tag civic-at flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#e8892b] px-[clamp(0.3rem,1.2cqw,0.625rem)] py-[clamp(0.2rem,0.75cqw,0.375rem)] text-[clamp(0.5rem,1.5cqw,0.8rem)] font-semibold text-white shadow-lg ring-2 ring-white/70" style={{ '--x': `${SPOTS.pothole.x - 13}%`, '--y': `${SPOTS.pothole.y + 6}%`, '--d': '0.2s' }}>
          <TriangleAlert className="size-[1.2em]" />
          Pothole
        </span>

        {/* Department cards. */}
        {DEPARTMENTS.map(({ key, label, icon: Icon, x, d }) => (
          <span
            key={key}
            className="civic-dept civic-at flex w-[13%] flex-col items-center rounded-[clamp(0.5rem,1.6cqw,0.75rem)] bg-white/95 px-1 py-[1.2%] text-center shadow-lg ring-1 ring-black/5 @min-[40rem]:w-[11.5%]"
            style={{ '--x': `${x}%`, '--y': `${DEPT_Y}%`, '--d': d }}
          >
            <Icon className={cn('size-[clamp(0.85rem,2.6cqw,1.75rem)]', key === 'power' ? 'text-[#e8892b]' : 'text-[#0f6b4f]')} />
            <span className="mt-1 text-[clamp(0.5rem,1.55cqw,0.8rem)] font-semibold leading-tight text-[#0b3b2c] @max-[22rem]:hidden">{label}</span>
            <span className="text-[clamp(0.45rem,1.3cqw,0.7rem)] leading-tight text-[#3f4b47] @max-[40rem]:hidden">Department</span>
          </span>
        ))}
      </div>
    </div>
  )
}

export function CivicHero({ onTryOwn, onTryIntent }) {
  const { isAuthenticated, role, homePath } = useAuth()
  const canReport = !isAuthenticated || role === 'citizen'
  const still = useStill()

  return (
    <section aria-labelledby="hero-title" className={cn('relative isolate overflow-x-clip', still && 'civic-still')}>
      <Container className="grid items-center gap-8 pb-14 pt-10 sm:pt-14 lg:min-h-[calc(100svh-var(--public-header-h,4rem))] lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-6 lg:pb-16 lg:pt-6">
        <div className="relative z-10 min-w-0">
          <div className="flex flex-col gap-3">
            <span className="civic-eyebrow">Cleaner cities. Brighter tomorrows.</span>
            <span aria-hidden className="civic-eyebrow-rule" />
          </div>
          <h1 id="hero-title" className="mt-7 flex flex-col">
            <span className="font-display text-[clamp(1.125rem,0.95rem+0.6vw,1.5rem)] font-bold tracking-[-0.01em] text-primary">CivicAI</span>
            <span className="civic-display mt-2 text-[clamp(2.5rem,1.3rem+3.6vw,4.25rem)] leading-[1.02]">AI-Powered Civic Issue Management</span>
          </h1>
          <p className="mt-6 max-w-[33rem] text-[clamp(1.0625rem,0.98rem+0.3vw,1.25rem)] leading-relaxed text-ink-2">
            Report civic issues using image, text and location. CivicAI uses artificial intelligence to identify,
            prioritize and route complaints for efficient resolution.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            {canReport ? (
              <Link
                to="/citizen/report"
                className="pressable inline-flex h-14 items-center justify-center gap-3 rounded-lg bg-primary px-8 text-[17px] font-semibold text-white shadow-[0_10px_24px_-12px_rgb(15_107_79/0.8)] transition-colors hover:bg-primary-hover"
              >
                Report an Issue
                <ArrowRight aria-hidden className="size-5" />
              </Link>
            ) : null}
            <Link
              to={isAuthenticated ? homePath : '/login'}
              className="pressable inline-flex h-14 items-center justify-center gap-2.5 rounded-lg border-2 border-primary/80 px-7 text-[17px] font-semibold text-primary transition-colors hover:bg-primary-soft"
            >
              <LayoutDashboard aria-hidden className="size-5" />
              Explore Dashboard
            </Link>
          </div>
          <button
            type="button"
            onClick={onTryOwn}
            onPointerEnter={onTryIntent}
            onPointerDown={onTryIntent}
            onFocus={onTryIntent}
            className="mt-5 inline-flex items-center gap-2 rounded text-[15px] font-semibold text-primary underline-offset-4 hover:underline"
          >
            <Camera aria-hidden className="size-4" />
            Try the AI with a photo, no account needed
          </button>

          <ul className="mt-10 grid max-w-md grid-cols-3 divide-x divide-line">
            {FEATURES.map(({ icon: Icon, label }) => (
              <li key={label} className="flex flex-col items-center gap-2 px-2 text-center text-sm leading-snug text-ink-2">
                <Icon aria-hidden className="size-7 text-primary" strokeWidth={1.6} />
                {label}
              </li>
            ))}
          </ul>
          <p className="mt-8 flex max-w-md items-center gap-3 border-t border-line pt-6 text-sm text-ink-2">
            <span aria-hidden className="block h-4 w-7 shrink-0 overflow-hidden rounded-[3px] bg-[linear-gradient(#ff9933_0_33.3%,#fff_33.3%_66.6%,#138808_66.6%)] ring-1 ring-black/10" />
            Stronger cities. A cleaner, brighter India.
          </p>
        </div>

        <Diorama still={still} />
      </Container>
    </section>
  )
}

export default CivicHero
