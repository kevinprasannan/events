import { createElement, useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from 'react'
import { cx } from './ui'

/**
 * Public website motion (home page redesign, 22 Nov 2026): elements fade up when they scroll into view, numbers count up.
 * The page is marked "m4t-motion" by the first Reveal, so without JavaScript nothing is hidden; visitors who ask their device
 * for less motion get no animation (index.css).
 */
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function useInView<T extends Element>(once = true) {
  const ref = useRef<T>(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    document.documentElement.classList.add('m4t-motion')
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setInView(true); return }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setInView(true); if (once) io.disconnect() }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
    io.observe(el)
    return () => io.disconnect()
  }, [once])
  return [ref, inView] as const
}

/** Fades its content up when it scrolls into view. `delay` in ms staggers a list; `kind` pop = small spring, grow = bar rising. */
export function Reveal({ as = 'div', delay = 0, kind = 'rise', className, style, children, ...rest }: {
  as?: ElementType; delay?: number; kind?: 'rise' | 'pop' | 'grow'; className?: string; style?: CSSProperties; children?: ReactNode
} & Record<string, unknown>) {
  const [ref, inView] = useInView<HTMLElement>()
  const k = kind === 'pop' ? 'reveal-pop' : kind === 'grow' ? 'reveal-grow' : 'reveal'
  return createElement(as, { ref, className: cx(k, inView && 'is-in', className), style: { ...style, '--d': `${delay}ms` } as CSSProperties, ...rest }, children)
}

/** A number that counts up from 0 when it comes into view. */
export function CountUp({ value, duration = 1400, format = (n: number) => n.toLocaleString('en-IN') }: { value: number; duration?: number; format?: (n: number) => string }) {
  const [ref, inView] = useInView<HTMLSpanElement>()
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!inView) return
    if (reduced()) { setN(value); return }
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / duration)
      setN(Math.round(value * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [inView, value, duration])
  return <span ref={ref} className="tabular-nums">{format(n)}</span>
}

/** Section heading used across the home page: eyebrow pill, title with an accent underline that draws in, intro text. */
export function SectionHead({ eyebrow, icon, title, text, center, dark, action }: {
  eyebrow?: string; icon?: ReactNode; title?: ReactNode; text?: string; center?: boolean; dark?: boolean; action?: ReactNode
}) {
  if (!eyebrow && !title && !text) return null
  return (
    <div className={cx('mb-10 flex flex-wrap items-end gap-4', center ? 'justify-center text-center' : 'justify-between')}>
      <Reveal className={cx('max-w-2xl', center && 'mx-auto')}>
        {eyebrow && (
          <p className={cx('inline-flex items-center gap-3 text-xs font-bold tracking-[0.22em] uppercase', dark ? 'text-accent' : 'text-accent-ink')}>
            <span className={cx('h-px w-8', dark ? 'bg-accent' : 'bg-accent')} />{icon}{eyebrow}
          </p>
        )}
        {title && <h2 className={cx('mt-3 text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] sm:text-4xl', !dark && 'text-deep')}>{title}</h2>}
        {text && <p className={cx('mt-4 text-base leading-7', dark ? 'text-white/70' : 'opacity-75')}>{text}</p>}
      </Reveal>
      {action && <Reveal delay={150}>{action}</Reveal>}
    </div>
  )
}
