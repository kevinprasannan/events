import { useNavigate, useSearchParams } from 'react-router-dom'
import { AdBanner } from '../../components/Ads'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import TransferSearch, { transferParam, type TransferOptions, type TransferResults } from '../../components/TransferSearch'
import BusSearch, { type BusResults } from '../../components/BusSearch'
import CruiseSearch, { type CruiseResults } from '../../components/CruiseSearch'
import EventSearch, { type EventResults } from '../../components/EventSearch'
import VisaSearch from '../../components/VisaSearch'
import ProductSearch, { SEARCH_TABS, SearchTabs, productQueryFromParams, productQueryToParams, tabFromParams, type ProductResults, type SearchOptions } from '../../components/ProductSearch'
import type { FlightOptions } from '../../components/FlightSearch'
import { Button, Empty, Spinner } from '../../components/ui'
import PublicFlights, { AFTER_LOGIN_KEY } from './PublicFlights'
import { publicMode, TeaserNote, usePublicView, useTeaser } from '../../components/PublicView'
import type { SearchTab } from '../../components/ProductSearch'
import { PageHero } from '../../components/PageHero'
import { useT } from '../../lib/i18n'

export default function PublicSearch() {
  const { user, openLogin } = useAuth()
  const { t } = useT()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const options = useQuery({ queryKey: ['flight-options'], queryFn: () => api.get<FlightOptions>('/flights/options'), staleTime: 300_000 })
  const o = options.data
  // Only the categories admin opened to visitors (Off / Teaser / Full); a closed one falls back to the first open tab.
  const view = usePublicView()
  const open = (t: SearchTab) => publicMode(view.data, t === 'Transfer' ? 'Car' : t) !== 'Off'
  const asked = tabFromParams(params)
  const cat: SearchTab = open(asked) ? asked : (SEARCH_TABS.find((t) => open(t.key))?.key ?? asked)
  const noneOpen = !!view.data && !SEARCH_TABS.some((t) => open(t.key))
  const teaser = useTeaser((q: { url: string; body: unknown }) => api.post<{ teaser?: boolean; more?: number }>(q.url, q.body), cat)
  const post = <R,>(url: string) => (body: unknown) => teaser.search({ url, body }) as Promise<R>
  const book = (to: string) => {
    if (user) return nav(to)
    try { sessionStorage.setItem(AFTER_LOGIN_KEY, to) } catch { /* ignore */ }
    openLogin()
  }
  return (
    <>
    <PageHero eyebrow={t('Search')} title={t('Flights, hotels, holidays and more')} size="sm"
      text={<>{t('Travel products from agencies across the network.')} {o?.publicMode === 'LoginToSee' ? t('Log in as an agent to see prices and book.') : t('Prices shown are open network prices. Log in as an agent to see your own price and book.')}</>} />
    <div className="m4t-in relative mx-auto -mt-8 max-w-7xl px-4 pb-12" style={{ '--d': '350ms' } as React.CSSProperties}>
      <div className="rounded-3xl border border-line bg-white/80 p-3 shadow-float backdrop-blur sm:p-5">
      {options.isLoading || view.isLoading ? <Spinner /> : !o?.enabled || o.publicMode === 'Off' || noneOpen ? (
        <Empty title={t('Log in to search')} action={<Button onClick={() => (user ? nav('/app/search') : openLogin())}>{user ? t('Open search') : t('Agent login')}</Button>}>{t('Search is available to registered agents.')}</Empty>
      ) : <>
        <SearchTabs value={cat} onChange={(c) => setParams({ cat: c })} allowed={open} />
        <AdBanner placement="Public" className="mb-4" />
        {cat === 'Airline' ? <PublicFlights embedded /> : cat === 'Transfer' ? (
          <TransferSearch cacheKey="public"
            loadOptions={() => api.get<TransferOptions>('/public/search/transfers/options')}
            search={post<TransferResults>('/public/search/transfers')}
            onBook={(o, q) => book(`/app/marketplace/${o.inventoryId}?book=1&qty=${o.vehicles}&transfer=${transferParam(q, o)}`)}
            bookLabel={user ? t('Book') : t('Log in to book')} request={user ? 'agent' : 'login'} />
        ) : cat === 'Visa' ? (
          <VisaSearch cacheKey="public" loadOptions={() => api.get<SearchOptions>('/public/search/options?category=Visa')} search={post<ProductResults>('/public/search')}
            onBook={(o, _r, q) => book(`/app/marketplace/${o.inventoryId}?book=1&qty=${q.quantity}`)} bookLabel={user ? t('Apply') : t('Log in to apply')} />
        ) : cat === 'Event' ? (
          <EventSearch cacheKey="public" search={() => post<EventResults>('/public/search/events')({})}
            onBook={(o, s) => book(`/app/marketplace/${o.inventoryId}?book=1&show=${s.showId}&date=${s.start.slice(0, 10)}`)} bookLabel={user ? t('Choose seats') : t('Log in to book')} />
        ) : cat === 'Cruise' ? (
          <CruiseSearch cacheKey="public" search={post<CruiseResults>('/public/search/cruises')}
            onBook={(o, d, g) => book(`/app/marketplace/${o.inventoryId}?book=1&date=${d.date.slice(0, 10)}&sailing=${d.sailingId}&guests=${g}`)} bookLabel={user ? t('View & book') : t('Log in to book')} />
        ) : cat === 'Bus' ? (
          <BusSearch cacheKey="public" loadOptions={() => api.get<SearchOptions>('/public/search/options?category=Bus')} search={post<BusResults>('/public/search/buses')}
            onBook={(o, q) => book(`/app/marketplace/${o.inventoryId}?book=1&date=${q.date}&qty=${q.seats}`)} bookLabel={user ? t('Select seats') : t('Log in to book')} />
        ) : (
          <ProductSearch key={cat} category={cat} cacheKey="public"
            loadOptions={(c) => api.get<SearchOptions>(`/public/search/options?category=${c}`)}
            search={post<ProductResults>('/public/search')}
            initial={productQueryFromParams(cat, params)}
            onQueryChange={(q) => setParams(productQueryToParams(q), { replace: true })}
            onBook={(of, _r, q) => book(`/app/marketplace/${of.inventoryId}?book=1&date=${q.date}&qty=${q.quantity}${q.nights ? `&nights=${q.nights}` : ''}`)}
            onView={user ? (of, _r, q) => book(`/app/marketplace/${of.inventoryId}?date=${q.date}&qty=${q.quantity}${q.nights ? `&nights=${q.nights}` : ''}`) : undefined}
            bookLabel={user ? t('Book') : t('Log in to book')}
          />
        )}
        {cat !== 'Airline' && <TeaserNote info={teaser.info} shown={view.data?.teaserResults} />}
      </>}
      </div>
    </div>
    </>
  )
}
