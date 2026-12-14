import { useNavigate, useSearchParams } from 'react-router-dom'
import { AdBanner } from '../../components/Ads'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import EventSearch, { type EventResults } from '../../components/EventSearch'
import { SEARCH_TABS, SearchTabs, tabFromParams, type SearchTab } from '../../components/SearchTabs'
import type { SearchSettings } from '../../lib/types'
import { Button, Empty, Spinner } from '../../components/ui'
/** Where the agent page should open after login, so a public search carries through (read by LoginModal). */
const AFTER_LOGIN_KEY = 'm4t.afterLogin'
import { publicMode, TeaserNote, usePublicView, useTeaser } from '../../components/PublicView'
import { PageHero } from '../../components/PageHero'
import { useT } from '../../lib/i18n'

export default function PublicSearch() {
  const { user, openLogin } = useAuth()
  const { t } = useT()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const options = useQuery({ queryKey: ['search-settings'], queryFn: () => api.get<SearchSettings>('/search/settings'), staleTime: 300_000 })
  const o = options.data
  // Only the categories admin opened to visitors (Off / Teaser / Full); a closed one falls back to the first open tab.
  const view = usePublicView()
  const open = (t: SearchTab) => publicMode(view.data, t) !== 'Off'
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
    <PageHero eyebrow={t('Search')} title={t('Events near you')} size="sm"
      text={t('Events from organisers everywhere. Pick your seats and buy your tickets online.')} />
    <div className="m4t-in relative mx-auto -mt-8 max-w-7xl px-4 pb-12" style={{ '--d': '350ms' } as React.CSSProperties}>
      <div className="rounded-3xl border border-line bg-white/80 p-3 shadow-float backdrop-blur sm:p-5">
      {options.isLoading || view.isLoading ? <Spinner /> : !o?.enabled || o.publicMode === 'Off' || noneOpen ? (
        <Empty title={t('Log in to search')} action={<Button onClick={() => (user ? nav('/app/search') : openLogin())}>{user ? t('Open search') : t('Agent login')}</Button>}>{t('Search is available to registered agents.')}</Empty>
      ) : <>
        <SearchTabs value={cat} onChange={(c) => setParams({ cat: c })} allowed={open} />
        <AdBanner placement="Public" className="mb-4" />
          <EventSearch cacheKey="public" search={() => post<EventResults>('/public/search/events')({})}
            onBook={(o, s) => o.sellerId ? nav(`/events/eg-${o.sellerId}/item/${o.inventoryId}?show=${s.showId}&date=${s.start.slice(0, 10)}`) : book(`/app/marketplace/${o.inventoryId}?book=1&show=${s.showId}&date=${s.start.slice(0, 10)}`)}
            bookLabel={t('Buy tickets')} initial={{ q: params.get('q') ?? '', city: params.get('city') ?? '', type: params.get('type') ?? '' }} />
        {<TeaserNote info={teaser.info} shown={view.data?.teaserResults} />}
      </>}
      </div>
    </div>
    </>
  )
}
