import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgePercent, Pencil, Plus, Tag } from 'lucide-react'
import { api } from '../lib/api'
import { CATEGORIES, CATEGORY_MAP } from '../lib/categories'
import { date, money, plural } from '../lib/format'
import type { Inventory } from '../lib/types'
import { Badge, Button, Empty, ErrorNote, Input, Modal, Notice, Select, Spinner, Textarea, cx } from './ui'
import { brandName } from '../lib/brand'

type Kind = 'Code' | 'Auto'
type DType = 'Percent' | 'Fixed'
export interface Offer { id: number; platform: boolean; creator?: string | null; kind: Kind; code?: string | null; title: string; description?: string | null; discountType: DType; value: number
  maxDiscount?: number | null; minAmount?: number | null; currency?: string | null; categories: string[]; sellerIds: number[]; inventoryIds: number[]; startsAt?: string | null; endsAt?: string | null
  maxUses?: number | null; maxUsesPerBuyer?: number | null; firstBookingOnly: boolean; active: boolean; uses: number; given: number; givenCurrency: string; state: string }
interface ListingOffer { title: string; label: string; platform: boolean }

const STATE_TONE: Record<string, 'green' | 'gray' | 'amber' | 'brand'> = { Live: 'green', Paused: 'gray', Ended: 'gray', Scheduled: 'brand', 'Used up': 'amber' }
const off = (o: Offer) => (o.discountType === 'Percent' ? `${o.value}% off${o.maxDiscount ? ` (max ${money(o.maxDiscount, o.currency ?? 'INR')})` : ''}` : `${money(o.value, o.currency ?? 'INR')} off`)

/**
 * Offers & vouchers (owner, 23 Nov 2026): voucher codes and automatic offers by category, listing and seller, % or fixed, minimum amount,
 * dates and limits. Sellers manage their own (they give the discount); admin manages Marketplace4Travel's (MP4 funds them, any seller).
 */
export function OffersManager({ admin = false }: { admin?: boolean }) {
  const qc = useQueryClient()
  const [all, setAll] = useState(false)
  const base = admin ? '/admin/promotions' : '/promotions'
  const q = useQuery({ queryKey: ['offers', admin, all], queryFn: () => api.get<Offer[]>(`${base}${admin && all ? '?all=true' : ''}`) })
  const [edit, setEdit] = useState<Offer | 'new' | null>(null)
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        {admin ? (
          <div className="flex gap-1 rounded-xl border border-line bg-white p-1 text-sm">
            {[false, true].map((v) => <button key={String(v)} type="button" onClick={() => setAll(v)} className={cx('rounded-lg px-3 py-1.5 font-semibold', all === v ? 'bg-brand text-on-brand' : 'text-muted hover:bg-paper')}>{v ? 'Every offer (sellers too)' : `${brandName()} offers`}</button>)}
          </div>
        ) : <p className="text-sm text-muted">Your offers are on your own listings, and you give the discount.</p>}
        <Button onClick={() => setEdit('new')}><Plus className="size-4" /> New offer</Button>
      </div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No offers yet">Create a voucher code to share with buyers, or an automatic offer shown on your listings.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Offer</th><th>Discount</th><th>Where</th><th>When</th><th>Used</th><th>State</th><th /></tr></thead>
            <tbody>
              {q.data.map((o) => (
                <tr key={o.id}>
                  <td><p className="font-semibold">{o.title}</p>
                    <p className="text-xs text-muted">{o.kind === 'Code' ? <span className="inline-flex items-center gap-1 font-mono font-bold text-brand"><Tag className="size-3" />{o.code}</span> : 'Automatic (no code)'}{admin && all ? ` · ${o.creator}` : ''}</p></td>
                  <td className="text-sm">{off(o)}{o.minAmount ? <span className="block text-xs text-muted">min {money(o.minAmount, o.currency ?? 'INR')}</span> : null}{o.firstBookingOnly && <span className="block text-xs text-muted">first booking only</span>}</td>
                  <td className="text-sm">{o.categories.length ? o.categories.map((c) => CATEGORY_MAP[c as keyof typeof CATEGORY_MAP]?.label ?? c).join(', ') : 'All products'}
                    {o.inventoryIds.length > 0 && <span className="block text-xs text-muted">{plural(o.inventoryIds.length, 'listing')}</span>}{o.sellerIds.length > 0 && <span className="block text-xs text-muted">{plural(o.sellerIds.length, 'seller')}</span>}</td>
                  <td className="text-sm whitespace-nowrap">{o.startsAt ? date(o.startsAt) : 'Now'} – {o.endsAt ? date(o.endsAt) : 'no end'}</td>
                  <td className="text-sm">{o.uses}{o.maxUses ? ` / ${o.maxUses}` : ''}<span className="block text-xs text-muted">{money(o.given, o.givenCurrency)} given</span></td>
                  <td><Badge tone={STATE_TONE[o.state] ?? 'gray'}>{o.state}</Badge></td>
                  <td className="text-right">{(!admin || o.platform) && <Button size="sm" variant="outline" onClick={() => setEdit(o)}><Pencil className="size-3.5" /> Edit</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <OfferForm admin={admin} offer={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['offers'] }) }} />}
    </div>
  )
}

function OfferForm({ admin, offer, onClose, onSaved }: { admin: boolean; offer: Offer | null; onClose: () => void; onSaved: () => void }) {
  const listings = useQuery({ queryKey: ['inventory'], queryFn: () => api.get<Inventory[]>('/inventory'), enabled: !admin })
  const [f, setF] = useState({
    kind: offer?.kind ?? ('Code' as Kind), code: offer?.code ?? '', title: offer?.title ?? '', description: offer?.description ?? '', discountType: offer?.discountType ?? ('Percent' as DType),
    value: offer ? String(offer.value) : '', maxDiscount: offer?.maxDiscount ? String(offer.maxDiscount) : '', minAmount: offer?.minAmount ? String(offer.minAmount) : '', currency: offer?.currency ?? '',
    categories: offer?.categories ?? [], sellerIds: (offer?.sellerIds ?? []).join(', '), inventoryIds: offer?.inventoryIds ?? [], startsAt: offer?.startsAt?.slice(0, 10) ?? '', endsAt: offer?.endsAt?.slice(0, 10) ?? '',
    maxUses: offer?.maxUses ? String(offer.maxUses) : '', maxUsesPerBuyer: offer?.maxUsesPerBuyer ? String(offer.maxUsesPerBuyer) : '1', firstBookingOnly: offer?.firstBookingOnly ?? false, active: offer?.active ?? true,
  })
  const n = (v: string) => (v.trim() === '' ? null : Number(v))
  const base = admin ? '/admin/promotions' : '/promotions'
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, value: Number(f.value), maxDiscount: n(f.maxDiscount), minAmount: n(f.minAmount), currency: f.currency || null, maxUses: n(f.maxUses), maxUsesPerBuyer: n(f.maxUsesPerBuyer),
        sellerIds: f.sellerIds.split(/[,\s]+/).map(Number).filter((x) => x > 0), startsAt: f.startsAt || null, endsAt: f.endsAt || null, code: f.kind === 'Code' ? f.code : null }
      return offer ? api.put(`${base}/${offer.id}`, body) : api.post(base, body)
    },
    onSuccess: onSaved,
  })
  const toggleCat = (c: string) => setF({ ...f, categories: f.categories.includes(c) ? f.categories.filter((x) => x !== c) : [...f.categories, c] })
  const mine = (listings.data ?? []).filter((i) => i.status === 'Active' && (f.categories.length === 0 || f.categories.includes(i.category)))
  return (
    <Modal open onClose={onClose} title={offer ? `Edit ${offer.title}` : 'New offer'} size="lg">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Kind })}><option value="Code">Voucher code</option><option value="Auto">Automatic offer (no code)</option></Select>
          {f.kind === 'Code' && <Input label="Code" required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} placeholder="e.g. GOA10" maxLength={20} />}
          <Input label="Name buyers see" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Monsoon 10% off" maxLength={100} />
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <Select label="Discount" value={f.discountType} onChange={(e) => setF({ ...f, discountType: e.target.value as DType })}><option value="Percent">% off</option><option value="Fixed">Fixed amount off</option></Select>
          <Input label={f.discountType === 'Percent' ? 'Percent' : 'Amount'} type="number" min={0} step="0.01" required value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
          <Select label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} hint={f.discountType === 'Percent' ? 'Any = every currency (no min / max)' : 'Needed for a fixed amount'}>
            {f.discountType === 'Percent' && <option value="">Any</option>}{['INR', 'AED', 'USD'].map((c) => <option key={c}>{c}</option>)}
          </Select>
          {f.discountType === 'Percent' && <Input label="Max discount (optional)" type="number" min={0} value={f.maxDiscount} onChange={(e) => setF({ ...f, maxDiscount: e.target.value })} />}
        </div>
        <div>
          <p className="label">Products (none = all)</p>
          <div className="flex flex-wrap gap-2">{CATEGORIES.map((c) => (
            <button key={c.key} type="button" onClick={() => toggleCat(c.key)} className={cx('inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold', f.categories.includes(c.key) ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}><c.icon className="size-3.5" /> {c.label}</button>
          ))}</div>
        </div>
        {!admin && mine.length > 0 && (
          <div>
            <p className="label">Only these listings (optional)</p>
            <div className="grid max-h-36 gap-1 overflow-y-auto rounded-lg border border-line p-2 text-sm sm:grid-cols-2">
              {mine.map((i) => <label key={i.id} className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={f.inventoryIds.includes(i.id)} onChange={(e) => setF({ ...f, inventoryIds: e.target.checked ? [...f.inventoryIds, i.id] : f.inventoryIds.filter((x) => x !== i.id) })} /> <span className="truncate">{i.title}</span></label>)}
            </div>
          </div>
        )}
        {admin && <Input label="Only these sellers (agency IDs, optional)" value={f.sellerIds} onChange={(e) => setF({ ...f, sellerIds: e.target.value })} hint={`Empty = every seller. ${brandName()} funds the discount.`} />}
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label="Minimum booking (optional)" type="number" min={0} value={f.minAmount} onChange={(e) => setF({ ...f, minAmount: e.target.value })} />
          <Input label="Starts" type="date" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} />
          <Input label="Ends" type="date" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} />
          <Input label="Total uses (optional)" type="number" min={0} value={f.maxUses} onChange={(e) => setF({ ...f, maxUses: e.target.value })} />
          <Input label="Uses per buyer" type="number" min={0} value={f.maxUsesPerBuyer} onChange={(e) => setF({ ...f, maxUsesPerBuyer: e.target.value })} hint="Empty = no limit" />
        </div>
        <Textarea label="Terms buyers see (optional)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={f.firstBookingOnly} onChange={(e) => setF({ ...f, firstBookingOnly: e.target.checked })} /> First booking only (new buyers)</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
        </div>
        <Notice>{admin ? `${brandName()} offers: ${brandName()} gives the discount and owes it to the seller; the seller's platform fee is on the full price.` : 'You give the discount: the buyer pays less and your platform fee is on the lower amount.'} One offer per booking: a code the buyer enters, otherwise the best automatic offer.</Notice>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>{offer ? 'Save' : 'Create offer'}</Button></div>
      </form>
    </Modal>
  )
}

/** Automatic offers on a listing (shown on the listing page). */
export function ListingOffers({ inventoryId }: { inventoryId: number }) {
  const q = useQuery({ queryKey: ['listing-offers', inventoryId], queryFn: () => api.get<ListingOffer[]>(`/promotions/listing/${inventoryId}`), staleTime: 60_000 })
  if (!q.data?.length) return null
  return (
    <div className="mt-3 space-y-1">
      {q.data.map((o, i) => (
        <p key={i} className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-sm font-semibold text-emerald-800"><BadgePercent className="size-4" /> {o.title}: {o.label}{o.platform && <span className="font-normal text-emerald-700"> · {brandName()} offer</span>}</p>
      ))}
    </div>
  )
}
