import { PageHeader } from '../../components/ui'
import { OffersManager } from '../../components/Offers'

/** Sell → Offers & vouchers: the seller's own voucher codes and automatic offers. */
export default function OffersPage() {
  return (
    <div>
      <PageHeader title="Offers & vouchers" subtitle="Attract buyers with voucher codes and automatic offers on your listings, by product, with dates and limits." />
      <OffersManager />
    </div>
  )
}
