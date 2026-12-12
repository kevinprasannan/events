import { useEffect, useId, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellRing, CheckCircle2, Clock, Handshake, MessageSquare, MessageSquarePlus, Plus, Presentation, Send, Star, Trash2, Wallet, X, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP, PRIVATE_ATTRIBUTES } from '../../lib/categories'
import { date, dateTime, money, todayIso, plural } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import type { Inventory, InventoryCategory, MarketItem } from '../../lib/types'
import { PlaceInput } from '../../components/PlaceInput'
import { AI_REQUEST_KEY, AiAskBox, type AiParsed } from '../../components/AiAsk'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Tabs, Textarea, cx } from '../../components/ui'

type OfferStatus = 'Offered' | 'Declined' | 'Withdrawn' | 'Won' | 'Lost' | 'Expired'
interface Msg { id: number; sender: string; mine: boolean; body: string; at: string }
interface Offer { id: number; supplierId: number; supplier: string; supplierCity?: string | null; status: OfferStatus; price: number; currency: string; validUntil: string; valid: boolean
  note?: string | null; inventoryId?: number | null; inventoryTitle?: string | null; reason?: string | null; inTalks: boolean; rating?: number | null; createdAt: string; messages: Msg[]
  approx?: number | null; approxCurrency?: string | null }
interface Field { label: string; value: string }
interface Req { id: number; reference: string; category: InventoryCategory; title: string; details?: string | null; origin?: string | null; destination?: string | null
  travelDate?: string | null; endDate?: string | null; quantity: number; adults: number; children: number; budget?: number | null; budgetCurrency?: string | null; fromInventoryId?: number | null
  fields: Field[]; status: 'Open' | 'Deal' | 'Expired' | 'Cancelled'; expiresAt: string; maxInTalks: number; inTalks: number; sentTo: number; feeAmount: number
  feeStatus: 'None' | 'Held' | 'Charged' | 'Released'; bookingId?: number | null; bookingReference?: string | null; closeNote?: string | null; createdAt: string; closedAt?: string | null
  buyer?: string | null; buyerCity?: string | null; offers: Offer[]; myOffer?: Offer | null }
interface NewInfo { enabled: boolean; fee: number; walletBalance: number; open: number; maxOpen: number; todayCount: number; dailyCap: number; expiryHours: number; maxExpiryHours: number; maxInTalks: number; blocked?: string | null }
interface Prefs { enabled: boolean; categories: string[]; places: string[]; canReceive: boolean; why?: string | null }

const STATUS_TONE = { Open: 'brand', Deal: 'green', Expired: 'gray', Cancelled: 'gray' } as const
const OFFER_TONE: Record<OfferStatus, 'brand' | 'green' | 'gray' | 'red' | 'amber'> = { Offered: 'brand', Won: 'green', Lost: 'gray', Expired: 'gray', Declined: 'red', Withdrawn: 'amber' }
const FEE_TEXT = { None: '', Held: 'held', Charged: 'charged', Released: 'released' }

function left(iso: string) {
  const ms = new Date(iso).getTime() - Date.now()
  if (ms <= 0) return 'ended'
  const h = Math.floor(ms / 3_600_000)
  return h >= 48 ? `${Math.floor(h / 24)} days left` : h >= 1 ? `${h} h left` : `${Math.max(1, Math.round(ms / 60_000))} min left`
}

/**
 * Product requests (owner, 22 Nov 2026): ask every opted-in supplier for a product you need, or a customised one; compare their offers,
 * talk to a few, close the deal with one (it becomes a booking). A small fee is held and charged only when the booking is confirmed.
 */
export default function ProductRequests() {
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') === 'incoming' ? 'incoming' : 'mine'
  const from = sp.get('from')
  const fromAi = sp.get('ai') === '1'
  // MICE enquiry (25 Nov 2026): a product request for a group (delegates, rooms, hall, needs) that MICE suppliers quote on.
  const [mice, setMice] = useState(sp.get('mice') === '1')
  const [newOpen, setNewOpen] = useState(!!from || fromAi || mice)
  return (
    <div>
      <PageHeader title="Product requests" subtitle="Ask suppliers for any product you need, or a customised one. Opted-in suppliers send offers; you talk to a few and close the deal with one."
        action={<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => { setMice(true); setNewOpen(true) }} data-mice-enquiry><Presentation className="size-4" /> MICE enquiry</Button><Button onClick={() => { setMice(false); setNewOpen(true) }}><Plus className="size-4" /> New request</Button></div>} />
      <Tabs value={tab} onChange={(v) => setSp(v === 'incoming' ? { tab: 'incoming' } : {})} tabs={[{ value: 'mine', label: 'My requests' }, { value: 'incoming', label: 'Requests for me (supplier)' }]} />
      {tab === 'mine' ? <MyRequests /> : <Incoming />}
      {newOpen && <NewRequest fromId={from ? Number(from) : null} fromAi={fromAi} mice={mice} onClose={() => { setNewOpen(false); setMice(false); if (from || fromAi || sp.get('mice')) setSp({}) }} />}
    </div>
  )
}

// ---------------- Buyer ----------------
function MyRequests() {
  const q = useQuery({ queryKey: ['preq', 'mine'], queryFn: () => api.get<Req[]>('/product-requests'), refetchInterval: 60_000 })
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No requests yet">Click "New request" to ask suppliers for a product, or open any listing and choose "Request a customised offer".</Empty>
  return <div className="space-y-4">{q.data.map((r) => <LinkedCard key={r.id} id={r.id}><BuyerCard r={r} /></LinkedCard>)}</div>
}

/** A notification link (?id=ID) scrolls to that request and marks it. */
function LinkedCard({ id, children }: { id: number; children: React.ReactNode }) {
  const [sp] = useSearchParams()
  const me = Number(sp.get('id')) === id
  useEffect(() => { if (me) setTimeout(() => document.getElementById(`preq-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400) }, [me, id])
  return <div id={`preq-${id}`} className={me ? 'rounded-xl ring-2 ring-brand ring-offset-2' : undefined}>{children}</div>
}

function Facts({ r }: { r: Req }) {
  const cat = CATEGORY_MAP[r.category]
  const where = [r.origin, r.destination].filter(Boolean).join(' → ')
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
        <span className="flex items-center gap-1">{cat && <cat.icon className="size-4 text-brand" />} {cat?.label ?? r.category}</span>
        {where && <span>{where}</span>}
        {r.travelDate && <span>{date(r.travelDate)}{r.endDate && r.endDate !== r.travelDate ? ` – ${date(r.endDate)}` : ''}</span>}
        <span>{plural(r.quantity, cat?.unit ?? 'unit')}{r.adults + r.children > 0 ? ` · ${plural(r.adults, 'adult')}${r.children ? `, ${plural(r.children, 'child', 'children')}` : ''}` : ''}</span>
        {r.budget != null && <span>Budget about {money(r.budget, r.budgetCurrency ?? 'INR')}</span>}
      </div>
      {r.details && <p className="whitespace-pre-line">{r.details}</p>}
      {r.fields.length > 0 && (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {r.fields.map((f, i) => <div key={i} className="flex gap-2"><dt className="text-muted">{f.label}:</dt><dd className="font-medium">{f.value}</dd></div>)}
        </dl>
      )}
    </div>
  )
}

function BuyerCard({ r }: { r: Req }) {
  const qc = useQueryClient()
  const done = () => { void qc.invalidateQueries({ queryKey: ['preq'] }); void qc.invalidateQueries({ queryKey: ['todo'] }) }
  const act = useMutation({ mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post(`/product-requests/${r.id}${path}`, body ?? {}), onSuccess: done })
  const [cancel, setCancel] = useState(false)
  const [deal, setDeal] = useState<Offer | null>(null)
  const open = r.status === 'Open'
  const offered = r.offers.filter((o) => o.status === 'Offered')
  return (
    <Card title={<span className="flex flex-wrap items-center gap-2"><span className="text-muted">{r.reference}</span> {r.title} <Badge tone={STATUS_TONE[r.status]}>{r.status === 'Deal' ? 'Deal closed' : r.status}</Badge></span>}
      action={open && <Button size="sm" variant="ghost" onClick={() => setCancel(true)}><XCircle className="size-4" /> Cancel request</Button>}>
      <Facts r={r} />
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {open && <Badge tone="brand"><Clock className="size-3" /> {left(r.expiresAt)} · ends {dateTime(r.expiresAt)}</Badge>}
        <Badge tone="gray"><BellRing className="size-3" /> Sent to {plural(r.sentTo, 'supplier')}</Badge>
        {r.feeAmount > 0 && <Badge tone={r.feeStatus === 'Charged' ? 'amber' : r.feeStatus === 'Released' ? 'green' : 'gray'}><Wallet className="size-3" /> Fee {money(r.feeAmount, 'INR')} {FEE_TEXT[r.feeStatus]}</Badge>}
        {open && <Badge tone="gray">Talking to {r.inTalks} of {r.maxInTalks}</Badge>}
        {r.bookingReference && <Link to="/app/trips" className="font-semibold text-brand">Booking {r.bookingReference}</Link>}
      </div>
      {r.closeNote && <p className="mt-2 text-xs text-muted">Note: {r.closeNote}</p>}

      <h3 className="mt-5 mb-2 text-sm font-semibold">Offers ({offered.length} open{r.offers.length > offered.length ? `, ${r.offers.length - offered.length} other` : ''})</h3>
      {r.offers.length === 0 ? <p className="text-sm text-muted">{open ? 'No offers yet. Suppliers are told about your request; you get an alert for each offer.' : 'No offers.'}</p> : (
        <div className="space-y-3">
          {r.offers.map((o) => (
            <div key={o.id} className={cx('rounded-xl border p-3', o.status === 'Won' ? 'border-emerald-300 bg-emerald-50/40' : o.inTalks ? 'border-brand/40 bg-brand-light/30' : 'border-line bg-white')}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{o.supplier} <span className="text-xs font-normal text-muted">{o.supplierCity}</span> {o.rating != null && <span className="ml-1 inline-flex items-center gap-0.5 text-xs text-amber-600"><Star className="size-3 fill-current" />{o.rating}</span>}</p>
                  {o.status === 'Declined' || o.status === 'Withdrawn'
                    ? <p className="text-sm text-muted">{o.status}: {o.reason}</p>
                    : <p className="text-sm"><b className="text-lg text-brand">{money(o.price, o.currency)}</b>{o.approx != null && o.approxCurrency && <span className="ml-1 text-xs text-muted">≈ {money(o.approx, o.approxCurrency)}</span>} <span className="text-muted">for the whole request · {o.valid ? `valid until ${dateTime(o.validUntil)}` : o.status === 'Offered' ? 'expired' : o.status.toLowerCase()}</span></p>}
                  {o.note && <p className="mt-1 text-sm whitespace-pre-line">{o.note}</p>}
                  {o.inventoryTitle && <p className="text-xs text-muted">On their listing: {o.inventoryTitle}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={OFFER_TONE[o.status]}>{o.status === 'Offered' ? (o.inTalks ? 'In talks' : 'Offer') : o.status}</Badge>
                  {open && o.status === 'Offered' && (o.inTalks
                    ? <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: `/offers/${o.id}/end-talk` })}><X className="size-3.5" /> End talks</Button>
                    : <Button size="sm" variant="outline" onClick={() => act.mutate({ path: `/offers/${o.id}/talk` })} disabled={r.inTalks >= r.maxInTalks}><MessageSquare className="size-3.5" /> Talk</Button>)}
                  {open && o.valid && <Button size="sm" variant="accent" onClick={() => setDeal(o)}><Handshake className="size-3.5" /> Close deal</Button>}
                </div>
              </div>
              {(o.inTalks || o.status === 'Won') && <Thread requestId={r.id} offer={o} canWrite={open || o.status === 'Won'} />}
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={act.error} />
      {cancel && <CancelModal r={r} onClose={() => setCancel(false)} onDone={done} />}
      {deal && (
        <Modal open onClose={() => setDeal(null)} title={`Close the deal with ${deal.supplier}?`}>
          <p className="text-sm">The offer of <b>{money(deal.price, deal.currency)}</b> becomes a booking with {deal.supplier} (they confirm it in their Sales). The other suppliers are told the request is closed.</p>
          {r.feeAmount > 0 && <Notice>The {money(r.feeAmount, 'INR')} request fee is charged once {deal.supplier} confirms the booking; if they don't, it goes back to your wallet.</Notice>}
          <ErrorNote error={act.error} />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeal(null)}>Not yet</Button>
            <Button variant="accent" loading={act.isPending} onClick={() => act.mutate({ path: `/offers/${deal.id}/deal` }, { onSuccess: () => setDeal(null) })}><CheckCircle2 className="size-4" /> Close the deal</Button>
          </div>
        </Modal>
      )}
    </Card>
  )
}

function CancelModal({ r, onClose, onDone }: { r: Req; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const m = useMutation({ mutationFn: () => api.post(`/product-requests/${r.id}/cancel`, { reason }), onSuccess: () => { onDone(); onClose() } })
  return (
    <Modal open onClose={onClose} title={`Cancel ${r.reference}?`} size="sm">
      <Textarea label="Why (optional, the suppliers don't see it)" value={reason} onChange={(e) => setReason(e.target.value)} />
      {r.feeStatus === 'Held' && <p className="mt-2 text-sm text-muted">The {money(r.feeAmount, 'INR')} fee goes back to your wallet.</p>}
      <ErrorNote error={m.error} />
      <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Keep it</Button><Button variant="danger" loading={m.isPending} onClick={() => m.mutate()}>Cancel request</Button></div>
    </Modal>
  )
}

function Thread({ requestId, offer, canWrite }: { requestId: number; offer: Offer; canWrite: boolean }) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const send = useMutation({ mutationFn: () => api.post(`/product-requests/${requestId}/offers/${offer.id}/messages`, { body: text }), onSuccess: () => { setText(''); void qc.invalidateQueries({ queryKey: ['preq'] }) } })
  return (
    <div className="mt-3 rounded-lg border border-line bg-white">
      <ul className="max-h-56 space-y-2 overflow-y-auto p-3 text-sm">
        {offer.messages.length === 0 && <li className="text-muted">No messages yet. Ask about the details, inclusions or a better price.</li>}
        {offer.messages.map((m) => (
          <li key={m.id} className={cx('max-w-[85%] rounded-lg px-3 py-2', m.mine ? 'ml-auto bg-brand-light' : 'bg-paper')}>
            <p className="text-[11px] text-muted">{m.sender} · {dateTime(m.at)}</p><p className="whitespace-pre-line">{m.body}</p>
          </li>
        ))}
      </ul>
      {canWrite && (
        <form className="flex gap-2 border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send.mutate() }}>
          <input className="input" placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" />
          <Button type="submit" size="sm" loading={send.isPending}><Send className="size-4" /></Button>
        </form>
      )}
      <div className="px-2"><ErrorNote error={send.error} /></div>
    </div>
  )
}

/** The request form: typed by hand, or started from a listing (its details filled in, all editable). */
const MICE_TYPES = ['Conference', 'Meeting / offsite', 'Incentive trip', 'Exhibition / trade show', 'Product launch', 'Gala dinner / awards', 'Team building', 'Dealer meet']
const MICE_NEEDS = ['Meeting / conference hall', 'Rooms', 'AV / stage / LED wall', 'Gala dinner', 'Airport transfers', 'Local transport', 'Team building / activities', 'Flights', 'Visa', 'Branding & printing', 'Photography / video', 'Entertainment']
function NewRequest({ fromId, fromAi, mice, onClose }: { fromId: number | null; fromAi?: boolean; mice?: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const { user } = useAuth()
  const src = useQuery({ queryKey: ['market-item', fromId], queryFn: () => api.get<MarketItem>(`/marketplace/${fromId}`), enabled: !!fromId })
  const [f, setF] = useState({ category: (mice ? 'Mice' : 'Holidays') as InventoryCategory, title: '', details: '', origin: '', destination: '', travelDate: '', endDate: '', quantity: mice ? 50 : 1, adults: mice ? 50 : 2, children: 0,
    budget: '', budgetCurrency: user?.displayCurrency ?? user?.tradeCurrencies?.[0] ?? 'INR', expiryHours: 0 })
  const [fields, setFields] = useState<Field[]>([])
  const [loaded, setLoaded] = useState(false)
  const [mi, setMi] = useState({ type: 'Conference', rooms: '', setup: 'Theatre', needs: ['Meeting / conference hall', 'Rooms', 'AV / stage / LED wall'] as string[] })
  const isMice = f.category === 'Mice'
  // A MICE enquiry sends its group details as the first product details.
  const miceFields: Field[] = isMice ? [{ label: 'MICE type', value: mi.type }, { label: 'Delegates', value: String(f.quantity) }, ...(mi.rooms ? [{ label: 'Rooms needed', value: mi.rooms }] : []),
    { label: 'Hall set-up', value: mi.setup }, ...(mi.needs.length ? [{ label: 'Needs', value: mi.needs.join(', ') }] : [])] : []
  useEffect(() => {
    const it = src.data
    if (!it || loaded) return
    const defs = CATEGORY_MAP[it.category]?.fields ?? []
    const attrs = Object.entries(it.attributes ?? {}).filter(([k, v]) => v && !PRIVATE_ATTRIBUTES.has(k) && typeof v === 'string' && v.length < 200)
    setF((x) => ({ ...x, category: it.category, title: `Like: ${it.title}`, origin: it.origin ?? '', destination: it.destination ?? '',
      travelDate: it.startDate && it.startDate.slice(0, 10) >= todayIso() ? it.startDate.slice(0, 10) : '', endDate: '' }))
    setFields(attrs.map(([k, v]) => ({ label: defs.find((d) => d.key === k)?.label ?? k, value: String(v) })))
    setLoaded(true)
  }, [src.data, loaded])
  // AI: fill the form from the agent's words (or a request sent from the Marketplace AI box).
  const fillAi = (p: AiParsed) => {
    setF((x) => ({ ...x, category: p.category ?? x.category, title: p.title ?? x.title, details: p.details ?? x.details, origin: p.origin ?? '', destination: p.destination ?? '',
      travelDate: p.travelDate?.slice(0, 10) ?? '', endDate: p.endDate?.slice(0, 10) ?? '', quantity: p.quantity || 1, adults: p.adults, children: p.children,
      budget: p.budget ? String(p.budget) : '', budgetCurrency: p.currency ?? x.budgetCurrency }))
    if (p.fields.length) setFields(p.fields)
  }
  useEffect(() => {
    if (!fromAi) return
    try { const raw = sessionStorage.getItem(AI_REQUEST_KEY); if (raw) { fillAi(JSON.parse(raw)); sessionStorage.removeItem(AI_REQUEST_KEY) } } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromAi])
  const info = useQuery({ queryKey: ['preq', 'new-info', f.category], queryFn: () => api.get<NewInfo>(`/product-requests/new-info?category=${f.category}`) })
  const i = info.data
  useEffect(() => { if (i && !f.expiryHours) setF((x) => ({ ...x, expiryHours: i.expiryHours })) }, [i, f.expiryHours])
  const cat = CATEGORY_MAP[f.category]
  const save = useMutation({
    mutationFn: () => api.post('/product-requests', { ...f, budget: f.budget ? Number(f.budget) : null, travelDate: f.travelDate || null, endDate: f.endDate || null,
      fromInventoryId: fromId, fields: [...miceFields, ...fields], details: f.details || null, origin: f.origin || null, destination: f.destination || null }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['preq'] }); onClose() },
  })
  const placeMode = (p?: 'city' | 'country' | 'airport') => (p === 'airport' ? 'airport' : p === 'country' ? 'country' : 'city')
  const short = i && i.fee > 0 && i.walletBalance < i.fee
  const formId = useId()
  return (
    <Modal open onClose={onClose} title={fromId ? 'Request a customised offer' : isMice ? 'MICE enquiry' : 'New product request'} size="lg"
      footer={!(fromId && src.isLoading) && <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" form={formId} loading={save.isPending} disabled={!i?.enabled || !!short || !!i?.blocked}><Send className="size-4" /> Send to suppliers</Button></div>}>
      {fromId && src.isLoading ? <Spinner /> : (
        <form id={formId} className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          {!fromId && <AiAskBox onFill={fillAi} />}
          {fromId && src.data && <Notice>Started from <b>{src.data.title}</b>. Change anything you need: every supplier who receives this kind of request will see it.</Notice>}
          <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
            <Select label="Product" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as InventoryCategory })}>
              {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </Select>
            <Input label="What do you need?" required minLength={3} maxLength={200} placeholder={isMice ? 'e.g. 3-day dealer conference in Goa for 120' : 'e.g. 5N Bali honeymoon with private pool villa'} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {cat?.origin && <PlaceInput mode={placeMode(cat.origin.place)} label={cat.origin.label} placeholder={cat.origin.placeholder} value={f.origin} onChange={(v) => setF({ ...f, origin: v })} />}
            {cat?.destination && <PlaceInput mode={placeMode(cat.destination.place)} label={cat.destination.label} placeholder={cat.destination.placeholder} value={f.destination} onChange={(v) => setF({ ...f, destination: v })} />}
            {!cat?.origin && !cat?.destination && <PlaceInput mode="city" label="Place" value={f.destination} onChange={(v) => setF({ ...f, destination: v })} />}
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Input label={cat?.startLabel ?? 'Date'} type="date" min={todayIso()} value={f.travelDate} onChange={(e) => setF({ ...f, travelDate: e.target.value })} />
            {cat?.endLabel && <Input label={cat.endLabel} type="date" min={f.travelDate || todayIso()} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />}
            <Input label={`Quantity (${cat?.unit ?? 'unit'}s)`} type="number" min={1} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Number(e.target.value) })} />
            <Input label="Adults" type="number" min={0} value={f.adults} onChange={(e) => setF({ ...f, adults: Number(e.target.value) })} />
            <Input label="Children" type="number" min={0} value={f.children} onChange={(e) => setF({ ...f, children: Number(e.target.value) })} />
          </div>
          {isMice && (
            <div className="space-y-3 rounded-xl border border-line bg-paper p-3" data-mice-form>
              <p className="text-sm font-semibold">Group details <span className="font-normal text-muted">· MICE suppliers for this city get your enquiry and send quotes</span></p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Select label="Type" value={mi.type} onChange={(e) => setMi({ ...mi, type: e.target.value })}>{MICE_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
                <Input label="Rooms needed" placeholder="e.g. 25 twin, 2 nights" value={mi.rooms} onChange={(e) => setMi({ ...mi, rooms: e.target.value })} />
                <Select label="Hall set-up" value={mi.setup} onChange={(e) => setMi({ ...mi, setup: e.target.value })}>{['Theatre', 'Classroom', 'Cluster', 'U-shape', 'Boardroom', 'Banquet', 'Cocktail', 'No hall'].map((t) => <option key={t}>{t}</option>)}</Select>
              </div>
              <div><p className="label">What you need</p>
                <div className="grid gap-1.5 sm:grid-cols-3">{MICE_NEEDS.map((n) => (
                  <label key={n} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={mi.needs.includes(n)} onChange={() => setMi({ ...mi, needs: mi.needs.includes(n) ? mi.needs.filter((x) => x !== n) : [...mi.needs, n] })} />{n}</label>
                ))}</div>
              </div>
            </div>
          )}
          <Textarea label="Details (anything the supplier should know)" rows={4} maxLength={3000} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })}
            placeholder="Hotel category, meal plan, inclusions, flexibility on dates, special needs…" />
          <div>
            <p className="label">Product details (optional)</p>
            <div className="space-y-2">
              {fields.map((x, k) => (
                <div key={k} className="grid grid-cols-[1fr_2fr_auto] gap-2">
                  <input className="input" placeholder="e.g. Room type" value={x.label} onChange={(e) => setFields(fields.map((y, j) => (j === k ? { ...y, label: e.target.value } : y)))} aria-label="Detail name" />
                  <input className="input" placeholder="e.g. Sea-view villa" value={x.value} onChange={(e) => setFields(fields.map((y, j) => (j === k ? { ...y, value: e.target.value } : y)))} aria-label="Detail value" />
                  <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => setFields(fields.filter((_, j) => j !== k))} aria-label="Remove detail"><Trash2 className="size-4" /></button>
                </div>
              ))}
              {fields.length < 30 && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => setFields([...fields, { label: '', value: '' }])}><Plus className="size-3.5" /> Add a detail</button>}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Budget (optional)" type="number" min={0} value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} />
            <Select label="Budget currency" value={f.budgetCurrency} onChange={(e) => setF({ ...f, budgetCurrency: e.target.value })}>{['INR', 'AED', 'USD'].map((c) => <option key={c}>{c}</option>)}</Select>
            <Input label="Suppliers can answer for (hours)" type="number" min={1} max={i?.maxExpiryHours ?? 168} value={f.expiryHours} onChange={(e) => setF({ ...f, expiryHours: Number(e.target.value) })} />
          </div>
          {i && (
            <div className={cx('rounded-lg border p-3 text-sm', short ? 'border-amber-300 bg-amber-50' : 'border-line bg-paper')}>
              {i.fee > 0
                ? <p><Wallet className="mr-1 inline size-4 text-brand" /> Raising this request <b>holds {money(i.fee, 'INR')}</b> from your wallet (balance {money(i.walletBalance, 'INR')}). It is <b>charged only if you get a confirmed booking</b>; if the request expires, you cancel, or the supplier doesn't confirm, it goes back to your wallet.</p>
                : <p>Raising a request is free.</p>}
              <p className="mt-1 text-xs text-muted">Open requests {i.open} of {i.maxOpen} · today {i.todayCount}{i.dailyCap ? ` of ${i.dailyCap}` : ''} · you can talk to {i.maxInTalks} suppliers at a time per request.</p>
              {short && <p className="mt-1 font-semibold text-amber-800">Not enough in your wallet. <Link to="/app/price-service" className="underline">Top up under Wallet & Services</Link>.</p>}
              {i.blocked && <p className="mt-1 font-semibold text-red-700">{i.blocked}</p>}
            </div>
          )}
          <ErrorNote error={save.error || info.error} />
        </form>
      )}
    </Modal>
  )
}

// ---------------- Supplier ----------------
function Incoming() {
  const q = useQuery({ queryKey: ['preq', 'incoming'], queryFn: () => api.get<Req[]>('/product-requests/incoming'), refetchInterval: 60_000 })
  const [show, setShow] = useState<'open' | 'all'>('open')
  const list = useMemo(() => (q.data ?? []).filter((r) => show === 'all' || (r.status === 'Open' && (!r.myOffer || r.myOffer.status === 'Offered')) || r.myOffer?.status === 'Won'), [q.data, show])
  return (
    <div>
      <PrefsCard />
      <div className="mb-3 flex gap-2 text-sm">
        {(['open', 'all'] as const).map((s) => <button key={s} type="button" onClick={() => setShow(s)} className={cx('rounded-full border px-3 py-1 font-semibold', show === s ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>{s === 'open' ? 'Open & won' : 'All'}</button>)}
      </div>
      {q.isLoading ? <Spinner /> : list.length === 0 ? <Empty title="No requests for you right now">Requests that match your categories and places appear here, with an alert.</Empty>
        : <div className="space-y-4">{list.map((r) => <LinkedCard key={r.id} id={r.id}><SupplierCard r={r} /></LinkedCard>)}</div>}
    </div>
  )
}

function PrefsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['preq', 'prefs'], queryFn: () => api.get<Prefs>('/product-requests/prefs') })
  const [p, setP] = useState<Prefs | null>(null)
  const [place, setPlace] = useState('')
  useEffect(() => { if (q.data && !p) setP(q.data) }, [q.data, p])
  const save = useMutation({ mutationFn: () => api.put<Prefs>('/product-requests/prefs', p), onSuccess: (d) => { setP(d); void qc.invalidateQueries({ queryKey: ['preq'] }) } })
  if (!p) return null
  const toggle = (c: string) => setP({ ...p, categories: p.categories.includes(c) ? p.categories.filter((x) => x !== c) : [...p.categories, c] })
  return (
    <Card className="mb-4" title={<span className="flex items-center gap-2"><MessageSquarePlus className="size-4 text-brand" /> Receive product requests</span>}
      action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate()} disabled={!p.canReceive && p.enabled}>Save</Button>}>
      {!p.canReceive && <Notice tone="amber">{p.why}</Notice>}
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={p.enabled} disabled={!p.canReceive} onChange={(e) => setP({ ...p, enabled: e.target.checked })} /> Send me buyers' requests for these products and places</label>
      <p className="mt-3 mb-1 text-xs font-semibold text-muted uppercase">Products (none ticked = all)</p>
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button key={c.key} type="button" onClick={() => toggle(c.key)} className={cx('inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold', p.categories.includes(c.key) ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>
            <c.icon className="size-3.5" /> {c.label}
          </button>
        ))}
      </div>
      <p className="mt-3 mb-1 text-xs font-semibold text-muted uppercase">Places: cities, states or countries (none = everywhere)</p>
      <div className="flex flex-wrap items-end gap-2">
        {p.places.map((x) => <Badge key={x} tone="brand">{x} <button type="button" onClick={() => setP({ ...p, places: p.places.filter((y) => y !== x) })} aria-label={`Remove ${x}`}><X className="size-3" /></button></Badge>)}
        <div className="w-64"><PlaceInput mode="city" value={place} onChange={setPlace} placeholder="Add a city, state or country" onPick={(v) => { if (v && !p.places.includes(v)) setP({ ...p, places: [...p.places, v] }); setPlace('') }} /></div>
        {place.trim() && <Button size="sm" variant="outline" type="button" onClick={() => { if (!p.places.includes(place.trim())) setP({ ...p, places: [...p.places, place.trim()] }); setPlace('') }}>Add</Button>}
      </div>
      <ErrorNote error={save.error} />
    </Card>
  )
}

function SupplierCard({ r }: { r: Req }) {
  const qc = useQueryClient()
  const { user } = useAuth()
  const mine = r.myOffer
  const [mode, setMode] = useState<'offer' | 'decline' | null>(null)
  const open = r.status === 'Open'
  return (
    <Card title={<span className="flex flex-wrap items-center gap-2"><span className="text-muted">{r.reference}</span> {r.title} {mine ? <Badge tone={OFFER_TONE[mine.status]}>{mine.status === 'Offered' ? (mine.inTalks ? 'Buyer is talking to you' : 'Offer sent') : mine.status}</Badge> : open ? <Badge tone="accent">New</Badge> : <Badge tone="gray">{r.status}</Badge>}</span>}
      action={open && (!mine || mine.status === 'Offered') && (
        <div className="flex gap-2">
          <Button size="sm" variant={mine ? 'outline' : 'accent'} onClick={() => setMode('offer')}>{mine ? 'Change offer' : 'Send a price'}</Button>
          <Button size="sm" variant="ghost" onClick={() => setMode('decline')}>{mine ? 'Withdraw' : 'Decline'}</Button>
        </div>
      )}>
      <p className="mb-2 text-sm text-muted">From <b className="text-ink">{r.buyer}</b>{r.buyerCity ? `, ${r.buyerCity}` : ''} · {open ? `${left(r.expiresAt)} to answer` : r.status}</p>
      <Facts r={r} />
      {mine && mine.status !== 'Declined' && (
        <p className="mt-3 text-sm">Your offer: <b>{money(mine.price, mine.currency)}</b> · {mine.valid ? `valid until ${dateTime(mine.validUntil)}` : mine.status}{mine.note ? ` · ${mine.note}` : ''}</p>
      )}
      {mine?.reason && <p className="mt-1 text-sm text-muted">Your reason: {mine.reason}</p>}
      {mine?.status === 'Won' && <Notice tone="green">You won this request: it is a booking in your Sales. <Link to="/app/sales" className="font-semibold underline">Open Sales</Link></Notice>}
      {mine && (mine.inTalks || mine.status === 'Won') && <Thread requestId={r.id} offer={mine} canWrite />}
      {mode === 'offer' && <OfferModal r={r} currencies={user?.tradeCurrencies ?? ['INR']} onClose={() => setMode(null)} onDone={() => { setMode(null); void qc.invalidateQueries({ queryKey: ['preq'] }); void qc.invalidateQueries({ queryKey: ['todo'] }) }} />}
      {mode === 'decline' && <DeclineModal r={r} withdraw={!!mine} onClose={() => setMode(null)} onDone={() => { setMode(null); void qc.invalidateQueries({ queryKey: ['preq'] }) }} />}
    </Card>
  )
}

function OfferModal({ r, currencies, onClose, onDone }: { r: Req; currencies: string[]; onClose: () => void; onDone: () => void }) {
  const mine = r.myOffer
  const listings = useQuery({ queryKey: ['inventory'], queryFn: () => api.get<Inventory[]>('/inventory') })
  const [f, setF] = useState({ price: mine?.price ? String(mine.price) : '', currency: mine?.currency ?? currencies[0] ?? 'INR', validHours: 48, note: mine?.note ?? '', inventoryId: mine?.inventoryId ? String(mine.inventoryId) : '' })
  const same = (listings.data ?? []).filter((i) => i.category === r.category && i.status === 'Active' && !i.useRateCalendar)
  const save = useMutation({ mutationFn: () => api.post(`/product-requests/${r.id}/offer`, { ...f, price: Number(f.price), inventoryId: f.inventoryId ? Number(f.inventoryId) : null }), onSuccess: onDone })
  return (
    <Modal open onClose={onClose} title={`Your offer for ${r.reference}`}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label={`Total price for ${plural(r.quantity, 'unit')}`} type="number" min={1} step="0.01" required value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
          <Select label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{currencies.map((c) => <option key={c}>{c}</option>)}</Select>
          <Input label="Valid for (hours)" type="number" min={1} value={f.validHours} onChange={(e) => setF({ ...f, validHours: Number(e.target.value) })} />
        </div>
        <Select label="Book it on" value={f.inventoryId} onChange={(e) => setF({ ...f, inventoryId: e.target.value })}
          hint="A custom offer makes a private listing for this buyer when they close the deal. Or pick one of your listings of this product.">
          <option value="">A custom offer (made for this request)</option>
          {same.map((i) => <option key={i.id} value={i.id}>{i.title} ({i.currency})</option>)}
        </Select>
        <Textarea label="What's included (the buyer sees this)" rows={4} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}><Send className="size-4" /> Send offer</Button></div>
      </form>
    </Modal>
  )
}

function DeclineModal({ r, withdraw, onClose, onDone }: { r: Req; withdraw: boolean; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const save = useMutation({ mutationFn: () => api.post(`/product-requests/${r.id}/decline`, { reason }), onSuccess: onDone })
  return (
    <Modal open onClose={onClose} title={withdraw ? `Withdraw your offer for ${r.reference}?` : `Decline ${r.reference}?`} size="sm">
      <Textarea label="Reason (the buyer sees it)" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. No availability on these dates" />
      <ErrorNote error={save.error} />
      <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Back</Button><Button variant="danger" loading={save.isPending} disabled={!reason.trim()} onClick={() => save.mutate()}>{withdraw ? 'Withdraw' : 'Decline'}</Button></div>
    </Modal>
  )
}
