import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BubbleMap, isDaylight, type Spot } from './BubbleMap'
import { ArrowLeft, ArrowRight, Clock, Crown, Globe2, House, MapPin, Plane, RefreshCw, Save, Sparkles, TrendingDown } from 'lucide-react'
import { CountUp, Reveal, SectionHead } from './Motion'
import { api } from '../lib/api'
import { CATEGORY_MAP, categoryIcon } from '../lib/categories'
import { money, plural } from '../lib/format'
import { COUNTRIES, placeOf } from '../lib/geo'
import { flag } from '../lib/fx'
import type { InventoryCategory, PublicDeal } from '../lib/types'
import { ago, PublicDealCard } from './Deals'
import { Badge, Button, Card, ErrorNote, Input, cx } from './ui'
import { useT } from '../lib/i18n'
import { useThemes } from './Themes'

interface Ticker { from: string; to: string; label: string; price: number; currency: string }
interface HomePackage { id: number; category: InventoryCategory; title: string; destination?: string | null; duration?: string | null; price: number; currency: string; unit: string; image?: string | null; sellerMarket: string; featured: boolean }
interface MapRow { place?: string | null; country?: string | null; market: string; category: InventoryCategory; count: number }
interface PublicHome { updatedAt?: string | null; dealsMode: 'Off' | 'Savings' | 'Prices'; ticker: Ticker[]; deals: PublicDeal[]; packages: HomePackage[]; map: MapRow[]; mapOn: boolean }

/** The home page snapshot (built by the server every few hours; the same for every visitor). */
export function useHome() {
  return useQuery({ queryKey: ['public-home'], queryFn: () => api.get<PublicHome>('/public/home'), staleTime: 300_000 })
}

/** Fare strip: the lowest open fares from suppliers who show them on the home page. Hidden when there are none (no made-up fares). */
export function HomeTicker() {
  const { data } = useHome()
  const { t, tc } = useT()
  if (!data?.ticker.length) return null
  const item = (f: Ticker, k: string) => (
    <Link key={k} to="/flights" className="group flex shrink-0 items-center gap-2 rounded-full border border-line bg-paper/60 px-3 py-1 transition hover:border-brand hover:bg-brand-light">
      <Plane className="size-3.5 text-brand transition group-hover:translate-x-0.5" />
      <b>{tc(f.from)} → {tc(f.to)}</b> <span className="text-muted">{tc(f.label)}</span>
      <span className="font-bold text-accent-ink">{money(f.price, f.currency)}</span>
    </Link>
  )
  // Two copies side by side scroll left forever (half the width per loop); slower when there are more fares.
  return (
    <div className="border-b border-line bg-white">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2 text-xs">
        <span className="flex shrink-0 items-center gap-2 font-semibold text-muted" title={t('Lowest open fares from our suppliers. Agents log in to book.')}>
          <span className="relative flex size-2"><span className="m4t-ping absolute inset-0 rounded-full bg-emerald-500" /><span className="relative size-2 rounded-full bg-emerald-500" /></span>
          {t('Lowest fares')}{data.updatedAt && <span className="hidden font-normal sm:inline"> · {ago(data.updatedAt)}</span>}
        </span>
        <div className="m4t-marquee-wrap m4t-mask-x min-w-0 flex-1 overflow-hidden">
          <div className="m4t-marquee flex w-max gap-3 whitespace-nowrap" style={{ '--speed': `${Math.max(25, data.ticker.length * 6)}s` } as CSSProperties}>
            {data.ticker.map((f, i) => item(f, 'a' + i))}
            <span aria-hidden className="contents">{data.ticker.map((f, i) => item(f, 'b' + i))}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

/** "Today's best deals from our suppliers": lowest fare first, from the snapshot. */
export function HomeDeals({ eyebrow, title, text }: { eyebrow?: string; title?: string; text?: string }) {
  const { data } = useHome()
  const { t } = useT()
  eyebrow ??= t('Lowest fares')
  title ??= t("Today's best deals from our suppliers")
  text ??= t('The lowest offer on each route across the network, lowest fare first. Agents log in to book.')
  if (!data || data.dealsMode === 'Off' || !data.deals.length) return null
  return (
    <section className="mx-auto max-w-7xl px-4 py-20">
      <SectionHead eyebrow={eyebrow} icon={<TrendingDown className="size-3.5" />} title={title} text={text}
        action={<Link to="/become-an-agent" className="group inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-white px-4 py-2 font-semibold text-brand transition hover:bg-brand hover:text-on-brand">{t('Join to book')} <ArrowRight className="size-4 transition group-hover:translate-x-1" /></Link>} />
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {data.deals.map((d, i) => (
          <Reveal key={d.id} delay={(i % 4) * 90} className="m4t-lift rounded-xl [&>.card]:h-full [&>.card]:transition-colors hover:[&>.card]:border-brand/40">
            <PublicDealCard d={d} withPrices={data.dealsMode === 'Prices'} />
          </Reveal>
        ))}
      </div>
      <p className="mt-4 flex items-center gap-1 text-xs text-muted"><Clock className="size-3" /> {t('Updated {ago} · prices per unit for agents booking open network stock, and may have changed since.', { ago: ago(data.updatedAt) })}</p>
    </section>
  )
}

/** Packages from premium suppliers. */
export function HomePackages({ eyebrow, title, text }: { eyebrow?: string; title?: string; text?: string }) {
  const { data } = useHome()
  const { t, tc } = useT()
  eyebrow ??= t('Premium suppliers')
  title ??= t('Holiday packages and experiences')
  text ??= t('Packages, tours and cruises from our premium suppliers. Agents log in to see the full itinerary and book.')
  if (!data?.packages.length) return null
  const prices = data.dealsMode === 'Prices'
  return (
    <section className="border-y border-line-soft bg-white">
      <div className="mx-auto max-w-7xl px-4 py-20">
        <SectionHead eyebrow={eyebrow} icon={<Crown className="size-3.5" />} title={title} text={text} />
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {data.packages.map((p, i) => {
            const Icon = categoryIcon(p.category)
            return (
              <Reveal key={p.id} delay={(i % 3) * 120} className="group m4t-lift card flex flex-col overflow-hidden rounded-2xl">
                <div className="relative h-48 overflow-hidden bg-gradient-to-br from-brand to-brand-dark">
                  {p.image && <img src={p.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-110" />}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                  <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-xs font-semibold text-brand"><Icon className="size-3.5" /> {tc(CATEGORY_MAP[p.category]?.label)}</span>
                  {p.featured && <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-accent-dark px-2 py-0.5 text-[11px] font-semibold text-white"><Sparkles className="size-3" /> {t('Featured')}</span>}
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <p className="line-clamp-2 font-semibold">{tc(p.title)}</p>
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-muted"><MapPin className="size-3" /> {[tc(p.destination), tc(p.duration)].filter(Boolean).join(' · ')} <span className="ml-auto">{flag(p.sellerMarket)}</span></p>
                  <div className="mt-auto flex items-end justify-between pt-4">
                    {prices && p.price > 0 ? <p><span className="text-xs text-muted">{t('From')} </span><span className="text-xl font-bold text-brand">{money(p.price, p.currency)}</span><span className="text-xs text-muted"> /{tc(p.unit)}</span></p>
                      : <p className="text-sm font-semibold text-muted">{t('Log in to see the price')}</p>}
                    <Link to={`/search?cat=${p.category}`} className="inline-flex items-center gap-1 rounded-full bg-brand-light px-3 py-1 text-sm font-semibold text-brand transition group-hover:bg-brand group-hover:text-on-brand">{t('View')} <ArrowRight className="size-3.5" /></Link>
                  </div>
                </div>
              </Reveal>
            )
          })}
        </div>
      </div>
    </section>
  )
}

/** "Travel by theme" (9 Dec 2026): the admin's themes with how many holidays, tours and activities are on sale for each;
 *  a tile opens the search for that theme (the product with the most of it). Only themes with something on sale. */
export function HomeThemes() {
  const { data } = useThemes()
  const { t, tc } = useT()
  if (!data?.enabled || !data.onHome) return null
  const rows = data.themes.filter((x) => x.count > 0).sort((a, b) => b.count - a.count).slice(0, 12)
  if (rows.length === 0) return null
  const soon = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  return (
    <section className="mx-auto max-w-7xl px-4 py-16" data-home-themes>
      <SectionHead eyebrow={t('Travel by theme')} icon={<Sparkles className="size-3.5" />} title={t('Find trips by what your travellers love')}
        text={t('Holidays, tours and activities from our suppliers, grouped by theme. Agents log in to see every option and book.')} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {rows.map((x, i) => {
          const cat = Object.entries(x.byCategory).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Holidays'
          return (
            <Reveal key={x.name} delay={(i % 4) * 80}>
              <Link to={`/search?cat=${cat}&theme=${encodeURIComponent(x.name)}&date=${soon}&qty=2`} data-home-theme={x.name}
                className="group m4t-lift flex h-full items-center gap-3 rounded-2xl border border-line-soft bg-white p-4 shadow-card transition hover:border-brand/40">
                <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-light text-2xl transition group-hover:scale-110" aria-hidden>{x.emoji ?? '🧭'}</span>
                <span className="min-w-0">
                  <span className="block font-bold leading-tight">{tc(x.name)}</span>
                  <span className="block text-xs text-muted">{x.count} {x.count === 1 ? t('tour or activity') : t('tours & activities')}</span>
                </span>
              </Link>
            </Reveal>
          )
        })}
      </div>
    </section>
  )
}

/** Our network on a world map: products per country, click a country for its cities. Counts only. */
export function HomeNetworkMap({ eyebrow, title, text }: { eyebrow?: string; title?: string; text?: string }) {
  const { data } = useHome()
  const { t, tc } = useT()
  eyebrow ??= t('Our network')
  text ??= t("Where our suppliers' inventory is: flights, hotels, packages and more on the open network. Click a country for its cities.")
  const [country, setCountry] = useState<string | null>(null)
  // Day / night (4 Dec 2026): the map shades the night half live; the list and tooltips say who is in daylight now. Hovering a row focuses it.
  const [focus, setFocus] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(t) }, [])
  const rows = useMemo(() => (data?.map ?? []).map((r) => ({ r, p: placeOf(r.place, r.market, r.country) })), [data])
  const spots = useMemo(() => {
    const m = new Map<string, { key: string; label: string; at: [number, number]; country: string; n: number; byCat: Partial<Record<InventoryCategory, number>> }>()
    for (const { r, p } of rows) {
      if (country && p.country !== country) continue
      const key = country ? p.key : p.country
      const c = COUNTRIES[p.country]
      const s = m.get(key) ?? { key, label: tc(country ? p.label : c?.name ?? p.country), at: country ? p.at : c?.at ?? p.at, country: p.country, n: 0, byCat: {} }
      s.n += r.count; s.byCat[r.category] = (s.byCat[r.category] ?? 0) + r.count
      m.set(key, s)
    }
    return [...m.values()].sort((a, b) => b.n - a.n)
  }, [rows, country, tc])
  const total = rows.reduce((t, x) => t + x.r.count, 0)
  const countries = new Set(rows.map((x) => x.p.country)).size

  const show = !!data?.mapOn && total > 0
  // Google Maps or OpenStreetMap (see BubbleMap).
  const bubbles = useMemo<Spot[]>(() => spots.map((s) => {
    const top = Object.entries(s.byCat).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).slice(0, 4).map(([k, v]) => `${tc(CATEGORY_MAP[k as InventoryCategory]?.label ?? k)}: ${v}`).join('<br>')
    const day = isDaylight(s.at[0], s.at[1], now)
    return { key: s.key, label: s.label, at: s.at, n: s.n, tip: `<b>${s.label.replace(/[<>&]/g, '')}</b><br>${s.n === 1 ? t('1 product') : t('{n} products', { n: s.n })}<br><span style="color:#7b756b">${top}</span><br>${day ? '☀️ ' + t('Daytime now') : '🌙 ' + t('Night-time now')}` }
  }), [spots, t, tc, now])
  const inDay = spots.filter((s) => isDaylight(s.at[0], s.at[1], now)).length

  if (!show) return null
  const cName = country ? tc(COUNTRIES[country]?.name ?? country) : null
  return (
    <section className="mx-auto max-w-7xl px-4 py-20">
      <SectionHead eyebrow={eyebrow} icon={<Globe2 className="size-3.5" />} text={text}
        title={title || <><span className="text-brand"><CountUp value={total} /></span> {t('products in')} <span className="text-accent-ink"><CountUp value={countries} duration={900} /></span> {t('countries')}</>} />
      <Reveal className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="relative h-[380px] overflow-hidden rounded-2xl border border-line bg-white shadow-panel sm:h-[460px]">
          <BubbleMap spots={bubbles} color="#f29f05" wheel={false} zoomIn={country ? 4 : 2} fitKey={country ?? 'world'} dayNight pulse focusKey={focus} onSpotClick={country ? undefined : (b) => setCountry(spots.find((x) => x.key === b.key)?.country ?? null)} />
          {country && <button type="button" onClick={() => setCountry(null)} className="absolute top-2 right-2 z-[500] inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm font-semibold"><ArrowLeft className="size-4" /> {t('World')}</button>}
          <div className="pointer-events-none absolute bottom-7 left-2 z-[500] flex items-center gap-2 rounded-full sm:bottom-2 border border-line bg-white/90 px-3 py-1 text-xs font-semibold shadow-card backdrop-blur" data-map-daynight>
            <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" /><span className="relative inline-flex size-2 rounded-full bg-emerald-500" /></span>
            {t('Live')} · ☀️ {inDay} {t('in daylight')} · 🌙 {spots.length - inDay} {t('at night')}
          </div>
        </div>
        <Card className="max-h-[460px] overflow-y-auto" title={country ? <span className="flex items-center gap-2"><button type="button" onClick={() => setCountry(null)} aria-label={t('Back to countries')} className="text-brand"><ArrowLeft className="size-4" /></button>{cName}</span> : t('Countries')}>
          <ul className="divide-y divide-line text-sm" onMouseLeave={() => setFocus(null)} onBlur={() => setFocus(null)}>
            {spots.slice(0, 40).map((s) => (
              <li key={s.key} onMouseEnter={() => setFocus(s.key)} onFocus={() => setFocus(s.key)}>
                <button type="button" disabled={!!country} onClick={() => setCountry(s.country)} className="flex w-full items-center justify-between gap-2 py-2 text-left disabled:cursor-default">
                  <span className={cx('font-semibold', !country && 'hover:underline')}>{s.label}</span><span className="flex items-center gap-2"><span aria-label={isDaylight(s.at[0], s.at[1], now) ? t('Daytime now') : t('Night-time now')} title={isDaylight(s.at[0], s.at[1], now) ? t('Daytime now') : t('Night-time now')}>{isDaylight(s.at[0], s.at[1], now) ? '☀️' : '🌙'}</span><b className="tabular-nums">{s.n}</b></span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </Reveal>
    </section>
  )
}

/** Seller: show my fares and packages on the Marketplace4Travel home page. */
export function ShowOnHomeToggle() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['show-on-home'], queryFn: () => api.get<{ showOnHome: boolean; premium: boolean; premiumPlans: string[] }>('/account/show-on-home') })
  const set = useMutation({ mutationFn: (v: boolean) => api.put('/account/show-on-home', { showOnHome: v, premium: false, premiumPlans: [] }), onSuccess: () => qc.invalidateQueries({ queryKey: ['show-on-home'] }) })
  if (!data) return null
  return (
    <label className="mb-4 flex items-start gap-3 rounded-xl border border-line bg-white px-4 py-3 text-sm">
      <input type="checkbox" className="mt-0.5 accent-brand" checked={data.showOnHome} disabled={set.isPending} onChange={(e) => set.mutate(e.target.checked)} />
      <span><b className="flex items-center gap-1.5"><House className="size-4" /> Show my fares on the network4Travel home page</b>
        <span className="text-muted">Your lowest open-network fares can appear in the home page fare strip and best deals (no agency name shown).{data.premium ? ' Your packages can appear under "Premium suppliers".' : ' Packages show for premium plans.'} Updated every few hours.</span></span>
    </label>
  )
}

interface HomeStatus { settings: { enabled: boolean; refreshHours: number; tickerCount: number; dealsCount: number; packagesEnabled: boolean; packagesCount: number; premiumPlans: string[]; mapEnabled: boolean }
  updatedAt?: string | null; nextAt?: string | null; ticker: number; deals: number; packages: number; mapListings: number; optedIn: number }
const PLANS: [string, string][] = [['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]

/** Admin → Website (CMS): the home page showcase (refresh hours, counts, premium plans for packages, map) and "Refresh now". */
export function HomeShowcaseAdminCard() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['admin', 'home-showcase'], queryFn: () => api.get<HomeStatus>('/admin/home-showcase') })
  const [s, setS] = useState<HomeStatus['settings'] | null>(null)
  useEffect(() => { if (data) setS(data.settings) }, [data])
  const save = useMutation({ mutationFn: () => api.put('/admin/home-showcase', s), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'home-showcase'] }) })
  const refresh = useMutation({ mutationFn: () => api.post<HomeStatus>('/admin/home-showcase/refresh'), onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin', 'home-showcase'] }); qc.invalidateQueries({ queryKey: ['public-home'] }) } })
  if (!data || !s) return null
  return (
    <Card className="mt-6" title={<span className="flex items-center gap-2"><House className="size-4 text-brand" /> Home page showcase</span>}
      action={<div className="flex gap-2"><Button size="sm" variant="outline" loading={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw className="size-4" /> Refresh now</Button><Button size="sm" loading={save.isPending} onClick={() => save.mutate()}><Save className="size-4" /> Save</Button></div>}>
      <p className="mb-3 text-sm text-muted">
        Real fares on the public home page instead of samples: the fare strip and "Today's best deals" (lowest fare first) from sellers who ticked "Show my fares on the home page",
        packages from premium plans, and the network map (counts only). Built by the server every few hours; what visitors see also follows "What the public sees" and the public deals mode.
      </p>
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <Badge tone="brand">Updated {data.updatedAt ? ago(data.updatedAt) : 'never'}</Badge>
        <Badge tone="gray">{data.ticker} fares · {data.deals} deals · {data.packages} packages · {data.mapListings} on the map</Badge>
        <Badge tone={data.optedIn ? 'green' : 'amber'}>{plural(data.optedIn, 'seller')} opted in</Badge>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2 lg:col-span-4"><input type="checkbox" className="accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Showcase on (off = no fare strip, deals, packages or map)</label>
        <Input label="Refresh every (hours)" type="number" min={1} max={168} value={s.refreshHours} onChange={(e) => setS({ ...s, refreshHours: Number(e.target.value) })} />
        <Input label="Fares in the strip" type="number" min={0} max={20} value={s.tickerCount} onChange={(e) => setS({ ...s, tickerCount: Number(e.target.value) })} />
        <Input label="Best deals" type="number" min={0} max={24} value={s.dealsCount} onChange={(e) => setS({ ...s, dealsCount: Number(e.target.value) })} hint="Also capped by 'Deals on the home page' above." />
        <Input label="Packages" type="number" min={0} max={24} value={s.packagesCount} onChange={(e) => setS({ ...s, packagesCount: Number(e.target.value) })} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.packagesEnabled} onChange={(e) => setS({ ...s, packagesEnabled: e.target.checked })} /> Packages section</label>
        <span className="text-muted">Packages from plans:</span>
        {PLANS.map(([v, l]) => (
          <label key={v} className="flex items-center gap-1.5"><input type="checkbox" className="accent-brand" checked={s.premiumPlans.includes(v)} onChange={(e) => setS({ ...s, premiumPlans: e.target.checked ? [...s.premiumPlans, v] : s.premiumPlans.filter((x) => x !== v) })} /> {l}</label>
        ))}
        <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={s.mapEnabled} onChange={(e) => setS({ ...s, mapEnabled: e.target.checked })} /> Network map</label>
      </div>
      <ErrorNote error={save.error || refresh.error} />
    </Card>
  )
}
