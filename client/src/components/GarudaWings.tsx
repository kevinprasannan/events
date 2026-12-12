import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { CATEGORIES } from '../lib/categories'
import { useAuth } from '../auth/AuthContext'
import { useT } from '../lib/i18n'
import { cx } from './ui'

/**
 * Garuda wings (owner, 10 Dec 2026: "Product orbit in MP4 we have done, we need Garuda wings"): the TripGaruda signature on the home hero.
 * The Garuda mark in the middle with two raised wings. Each wing = a gold-edged arm from the shoulder up to the wing tip with 8 feathers
 * hanging from it (short and pointing down near the body, long and pointing up-out at the tip, like a raised eagle's wing); every
 * feather ends in one of the 16 products (market order, alternating right / left, the first products nearest the tips).
 * The wings unfold once, then beat slowly; pointing at a product stops them, lights its feather in gold and shows its name; a click opens
 * its search. Still for visitors who ask for less motion (CSS `.tg-wings`).
 */
const W = 100, H = 72
const SHOULDER = { x: 43, y: 44 }, CTRL = { x: 29, y: 44 }, TIP = { x: 16, y: 12 }

type Pt = { x: number; y: number }
const bez = (t: number): Pt => ({
  x: (1 - t) ** 2 * SHOULDER.x + 2 * (1 - t) * t * CTRL.x + t ** 2 * TIP.x,
  y: (1 - t) ** 2 * SHOULDER.y + 2 * (1 - t) * t * CTRL.y + t ** 2 * TIP.y,
})
/** Left-wing feathers, tip first: base on the arm, the tip point, the leaf width. */
const FEATHERS = Array.from({ length: 8 }, (_, k) => {
  const i = 7 - k // i = 0 near the body … 7 at the tip
  const t = 0.16 + i * 0.12
  const base = bez(t)
  const ang = ((118 + i * 12.5) * Math.PI) / 180 // 118° down-out near the body → 205° up-out at the tip
  const len = 7.5 + i * 0.95
  return { base, tip: { x: base.x + Math.cos(ang) * len, y: base.y + Math.sin(ang) * len }, w: 3.3 + i * 0.18 }
})
const leaf = (b: Pt, p: Pt, w: number) => {
  const mx = (b.x + p.x) / 2, my = (b.y + p.y) / 2, dx = p.x - b.x, dy = p.y - b.y, l = Math.hypot(dx, dy)
  const nx = (-dy / l) * w, ny = (dx / l) * w
  return `M${b.x} ${b.y} Q${mx + nx} ${my + ny} ${p.x} ${p.y} Q${mx - nx} ${my - ny} ${b.x} ${b.y}Z`
}
const ARM = `M${SHOULDER.x} ${SHOULDER.y} Q${CTRL.x} ${CTRL.y} ${TIP.x} ${TIP.y}`

export function GarudaWings() {
  const { user } = useAuth()
  const { t } = useT()
  const [hot, setHot] = useState<string | null>(null)
  const base = user ? '/app/search' : '/search'
  return (
    <div className={cx('tg-wings relative mx-auto w-full max-w-[36rem] select-none', hot && 'tg-wings-hold')} data-garuda-wings onMouseLeave={() => setHot(null)}>
      <div className="relative w-full [container-type:inline-size]" style={{ aspectRatio: `${W} / ${H}` }}>
        <div aria-hidden className="tg-wings-glow absolute top-[58%] left-1/2 size-[62%] -translate-x-1/2 -translate-y-1/2 rounded-full" />
        {(['l', 'r'] as const).map((side) => {
          const prods = CATEGORIES.filter((_, i) => (side === 'r' ? i % 2 === 0 : i % 2 === 1)).slice(0, 8)
          const fx = (x: number) => (side === 'l' ? x : W - x)
          return (
            <div key={side} className={cx('tg-wing absolute inset-0', side === 'l' ? 'tg-wing-l' : 'tg-wing-r')}
              style={{ transformOrigin: `${fx(SHOULDER.x)}% ${(SHOULDER.y / H) * 100}%` }}>
              <svg aria-hidden viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full overflow-visible">
                <defs>
                  <linearGradient id={`tgf-${side}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1a679c" /><stop offset="1" stopColor="#0a2f4d" /></linearGradient>
                </defs>
                <g transform={side === 'r' ? `matrix(-1 0 0 1 ${W} 0)` : undefined}>
                  {[...FEATHERS].reverse().map((f, j) => {
                    const c = prods[7 - j]
                    const on = hot === c?.key
                    return <path key={j} d={leaf(f.base, f.tip, f.w)} className={cx('tg-plume', on && 'tg-plume-on')} fill={on ? '#f29f05' : `url(#tgf-${side})`} stroke="#ffffff" strokeOpacity=".55" strokeWidth=".25" />
                  })}
                  <path d={ARM} fill="none" stroke="#0a2f4d" strokeWidth="3.4" strokeLinecap="round" />
                  <path d={ARM} fill="none" stroke="#f29f05" strokeWidth=".9" strokeLinecap="round" />
                </g>
              </svg>
              {FEATHERS.map((f, k) => {
                const c = prods[k]
                if (!c) return null
                const I = c.icon
                const on = hot === c.key
                return (
                  <Link key={c.key} to={`${base}?cat=${c.key}`} aria-label={t(c.label)} data-feather={c.key}
                    onMouseEnter={() => setHot(c.key)} onFocus={() => setHot(c.key)} onBlur={() => setHot(null)}
                    className={cx('tg-quill absolute grid size-[6.4cqw] min-h-8 min-w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full', on && 'tg-quill-on')}
                    style={{ left: `${fx(f.tip.x)}%`, top: `${(f.tip.y / H) * 100}%`, '--d': `${500 + k * 60}ms` } as CSSProperties}>
                    <I className="size-[3cqw] min-h-3.5 min-w-3.5" />
                    <span className={cx('pointer-events-none absolute bottom-full mb-1.5 rounded-full bg-deep px-2.5 py-1 text-[11px] font-bold whitespace-nowrap text-white shadow-float transition-opacity', on ? 'opacity-100' : 'opacity-0')}>{t(c.label)}</span>
                  </Link>
                )
              })}
            </div>
          )
        })}
        <div className="absolute top-[60%] left-1/2 size-[22cqw] -translate-x-1/2 -translate-y-1/2">
          <div className="tg-wings-body grid size-full place-items-center rounded-full bg-white p-[1.1cqw] shadow-float ring-4 ring-accent/60">
            <img src="/icon-512.png" alt="" className="size-full rounded-full" />
          </div>
        </div>
        <p className="absolute bottom-[2%] left-1/2 -translate-x-1/2 rounded-full bg-deep px-4 py-1.5 text-xs font-bold whitespace-nowrap text-white shadow-float">
          <span className="text-accent">{CATEGORIES.length}</span> {t('travel products, one wing span')}
        </p>
      </div>
    </div>
  )
}
