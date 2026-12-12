import { Link, useSearchParams } from 'react-router-dom'
import { PublicViewAdminCard } from '../../components/PublicView'
import { HomeShowcaseAdminCard } from '../../components/HomeShowcase'
import { Notice, PageHeader, Tabs } from '../../components/ui'
import { CmsPages } from './AdminCms'
import { brandName } from '../../lib/brand'

type Tab = 'pages' | 'site' | 'visibility'

/**
 * Admin → System → Website (CMS) (owner, 21 Nov 2026: "all are goes CMS on setting page"; "content edit need add so they can change without me"):
 * the page builder for every public page, header / footer / contact details, and what visitors may see.
 */
export default function AdminWebsite() {
  const [sp, setSp] = useSearchParams()
  const page = sp.get('page')
  const tab: Tab = page ? (page === '_site' ? 'site' : 'pages') : ((sp.get('tab') as Tab) || 'pages')
  const go = (t: Tab) => setSp(t === 'site' ? { tab: t, page: '_site' } : { tab: t })
  return (
    <>
      <PageHeader title="Website (CMS)" subtitle={`Everything visitors see on the public ${brandName()} website: the pages and their content, the header and footer, and which products are open.`} />
      <Tabs value={tab} onChange={go} tabs={[{ value: 'pages', label: 'Pages' }, { value: 'site', label: 'Header, footer & contact' }, { value: 'visibility', label: 'What the public sees' }]} />
      {tab === 'visibility' ? (
        <>
          <Notice>
            Public deals mode (show fares / savings only / off) is set in <Link to="/admin/deals" className="font-semibold underline">Deals &amp; Comparison</Link>,
            and the look of the agent portal in <Link to="/admin/appearance" className="font-semibold underline">Appearance</Link>.
          </Notice>
          <PublicViewAdminCard />
          <HomeShowcaseAdminCard />
        </>
      ) : <CmsPages />}
    </>
  )
}
