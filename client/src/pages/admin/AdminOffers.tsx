import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { api } from '../../lib/api'
import { Button, Card, ErrorNote, Input, PageHeader, Select } from '../../components/ui'
import { OffersManager } from '../../components/Offers'
import { brandName } from '../../lib/brand'

interface Settings { enabled: boolean; sellerOffers: boolean; minSellerPlan: string; maxSellerPercent: number }
const PLANS: [string, string][] = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]

/** Admin → Marketplace → Offers & vouchers: MP4's own offers, every seller's offers, and the rules. */
export default function AdminOffers() {
  const q = useQuery({ queryKey: ['admin', 'promo-settings'], queryFn: () => api.get<Settings>('/admin/promotions/settings') })
  const [s, setS] = useState<Settings | null>(null)
  useEffect(() => { if (q.data && !s) setS(q.data) }, [q.data, s])
  const save = useMutation({ mutationFn: () => api.put<Settings>('/admin/promotions/settings', s), onSuccess: (d) => setS(d) })
  return (
    <div>
      <PageHeader title="Offers & vouchers" subtitle={`Voucher codes and automatic offers by product, seller and listing. ${brandName()} offers are funded by ${brandName()}; sellers' offers by the seller.`} />
      {s && (
        <Card className="mb-4" title="Rules" action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate()}><Save className="size-4" /> Save</Button>}>
          <div className="grid items-end gap-3 sm:grid-cols-4">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Offers & vouchers on</label>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={s.sellerOffers} onChange={(e) => setS({ ...s, sellerOffers: e.target.checked })} /> Sellers may create offers</label>
            <Select label="Sellers from plan" value={s.minSellerPlan} onChange={(e) => setS({ ...s, minSellerPlan: e.target.value })}>{PLANS.map(([k, l]) => <option key={k} value={k}>{l} and higher</option>)}</Select>
            <Input label="Max % a seller may give" type="number" min={1} max={100} value={s.maxSellerPercent} onChange={(e) => setS({ ...s, maxSellerPercent: Number(e.target.value) })} />
          </div>
          <ErrorNote error={save.error} />
        </Card>
      )}
      <OffersManager admin />
    </div>
  )
}
