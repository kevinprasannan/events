import { useState, type CSSProperties } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import FlightSearch, { SelectionSummary, paxSeats, queryFromParams, queryToParams, type FlightOptions, type FlightQuery, type FlightResult, type FlightRoute, type FlightSelection } from '../../components/FlightSearch'
import { Empty, Modal, Spinner } from '../../components/ui'
import TransferSearch, { transferParam, type TransferOptions, type TransferResults } from '../../components/TransferSearch'
import BusSearch, { type BusResults } from '../../components/BusSearch'
import CruiseSearch, { type CruiseResults } from '../../components/CruiseSearch'
import EventSearch, { type EventResults } from '../../components/EventSearch'
import VisaSearch from '../../components/VisaSearch'
import { useT } from '../../lib/i18n'
import ProductSearch, { SearchTabs, productQueryFromParams, productQueryToParams, tabFromParams, type ProductResults, type SearchOptions } from '../../components/ProductSearch'

type Req = <T>(method: string, url: string, body?: unknown) => Promise<T>

/** Portal colours for the shared search screen. */
const theme = {
  '--color-brand': 'var(--pc)', '--color-brand-dark': 'color-mix(in srgb, var(--pc) 70%, black)', '--color-brand-light': 'color-mix(in srgb, var(--pc) 12%, white)',
  '--color-accent': 'var(--ac)', '--color-accent-light': 'color-mix(in srgb, var(--ac) 12%, white)',
} as CSSProperties

const itemLink = (base: string, s: FlightSelection, q: FlightQuery, k = 0) => {
  const p = s.kind === 'roundtrip' ? s.pick : s.picks[k]
  return `${base}/item/${p.offer.inventoryId}?qty=${paxSeats(q)}&date=${p.flight.out.date.slice(0, 10)}`
}

export function SiteFlights({ slug, base, req, token, loggedIn, pricesHidden, embedded }: { slug: string; base: string; req: Req; token: string | null; loggedIn: boolean; pricesHidden: boolean; embedded?: boolean }) {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const options = useQuery({ queryKey: ['flight-options'], queryFn: async () => (await fetch('/api/flights/options')).json() as Promise<FlightOptions>, staleTime: 300_000 })
  const [multi, setMulti] = useState<{ s: FlightSelection; q: FlightQuery } | null>(null)
  const { t } = useT()
  if (options.isLoading) return <Spinner />
  if (!options.data?.enabled || !options.data.portalSearch) return <Empty title={t('Flight search is not available')}>{t('Browse all our products on the home page.')}</Empty>
  return (
    <div style={theme} className="space-y-4">
      <div className={embedded ? 'hidden' : ''}>
        <h1 className="text-2xl font-bold">{t('Search flights')}</h1>
        <p className="text-sm text-muted">{pricesHidden ? t('Log in with your agent account to see prices and book.') : loggedIn ? t('Your agent prices are shown.') : t('Fares are per seat and include taxes.')}</p>
      </div>
      <FlightSearch
        cacheKey={`site-${slug}-${token ?? ''}`}
        options={options.data}
        initial={queryFromParams(params)}
        onQueryChange={(q) => setParams(queryToParams(q), { replace: true })}
        search={(r) => req<FlightResult>('POST', '/flights/search', r)}
        routes={() => req<FlightRoute[]>('GET', '/flights/routes')}
        onBook={(s, q) => {
          if (pricesHidden) return nav(`${base}/login`)
          if (s.kind === 'legs' && s.picks.length > 1) return setMulti({ s, q })
          nav(itemLink(base, s, q))
        }}
        bookLabel={pricesHidden ? t('Log in to book') : t('Book')}
        hiddenPriceText={t('Log in for price')}
      />
      {multi && multi.s.kind === 'legs' && (
        <Modal open onClose={() => setMulti(null)} title={t('Book your flights')} size="md">
          <div style={theme} className="space-y-3">
            <SelectionSummary selection={multi.s} query={multi.q} />
            <p className="text-sm text-muted">{t('Each flight is booked separately. Open each one to enter the passengers and confirm.')}</p>
            <div className="flex flex-wrap gap-2">
              {multi.s.picks.map((p, k) => (
                <Link key={k} to={itemLink(base, multi.s, multi.q, k)} target="_blank" className="rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ background: 'var(--ac)' }}>
                  {t('Book')} {p.flight.out.from} → {p.flight.out.to}
                </Link>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

/** The portal's Search page: Flights plus every other product, at the portal's price. */
export function SiteSearch({ slug, base, req, token, loggedIn, pricesHidden }: { slug: string; base: string; req: Req; token: string | null; loggedIn: boolean; pricesHidden: boolean }) {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const cat = tabFromParams(params)
  const { t } = useT()
  return (
    <div style={theme} className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">{t('Search')}</h1>
        <p className="text-sm text-muted">{pricesHidden ? t('Log in with your agent account to see prices and book.') : loggedIn ? t('Your agent prices are shown.') : t('Prices include taxes.')}</p>
      </div>
      <SearchTabs value={cat} onChange={(c) => setParams({ cat: c })} />
      {cat === 'Airline' ? <SiteFlights slug={slug} base={base} req={req} token={token} loggedIn={loggedIn} pricesHidden={pricesHidden} embedded /> : cat === 'Transfer' ? (
        <TransferSearch cacheKey={`site-${slug}-${token ?? ''}`}
          loadOptions={() => req<TransferOptions>('GET', '/search/transfers/options')}
          search={(q) => req<TransferResults>('POST', '/search/transfers', q)}
          onBook={(o, q) => (pricesHidden ? nav(`${base}/login`) : nav(`${base}/item/${o.inventoryId}?qty=${o.vehicles}&transfer=${transferParam(q, o)}`))}
          bookLabel={pricesHidden ? t('Log in to book') : t('Book')} hiddenPriceText={t('Log in for price')} />
      ) : cat === 'Visa' ? (
        <VisaSearch cacheKey={`site-${slug}-${token ?? ''}`} loadOptions={() => req<SearchOptions>('GET', '/search/options?category=Visa')} search={(q) => req<ProductResults>('POST', '/search', q)}
          onBook={(o, _r, q) => (pricesHidden ? nav(`${base}/login`) : nav(`${base}/item/${o.inventoryId}?qty=${q.quantity}`))}
          bookLabel={pricesHidden ? t('Log in to apply') : t('Apply')} hiddenPriceText={t('Log in for price')} />
      ) : cat === 'Event' ? (
        <EventSearch cacheKey={`site-${slug}-${token ?? ''}`} search={() => req<EventResults>('POST', '/search/events', {})}
          onBook={(o, s) => (pricesHidden ? nav(`${base}/login`) : nav(`${base}/item/${o.inventoryId}?show=${s.showId}&date=${s.start.slice(0, 10)}`))}
          bookLabel={pricesHidden ? t('Log in to book') : t('Choose seats')} hiddenPriceText={t('Log in for price')} />
      ) : cat === 'Cruise' ? (
        <CruiseSearch cacheKey={`site-${slug}-${token ?? ''}`} search={(q) => req<CruiseResults>('POST', '/search/cruises', q)}
          onBook={(o, d, g) => (pricesHidden ? nav(`${base}/login`) : nav(`${base}/item/${o.inventoryId}?date=${d.date.slice(0, 10)}&sailing=${d.sailingId}&guests=${g}`))}
          bookLabel={pricesHidden ? t('Log in to book') : t('View & book')} hiddenPriceText={t('Log in for price')} />
      ) : cat === 'Bus' ? (
        <BusSearch cacheKey={`site-${slug}-${token ?? ''}`} loadOptions={() => req<SearchOptions>('GET', '/search/options?category=Bus')} search={(q) => req<BusResults>('POST', '/search/buses', q)}
          onBook={(o, q) => (pricesHidden ? nav(`${base}/login`) : nav(`${base}/item/${o.inventoryId}?qty=${q.seats}&date=${q.date}`))}
          bookLabel={pricesHidden ? t('Log in to book') : t('Select seats')} hiddenPriceText={t('Log in for price')} />
      ) : (
        <ProductSearch key={cat} category={cat} cacheKey={`site-${slug}-${token ?? ''}`}
          loadOptions={(c) => req<SearchOptions>('GET', `/search/options?category=${c}`)}
          search={(q) => req<ProductResults>('POST', '/search', q)}
          initial={productQueryFromParams(cat, params)}
          onQueryChange={(q) => setParams(productQueryToParams(q), { replace: true })}
          onBook={(o, _r, q) => (pricesHidden ? nav(`${base}/login`) : nav(`${base}/item/${o.inventoryId}?qty=${q.quantity}&date=${q.date}${q.nights ? `&nights=${q.nights}` : ''}`))}
          bookLabel={pricesHidden ? t('Log in to book') : t('Book')} hiddenPriceText={t('Log in for price')} />
      )}
    </div>
  )
}
