// Sell → Manual booking (owner, 25 Nov 2026: "some time inventory is not our platform, still want to do manual booking and give it to them";
// chose any agency, the seller chooses the payment, platform fee with an admin switch, confirmed at once). The seller types the product,
// travellers, price and PNR / ticket; it becomes a normal confirmed booking in the agency's My Trips and in the seller's Sales.
import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Handshake, Plus, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { CATEGORIES } from '../../lib/categories'
import { money, planName } from '../../lib/format'
import type { Booking, InventoryCategory } from '../../lib/types'
import { Badge, Button, ButtonLink, Card, ErrorNote, Input, Notice, PageHeader, Select, Textarea, cx } from '../../components/ui'
import { PhoneInput } from '../../components/PhoneInput'

type Agency = { id: number; agencyName: string; city: string; marketCode: string; handshake: boolean; creditAvailable: number | null; creditCurrency: string | null }
type Setup = { currencies: string[]; allowed: boolean; market: string }
type Pax = { name: string; age: string; gender: string; documentNumber: string }
type Pay = 'credit' | 'separately' | 'paid'
const today = () => new Date().toISOString().slice(0, 10)
const blank = (): Pax => ({ name: '', age: '', gender: '', documentNumber: '' })

export default function IssueBookingPage() {
  const setup = useQuery({ queryKey: ['issued', 'setup'], queryFn: () => api.get<Setup>('/issued-bookings/setup') })
  const [q, setQ] = useState('')
  const agencies = useQuery({ queryKey: ['issued', 'agencies', q], queryFn: () => api.get<Agency[]>(`/issued-bookings/agencies${q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : ''}`) })
  const [buyer, setBuyer] = useState<Agency | null>(null)
  const [f, setF] = useState({
    category: (CATEGORIES[0]?.key ?? 'Event') as InventoryCategory, title: '', origin: '', destination: '', travelDate: '', endDate: '', quantity: '1', total: '', cost: '', currency: '',
    details: '', customerName: '', customerPhone: '', customerEmail: '', pnr: '', ticketDetails: '', notes: '', paymentReference: '',
  })
  const [pay, setPay] = useState<Pay>('separately')
  const [pax, setPax] = useState<Pax[]>([blank()])
  const [done, setDone] = useState<Booking | null>(null)
  const cur = f.currency || setup.data?.currencies[0] || 'INR'
  const cat = CATEGORIES.find((c) => c.key === f.category)
  const total = Number(f.total) || 0
  const creditShort = pay === 'credit' && buyer?.handshake && buyer.creditAvailable != null && total > buyer.creditAvailable

  const m = useMutation({
    mutationFn: () => api.post<Booking>('/issued-bookings', {
      buyerId: buyer?.id ?? 0, category: f.category, title: f.title, origin: f.origin || null, destination: f.destination || null,
      travelDate: f.travelDate, endDate: f.endDate || null, quantity: Number(f.quantity) || 0, total, currency: cur, cost: f.cost ? Number(f.cost) : null,
      details: f.details || null, customerName: f.customerName || null, customerPhone: f.customerPhone || null, customerEmail: f.customerEmail || null,
      travellers: pax.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), age: p.age ? Number(p.age) : null, gender: p.gender || null, documentNumber: p.documentNumber || null })),
      payment: pay, paymentReference: f.paymentReference || null, pnr: f.pnr || null, ticketDetails: f.ticketDetails || null, notes: f.notes || null,
    }),
    onSuccess: (b) => { setDone(b); window.scrollTo({ top: 0 }) },
  })
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate() }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const list = useMemo(() => agencies.data ?? [], [agencies.data])

  if (done) return (
    <div>
      <PageHeader title="Manual booking" />
      <Card>
        <div className="space-y-3" data-issued-done>
          <Notice tone="green"><b>{done.reference}</b> is confirmed and in {done.buyer.agencyName}'s My Trips. They have been told (in the app, WhatsApp).</Notice>
          <p className="text-sm">{done.inventoryTitle} · {money(done.totalAmount, done.currency)}</p>
          <div className="flex flex-wrap gap-2">
            <ButtonLink to={`/app/sales?booking=${done.id}`}>Open it in Sales</ButtonLink>
            <Button variant="outline" onClick={() => { setDone(null); setF({ ...f, title: '', details: '', total: '', cost: '', pnr: '', ticketDetails: '', notes: '', paymentReference: '' }); setPax([blank()]) }}><Plus className="size-4" /> Another manual booking</Button>
          </div>
        </div>
      </Card>
    </div>
  )

  return (
    <div>
      <PageHeader title="Manual booking" subtitle="Booked something that isn't on the platform for an agency? Enter it here: it becomes a normal confirmed booking in their My Trips, with ticket, invoice, chat and changes." />
      {setup.data && !setup.data.allowed && <Notice tone="amber">Manual bookings need the {planName('BasicPlus')} plan or higher (selling). <Link className="underline" to="/app/plans">See plans</Link></Notice>}
      <form className="space-y-4" onSubmit={submit} data-issue-form>
        <Card title="1. The agency">
          {buyer ? (
            <div className="flex flex-wrap items-center gap-2" data-issue-buyer>
              <b>{buyer.agencyName}</b><span className="text-sm text-muted">{buyer.city} · {buyer.marketCode}</span>
              {buyer.handshake && <Badge tone="amber"><Handshake className="mr-1 inline size-3" />Handshake{buyer.creditAvailable != null ? ` · credit ${money(buyer.creditAvailable, buyer.creditCurrency ?? cur)}` : ''}</Badge>}
              <Button type="button" size="sm" variant="ghost" onClick={() => { setBuyer(null); if (pay === 'credit') setPay('separately') }}>Change</Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Input label="Find the agency" placeholder="Agency name, city or email (your handshake agents are listed)" value={q} onChange={(e) => setQ(e.target.value)} data-issue-search />
              <div className="max-h-64 divide-y divide-line-soft overflow-auto rounded-lg border border-line">
                {list.length === 0 && <p className="p-3 text-sm text-muted">{q.trim().length >= 2 ? 'No agency found.' : 'Type at least 2 letters to find any agency.'}</p>}
                {list.map((a) => (
                  <button key={a.id} type="button" className="flex w-full flex-wrap items-center gap-2 p-2.5 text-left text-sm hover:bg-paper" data-issue-agency={a.id}
                    onClick={() => { setBuyer(a); setPay(a.handshake ? 'credit' : 'separately') }}>
                    <b>{a.agencyName}</b><span className="text-muted">{a.city}</span>
                    {a.handshake && <Badge tone="amber">Handshake{a.creditAvailable != null ? ` · ${money(a.creditAvailable, a.creditCurrency ?? cur)}` : ''}</Badge>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card title="2. What you booked">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Product" value={f.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
            <Input label="What was booked" required placeholder={f.category === 'Airline' ? 'e.g. Emirates EK 543 MAA → DXB' : f.category === 'Hotel' ? 'e.g. Hilton Dubai, 2 deluxe rooms' : 'e.g. Kerala 4N/5D package'} value={f.title} onChange={set('title')} />
            <Input label={cat?.origin?.label ?? 'From'} value={f.origin} onChange={set('origin')} />
            <Input label={cat?.destination?.label ?? 'To / place'} value={f.destination} onChange={set('destination')} />
            <Input label={cat?.startLabel ?? 'Travel date'} type="date" required min={today()} value={f.travelDate} onChange={set('travelDate')} />
            <Input label={cat?.endLabel ?? 'End date (optional)'} type="date" min={f.travelDate || today()} value={f.endDate} onChange={set('endDate')} />
          </div>
          <Textarea className="mt-3" label="Details for the agency" rows={3} placeholder="Times, terminal, class, baggage, room type, meals, inclusions…" value={f.details} onChange={set('details')} />
        </Card>

        <Card title="3. Travellers">
          <div className="space-y-2">
            {pax.map((p, i) => (
              <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[2fr_1fr_1fr_1.5fr_auto]">
                <Input label={i === 0 ? 'Name' : undefined} required={i === 0} value={p.name} onChange={(e) => setPax(pax.map((x, k) => k === i ? { ...x, name: e.target.value } : x))} />
                <Input label={i === 0 ? 'Age' : undefined} type="number" min={0} max={120} value={p.age} onChange={(e) => setPax(pax.map((x, k) => k === i ? { ...x, age: e.target.value } : x))} />
                <Select label={i === 0 ? 'Gender' : undefined} value={p.gender} onChange={(e) => setPax(pax.map((x, k) => k === i ? { ...x, gender: e.target.value } : x))}><option value="">-</option><option>Male</option><option>Female</option><option>Other</option></Select>
                <Input label={i === 0 ? 'Passport / ID no.' : undefined} value={p.documentNumber} onChange={(e) => setPax(pax.map((x, k) => k === i ? { ...x, documentNumber: e.target.value } : x))} />
                <div className={cx('flex items-end', i === 0 && 'sm:pt-6')}>{pax.length > 1 && <Button type="button" size="sm" variant="ghost" aria-label="Remove traveller" onClick={() => setPax(pax.filter((_, k) => k !== i))}><Trash2 className="size-4" /></Button>}</div>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setPax([...pax, blank()])}><Plus className="size-4" /> Add traveller</Button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Input label="Lead customer" placeholder="Defaults to the first traveller" value={f.customerName} onChange={set('customerName')} />
            <PhoneInput label="Customer mobile" market={buyer?.marketCode} value={f.customerPhone} onChange={(v) => setF({ ...f, customerPhone: v })} />
            <Input label="Customer email" type="email" value={f.customerEmail} onChange={set('customerEmail')} />
          </div>
        </Card>

        <Card title="4. Price, ticket and payment">
          <div className="grid gap-3 sm:grid-cols-4">
            <Input label={f.category === 'Hotel' ? 'Rooms' : 'Quantity'} type="number" min={1} max={500} required value={f.quantity} onChange={set('quantity')} />
            <Input label="Total price for the agency" type="number" min={0} step="0.01" required value={f.total} onChange={set('total')} data-issue-total />
            <Select label="Currency" value={cur} onChange={set('currency')}>{(setup.data?.currencies ?? ['INR']).map((c) => <option key={c}>{c}</option>)}</Select>
            <Input label="Your buying cost (only you see it)" type="number" min={0} step="0.01" value={f.cost} onChange={set('cost')} hint={f.cost && total ? `Profit ${money(total - Number(f.cost), cur)}` : undefined} />
            <Input label="PNR / confirmation no." value={f.pnr} onChange={set('pnr')} />
            <Textarea className="sm:col-span-3" label="Ticket details (optional)" rows={2} placeholder="E-ticket numbers, voucher no., hotel confirmation…" value={f.ticketDetails} onChange={set('ticketDetails')} />
          </div>
          <p className="label mt-4">How does the agency pay?</p>
          <div className="mt-1 grid gap-2 sm:grid-cols-3" data-issue-pay>
            {([
              ['credit', 'On their credit', buyer?.handshake ? `Handshake credit left: ${buyer.creditAvailable != null ? money(buyer.creditAvailable, buyer.creditCurrency ?? cur) : '-'}` : 'Only for agencies with a handshake'],
              ['separately', 'Paid separately', 'They pay online, on your link or with proof (Payments follow-up)'],
              ['paid', 'Already paid', 'They paid you outside the platform: recorded as a manual payment'],
            ] as [Pay, string, string][]).map(([v, t, h]) => (
              <label key={v} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm', pay === v ? 'border-brand bg-brand-light' : 'border-line', v === 'credit' && !buyer?.handshake && 'cursor-not-allowed opacity-50')}>
                <input type="radio" name="issue-pay" className="mt-1 accent-brand" checked={pay === v} disabled={v === 'credit' && !buyer?.handshake} onChange={() => setPay(v)} />
                <span><b>{t}</b><span className="block text-xs text-muted">{h}</span></span>
              </label>
            ))}
          </div>
          {creditShort && <Notice tone="amber">That's more than their credit left. Raise the limit on Handshakes, or choose "Paid separately".</Notice>}
          {pay === 'paid' && <Input className="mt-3" label="Payment reference (UTR / receipt no.)" value={f.paymentReference} onChange={set('paymentReference')} hint="The agency may be asked to confirm the amount and reference." />}
          <Textarea className="mt-3" label="Note to the agency (optional)" rows={2} value={f.notes} onChange={set('notes')} />
        </Card>

        <ErrorNote error={m.error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={m.isPending} disabled={!buyer || setup.data?.allowed === false} data-issue-submit>Confirm and send to {buyer?.agencyName ?? 'the agency'}</Button>
          {total > 0 && <span className="text-sm text-muted">Total {money(total, cur)}</span>}
        </div>
      </form>
    </div>
  )
}
