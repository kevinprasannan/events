import { useNavigate, useSearchParams } from 'react-router-dom'
import { AdBanner } from '../../components/Ads'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import FlightSearch, { queryFromParams, queryToParams, type FlightOptions, type FlightQuery, type FlightResult, type FlightRoute } from '../../components/FlightSearch'
import { Button, Empty, Spinner } from '../../components/ui'
import { publicMode, TeaserNote, usePublicView, useTeaser } from '../../components/PublicView'
import { PageHero } from '../../components/PageHero'
import { useT } from '../../lib/i18n'

/** Where the agent page should open after login, so a public search carries through. */
export const AFTER_LOGIN_KEY = 'm4t.afterLogin'

export function goToAgentFlights(q: FlightQuery, loggedIn: boolean, nav: (to: string) => void, openLogin: () => void) {
  const to = `/app/flights?${queryToParams(q)}`
  if (loggedIn) return nav(to)
  try { sessionStorage.setItem(AFTER_LOGIN_KEY, to) } catch { /* ignore */ }
  openLogin()
}

export default function PublicFlights({ embedded }: { embedded?: boolean } = {}) {
  const { user, openLogin } = useAuth()
  const { t } = useT()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const options = useQuery({ queryKey: ['flight-options'], queryFn: () => api.get<FlightOptions>('/flights/options'), staleTime: 300_000 })
  const o = options.data
  const view = usePublicView()
  const closed = publicMode(view.data, 'Airline') === 'Off'
  const teaser = useTeaser((req: Parameters<React.ComponentProps<typeof FlightSearch>['search']>[0]) => api.post<FlightResult>('/public/flights/search', req), null)
  return (
    <>
    {!embedded && <PageHero eyebrow={t('Flights')} title={t('Flight search')} size="sm"
      text={<>{t('Special fares, series fares and group blocks from travel agents across the network, compared on the same flight.')} {o?.publicMode === 'LoginToSee' ? t('Log in as an agent to see prices and book.') : t('Prices shown are open network fares. Log in as an agent to see your own price and book.')}</>} />}
    <div className={embedded ? '' : 'm4t-in relative mx-auto -mt-8 max-w-7xl px-4 pb-12'} style={embedded ? undefined : ({ '--d': '350ms' } as React.CSSProperties)}>
      {!embedded && <AdBanner placement="Public" className="mb-4" />}
      <div className={embedded ? '' : 'rounded-3xl border border-line bg-white/80 p-3 shadow-float backdrop-blur sm:p-5'}>
        {options.isLoading || view.isLoading ? <Spinner /> : !o?.enabled || o.publicMode === 'Off' || closed ? (
          <Empty title={t('Log in to search flights')} action={<Button onClick={() => (user ? nav('/app/flights') : openLogin())}>{user ? t('Open flight search') : t('Agent login')}</Button>}>{t('Flight search is available to registered agents.')}</Empty>
        ) : (
          <FlightSearch
            cacheKey="public"
            options={o}
            initial={queryFromParams(params)}
            onQueryChange={(q) => setParams(queryToParams(q), { replace: true })}
            search={teaser.search}
            routes={() => api.get<FlightRoute[]>('/public/flights/routes')}
            onBook={(_, q) => goToAgentFlights(q, !!user, nav, openLogin)}
            bookLabel={user ? t('Book') : t('Log in to book')}
          />
        )}
        {!closed && <TeaserNote info={teaser.info} shown={view.data?.teaserResults} />}
      </div>
    </div>
    </>
  )
}
