// "About this customer" on a CRM lead (owner, 27 Nov 2026: "if the agency already contacted or already sales with us or marketplace good customer
// or both ... show MP4 enquiry → booking ratio ... what's good; auto fill customer data"). Own history always; for a registered MP4 agency a summary
// without names (no suppliers, prices or amounts with other agencies). Buttons: fill from customer data, save to my customers, book for this customer.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, BadgeCheck, Building2, CheckCircle2, Plane, Search, Sparkles, UserPlus, Wand2 } from 'lucide-react'
import { SupplierTag } from './Handshake'
import { SlaLine, type TrustBadges } from './TrustBadges'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { clearBookFor, getBookFor, setBookFor } from '../lib/bookFor'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { X } from 'lucide-react'
import { Button, ErrorNote, Spinner, cx } from './ui'
import { brandName } from '../lib/brand'

interface Money { count: number; value: Record<string, number>; lastRef?: string | null; lastAt?: string | null }
interface Insight {
  level: string; levelNote: string; good: string[]; watch: string[]; hasContact: boolean
  own: { otherLeads: number; won: number; lost: number; open: number; conversion?: number | null; firstContact?: string | null; bookings: Money; websiteOrders: Money; salesToThem?: Money | null; purchasesFromThem?: Money | null; savedCustomerId?: number | null; savedBookings: number }
  mp4?: { agency: string; city: string; country: string; memberSince: string; plan: string; verified: boolean; trustScore?: number | null; rating?: number | null; ratingCount: number; requests12m: number; confirmed12m: number; answered12m: number; enquiryToBooking?: number | null; salesConfirmed12m: number; handshake?: string | null } | null
}
interface LeadLite { id: number; title: string; contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null }

const TONE: Record<string, string> = {
  'Valued customer': 'bg-emerald-50 text-emerald-800 ring-emerald-200', 'Returning customer': 'bg-emerald-50 text-emerald-800 ring-emerald-200', 'Good record': 'bg-sky-50 text-sky-800 ring-sky-200',
  'Known contact': 'bg-violet-50 text-violet-800 ring-violet-200', 'agency, new to you': 'bg-sky-50 text-sky-800 ring-sky-200', 'Low conversion': 'bg-amber-50 text-amber-800 ring-amber-200', 'New contact': 'bg-zinc-50 text-zinc-700 ring-zinc-200',
}
const sum = (m: Money) => (m.count ? Object.entries(m.value).map(([c, v]) => money(v, c)).join(' · ') : '')

export function CustomerInsight({ lead }: { lead: LeadLite }) {
  const qc = useQueryClient()
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['crm', 'insight', lead.id, lead.contactEmail, lead.contactPhone], queryFn: () => api.get<Insight>(`/crm/leads/${lead.id}/insight`) })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['crm'] }) }
  const fill = useMutation({ mutationFn: () => api.post<{ filled: string[]; message: string }>(`/crm/leads/${lead.id}/autofill`), onSuccess: refresh })
  const save = useMutation({ mutationFn: () => api.post(`/crm/leads/${lead.id}/save-customer`), onSuccess: refresh })
  const book = async () => {
    // Travellers from the customer's last booking (never passport numbers).
    let travellers: { name: string; age?: number | null; gender?: string | null }[] = []
    const key = lead.contactPhone || lead.contactEmail
    if (key) try { const m = await api.get<{ travellers: typeof travellers }[]>(`/customers/lookup?q=${encodeURIComponent(key)}`); travellers = m[0]?.travellers ?? [] } catch { /* optional */ }
    setBookFor({ leadId: lead.id, title: lead.title, name: lead.contactName, phone: lead.contactPhone, email: lead.contactEmail, travellers })
    nav('/app/search')
  }
  if (q.isLoading) return <Spinner />
  const x = q.data
  if (!x) return <ErrorNote error={q.error} />
  const o = x.own
  return (
    <div className="rounded-xl border border-line bg-white p-3" data-customer-insight>
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-brand" /><b className="text-sm">About this customer</b>
        <span className={cx('ml-auto rounded-full px-2 py-0.5 text-xs font-semibold ring-1', TONE[x.level] ?? TONE[x.level.endsWith('agency, new to you') ? 'agency, new to you' : /^Good .+ record$/.test(x.level) ? 'Good record' : 'New contact'])} data-insight-level={x.level}>{x.level}</span>
      </div>
      <p className="mt-1 text-xs text-muted">{x.levelNote}</p>
      {x.good.length > 0 && <ul className="mt-2 space-y-1 text-xs" data-insight-good>{x.good.map((g) => <li key={g} className="flex gap-1.5"><CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />{g}</li>)}</ul>}
      {x.watch.length > 0 && <ul className="mt-1 space-y-1 text-xs">{x.watch.map((g) => <li key={g} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />{g}</li>)}</ul>}

      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs" data-insight-own>
        <div className="rounded-lg bg-paper p-2"><dt className="text-muted">Earlier enquiries</dt><dd className="font-bold">{o.otherLeads}{o.otherLeads > 0 && <span className="font-normal text-muted"> · {o.won} won · {o.lost} lost</span>}</dd>{o.conversion != null && <dd className="text-muted">{o.conversion}% converted</dd>}</div>
        <div className="rounded-lg bg-paper p-2"><dt className="text-muted">Booked with you</dt><dd className="font-bold">{o.bookings.count}</dd>{o.bookings.count > 0 && <dd className="text-muted">{sum(o.bookings)}{o.bookings.lastAt ? ` · last ${date(o.bookings.lastAt)}` : ''}</dd>}</div>
        {o.salesToThem && <div className="rounded-lg bg-paper p-2"><dt className="text-muted">You sold to them ({brandName()})</dt><dd className="font-bold">{o.salesToThem.count}</dd>{o.salesToThem.count > 0 && <dd className="text-muted">{sum(o.salesToThem)}</dd>}</div>}
        {o.purchasesFromThem && o.purchasesFromThem.count > 0 && <div className="rounded-lg bg-paper p-2"><dt className="text-muted">You bought from them</dt><dd className="font-bold">{o.purchasesFromThem.count}</dd><dd className="text-muted">{sum(o.purchasesFromThem)}</dd></div>}
        {o.websiteOrders.count > 0 && <div className="rounded-lg bg-paper p-2"><dt className="text-muted">Website orders</dt><dd className="font-bold">{o.websiteOrders.count}</dd><dd className="text-muted">{sum(o.websiteOrders)}</dd></div>}
        {o.firstContact && <div className="rounded-lg bg-paper p-2"><dt className="text-muted">First contact</dt><dd className="font-bold">{date(o.firstContact)}</dd></div>}
      </dl>

      {x.mp4 && (
        <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50/60 p-2.5 text-xs" data-insight-mp4>
          <p className="flex items-center gap-1.5 font-semibold text-sky-900"><Building2 className="size-3.5" /> Registered {brandName()} agency: {x.mp4.agency}{x.mp4.verified && <BadgeCheck className="size-3.5 text-sky-700" aria-label="Verified" />}</p>
          <p className="mt-0.5 text-sky-900/80">{[x.mp4.city, x.mp4.country].filter(Boolean).join(', ')} · {x.mp4.plan} · member since {date(x.mp4.memberSince)}</p>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded bg-white p-1.5"><p className="text-lg font-bold" data-mp4-ratio>{x.mp4.enquiryToBooking != null ? `${x.mp4.enquiryToBooking}%` : '—'}</p><p className="text-[10px] text-muted">{brandName()} enquiry → booking</p></div>
            <div className="rounded bg-white p-1.5"><p className="text-lg font-bold">{x.mp4.confirmed12m}</p><p className="text-[10px] text-muted">bookings on {brandName()} (12 mo)</p></div>
            <div className="rounded bg-white p-1.5"><p className="text-lg font-bold">{x.mp4.rating != null ? `${x.mp4.rating.toFixed(1)}★` : x.mp4.trustScore ?? '—'}</p><p className="text-[10px] text-muted">{x.mp4.rating != null ? `${x.mp4.ratingCount} ratings` : 'trust score'}</p></div>
          </div>
          <p className="mt-1.5 text-[10px] text-muted">{x.mp4.requests12m} requests sent on {brandName()} in 12 months, {x.mp4.answered12m} answered. Totals only: {brandName()} never shows who they deal with or at what price.</p>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {x.hasContact && <Button size="sm" variant="outline" loading={fill.isPending} onClick={() => fill.mutate()} data-insight-fill><Wand2 className="size-3.5" /> Fill from customer data</Button>}
        {x.hasContact && (o.savedCustomerId ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700" data-insight-saved><CheckCircle2 className="size-3.5" /> In My customers</span>
          : <Button size="sm" variant="outline" loading={save.isPending} onClick={() => save.mutate()} data-insight-save><UserPlus className="size-3.5" /> Save to my customers</Button>)}
        <Button size="sm" onClick={() => void book()} data-insight-book><Plane className="size-3.5" /> Book for this customer</Button>
      </div>
      {fill.data && <p className="mt-1 text-xs text-muted">{fill.data.message}</p>}
      <ErrorNote error={fill.error || save.error} />
    </div>
  )
}

/** "Booking for Meera Nair (CRM lead)": shown on Search and the booking forms while a lead's customer is being booked. */
export function BookForBanner() {
  const [b, setB] = useState(getBookFor)
  if (!b) return null
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand/30 bg-brand-light/50 px-3 py-2 text-sm" data-book-for={b.leadId}>
      <Plane className="size-4 text-brand" /><span>Booking for <b>{b.name || b.email || b.phone}</b> from CRM lead <Link className="font-semibold text-brand underline" to={`/app/crm?lead=${b.leadId}`}>{b.title}</Link>. The booking form fills the customer{b.travellers.length ? ' and offers the travellers' : ''}.</span>
      <button type="button" className="ml-auto text-muted hover:text-ink" aria-label="Stop booking for this customer" onClick={() => { clearBookFor(); setB(null) }}><X className="size-4" /></button>
    </div>
  )
}

// ---------------- What's available for this lead (owner, 27 Nov 2026: "CRM available page also") ----------------
interface AvailItem {
  inventoryId: number; title: string; subtitle?: string | null; image?: string | null; price?: number | null; currency: string; priceNote?: string | null; unit: string
  sellerId?: number | null; sellerName?: string | null; instant: boolean; tier?: string | null; creditAvailable?: number | null; label: string; trust?: TrustBadges | null
}
interface Avail { place?: string | null; date: string; pax: number; groups: { category: string; label: string; items: AvailItem[]; more: number }[]; note?: string | null }

/** Matching products for the lead's destination / date / travellers, cheapest first, with the supplier tags (bought before, handshake, instant) and SLA.
 *  Loaded only when opened, so the lead itself stays fast. */
export function LeadAvailability({ lead }: LeadAvailProps) {
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['crm', 'available', lead.id, lead.destination, lead.travelDate, lead.pax], queryFn: () => api.get<Avail>(`/crm/leads/${lead.id}/available`), enabled: open, staleTime: 60_000 })
  const book = (id: number) => {
    setBookFor({ leadId: lead.id, title: lead.title, name: lead.contactName, phone: lead.contactPhone, email: lead.contactEmail, travellers: [] })
    nav(`/app/marketplace/${id}?book=1`)
  }
  return (
    <div className="rounded-xl border border-line bg-white p-3" data-lead-available>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left" data-lead-available-toggle>
        <Search className="size-4 text-brand" /><b className="text-sm">What's available{lead.destination ? ` in ${lead.destination}` : ''}</b>
        <span className="ml-auto text-xs font-semibold text-brand">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (q.isLoading ? <Spinner /> : !q.data ? <ErrorNote error={q.error} /> : (
        <div className="mt-2 space-y-3">
          <p className="text-xs text-muted">{q.data.place ? `${date(q.data.date)} · ${q.data.pax} traveller${q.data.pax === 1 ? '' : 's'} · cheapest first` : ''}</p>
          {q.data.note && <p className="text-sm text-muted">{q.data.note}</p>}
          {q.data.groups.map((g) => (
            <div key={g.category} data-avail-group={g.category}>
              <p className="mb-1 text-xs font-bold tracking-wide text-muted uppercase">{g.label}</p>
              <ul className="space-y-1.5">{g.items.map((i) => (
                <li key={i.inventoryId} className="flex gap-2 rounded-lg border border-line p-2" data-avail-item={i.inventoryId}>
                  {i.image ? <img src={i.image} alt="" className="size-12 shrink-0 rounded-md object-cover" loading="lazy" /> : <span className="size-12 shrink-0 rounded-md bg-paper" />}
                  <div className="min-w-0 flex-1">
                    <a href={`/app/marketplace/${i.inventoryId}`} onClick={(e) => { e.preventDefault(); nav(`/app/marketplace/${i.inventoryId}`) }} className="line-clamp-1 text-sm font-semibold hover:text-brand">{i.title}</a>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted">
                      <SupplierTag sellerId={i.sellerId} tier={i.tier} name={i.sellerName} credit={i.creditAvailable} currency={i.currency} price={i.price} instant={i.instant} label={i.label} compact />
                      {!i.instant && <SlaLine trust={i.trust} />}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold tabular-nums">{i.price != null ? money(i.price, i.currency) : '—'}</p>
                    <button type="button" className="text-xs font-semibold text-brand underline" onClick={() => book(i.inventoryId)} data-avail-book>Book</button>
                  </div>
                </li>
              ))}</ul>
              {g.more > 0 && <button type="button" className="mt-1 text-xs font-semibold text-brand" onClick={() => { setBookFor({ leadId: lead.id, title: lead.title, name: lead.contactName, phone: lead.contactPhone, email: lead.contactEmail, travellers: [] }); nav(`/app/search?cat=${g.category}`) }}>+ {g.more} more in Search</button>}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
interface LeadAvailProps { lead: LeadLite & { destination?: string | null; travelDate?: string | null; pax?: number | null } }
