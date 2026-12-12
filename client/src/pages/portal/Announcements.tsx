// Sell → Deal announcements (owner, 29 Nov 2026): announce a better deal on one listing to My agents / handshake agents / every agency, paid from
// the Wallet & Services wallet (free announcements per plan each month); the list shows who saw and opened each one.
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { Card, Notice, PageHeader, Spinner } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'
import { AnnounceForm, AnnounceTable, type AnnounceMine } from '../../components/Announcements'
import { brandName } from '../../lib/brand'

export default function AnnouncementsPage() {
  const [params] = useSearchParams()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['announcements'], queryFn: () => api.get<AnnounceMine>('/announcements') })
  const stop = useMutation({ mutationFn: (id: number) => api.post(`/announcements/${id}/stop`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['announcements'] }) })
  const d = q.data
  return (
    <div data-announcements>
      <PageHeader title="Deal announcements" subtitle={`Got a better deal? Announce one of your listings to your own agents, your handshake agents or every agency on ${brandName()}. They get a bell notice and see it in their “Deals from your suppliers” feed.`} />
      {!d ? <Spinner /> : !d.enabled ? <Notice tone="amber">Deal announcements are switched off by {brandName()}.</Notice> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card title="New announcement">
            <AnnounceForm inventoryId={Number(params.get('listing')) || undefined} />
          </Card>
          <div className="space-y-4">
            <Card title="This month">
              <div className="grid grid-cols-3 gap-2 text-center text-sm">
                <div><p className="text-xl font-bold" data-announce-free>{d.freeLeft}</p><p className="text-xs text-muted">free left</p></div>
                <div><p className="text-xl font-bold">{d.sentToday} / {d.perDay || '∞'}</p><p className="text-xs text-muted">sent today</p></div>
                <div><p className="text-xl font-bold">{money(d.wallet, 'INR')}</p><p className="text-xs text-muted">wallet</p></div>
              </div>
              <p className="mt-2 text-xs text-muted">Prices: {d.levels.map((l) => `${l.label} ${l.price > 0 ? money(l.price, 'INR') : 'free'}`).join(' · ')}; email {money(d.pricePerEmail, 'INR')}, WhatsApp {money(d.pricePerWhatsApp, 'INR')} each. A free announcement covers the announcement price; emails and WhatsApp are charged.</p>
            </Card>
            <Card title="Sent">
              <AnnounceTable items={d.items} onStop={async (id) => { if (await confirmBox('Stop showing this deal in agents’ feeds? It is not refunded.', { okLabel: 'Stop it' })) stop.mutate(id) }} />
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
