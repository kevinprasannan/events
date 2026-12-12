// Sales pulse as its own page (owner, 26 Nov 2026: tab on Overview / Dashboard and its own page): /app/sales-pulse and /admin/sales-pulse.
import { useAuth } from '../../auth/AuthContext'
import { planRank } from '../../lib/types'
import { PageHeader } from '../../components/ui'
import { SalesPulse } from '../../components/SalesPulse'

export function SalesPulsePage({ admin }: { admin?: boolean }) {
  const { user } = useAuth()
  if (!user) return null
  return (
    <>
      <PageHeader title="Sales pulse" subtitle={admin ? 'Platform sales today and yesterday against the record, the averages and the usual by this hour; by seller and product; listing views.' : 'Your sales (or purchases) today and yesterday against your record, averages and the usual by this hour; by product and listing; views of your listings.'} />
      <SalesPulse scope={admin ? 'admin' : 'agency'} canSell={planRank(user.plan) >= 2} />
    </>
  )
}
