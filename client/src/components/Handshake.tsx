// Handshake indicator (owner, 24 Nov 2026: "hints of indicator of handshake agents all"): wherever a listing or offer shows, a supplier the
// agency has a handshake with is marked, with the credit left; when the price is more than that credit the booking goes as a request.
import { Building2, Clock, Handshake, ShoppingBag, Star, UserCheck, Zap } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { api, getToken } from '../lib/api'
import { date, money } from '../lib/format'
import { cx } from './ui'
import { PremiumBadge } from './PremiumBadge'
import { brandName } from '../lib/brand'

export function HandshakeChip({ credit, currency, price, className, compact, myAgent }: { credit?: number | null; currency: string; price?: number | null; className?: string; compact?: boolean; myAgent?: boolean }) {
  if (credit == null) return null
  const over = price != null && price > credit
  if (myAgent) return (
    <span data-handshake={over ? 'over' : 'ok'} data-tag-myagent title={over ? 'My agent: this supplier knows you as its own agent. This is more than your credit left, so it goes as a request' : 'My agent: this supplier knows you as its own agent (My agent price), books on your credit'}
      className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', over ? 'bg-amber-50 text-amber-800' : 'bg-violet-50 text-violet-800', className)}>
      <UserCheck className="size-3" /> My agent{compact ? '' : <> · {over ? 'over your credit, request' : `credit ${money(credit, currency)}`}</>}
    </span>
  )
  return (
    <span data-handshake={over ? 'over' : 'ok'} title={over ? 'Handshake supplier: this is more than your credit left, so it goes as a request' : 'Handshake supplier: books on your credit'}
      className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', over ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800', className)}>
      <Handshake className="size-3" /> Handshake{compact ? '' : <> · {over ? 'over your credit, request' : `credit ${money(credit, currency)}`}</>}
    </span>
  )
}

/**
 * Supplier tag (owner, 27 Nov 2026: "agency name, handshake or instant like symbol need to show on view page and avail page wherever it's
 * available"): the selling agency's name with its symbols: 🤝 Handshake (credit left), ⚡ Instant or 🕒 Seller confirms, ★ Your stock.
 */
/** "You bought from them" (owner, 27 Nov 2026): a level per supplier, never the count. One small call per agency, reused by every result card. */
interface PurchaseLevel { level: string; lastAt: string; score: number }
export function usePurchaseLevels() {
  const on = typeof window !== 'undefined' && window.location.pathname.startsWith('/app') && !!getToken()
  return useQuery({ queryKey: ['purchase-levels'], queryFn: () => api.get<Record<string, PurchaseLevel>>('/purchase-history/levels'), enabled: on, staleTime: 120_000 })
}
export function BoughtChip({ sellerId, onDark }: { sellerId?: number | null; onDark?: boolean }) {
  const { data } = usePurchaseLevels()
  const l = sellerId != null ? data?.[String(sellerId)] : undefined
  if (!l) return null
  // Owner, 27 Nov 2026: "change name regular supplier, put some rating" → "10 out of": a buying score out of 10 (how much and how recently you buy
  // from them, from the server; not the booking count), blue so it isn't mistaken for the MP4 rating.
  const score = Math.min(10, Math.max(1, l.score || 1))
  return (
    <span data-tag-bought={l.level} data-bought-score={score} aria-label={`Your buying score with this supplier: ${score} out of 10`}
      title={`Your buying score with this supplier: ${score}/10. Higher = you book them more often and more recently (last booking ${date(l.lastAt)}, last 12 months). Only your own purchases; not the ${brandName()} rating.`}
      className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', onDark ? 'bg-white/20 text-white' : 'bg-sky-50 text-sky-800')}>
      <ShoppingBag className="size-3" /> Bought <b className="tabular-nums">{score}/10</b>
      <span className="inline-flex gap-px" aria-hidden>{Array.from({ length: 10 }, (_, i) => <span key={i} className={cx('h-2 w-1 rounded-[1px]', i < score ? (onDark ? 'bg-white' : 'bg-sky-500') : onDark ? 'bg-white/30' : 'bg-sky-200')} />)}</span>
    </span>
  )
}

export function SupplierTag({ name, credit, currency, price, instant, own, label, className, compact, onDark, tier, sellerId }: {
  name?: string | null; credit?: number | null; currency: string; price?: number | null; instant?: boolean; own?: boolean; label?: string | null
  /** The buyer's price type with this seller: Own, MyAgent, Handshake, Open. */
  tier?: string | null
  /** The selling agency: shows "Bought before / Regular supplier / Top supplier for you" when the agency bought from it. */
  sellerId?: number | null
  className?: string; compact?: boolean; onDark?: boolean
}) {
  const mine = own || tier === 'Own' || label === 'Your stock'
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-1.5', className)} data-supplier-tag>
      {name && <span className={cx('inline-flex items-center gap-1 text-xs font-semibold', onDark ? 'text-white' : 'text-ink')} title="Selling agency"><Building2 className="size-3.5 opacity-70" />{name}</span>}
      {!mine && <PremiumBadge id={sellerId} compact />}
      {mine ? <span className="inline-flex items-center gap-1 rounded-full bg-brand-light px-2 py-0.5 text-[11px] font-semibold text-brand" data-tag-own><Star className="size-3" /> Your stock</span>
        : <HandshakeChip credit={credit} currency={currency} price={price} compact={compact} myAgent={tier === 'MyAgent'} />}
      {!mine && <BoughtChip sellerId={sellerId} onDark={onDark} />}
      {!mine && instant != null && (instant
        ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-semibold text-white" title="Confirmed at once" data-tag-instant><Zap className="size-3" /> Instant</span>
        : <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold', onDark ? 'bg-white/20 text-white' : 'bg-paper text-muted')} title="The seller confirms the booking" data-tag-confirm><Clock className="size-3" /> {label && label !== 'Online' ? label : 'Seller confirms'}</span>)}
    </span>
  )
}
