import { useRef, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api'
import ProductSearch, { FIRST_TAB, SEARCH_TABS, SearchTabs, productQueryFromParams, productQueryToParams, tabFromParams, type ProductResults, type SearchOptions, type SearchTab } from '../../components/ProductSearch'
import { InvHero } from '../../components/InventoryChrome'
import { Search as SearchIcon } from 'lucide-react'
import { BookForBanner } from '../../components/CrmInsight'
import TransferSearch, { transferParam, type TransferOptions, type TransferResults } from '../../components/TransferSearch'
import Flights from './Flights'
import BusSearch, { type BusResults } from '../../components/BusSearch'
import VisaSearch from '../../components/VisaSearch'
import CruiseSearch, { type CruiseResults } from '../../components/CruiseSearch'
import EventSearch, { type EventResults } from '../../components/EventSearch'
import type { SportsLiveResults } from '../../components/Sports365'
import AirportSearch from '../../components/AirportServices'
import { LookSwitch, useSearchLook } from '../../components/TripTemplate'
import { cx } from '../../components/ui'

const LAST_TAB = 'm4t.searchTab'
/** The product searched last on this browser (owner, 24 Nov 2026: Search should not always open on Flights). */
function lastTab(): SearchTab {
  try { const v = localStorage.getItem(LAST_TAB); return SEARCH_TABS.find((t) => t.key === v)?.key ?? FIRST_TAB } catch { return FIRST_TAB }
}

/**
 * After a search, bring the results into view (owner, 27 Nov 2026: "when I search it's go to result section"): the page scrolls so the results
 * start just under the top bar. Forms inside a booking window are left alone, and nothing moves when the results are already in view.
 */
function scrollToResults(e: FormEvent) {
  const form = e.target
  if (!(form instanceof HTMLFormElement) || form.closest('[role="dialog"]')) return
  window.setTimeout(() => {
    const bar = document.querySelector('header')
    const barH = bar && /sticky|fixed/.test(getComputedStyle(bar).position) ? bar.getBoundingClientRect().height : 0
    const top = form.getBoundingClientRect().bottom + window.scrollY - barH - 12
    if (top <= window.scrollY + 40) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top, behavior: calm ? 'auto' : 'smooth' })
  }, 120)
}

/** One Search page with a tab per product. Flights use the flight engine; the rest the product search. */
export default function Search() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const cat = params.get('cat') ? tabFromParams(params) : params.get('legs') && SEARCH_TABS.some((t) => t.key === 'Airline') ? 'Airline' : lastTab()
  const { look, choose } = useSearchLook()
  const area = useRef<HTMLDivElement>(null)
  const pick = (c: SearchTab) => { try { localStorage.setItem(LAST_TAB, c) } catch { /* private mode */ } setParams({ cat: c }) }
  return (
    <>
      <InvHero eyebrow="Search & book" title="Where to next?" Icon={SearchIcon}
        subtitle="Every event from organisers across the network, at your own price. Only what's on sale is offered."
        right={<LookSwitch value={look} onChange={choose} />}>
        <SearchTabs value={cat} onChange={pick} deck />
      </InvHero>
      <BookForBanner />
      <div ref={area} onSubmitCapture={scrollToResults} className={cx(look === '2' && 'sr-showcase')} data-search-look={look === '2' ? 'showcase' : 'classic'}>
      {cat === 'Airline' ? <Flights embedded /> : cat === 'Transfer' ? (
        <TransferSearch cacheKey="agent"
          loadOptions={() => api.get<TransferOptions>('/search/transfers/options')}
          search={(q) => api.post<TransferResults>('/search/transfers', q)}
          onBook={(o, q) => nav(`/app/marketplace/${o.inventoryId}?book=1&qty=${o.vehicles}&transfer=${transferParam(q, o)}`)} request="agent" />
      ) : cat === 'Visa' ? (
        <VisaSearch cacheKey="agent" loadOptions={() => api.get<SearchOptions>('/search/options?category=Visa')} search={(q) => api.post<ProductResults>('/search', q)}
          onBook={(o, _r, q) => nav(`/app/marketplace/${o.inventoryId}?book=1&qty=${q.quantity}`)}
          onView={(o, _r, q) => nav(`/app/marketplace/${o.inventoryId}?qty=${q.quantity}`)} />
      ) : cat === 'Event' ? (
        <EventSearch cacheKey="agent" search={() => api.post<EventResults>('/search/events', {})} live={(q) => api.post<SportsLiveResults>('/sports365/search', q)}
          onBook={(o, s) => nav(`/app/marketplace/${o.inventoryId}?book=1&show=${s.showId}&date=${s.start.slice(0, 10)}`)}
          onView={(o, s) => nav(`/app/marketplace/${o.inventoryId}?show=${s.showId}&date=${s.start.slice(0, 10)}`)} />
      ) : cat === 'Cruise' ? (
        <CruiseSearch cacheKey="agent" search={(q) => api.post<CruiseResults>('/search/cruises', q)}
          onBook={(o, d, g) => nav(`/app/marketplace/${o.inventoryId}?book=1&date=${d.date.slice(0, 10)}&sailing=${d.sailingId}&guests=${g}`)}
          onView={(o, d, g) => nav(`/app/marketplace/${o.inventoryId}?date=${d.date.slice(0, 10)}&sailing=${d.sailingId}&guests=${g}`)} />
      ) : cat === 'AirportService' ? (
        <AirportSearch onBookListing={(id, q) => nav(`/app/marketplace/${id}?book=1&date=${q.date}&qty=${q.adults + q.children}`)} />
      ) : cat === 'Bus' ? (
        <BusSearch cacheKey="agent" loadOptions={() => api.get<SearchOptions>('/search/options?category=Bus')} search={(q) => api.post<BusResults>('/search/buses', q)}
          onBook={(o, q) => nav(`/app/marketplace/${o.inventoryId}?book=1&date=${q.date}&qty=${q.seats}`)} />
      ) : (
        <>
        {cat === 'Mice' && (
          <p className="mb-4 rounded-xl border border-line bg-white px-4 py-3 text-sm" data-mice-search>
            Ready MICE packages are below. For your own group (delegates, dates, hall, rooms, budget), send a <Link to="/app/product-requests?mice=1" className="font-semibold text-brand underline">MICE enquiry</Link>: MICE suppliers send you quotes.
          </p>
        )}
        <ProductSearch key={cat} category={cat} cacheKey="agent"
          loadOptions={(c) => api.get<SearchOptions>(`/search/options?category=${c}`)}
          search={(q) => api.post<ProductResults>('/search', q)}
          initial={productQueryFromParams(cat, params)}
          onQueryChange={(q) => setParams(productQueryToParams(q), { replace: true })}
          onBook={(o, _r, q) => nav(`/app/marketplace/${o.inventoryId}?book=1&date=${q.date}&qty=${q.quantity}${q.nights ? `&nights=${q.nights}` : ''}`)}
          onView={(o, _r, q) => nav(`/app/marketplace/${o.inventoryId}?date=${q.date}&qty=${q.quantity}${q.nights ? `&nights=${q.nights}` : ''}`)}
          showcase={look === '2'}
        />
        </>
      )}
      </div>
    </>
  )
}
