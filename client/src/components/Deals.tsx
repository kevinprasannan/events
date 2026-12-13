import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BadgePercent, CalendarDays, ExternalLink, Search, Sparkles, TrendingDown, Trophy } from 'lucide-react'
import { api, qs } from '../lib/api'
import { CATEGORY_MAP, categoryIcon } from '../lib/categories'
import { date, money } from '../lib/format'
import type { DealInfo, InventoryCategory, MarketItem, PublicDeal, PublicDealsMode } from '../lib/types'
import { flag } from '../lib/fx'
import { cx } from './ui'

export function ago(iso?: string | null) {
  if (!iso) return ''
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso.endsWith('Z') ? iso : iso + 'Z').getTime()) / 60000))
  if (mins < 60) return `${mins || 1} min ago`
  const h = Math.round(mins / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)} days ago`
}

const sourceName = (d: { marketLabel?: string | null }) => d.marketLabel ?? 'market'

/** Small badges for marketplace cards: "Lowest fare" and "12% below Google Flights". */
export function DealBadges({ deal, className }: { deal?: DealInfo | null; className?: string }) {
  if (!deal) return null
  const cheaper = deal.savingsPercent != null && deal.savings != null && deal.savings > 0
  if (!deal.isLowest && !cheaper && !deal.isFeatured) return null
  return (
    <div className={cx('flex flex-wrap gap-1', className)}>
      {deal.isFeatured && <span className="inline-flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-on-brand"><Sparkles className="size-3" /> Featured</span>}
      {deal.isLowest && <span className="inline-flex items-center gap-1 rounded-full bg-accent-dark px-2 py-0.5 text-[11px] font-semibold text-white"><Trophy className="size-3" /> Lowest fare</span>}
      {cheaper && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"><TrendingDown className="size-3" /> {deal.savingsPercent! >= 1 ? `${deal.savingsPercent}%` : 'Cheaper than'} {deal.savingsPercent! >= 1 ? 'below ' : ''}{sourceName(deal)}</span>}
    </div>
  )
}

/** Detailed comparison on the product page. */
export function DealCompare({ item }: { item: MarketItem }) {
  const d = item.deal
  if (!d || (d.marketPrice == null && !d.isLowest)) return null
  const cheaper = d.savings != null && d.savings > 0
  return (
    <div className="mt-4 rounded-lg border border-line bg-paper/60 p-3 text-sm">
      {d.isLowest && <p className="flex items-center gap-1.5 font-semibold text-accent-ink"><Trophy className="size-4" /> Lowest of {d.offersOnRoute} offers on this route</p>}
      {!d.isLowest && d.offersOnRoute > 1 && d.lowestOnRoute != null && (
        <p className="text-xs text-muted">{d.offersOnRoute} offers on this route · lowest {money(d.lowestOnRoute, item.currency)}</p>
      )}
      {d.marketPrice != null && (
        <div className={cx(d.isLowest && 'mt-2 border-t border-line pt-2')}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted">{d.isManual ? `Seen on ${sourceName(d)}` : `${sourceName(d)} lowest`}{d.marketCarrier && !d.isManual ? ` (${d.marketCarrier})` : ''}</span>
            <span className="font-semibold tabular-nums">{money(d.marketPrice, item.currency)}</span>
          </div>
          {d.savings != null && (
            <p className={cx('mt-1 font-semibold', cheaper ? 'text-emerald-700' : 'text-muted')}>
              {cheaper ? `You save ${money(d.savings, item.currency)} (${d.savingsPercent}%) vs ${sourceName(d)}` : `${money(Math.abs(d.savings), item.currency)} above ${sourceName(d)}`}
            </p>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
            {d.priceLevel && !d.isManual && <span>Google says prices are <b>{d.priceLevel}</b></span>}
            {d.checkedAt && <span>Checked {ago(d.checkedAt)}</span>}
            {d.link && <a href={d.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-brand hover:underline">View <ExternalLink className="size-3" /></a>}
          </p>
        </div>
      )}
    </div>
  )
}

/** Portal strip: the best deal per route for the logged-in agent. */
export function DealsStrip({ category, title = 'Lowest fares for you', take = 4 }: { category?: InventoryCategory; title?: string; take?: number }) {
  const { data } = useQuery({ queryKey: ['deals', category, take], queryFn: () => api.get<MarketItem[]>(`/deals${qs({ category, take })}`) })
  if (!data?.length) return null
  return (
    <section className="mb-6">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold tracking-wide text-muted uppercase"><BadgePercent className="size-4 text-accent-ink" /> {title}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {data.map((i) => {
          const Icon = categoryIcon(i.category)
          return (
            <Link key={i.id} to={`/app/marketplace/${i.id}`} className="card group flex flex-col p-4 transition-shadow hover:shadow-lg">
              <span className="flex items-center gap-1 text-xs font-semibold text-accent-ink"><Icon className="size-3.5" /> {CATEGORY_MAP[i.category]?.label}</span>
              {/* Events (phase 5): the event's name, then venue · city and the date (not a "from → to" route). */}
              <p className="mt-1 line-clamp-2 text-sm font-semibold group-hover:text-brand">{i.category === 'Event' ? i.title : i.origin && i.destination ? `${i.origin} → ${i.destination}` : i.title}</p>
              {i.category === 'Event' && (i.destination || i.origin) && <p className="mt-0.5 line-clamp-1 text-xs text-muted">{[i.destination, i.origin].filter(Boolean).join(', ')}</p>}
              {i.startDate && <p className="mt-0.5 flex items-center gap-1 text-xs text-muted"><CalendarDays className="size-3" /> {date(i.startDate)}</p>}
              <div className="mt-auto pt-3">
                <p className="text-xl font-bold text-brand">{money(i.price, i.currency)}<span className="text-xs font-normal text-muted"> /{i.unit}</span></p>
                {i.deal?.marketPrice != null && i.deal.savings != null && i.deal.savings > 0 && (
                  <p className="text-xs text-muted"><s>{money(i.deal.marketPrice, i.currency)}</s> on {sourceName(i.deal)}</p>
                )}
                <DealBadges deal={i.deal} className="mt-1.5" />
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}

/** Public website: lowest fares section. What's shown follows the admin's public mode. */
export function PublicLowestFares({ market }: { market?: string }) {
  const { data } = useQuery({
    queryKey: ['public-deals', market],
    queryFn: () => api.get<{ mode: PublicDealsMode; deals: PublicDeal[] }>(`/deals/public${qs({ market, take: 8 })}`),
  })
  if (!data || data.mode === 'Off' || !data.deals.length) return null
  return (
    <section className="mx-auto max-w-7xl px-4 py-16">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-semibold text-accent-ink">Lowest fares</p>
          <h2 className="mt-1 text-3xl font-bold">Today's best deals from our suppliers</h2>
          <p className="mt-2 max-w-2xl text-muted">The lowest offer on each route across the network, compared with Google and other public prices. Agents log in to book.</p>
        </div>
        <Link to="/become-an-agent" className="inline-flex items-center gap-1 font-semibold text-brand hover:underline">Join to book <ArrowRight className="size-4" /></Link>
      </div>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {data.deals.map((d) => <PublicDealCard key={d.id} d={d} withPrices={data.mode === 'Prices'} />)}
      </div>
      <p className="mt-4 text-xs text-muted">Prices are per {data.mode === 'Prices' ? 'unit (seat, room, person), for agents booking open network stock' : 'unit'}. Market prices are checked regularly and may have changed.</p>
    </section>
  )
}

export function PublicDealCard({ d, withPrices }: { d: PublicDeal; withPrices: boolean }) {
  const Icon = categoryIcon(d.category)
  const cheaper = d.savingsPercent != null && d.savingsPercent > 0
  return (
    <div className="card flex flex-col overflow-hidden">
      <div className="flex items-center justify-between bg-gradient-to-br from-brand to-brand-dark px-4 py-3 text-on-brand">
        <span className="flex items-center gap-1.5 text-xs font-semibold"><Icon className="size-4" /> {CATEGORY_MAP[d.category]?.label}</span>
        <span className="text-xs opacity-80">{flag(d.sellerMarket)}</span>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <p className="line-clamp-2 font-semibold">{d.origin && d.destination ? `${d.origin} → ${d.destination}` : d.title}</p>
        <p className="mt-0.5 text-xs text-muted">{[d.brand, d.startDate && date(d.startDate)].filter(Boolean).join(' · ')}</p>
        <div className="mt-auto pt-4">
          {withPrices && d.price != null ? (
            <>
              <p className="text-xs text-muted">From</p>
              <p className="text-2xl font-bold text-brand">{money(d.price, d.currency)}<span className="text-xs font-normal text-muted"> /{d.unit}</span></p>
              {cheaper && d.marketPrice != null && <p className="text-xs text-muted"><s>{money(d.marketPrice, d.currency)}</s> on {d.marketLabel}</p>}
            </>
          ) : (
            <p className="flex items-center gap-1 text-sm font-semibold text-muted"><Search className="size-4" /> Log in to see the fare</p>
          )}
          <div className="mt-2 flex flex-wrap gap-1">
            {d.isFeatured && <span className="inline-flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-on-brand"><Sparkles className="size-3" /> Featured</span>}
            {d.offersOnRoute > 1 && <span className="inline-flex items-center gap-1 rounded-full bg-accent-dark px-2 py-0.5 text-[11px] font-semibold text-white"><Trophy className="size-3" /> Lowest of {d.offersOnRoute}</span>}
            {cheaper && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"><TrendingDown className="size-3" /> {d.savingsPercent}% below {d.marketLabel}</span>}
          </div>
        </div>
      </div>
    </div>
  )
}
