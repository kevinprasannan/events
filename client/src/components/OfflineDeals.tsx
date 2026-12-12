import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Handshake, Plus, Shuffle, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import { CATEGORIES } from '../lib/categories'
import { date, money } from '../lib/format'
import type { Booking, InventoryCategory } from '../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Modal, Select, Textarea } from './ui'
import { CustomerInput } from './CustomerLookup'
import { confirmBox } from './Dialogs'
import { brandName } from '../lib/brand'

// ---------------- Types (match Infrastructure/OfflineDeals.cs) ----------------
export interface ManualBooking {
  id: number; ourReference: string; replacesBookingId?: number | null; replacesReference?: string | null; category: InventoryCategory; title: string; supplierName: string
  supplierContact?: string | null; reference?: string | null; travelDate?: string | null; amount: number; currency: string; paidVia?: string | null
  customerName?: string | null; travellers?: string | null; notes?: string | null; createdAt: string
}
const PAID_VIA = ['Bank transfer', 'UPI', 'Card', 'Cash', 'Credit with supplier', 'Other']
const CURRENCIES = ['INR', 'AED', 'USD', 'GBP', 'EUR', 'SGD', 'THB']

/**
 * A request between two agencies that is still pending: the buyer can say they booked elsewhere (the supplier didn't answer),
 * and either side can mark it completed offline (phone, direct account, bank transfer).
 */
export function OfflineActions({ b, onChange }: { b: Booking; onChange: (b: Booking) => void }) {
  const qc = useQueryClient()
  const [mode, setMode] = useState<'offline' | 'elsewhere' | null>(null)
  if (b.source !== 'Network') return null
  if (b.offlineCompletedAt) {
    return (
      <div className="rounded-lg border border-line bg-paper p-3 text-sm">
        <p className="flex items-center gap-2 font-semibold"><Handshake className="size-4 text-brand" /> Completed offline</p>
        <p className="text-muted">Marked by the {b.offlineCompletedBy === 'Seller' ? 'seller' : 'buyer'} on {date(b.offlineCompletedAt, true)}{b.offlineAmount != null ? ` · agreed ${money(b.offlineAmount, b.currency)}` : ''}{b.supplierReference ? ` · ref ${b.supplierReference}` : ''}.</p>
        {b.offlineNote && <p className="mt-1 whitespace-pre-line">{b.offlineNote}</p>}
      </div>
    )
  }
  if (b.status !== 'Pending') return null
  return (
    <div className="rounded-lg border border-line p-3">
      <p className="text-sm font-semibold">Sorted it outside the platform?</p>
      <p className="mb-2 text-xs text-muted">{b.isSeller ? 'If you and the buyer finished this deal by phone or a direct account, record it so it counts as a sale.' : 'Finished it with this supplier by phone or a direct account? Or booked with someone else because they did not answer? Record it here.'}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setMode('offline')}><Handshake className="size-4" /> Completed offline with {b.isSeller ? 'the buyer' : 'this supplier'}</Button>
        {!b.isSeller && <Button size="sm" variant="outline" onClick={() => setMode('elsewhere')}><Shuffle className="size-4" /> Booked elsewhere</Button>}
      </div>
      {mode === 'offline' && <OfflineModal b={b} onClose={() => setMode(null)} onDone={(x) => { setMode(null); onChange(x) }} />}
      {mode === 'elsewhere' && (
        <ManualBookingModal title="Booked elsewhere" booking={b}
          intro={`${b.reference} (${b.inventoryTitle}) will be withdrawn and your stock hold and credit released. If ${b.seller.agencyName} never answered in time, it is recorded against them.`}
          onClose={() => setMode(null)}
          onDone={() => { setMode(null); void qc.invalidateQueries(); void api.get<Booking>(`/bookings/${b.id}`).then(onChange) }} />
      )}
    </div>
  )
}

function OfflineModal({ b, onClose, onDone }: { b: Booking; onClose: () => void; onDone: (b: Booking) => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ reference: '', amount: String(b.totalAmount), paymentMode: 'Bank transfer', note: '' })
  const m = useMutation({
    mutationFn: () => api.post<Booking>(`/bookings/${b.id}/offline-complete`, { reference: f.reference, amount: f.amount ? Number(f.amount) : null, paymentMode: f.paymentMode, note: f.note || null }),
    onSuccess: (x) => { void qc.invalidateQueries({ queryKey: ['bookings'] }); onDone(x) },
  })
  return (
    <Modal open onClose={onClose} title="Completed offline" size="md">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <p className="text-sm text-muted">The request is confirmed as a sale between {b.buyer.agencyName} and {b.seller.agencyName}. The other side is told and can raise a complaint if it isn't right. The platform fee may apply.</p>
        <Input label="Reference (PNR, voucher or invoice no.)" required value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
        <div className="grid grid-cols-2 gap-3">
          <Input label={`Amount agreed (${b.currency})`} type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          <Select label="Paid by" value={f.paymentMode} onChange={(e) => setF({ ...f, paymentMode: e.target.value })}>{PAID_VIA.map((p) => <option key={p}>{p}</option>)}</Select>
        </div>
        <Textarea label="Note" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Mark completed offline</Button>
      </form>
    </Modal>
  )
}

/** Record a booking made outside the platform (alone, or replacing a stuck request when `booking` is given). */
export function ManualBookingModal({ title, intro, booking, onClose, onDone }: { title: string; intro?: string; booking?: Booking; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    category: (booking?.category ?? 'Holidays') as InventoryCategory, title: booking?.inventoryTitle ?? '', supplierName: '', supplierContact: '', reference: '',
    travelDate: booking?.travelDate?.slice(0, 10) ?? '', amount: '', currency: booking?.currency ?? 'INR', paidVia: 'Bank transfer',
    customerName: booking?.customerName ?? '', travellers: booking?.travellers?.map((t) => t.name).join(', ') ?? '', notes: '',
  })
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, travelDate: f.travelDate || null, amount: Number(f.amount) || 0 }
      return booking ? api.post(`/bookings/${booking.id}/booked-elsewhere`, body) : api.post('/manual-bookings', body)
    },
    onSuccess: onDone,
  })
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate() }
  return (
    <Modal open onClose={onClose} title={title} size="lg">
      <form className="space-y-3" onSubmit={submit}>
        {intro && <p className="rounded-lg bg-paper p-3 text-sm">{intro}</p>}
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <Select label="Product" value={f.category} disabled={!!booking} onChange={(e) => setF({ ...f, category: e.target.value as InventoryCategory })}>{CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select>
          <Input label="What was booked" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Booked with (supplier / airline / hotel)" required value={f.supplierName} onChange={(e) => setF({ ...f, supplierName: e.target.value })} />
          <Input label="Their contact" value={f.supplierContact} onChange={(e) => setF({ ...f, supplierContact: e.target.value })} hint="Optional" />
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label="Reference / PNR" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
          <Input label="Travel date" type="date" value={f.travelDate} onChange={(e) => setF({ ...f, travelDate: e.target.value })} />
          <Input label="Amount" type="number" min={0} step="0.01" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          <Select label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{[...new Set([f.currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}</Select>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Paid by" value={f.paidVia} onChange={(e) => setF({ ...f, paidVia: e.target.value })}>{PAID_VIA.map((p) => <option key={p}>{p}</option>)}</Select>
          <CustomerInput label="Customer" value={f.customerName} onChange={(v) => setF({ ...f, customerName: v })} placeholder="Name or phone to find your customer"
            onPick={(c) => setF({ ...f, customerName: c.name || f.customerName, travellers: f.travellers.trim() ? f.travellers : c.travellers.map((t) => t.name).join(', ') })} />
        </div>
        <Input label="Travellers" value={f.travellers} onChange={(e) => setF({ ...f, travellers: e.target.value })} placeholder="Names, comma separated" />
        <Textarea label="Notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>{booking ? 'Withdraw the request and save' : 'Save booking'}</Button>
      </form>
    </Modal>
  )
}

/** My Trips: bookings the agent made outside MP4, kept with their other trips. */
export function ManualBookingsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['manual-bookings'], queryFn: () => api.get<ManualBooking[]>('/manual-bookings') })
  const [adding, setAdding] = useState(false)
  const del = useMutation({ mutationFn: (id: number) => api.del(`/manual-bookings/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['manual-bookings'] }) })
  return (
    <Card title={`Bookings made outside ${brandName()}`} className="mt-6" action={<Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="size-4" /> Record one</Button>}>
      {!q.data?.length ? <p className="text-sm text-muted">Booked something directly with a supplier or on your own account? Record it here to keep all your trips in one place.</p> : (
        <div className="-m-5 overflow-x-auto">
          <table className="table">
            <thead><tr><th>Reference</th><th>What</th><th>Booked with</th><th>Travel</th><th className="text-right">Amount</th><th /></tr></thead>
            <tbody>{q.data.map((m) => (
              <tr key={m.id}>
                <td className="font-mono text-xs font-semibold">{m.ourReference}{m.reference && <span className="block font-normal text-muted">{m.reference}</span>}</td>
                <td><b>{m.title}</b>{m.replacesReference && <span className="block text-xs text-muted">Instead of {m.replacesReference} <Badge tone="amber">supplier didn't answer</Badge></span>}{m.travellers && <span className="block text-xs text-muted">{m.travellers}</span>}</td>
                <td className="text-sm">{m.supplierName}{m.supplierContact && <span className="block text-xs text-muted">{m.supplierContact}</span>}</td>
                <td className="text-xs whitespace-nowrap">{m.travelDate ? date(m.travelDate) : '—'}</td>
                <td className="text-right tabular-nums">{money(m.amount, m.currency)}{m.paidVia && <span className="block text-xs text-muted">{m.paidVia}</span>}</td>
                <td className="text-right"><button className="p-1 text-muted hover:text-red-600" onClick={async () => { if (await confirmBox('Delete this record?')) del.mutate(m.id) }} aria-label="Delete"><Trash2 className="size-4" /></button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {adding && <ManualBookingModal title={`Booking made outside ${brandName()}`} onClose={() => setAdding(false)} onDone={() => { setAdding(false); void qc.invalidateQueries({ queryKey: ['manual-bookings'] }) }} />}
    </Card>
  )
}
