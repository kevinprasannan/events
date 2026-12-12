import { BadgeCheck, Clock, RotateCcw, ShieldCheck, Star } from 'lucide-react'
import { cx } from './ui'

export interface TrustBadges { score: number; verified: boolean; badges: string[]; rating?: number | null; ratingCount: number; medianResponseMinutes?: number | null; slaScore?: number | null; responseScore?: number | null }

const mins = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`)

const ICON: Record<string, typeof BadgeCheck> = { Verified: BadgeCheck, 'Fast responder': Clock, Reliable: ShieldCheck, 'Refunds on time': RotateCcw, 'Top rated': Star }

/**
 * For listings the seller confirms by hand (Offline / Request): the seller's measured service level, how fast they answer,
 * and the buyers' review rating, so the buyer knows what to expect before sending a request.
 */
export function SlaLine({ trust, className }: { trust?: TrustBadges | null; className?: string }) {
  if (!trust) return null
  const sla = trust.slaScore
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]', className)}>
      <span className={cx('font-semibold', sla == null ? 'text-muted' : sla >= 90 ? 'text-emerald-700' : sla >= 60 ? 'text-amber-700' : 'text-red-700')} title="Requests answered and tickets issued within the seller's promised times (last 90 days)">
        SLA {sla != null ? `${sla}%` : 'new'}</span>
      {trust.medianResponseMinutes != null && <span className="text-muted">answers in ~{mins(trust.medianResponseMinutes)}</span>}
      {trust.rating != null
        ? <span className="inline-flex items-center gap-0.5 text-amber-700"><Star className="size-3 fill-amber-400 text-amber-400" />{trust.rating.toFixed(1)} <span className="text-muted">({trust.ratingCount} review{trust.ratingCount === 1 ? '' : 's'})</span></span>
        : <span className="text-muted">no reviews yet</span>}
    </span>
  )
}

/** Supplier trust shown to buyers: Verified, Fast responder, Reliable, Refunds on time, Top rated, the score and rating. */
export function TrustBadgeRow({ trust, compact, className }: { trust?: TrustBadges | null; compact?: boolean; className?: string }) {
  if (!trust) return null
  const shown = compact ? trust.badges.slice(0, 2) : trust.badges
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-1', className)}>
      {shown.map((b) => {
        const Icon = ICON[b] ?? ShieldCheck
        return <span key={b} title={b} className={cx('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold', b === 'Verified' ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-light text-brand')}><Icon className="size-3" />{compact && b !== 'Verified' ? '' : b}</span>
      })}
      {trust.rating != null && <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-700"><Star className="size-3 fill-amber-400 text-amber-400" />{trust.rating.toFixed(1)}<span className="text-muted">({trust.ratingCount})</span></span>}
      {!compact && <span className="text-[11px] text-muted">Trust {trust.score}/100</span>}
    </span>
  )
}
