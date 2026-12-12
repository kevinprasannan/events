import { useState } from 'react'
import { AdBanner } from '../../components/Ads'
import { Link, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ArrowRight, CalendarDays, Clock, Compass, Handshake, LayoutGrid, List, Lock, MapPin, Search, SlidersHorizontal, Zap } from 'lucide-react'
import { HandshakeChip } from '../../components/Handshake'
import { api, qs } from '../../lib/api'
import { SlaLine, TrustBadgeRow } from '../../components/TrustBadges'
import { CATEGORIES, CATEGORY_MAP, categoryIcon } from '../../lib/categories'
import { date, money } from '../../lib/format'
import { planRank, type InventoryCategory, type MarketItem, type Paged, type Supplier } from '../../lib/types'
import { useAuth } from '../../auth/AuthContext'
import { Badge, Button, Empty, ErrorNote, Spinner, cx } from '../../components/ui'
import { Fx, flag, useMarkets } from '../../lib/fx'
import { DealBadges, DealsStrip } from '../../components/Deals'
import { PlaceInput } from '../../components/PlaceInput'
import { AiAskBox, type AiParsed } from '../../components/AiAsk'
import { DealFeed } from '../../components/Announcements'
import { InvHero } from '../../components/InventoryChrome'

export default function Marketplace() {
  const [params, setParams] = useSearchParams()
  const category = (params.get('category') as InventoryCategory | null) ?? undefined
  const sellerId = params.get('sellerId') ?? undefined
  const [q, setQ] = useState(params.get('q') ?? '')
  const [origin, setOrigin] = useState('')
  const [destination, setDestination] = useState('')
  const [travelDate, setTravelDate] = useState('')
  const [connectedOnly, setConnectedOnly] = useState(false)
  const [sellerMarket, setSellerMarket] = useState('')
  const [verifiedOnly, setVerifiedOnly] = useState(false)
  const [aiNote, setAiNote] = useState('')
  // Ask AI → search at once with the AI's filters; when nothing matches exactly, loosen them step by step (date, origin, destination,
  // then keywords) and say what was loosened. Keywords are a whole phrase on the server, so they're used only without a product or place.
  const aiSearch = async (p: AiParsed) => {
    const cat = p.category ?? undefined
    const date = p.travelDate?.slice(0, 10) || ''
    const kw = !cat && !p.destination && !p.origin ? (p.keywords ?? '') : ''
    const steps: { o: string; d: string; t: string; k: string; note: string }[] = [
      { o: p.origin ?? '', d: p.destination ?? '', t: date, k: kw, note: '' },
      { o: p.origin ?? '', d: p.destination ?? '', t: '', k: kw, note: 'any date' },
      { o: '', d: p.destination ?? '', t: '', k: kw, note: 'any date, from anywhere' },
      { o: '', d: '', t: '', k: '', note: cat ? `all ${CATEGORY_MAP[cat as InventoryCategory]?.label ?? cat} listings` : 'all listings' },
    ]
    let pick = steps[steps.length - 1]
    for (const st of steps) {
      try {
        const r = await api.get<Paged<MarketItem>>(`/marketplace${qs({ category: cat, q: st.k || undefined, origin: st.o || undefined, destination: st.d || undefined, date: st.t || undefined, page: 1, pageSize: 1 })}`)
        if (r.total > 0) { pick = st; break }
      } catch { /* try the next step */ }
    }
    const sp = new URLSearchParams(params)
    if (cat) sp.set('category', cat); else sp.delete('category')
    setParams(sp)
    setOrigin(pick.o); setDestination(pick.d); setTravelDate(pick.t); setQ(pick.k); setPage(1); setShowFilters(true)
    setAiNote(pick.note ? `No exact match for "${p.summary || p.title}". Showing ${pick.note}. You can also send it as a product request to suppliers.` : '')
  }
  const markets = useMarkets()
  const { user: me } = useAuth()
  // Supplier filter (owner, 24 Nov 2026: "need a filter supplier"): handshake suppliers first, marked.
  const suppliers = useQuery({ queryKey: ['suppliers', ''], queryFn: () => api.get<Supplier[]>('/marketplace/suppliers'), staleTime: 300_000 })
  const supplierList = [...(suppliers.data ?? [])].filter((x) => x.listings > 0)
    .sort((a, b) => Number(b.connection === 'Accepted') - Number(a.connection === 'Accepted') || a.seller.agencyName.localeCompare(b.seller.agencyName))
  const setSeller = (id: string) => { const p = new URLSearchParams(params); if (id) p.set('sellerId', id); else p.delete('sellerId'); setParams(p); setPage(1) }
  const [showFilters, setShowFilters] = useState(false)
  const [page, setPage] = useState(1)

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['marketplace', category, sellerId, q, origin, destination, travelDate, connectedOnly, sellerMarket, verifiedOnly, page],
    queryFn: () => api.get<Paged<MarketItem>>(`/marketplace${qs({ category, sellerId, q, origin, destination, date: travelDate, connectedOnly, sellerMarket, verifiedOnly: verifiedOnly || undefined, page, pageSize: 24 })}`),
    placeholderData: keepPreviousData,
  })

  const setCategory = (c?: InventoryCategory) => {
    const p = new URLSearchParams(params)
    if (c) p.set('category', c); else p.delete('category')
    setParams(p)
    setPage(1)
  }

  const pages = data ? Math.ceil(data.total / data.pageSize) : 1
  const [view, setView] = useMarketView()

  return (
    <>
      <InvHero eyebrow="Search & book" title="Explore the network" Icon={Compass}
        subtitle="Inventory shared by agents across the network, at your price level. Book online, on your handshake credit, or send a request to the seller.">
        <div className="relative mb-3 max-w-2xl">
          <Search className="absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" />
          <input type="search" enterKeyHint="search" className="w-full rounded-full border-0 bg-white py-3 pr-4 pl-11 text-[15px] text-ink shadow-float outline-none placeholder:text-muted focus:ring-4 focus:ring-accent/40" placeholder="Search product, city or supplier" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} data-explore-q />
        </div>
        <div role="tablist" className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible" data-explore-cats>
          {[{ key: undefined as InventoryCategory | undefined, label: 'All', icon: LayoutGrid }, ...CATEGORIES].map((c) => {
            const on = (category ?? undefined) === c.key
            return (
              <button key={c.label} type="button" role="tab" aria-selected={on} onClick={() => setCategory(c.key)}
                className={cx('inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors',
                  on ? 'bg-accent text-deep' : 'bg-white/[.07] text-white/80 ring-1 ring-white/10 hover:bg-white/15 hover:text-white')}>
                <c.icon className={cx('size-4', on ? 'text-deep' : 'text-accent')} /> {c.label}
              </button>
            )
          })}
        </div>
      </InvHero>
      <AdBanner placement="Agent" className="mb-4" />
      <DealFeed className="mb-4" />
      <AiAskBox className="mb-4" onSearch={aiSearch} />
      {aiNote && <p className="-mt-2 mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900" data-ai-note>{aiNote}</p>}
      {category === 'Airline' && (
        <Link to="/app/search?cat=Airline" className="mb-4 flex items-center justify-between rounded-xl border border-brand/20 bg-brand-light px-4 py-3 text-sm font-semibold text-brand hover:bg-brand-light/70">
          <span>Search by route and date, compare sellers on the same flight, and book return or multi-city trips.</span>
          <span className="whitespace-nowrap">Open flight search →</span>
        </Link>
      )}

      <div className="card mb-5 p-3">
        <div className="flex flex-wrap gap-2">
          <select className="input w-auto" value={sellerMarket} onChange={(e) => { setSellerMarket(e.target.value); setPage(1) }} aria-label="Seller market">
            <option value="">🌐 All markets</option>
            {markets.data?.map((m) => <option key={m.code} value={m.code}>{flag(m.code)} {m.name}</option>)}
          </select>
          <select className="input w-auto max-w-60" value={sellerId ?? ''} onChange={(e) => setSeller(e.target.value)} aria-label="Supplier" data-supplier-filter>
            <option value="">All suppliers</option>
            {me && planRank(me.plan) >= planRank('BasicPlus') && <option value={me.id}>★ My own stock</option>}
            {supplierList.map((x) => <option key={x.seller.id} value={x.seller.id}>{x.connection === 'Accepted' ? '🤝 ' : ''}{x.seller.agencyName} ({x.listings})</option>)}
          </select>
          <label className="flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-sm"><input type="checkbox" className="accent-brand" checked={verifiedOnly} onChange={(e) => { setVerifiedOnly(e.target.checked); setPage(1) }} /> Verified suppliers only</label>
          <Button variant="outline" onClick={() => setShowFilters((v) => !v)}><SlidersHorizontal className="size-4" /> Filters</Button>
        </div>
        {showFilters && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <PlaceInput mode="city" placeholder="From / city" value={origin} onChange={(v) => { setOrigin(v); setPage(1) }} />
            <PlaceInput mode="city" placeholder="To / destination" value={destination} onChange={(v) => { setDestination(v); setPage(1) }} />
            <input className="input" type="date" min={new Date().toISOString().slice(0, 10)} value={travelDate} onChange={(e) => { setTravelDate(e.target.value); setPage(1) }} aria-label="Travel date" />
            <label className="flex items-center gap-2 rounded-lg border border-line px-3 text-sm">
              <input type="checkbox" className="size-4 accent-brand" checked={connectedOnly} onChange={(e) => { setConnectedOnly(e.target.checked); setPage(1) }} />
              Handshake suppliers only
            </label>
          </div>
        )}
        {sellerId && (
          <p className="mt-2 text-xs text-muted">Showing one supplier's inventory. <button className="font-semibold text-brand" onClick={() => { const p = new URLSearchParams(params); p.delete('sellerId'); setParams(p) }}>Show all</button></p>
        )}
      </div>

      {!sellerId && !q && page === 1 && <DealsStrip category={category} title={category ? `Lowest ${CATEGORY_MAP[category]?.label.toLowerCase()} fares` : 'Lowest fares on the network'} />}
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : !data?.items.length ? (
        <Empty title="No inventory found">Try a different category or clear your filters.</Empty>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="text-sm text-muted">{data.total} listing{data.total === 1 ? '' : 's'}{isFetching && ' · updating…'}</p>
            <div role="group" aria-label="Show as" className="flex rounded-lg border border-line bg-white p-0.5" data-market-view={view}>
              {([['list', List, 'List'], ['grid', LayoutGrid, 'Grid']] as const).map(([v, Ic, label]) => (
                <button key={v} type="button" aria-pressed={view === v} aria-label={`Show as ${label.toLowerCase()}`} onClick={() => setView(v)} data-view-btn={v}
                  className={cx('flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium md:min-h-9', view === v ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink')}>
                  <Ic className="size-4" /><span className="max-sm:sr-only">{label}</span>
                </button>
              ))}
            </div>
          </div>
          {view === 'list' ? (
            <div className="card divide-y divide-line overflow-hidden" data-market-list>
              {data.items.map((i) => <MarketRow key={i.id} item={i} />)}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-market-grid>
              {data.items.map((i) => <MarketCard key={i.id} item={i} />)}
            </div>
          )}
          {pages > 1 && (
            <div className="mt-6 flex items-center justify-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span className="text-sm text-muted">Page {page} of {pages}</span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </>
  )
}

export function AccessBadge({ access }: { access: MarketItem['access'] }) {
  switch (access) {
    case 'connected': return <Badge tone="green"><span className="inline-flex items-center gap-1" data-handshake-badge><Handshake className="size-3" /> Handshake</span></Badge>
    case 'pending': return <Badge tone="amber">Request pending</Badge>
    case 'rejected': return <Badge tone="gray">Book on request</Badge>
    case 'blocked': return <Badge tone="red">Not available</Badge>
    case 'own': return <Badge tone="brand">Your listing</Badge>
    default: return <Badge tone="gray">Book on request</Badge>
  }
}

export function highlights(item: { category: InventoryCategory; attributes: Record<string, string> }) {
  const def = CATEGORY_MAP[item.category]
  return (def?.fields ?? []).filter((f) => f.highlight && item.attributes?.[f.key]).slice(0, 4).map((f) => ({ label: f.label, value: item.attributes[f.key] }))
}

/** Grid or list (27 Nov 2026, design review: the grid card spent ~145 px on a picture, 133 listings = 12,800 px on a phone). Remembered per
 * browser in m4t.market.view; without a choice, list on phones and grid on wider screens. */
function useMarketView(): ['list' | 'grid', (v: 'list' | 'grid') => void] {
  const [view, set] = useState<'list' | 'grid'>(() => {
    try { const v = localStorage.getItem('m4t.market.view'); if (v === 'list' || v === 'grid') return v } catch { /* storage off */ }
    return typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches ? 'list' : 'grid'
  })
  const choose = (v: 'list' | 'grid') => { set(v); try { localStorage.setItem('m4t.market.view', v) } catch { /* storage off */ } }
  return [view, choose]
}

/** True when the buyer books at once on the handshake credit (same rule as the grid card's "Instant on credit"). */
const instantOnCredit = (item: MarketItem) => item.access === 'connected' && item.bookingMode === 'Online' && !(item.price != null && item.creditAvailable != null && item.price > item.creditAvailable)

/** The compact list row: everything the grid card shows, without the big picture. */
function MarketRow({ item }: { item: MarketItem }) {
  const Icon = categoryIcon(item.category)
  const hl = highlights(item)
  const action = item.access === 'blocked' ? null : item.access === 'own' || instantOnCredit(item) ? 'Book' : 'Request'
  return (
    <Link to={`/app/marketplace/${item.id}`} className="group block p-3 hover:bg-paper/60 sm:p-4" data-market-row={item.id}>
      <div className="flex items-start gap-3">
        {item.images[0] ? (
          <img src={item.images[0]} alt="" className="size-14 shrink-0 rounded-lg object-cover sm:size-16" loading="lazy" />
        ) : (
          <span className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand to-brand-dark sm:size-16"><Icon className="size-6 text-on-brand/80" /></span>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-accent-ink"><span className="inline-flex items-center gap-1"><Icon className="size-3.5" /> {CATEGORY_MAP[item.category]?.label}</span><AccessBadge access={item.access} /></p>
          <h3 className="mt-1 line-clamp-2 text-sm leading-snug font-semibold group-hover:text-brand sm:text-base">{item.title}</h3>
        </div>
        <div className="shrink-0 text-right" data-row-price>
          {item.price != null ? (
            <>{item.deal?.marketPrice != null && item.deal.savings != null && item.deal.savings > 0 && <p className="text-xs text-muted line-through" title={`${item.deal.marketLabel}`}>{money(item.deal.marketPrice, item.currency)}</p>}<p className="text-base font-bold whitespace-nowrap text-brand tabular-nums">{money(item.price, item.currency)}</p><Fx amount={item.price} currency={item.currency} className="block text-xs text-muted" /><p className="text-xs text-muted">per {item.unit}</p></>
          ) : (
            <p className="flex items-center gap-1 text-xs font-semibold text-muted"><Lock className="size-3.5" /> Price on request</p>
          )}
        </div>
      </div>
      {/* Below the picture the lines use the full width, so they wrap less. */}
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
        {(item.origin || item.destination) && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" /> {[item.origin, item.destination].filter(Boolean).join(' → ')}</span>}
        {item.startDate && <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" /> {date(item.startDate)}{item.endDate && item.endDate !== item.startDate ? ` – ${date(item.endDate)}` : ''}</span>}
        {hl.length > 0 && <span className="text-ink/80">{hl.map((h) => h.value).join(' · ')}</span>}
      </div>
      {/* Deal, handshake and trust chips on one line (slides sideways when there are many). */}
      <div className="no-scrollbar mt-1.5 flex items-center gap-1 overflow-x-auto whitespace-nowrap [&>div]:flex-nowrap" data-row-chips>
        <DealBadges deal={item.deal} className="shrink-0" />
        {item.access === 'connected' && <HandshakeChip credit={item.creditAvailable} currency={item.currency} price={item.price} className="shrink-0" />}
        <TrustBadgeRow trust={item.trust} compact className="shrink-0 flex-nowrap" />
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted"><span>{flag(item.sellerMarket)} {item.seller.agencyName}</span>{!(item.access === 'connected' && item.bookingMode === 'Online') && <SlaLine trust={item.trust} />}</p>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-xs text-muted">
          {instantOnCredit(item) ? <><Zap className="size-3 text-emerald-600" /> Instant on credit</> : <><Clock className="size-3" /> Seller confirms</>}
          · {item.availableQuantity} {item.unit}s left
        </p>
        {action && <span className={cx('inline-flex min-h-9 shrink-0 items-center rounded-lg px-3 text-xs font-semibold', action === 'Book' ? 'bg-brand text-on-brand' : 'border border-brand/40 text-brand')} data-row-action>{action}</span>}
      </div>
    </Link>
  )
}

function MarketCard({ item }: { item: MarketItem }) {
  const Icon = categoryIcon(item.category)
  const hl = highlights(item)
  const instant = item.access === 'connected' && item.bookingMode === 'Online' && !(item.price != null && item.creditAvailable != null && item.price > item.creditAvailable)
  return (
    <Link to={`/app/marketplace/${item.id}`} className="tg-card group flex flex-col overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-line-soft transition hover:-translate-y-1 hover:shadow-lift" data-market-card>
      <div className="relative h-44 overflow-hidden bg-deep">
        {item.images[0]
          ? <img src={item.images[0]} alt="" className="size-full object-cover transition duration-500 group-hover:scale-105" loading="lazy" />
          : <div className="flex size-full items-center justify-center bg-gradient-to-br from-brand to-deep"><Icon className="size-12 text-accent/80" /></div>}
        <div className="absolute inset-0 bg-gradient-to-t from-deep/90 via-deep/25 to-transparent" />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-1 text-[11px] font-bold text-deep shadow"><Icon className="size-3.5" /> {CATEGORY_MAP[item.category]?.label}</span>
        <span className="absolute top-3 right-3 [&>span]:shadow"><AccessBadge access={item.access} /></span>
        <div className="absolute inset-x-3 bottom-3 text-white">
          <h3 className="line-clamp-2 text-[15px] leading-snug font-bold drop-shadow">{item.title}</h3>
          {(item.origin || item.destination) && <p className="mt-1 flex items-center gap-1 truncate text-xs text-white/80"><MapPin className="size-3.5 shrink-0 text-accent" /> {[item.origin, item.destination].filter(Boolean).join(' → ')}</p>}
        </div>
      </div>
      <div className="flex flex-1 flex-col px-4 pt-3 pb-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {item.startDate && <span className="flex items-center gap-1"><CalendarDays className="size-3.5" /> {date(item.startDate)}{item.endDate && item.endDate !== item.startDate ? ` – ${date(item.endDate)}` : ''}</span>}
          <span className={cx('flex items-center gap-1 font-semibold', instant ? 'text-emerald-700' : 'text-muted')}>{instant ? <><Zap className="size-3.5" /> Instant on credit</> : <><Clock className="size-3.5" /> Seller confirms</>}</span>
        </div>
        <DealBadges deal={item.deal} className="mt-2" />
        {hl.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {hl.map((h) => <span key={h.label} className="rounded-full bg-mist px-2 py-0.5 text-[11px] font-medium text-brand">{h.value}</span>)}
          </div>
        )}
        <div className="mt-3 text-xs text-muted">
          <p className="truncate font-medium text-ink/80">{flag(item.sellerMarket)} {item.seller.agencyName}</p>
          {item.access === 'connected' && <HandshakeChip credit={item.creditAvailable} currency={item.currency} price={item.price} className="mt-0.5" />}
          <TrustBadgeRow trust={item.trust} compact />
          {!(item.access === 'connected' && item.bookingMode === 'Online') && <SlaLine trust={item.trust} className="block" />}
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-3">
          <div>
            {item.price != null ? (
              <>{item.deal?.marketPrice != null && item.deal.savings != null && item.deal.savings > 0 && <p className="text-[11px] text-muted line-through" title={`${item.deal.marketLabel}`}>{money(item.deal.marketPrice, item.currency)}</p>}
                <p className="text-xl leading-tight font-extrabold text-deep">{money(item.price, item.currency)} <span className="text-xs font-medium text-muted">/ {item.unit}</span></p><Fx amount={item.price} currency={item.currency} /></>
            ) : (
              <p className="flex items-center gap-1 text-sm font-semibold text-muted"><Lock className="size-3.5" /> Price on request</p>
            )}
            <p className="text-[11px] text-muted">{item.availableQuantity} {item.unit}s left</p>
          </div>
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-deep text-accent transition group-hover:bg-accent group-hover:text-deep"><ArrowRight className="size-4" /></span>
        </div>
      </div>
    </Link>
  )
}
