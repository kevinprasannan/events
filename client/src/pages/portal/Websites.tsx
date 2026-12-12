// Network & channels → My websites (owner, 2 Dec 2026: "portal and mini sites? one screen ok or two screen, some confusion" → one screen):
// the agency's main website (My portal) and its mini-sites under one menu item, plus every website order in one list. The old addresses
// /app/my-portal and /app/mini-sites open the matching tab (App.tsx). Tabs in ?site=main|mini|orders; the main website keeps its own ?tab=.
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { PageHeader, Tabs } from '../../components/ui'
import MyPortal, { OrdersTab } from './MyPortal'
import MiniSites from './MiniSites'

type Site = 'main' | 'mini' | 'orders'

export default function Websites() {
  const [sp, setSp] = useSearchParams()
  const site = (sp.get('site') as Site) || 'main'
  const minis = useQuery({ queryKey: ['mini-sites'], queryFn: () => api.get<{ sites: unknown[] }>('/mini-sites'), staleTime: 60_000 })
  return (
    <>
      <PageHeader title="My websites" subtitle="Your main website shows all your products under your brand. Mini-sites are small extra sites for one event or one product line (bus routes, cars, tours…)." />
      <div data-websites>
        <Tabs value={site} onChange={(v) => setSp({ site: v })} tabs={[
          { value: 'main', label: 'Main website' },
          { value: 'mini', label: `Mini-sites${minis.data ? ` (${minis.data.sites.length})` : ''}` },
          { value: 'orders', label: 'Orders from all sites' },
        ]} />
        <div className="mt-5">
          {site === 'main' && <MyPortal embedded />}
          {site === 'mini' && <MiniSites embedded />}
          {site === 'orders' && <OrdersTab all />}
        </div>
      </div>
    </>
  )
}
