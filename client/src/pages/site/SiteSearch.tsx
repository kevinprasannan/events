import { type CSSProperties } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import EventSearch, { type EventResults } from '../../components/EventSearch'
import { useT } from '../../lib/i18n'
import { SearchTabs, tabFromParams } from '../../components/SearchTabs'

type Req = <T>(method: string, url: string, body?: unknown) => Promise<T>

/** Portal colours for the shared search screen. */
const theme = {
  '--color-brand': 'var(--pc)', '--color-brand-dark': 'color-mix(in srgb, var(--pc) 70%, black)', '--color-brand-light': 'color-mix(in srgb, var(--pc) 12%, white)',
  '--color-accent': 'var(--ac)', '--color-accent-light': 'color-mix(in srgb, var(--ac) 12%, white)',
} as CSSProperties

/** The website's Search page: every event on sale, at the website's price. */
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
        <EventSearch cacheKey={`site-${slug}-${token ?? ''}`} search={() => req<EventResults>('POST', '/search/events', {})}
          onBook={(o, s) => (pricesHidden ? nav(`${base}/login`) : nav(`${base}/item/${o.inventoryId}?show=${s.showId}&date=${s.start.slice(0, 10)}`))}
          bookLabel={pricesHidden ? t('Log in to book') : t('Choose seats')} hiddenPriceText={t('Log in for price')} />
    </div>
  )
}
