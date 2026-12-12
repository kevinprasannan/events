import { Fragment, type CSSProperties, type ReactNode } from 'react'
import { cx } from './ui'

const dl = (ms: number) => ({ '--d': `${ms}ms` }) as CSSProperties

/**
 * The banner at the top of every public page, TripGaruda design (9 Dec 2026): the home hero's light sky band in a shorter size,
 * a gold eyebrow line, the title in navy rising word by word. `children` sits under the text (e.g. tabs or a search panel).
 */
export function PageHero({ eyebrow, title, text, icon, children, size = 'md', className }: {
  eyebrow?: string; title: string; text?: ReactNode; icon?: ReactNode; children?: ReactNode; size?: 'sm' | 'md'; className?: string
}) {
  const words = title.split(/\s+/).filter(Boolean)
  return (
    <section className={cx('tg-pagehero relative isolate overflow-hidden bg-[linear-gradient(180deg,#d7e9f6_0%,#eaf3fa_60%,var(--color-paper)_100%)] text-ink', className)}>
      <svg aria-hidden viewBox="0 0 1440 300" preserveAspectRatio="xMidYMid slice" className="pointer-events-none absolute inset-0 -z-10 h-full w-full">
        <path d="M 520 330 C 820 170, 1120 140, 1520 170" fill="none" stroke="#ffffff" strokeWidth="44" strokeOpacity="0.6" />
        <path d="M 560 360 C 860 210, 1140 190, 1520 220" fill="none" stroke="#f29f05" strokeWidth="2" strokeOpacity="0.45" strokeDasharray="2 10" />
        <circle cx="1240" cy="40" r="130" fill="#ffffff" fillOpacity="0.4" />
      </svg>
      <div className={cx('relative mx-auto max-w-7xl px-4', size === 'sm' ? 'pt-10 pb-12' : 'pt-12 pb-14 md:pt-16 md:pb-16')}>
        {eyebrow && (
          <p className="m4t-in inline-flex items-center gap-3 text-xs font-bold tracking-[0.22em] text-accent-ink uppercase">
            {icon ?? <span className="h-px w-8 bg-accent" />}{eyebrow}
          </p>
        )}
        <h1 className="mt-4 max-w-3xl text-[2rem] leading-tight font-extrabold tracking-[-0.02em] text-deep sm:text-5xl">
          {words.map((w, i) => <Fragment key={i}><span className="m4t-word" style={dl(80 + i * 60)}>{w}</span>{' '}</Fragment>)}
        </h1>
        {text && <div className="m4t-in mt-4 max-w-2xl text-base leading-7 text-muted sm:text-lg" style={dl(160 + words.length * 60)}>{text}</div>}
        {children && <div className="m4t-in mt-6" style={dl(260 + words.length * 60)}>{children}</div>}
      </div>
    </section>
  )
}
