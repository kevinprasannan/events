import { PhoneInput } from '../../components/PhoneInput'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Button, Empty, ErrorNote, Input, Modal, PageHeader, Spinner, Textarea } from '../../components/ui'
import { SourceBadge, type CustomerTraveller } from '../../components/CustomerLookup'
import { confirmBox } from '../../components/Dialogs'

interface Customer { id: number; name: string; phone?: string | null; email?: string | null; travellers: CustomerTraveller[]; notes?: string | null; source: string; createdAt: string; lastBookingAt?: string | null; bookings: number }

/** My bookings → Customers: the agency's own customers, added by hand or remembered from every booking; used by the phone / email look-up. */
export default function CustomersPage() {
  const qc = useQueryClient()
  const [find, setFind] = useState('')
  const q = useQuery({ queryKey: ['customers', find], queryFn: () => api.get<Customer[]>(`/customers${find.trim() ? `?q=${encodeURIComponent(find.trim())}` : ''}`) })
  const [edit, setEdit] = useState<Customer | 'new' | null>(null)
  const del = useMutation({ mutationFn: (id: number) => api.del(`/customers/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }) })
  return (
    <div>
      <PageHeader title="Customers" subtitle="Your own customers. Typing a phone number or email in a booking form finds them here, in past bookings, CRM and website orders, and fills the details."
        action={<Button onClick={() => setEdit('new')}><Plus className="size-4" /> Add customer</Button>} />
      <div className="relative mb-4 max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search name, phone or email" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search customers" />
      </div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No customers yet">They are added from every booking you make with a customer phone or email, or add one now.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Customer</th><th>Contact</th><th>Travellers</th><th>Bookings</th><th /></tr></thead>
            <tbody>
              {q.data.map((c) => (
                <tr key={c.id}>
                  <td><p className="font-semibold">{c.name}</p><SourceBadge source={c.source} />{c.notes && <p className="mt-1 line-clamp-2 text-xs text-muted">{c.notes}</p>}</td>
                  <td className="text-sm">{c.phone ?? '-'}<span className="block text-muted">{c.email}</span></td>
                  <td className="text-sm">{c.travellers.length ? c.travellers.map((t) => t.name).join(', ') : '-'}</td>
                  <td className="text-sm">{c.bookings}{c.lastBookingAt && <span className="block text-xs text-muted">last {date(c.lastBookingAt)}</span>}</td>
                  <td className="text-right whitespace-nowrap">
                    <Button size="sm" variant="outline" onClick={() => setEdit(c)}><Pencil className="size-3.5" /> Edit</Button>
                    <button type="button" className="ml-1 p-2 text-muted hover:text-red-600" aria-label={`Remove ${c.name}`} onClick={async () => await confirmBox(`Remove ${c.name} from your customers?`) && del.mutate(c.id)}><Trash2 className="size-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <CustomerForm c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['customers'] }) }} />}
    </div>
  )
}

function CustomerForm({ c, onClose, onSaved }: { c: Customer | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: c?.name ?? '', phone: c?.phone ?? '', email: c?.email ?? '', notes: c?.notes ?? '' })
  const [ts, setTs] = useState<CustomerTraveller[]>(c?.travellers.length ? c.travellers : [])
  const save = useMutation({ mutationFn: () => (c ? api.put(`/customers/${c.id}`, { ...f, travellers: ts }) : api.post('/customers', { ...f, travellers: ts })), onSuccess: onSaved })
  return (
    <Modal open onClose={onClose} title={c ? `Edit ${c.name}` : 'Add customer'}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Input label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <PhoneInput label="Phone" value={f.phone} onChange={(v) => setF((s) => ({ ...s, phone: v }))} />
          <Input label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        <div>
          <p className="label">Travellers (filled into bookings; no passport details)</p>
          <div className="space-y-2">
            {ts.map((t, k) => (
              <div key={k} className="grid grid-cols-[1fr_80px_110px_auto] gap-2">
                <input className="input" placeholder="Name" value={t.name} onChange={(e) => setTs(ts.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)))} aria-label="Traveller name" />
                <input className="input" type="number" min={0} max={120} placeholder="Age" value={t.age ?? ''} onChange={(e) => setTs(ts.map((x, j) => (j === k ? { ...x, age: e.target.value ? Number(e.target.value) : null } : x)))} aria-label="Age" />
                <select className="input" value={t.gender ?? ''} onChange={(e) => setTs(ts.map((x, j) => (j === k ? { ...x, gender: e.target.value || null } : x)))} aria-label="Gender"><option value="">Gender</option><option>Male</option><option>Female</option><option>Other</option></select>
                <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => setTs(ts.filter((_, j) => j !== k))} aria-label="Remove traveller"><Trash2 className="size-4" /></button>
              </div>
            ))}
            {ts.length < 20 && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => setTs([...ts, { name: '', age: null, gender: null }])}><Plus className="size-3.5" /> Add traveller</button>}
          </div>
        </div>
        <Textarea label="Notes (only your agency sees them)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>{c ? 'Save' : 'Add customer'}</Button></div>
      </form>
    </Modal>
  )
}
