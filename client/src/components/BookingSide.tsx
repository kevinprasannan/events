import { ArrowDownLeft, ArrowDownToLine, ArrowUpFromLine, ArrowUpRight, Home } from 'lucide-react'
import type { Booking } from '../lib/types'
import { cx } from './ui'
import { PremiumBadge } from './PremiumBadge'

/**
 * Buying vs selling at a glance (owner, 23 Nov 2026: "buying view booking and selling view booking need some theme difference so I can easily
 * find"): blue = you are buying (your trips), green = you are selling (your sales), purple = in-house. Used on booking rows, cards,
 * page titles and the booking window; status colours stay as they are.
 */
export type Side = 'buy' | 'sell' | 'own' | 'pay' | 'receive'
export const sideOf = (b: Pick<Booking, 'isSeller' | 'source'>): Side => (b.source === 'InHouse' ? 'own' : b.isSeller ? 'sell' : 'buy')

// Colours come from CSS variables set by Settings → Appearance (index.css: .side-* and .s-*), so admins and each user can change them.
const make = (key: Side, label: string, icon: typeof Home) => {
  const c = `side-${key}`
  return { label, icon, cls: c, edge: `${c} s-edge`, chip: `${c} s-chip`, band: `${c} s-band`, dot: `${c} s-dot`, frame: `${c} s-frame`, line: `${c} s-line`, text: `${c} s-text` }
}
export const SIDE = {
  buy: make('buy', 'Purchase', ArrowDownLeft),
  sell: make('sell', 'Sale', ArrowUpRight),
  own: make('own', 'In-house', Home),
  pay: make('pay', 'Paying', ArrowUpFromLine),
  receive: make('receive', 'Receiving', ArrowDownToLine),
} as const

export function SideChip({ side, className, compact }: { side: Side; className?: string; compact?: boolean }) {
  const s = SIDE[side]
  // compact (phone rows, 27 Nov 2026): the same chip, icon only in a small circle; the word stays for screen readers and as the tooltip.
  if (compact) return <span className={cx('inline-flex size-5 shrink-0 items-center justify-center rounded-full', s.chip, className)} title={s.label} data-side-chip={side}><s.icon className="size-3" aria-hidden /><span className="sr-only">{s.label}</span></span>
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase', s.chip, className)} data-side-chip={side}><s.icon className="size-3" /> {s.label}</span>
}

const BUY_PAGES = ['/app/marketplace', '/app/search', '/app/flights', '/app/transfer-requests', '/app/product-requests', '/app/planner', '/app/suppliers', '/app/tickets', '/app/trips', '/app/upcoming', '/app/before-travel']
const SELL_PAGES = ['/app/inventory', '/app/sales', '/app/manual-booking', '/app/stock-risk', '/app/offers', '/app/gift-cards', '/app/events/checkin', '/app/announcements', '/app/duty-of-care']
// Money you pay (plans, platform-fee bills, the services wallet) and money you receive (your own payment gateway).
const PAY_PAGES = ['/app/platform-fees', '/app/price-service', '/app/plans']
const RECEIVE_PAGES = ['/app/receive-payments']
const under = (path: string, list: string[]) => list.some((p) => path === p || path.startsWith(p + '/'))
/** The side of a portal screen (owner's colleague: the buy and sell theme on every screen). Mixed screens (cancellations, visas, dashboard …) have none. */
export function pageSide(path: string): Side | null {
  return under(path, SELL_PAGES) ? 'sell' : under(path, BUY_PAGES) ? 'buy' : under(path, PAY_PAGES) ? 'pay' : under(path, RECEIVE_PAGES) ? 'receive' : null
}
/** Menu group headings in the side menu take the same colour. */
export const SECTION_SIDE: Record<string, Side> = { 'Search & book': 'buy', 'My bookings': 'buy', 'My inventory': 'sell' }
export const SIDE_TEXT: Record<Side, string> = { buy: 'side-buy s-text', sell: 'side-sell s-text', own: 'text-brand', pay: 'side-pay s-text', receive: 'side-receive s-text' }

/** The coloured band at the top of a booking window: "You're buying from …" / "You're selling to …". */
export function SideBand({ b }: { b: Booking }) {
  const side = sideOf(b)
  const s = SIDE[side]
  const other = side === 'sell' ? b.buyer : side === 'buy' ? b.seller : null
  const where = other ? [other.city, other.country].filter(Boolean).join(', ') : ''
  return (
    <div className={cx('flex items-center gap-3 rounded-xl px-3 py-2.5', s.cls, 's-band2')} data-side-band={side}>
      <span className="s-ic flex size-8 shrink-0 items-center justify-center rounded-full"><s.icon className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <p className="s-sub text-[11px] font-bold tracking-wide uppercase">{side === 'sell' ? 'Sale to' : side === 'buy' ? 'Purchase from' : 'In-house booking'}</p>
        <p className="s-main truncate text-sm font-semibold">{other ? <>{other.agencyName} <PremiumBadge id={other.id} /></> : 'Your own inventory, for your own customer'}{where && <span className="font-normal text-muted"> · {where}</span>}</p>
      </div>
      {other && <span className="s-sub hidden text-xs font-medium sm:inline">{side === 'sell' ? 'Buyer' : 'Supplier'}</span>}
    </div>
  )
}
