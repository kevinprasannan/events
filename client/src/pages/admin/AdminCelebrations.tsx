// Admin → Settings → Celebrations (owner, 27 Nov 2026): what is celebrated, for whom, the big-booking amounts, how long an event stays new;
// a preview of what MP4 admins see now, with "Play" for each scene.
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { PartyPopper } from 'lucide-react'
import { api } from '../../lib/api'
import { Button, Card, ErrorNote, Input, PageHeader, Select, Spinner } from '../../components/ui'
import { CelebrationOverlay, type Celebration } from '../../components/Celebrations'
import { brandName } from '../../lib/brand'

interface Settings { enabled: boolean; forAdmins: boolean; forAgencies: boolean; recordDay: boolean; peak: boolean; bigBooking: boolean; milestones: boolean; newRegion: boolean; bigAmounts: Record<string, number>; days: number }

const DEMO: Record<string, Celebration[]> = {
  kingdom: [{ id: 'demo-k', kind: 'newSupplier', title: 'A new kingdom!', text: 'Sample Travels is the first supplier from Kochi, Kerala (a new state).', at: new Date().toISOString(), agency: 'Sample Travels', region: { level: 'state', name: 'Kerala', city: 'Kochi', state: 'Kerala', country: 'India' } }],
  gate: [{ id: 'demo-g', kind: 'newBuyer', title: 'A new traveller arrives!', text: `Sample Holidays is the first buyer from Muscat, Oman (a new country for ${brandName()}).`, at: new Date().toISOString(), agency: 'Sample Holidays', region: { level: 'country', name: 'Oman', city: 'Muscat', country: 'Oman' } }],
  sales: [{ id: 'demo-s', kind: 'record', title: 'Record day!', text: '₹4,20,000 confirmed today: the best day so far.', at: new Date().toISOString() },
    { id: 'demo-b', kind: 'big', title: 'Big booking!', text: '₹1,80,000 confirmed: Kerala group tour.', at: new Date().toISOString() }],
}

export default function AdminCelebrations() {
  const q = useQuery({ queryKey: ['admin', 'celebrations'], queryFn: () => api.get<{ settings: Settings; preview: Celebration[] }>('/admin/celebrations') })
  const [v, setV] = useState<Settings | null>(null)
  const [show, setShow] = useState<Celebration[] | null>(null)
  const s = v ?? q.data?.settings
  const save = useMutation({ mutationFn: () => api.put<Settings>('/admin/celebrations', s), onSuccess: () => void q.refetch() })
  const set = (p: Partial<Settings>) => setV({ ...s!, ...p })
  const Tick = ({ k, label, hint }: { k: keyof Settings; label: string; hint?: string }) => (
    <label className="flex gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!s?.[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<Settings>)} data-cele-setting={k} />
      <span><b>{label}</b>{hint && <span className="block text-xs text-muted">{hint}</span>}</span></label>
  )
  return (
    <div>
      <PageHeader title="Celebrations" subtitle="Sales highs and new suppliers / buyers from new regions, celebrated with one animation (the castle and crown for a new supplier's region)." />
      {!s ? <Spinner /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="What to celebrate">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-cele-form>
              <Tick k="enabled" label="Celebrations on" />
              <div className="grid gap-2 sm:grid-cols-2"><Tick k="forAdmins" label={`For ${brandName()} admins`} hint="The whole platform" /><Tick k="forAgencies" label="For agencies" hint="Their own sales and new buyers" /></div>
              <hr className="border-line" />
              <Tick k="recordDay" label="Record day" hint="Today's confirmed sales beat the best day so far (after 7 days of sales)." />
              <Tick k="peak" label="Sudden peak" hint="Today is far above the usual by this time (Sales pulse rule)." />
              <Tick k="bigBooking" label="Big booking" hint="One confirmed booking at or over the amount below." />
              <div className="grid grid-cols-3 gap-2 pl-6">{['INR', 'AED', 'USD'].map((c) => <Input key={c} label={c} type="number" min={1} value={s.bigAmounts[c] ?? ''} onChange={(e) => set({ bigAmounts: { ...s.bigAmounts, [c]: Number(e.target.value) } })} />)}</div>
              <Tick k="milestones" label="Milestones" hint="10th / 100th / 1,000th… confirmed booking; ₹1 lakh / 10 lakh / 1 crore… in a month." />
              <Tick k="newRegion" label="New region" hint="Admins: the first supplier / buyer from a country, state or city. Agencies: the first buyer from a new region books with them." />
              <Select label="An event stays new for" value={s.days} onChange={(e) => set({ days: Number(e.target.value) })}>{[1, 2, 3, 5, 7, 14].map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}</Select>
              <ErrorNote error={save.error} />
              <Button type="submit" loading={save.isPending}>Save</Button>
            </form>
          </Card>
          <div className="space-y-4">
            <Card title="Try the animations">
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setShow(DEMO.kingdom)} data-cele-demo="kingdom"><PartyPopper className="size-4" /> New supplier (kingdom)</Button>
                <Button variant="outline" onClick={() => setShow(DEMO.gate)} data-cele-demo="gate">New buyer (gate)</Button>
                <Button variant="outline" onClick={() => setShow(DEMO.sales)} data-cele-demo="sales">Sales high</Button>
                <Button variant="outline" onClick={() => setShow([...DEMO.kingdom, ...DEMO.sales])} data-cele-demo="both">Both at once</Button>
              </div>
            </Card>
            <Card title={`Celebrating now for ${brandName()} admins`}>
              {(q.data?.preview ?? []).length === 0 ? <p className="text-sm text-muted">Nothing in the last {s.days} day{s.days > 1 ? 's' : ''}.</p> : (
                <ul className="space-y-1.5 text-sm" data-cele-preview>{q.data!.preview.map((e) => <li key={e.id}><b>{e.title}</b> {e.text}</li>)}</ul>
              )}
              {(q.data?.preview ?? []).length > 0 && <Button size="sm" className="mt-3" onClick={() => setShow(q.data!.preview)}>Play</Button>}
            </Card>
          </div>
        </div>
      )}
      {show && <CelebrationOverlay events={show} onClose={() => setShow(null)} />}
    </div>
  )
}
