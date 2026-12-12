import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Clapperboard, Download, FileText, MapPin, Music, Plus, ShieldCheck, Ticket, Upload } from 'lucide-react'
import { api, getToken } from '../../lib/api'
import { dateTime, money, plural } from '../../lib/format'
import type { TicketKind, TicketListing, TicketSale, TicketSettings } from '../../lib/types'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Tabs, Textarea, cx } from '../../components/ui'
import { useCheckout } from '../../components/Checkout'
import { TICKET_STATUS, TicketInvoice } from '../../components/TicketInvoice'
import { PlaceInput } from '../../components/PlaceInput'
import { ReportTicketButton } from '../../components/TicketReport'
import { toastError } from '../../components/Dialogs'
import { brandName } from '../../lib/brand'

type Tab = 'browse' | 'selling' | 'purchases'
type PublicSettings = Pick<TicketSettings, 'enabled' | 'feePercent' | 'feePayer' | 'maxPerShow' | 'maxListingsPerMonth' | 'holdHoursAfterShow' | 'stopSalesMinutesBeforeShow' | 'autoPublish' | 'requireDeclaration' | 'sellerCheck' | 'maxValuePerMonth' | 'deleteFilesAfterDays'> & {
  paymentsEnabled: boolean; marketOpen: boolean; sellerVerified: boolean; lastIdNumber?: string | null; idLabel: string; blockedEvents: string[]
}

/** The blocked word found in the ticket text (same rule as the server: whole words, any case). */
export function blockedIn(words: string[], ...texts: (string | null | undefined)[]) {
  const text = texts.filter(Boolean).join(' ')
  return words.find((w) => new RegExp(`(?<![A-Za-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'i').test(text)) ?? null
}

/** Opens a private file (ticket) that needs the agent's sign-in. */
export async function openPrivateFile(url: string) {
  const res = await fetch(`/api${url}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
  if (!res.ok) { toastError((await res.json().catch(() => null))?.message ?? 'Could not open the file.'); return }
  const blob = await res.blob()
  window.open(URL.createObjectURL(blob), '_blank')
}

export const KindIcon = ({ kind, className }: { kind: TicketKind; className?: string }) => kind === 'Movie' ? <Clapperboard className={className} /> : <Music className={className} />

/** Highest price a seller may ask so the buyer's total stays at or below the printed price. */
export function maxPrice(face: number, s: { feePercent: number; feePayer: string }) {
  const share = s.feePayer === 'Buyer' ? s.feePercent / 100 : s.feePayer === 'Split' ? s.feePercent / 200 : 0
  return Math.floor((face / (1 + share)) * 100) / 100
}

/** Movie and event ticket resale: sell unused tickets at or below the printed price; buy others' safely. */
export default function Tickets() {
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) ?? 'browse'
  const settings = useQuery({ queryKey: ['tickets', 'settings'], queryFn: () => api.get<PublicSettings>('/tickets/settings') })
  const [selling, setSelling] = useState(false)
  if (!settings.data) return <Spinner />
  const s = settings.data
  return (
    <>
      <PageHeader title="Movie & event tickets" subtitle="Can't use a ticket? Resell it to other agents and travellers instead of losing it. Never above the printed price."
        action={s.enabled && s.marketOpen && <Button onClick={() => setSelling(true)}><Plus className="size-4" /> Resell a ticket</Button>} />
      {!s.enabled ? <Notice tone="amber">Ticket resale is switched off.</Notice> : !s.marketOpen ? <Notice tone="amber">Ticket resale isn't open in your market yet.</Notice> : (
        <Notice>
          <span className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0" />
            <span>No black-market prices: resale is allowed only <b>at or below the printed ticket price</b>, with the original ticket or invoice attached, and only for tickets the organiser allows to be transferred (no name / ID check at entry). Buyers' money is held until they confirm the ticket worked (or {s.holdHoursAfterShow}h after the show).
              {s.blockedEvents.length > 0 && <span className="mt-1 block text-xs" data-blocked-events>Not allowed for resale: {s.blockedEvents.join(', ')}.</span>}</span></span>
        </Notice>
      )}
      <div className="mt-4"><Tabs value={tab} onChange={(t) => setParams({ tab: t })} tabs={[{ value: 'browse', label: 'Buy tickets' }, { value: 'selling', label: 'My resale listings' }, { value: 'purchases', label: 'My purchases' }]} /></div>
      <div className="mt-5">
        {tab === 'browse' && <Browse s={s} />}
        {tab === 'selling' && <Selling onNew={() => setSelling(true)} />}
        {tab === 'purchases' && <Purchases />}
      </div>
      {selling && <SellModal s={s} onClose={() => setSelling(false)} onDone={() => { setSelling(false); setParams({ tab: 'selling' }) }} />}
    </>
  )
}

function Browse({ s }: { s: PublicSettings }) {
  const qc = useQueryClient()
  const [kind, setKind] = useState<'' | TicketKind>('')
  const [city, setCity] = useState('')
  const { data, isLoading, error } = useQuery({ queryKey: ['tickets', 'browse', kind, city], queryFn: () => api.get<TicketListing[]>(`/tickets?${new URLSearchParams({ ...(kind ? { kind } : {}), ...(city ? { city } : {}) })}`) })
  const checkout = useCheckout(() => { void qc.invalidateQueries({ queryKey: ['tickets'] }) })
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        {(['', 'Movie', 'Event'] as const).map((k) => (
          <button key={k} onClick={() => setKind(k)} className={cx('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold', kind === k ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>
            {k ? <KindIcon kind={k} className="size-4" /> : <Ticket className="size-4" />} {k ? (k === 'Movie' ? 'Movies' : 'Events') : 'All'}
          </button>
        ))}
        <PlaceInput mode="city" className="w-48" placeholder="City" value={city} onChange={setCity} />
      </div>
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : !data?.length ? <Empty title="No tickets for resale right now" /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((l) => (
            <div key={l.id} className="card flex flex-col p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-xs font-semibold text-accent"><KindIcon kind={l.kind} className="size-3.5" /> {l.kind}</span>
                {l.savingsPercent > 0 && <Badge tone="green">{l.savingsPercent}% below printed price</Badge>}
              </div>
              <h3 className="mt-1 font-semibold">{l.title}</h3>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted"><MapPin className="size-3.5" /> {l.venue}, {l.city}</p>
              <p className="text-xs font-semibold">{dateTime(l.showAt)}</p>
              <p className="text-xs text-muted">{l.quantity} ticket{l.quantity > 1 ? 's' : ''}{l.seatInfo ? ` · ${l.seatInfo}` : ''}</p>
              {l.notes && <p className="mt-1 line-clamp-2 text-xs text-muted italic">"{l.notes}"</p>}
              <div className="mt-auto flex items-end justify-between gap-2 border-t border-line pt-3">
                <div>
                  <p className="text-[11px] text-muted line-through">{money(l.facePrice, l.currency)} printed</p>
                  <p className="text-lg font-bold text-brand">{money(l.buyerTotal, l.currency)}</p>
                  <p className="text-[11px] text-muted">for {l.quantity}{l.buyerFee > 0 ? ` · incl. ${money(l.buyerFee, l.currency)} fee` : ''} · by {l.sellerName}</p>
                  {!l.isOwn && <ReportTicketButton listingId={l.id} eventName={l.title} />}
                </div>
                {l.isOwn ? <Badge tone="gray">Your listing</Badge> :
                  <Button variant="accent" size="sm" disabled={!s.paymentsEnabled} loading={checkout.busy} onClick={() => void checkout.start(`/tickets/${l.id}/buy`, {})}>Buy</Button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {checkout.element}
      <p className="mt-4 text-xs text-muted">After payment you can download the ticket under "My purchases". Sales close {s.stopSalesMinutesBeforeShow} minutes before the show.</p>
    </>
  )
}

const LISTING_STATUS: Record<TicketListing['status'], { label: string; tone: 'green' | 'amber' | 'red' | 'gray' | 'blue' }> = {
  PendingReview: { label: 'Waiting for review', tone: 'amber' }, Live: { label: 'Live', tone: 'green' }, Sold: { label: 'Sold', tone: 'blue' },
  Expired: { label: 'Expired', tone: 'gray' }, Rejected: { label: 'Not approved', tone: 'red' }, Withdrawn: { label: 'Withdrawn', tone: 'gray' }, Removed: { label: 'Removed', tone: 'red' },
}

function Selling({ onNew }: { onNew: () => void }) {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['tickets', 'mine'], queryFn: () => api.get<TicketListing[]>('/tickets/mine') })
  const withdraw = useMutation({ mutationFn: (id: number) => api.post(`/tickets/${id}/withdraw`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ['tickets'] }) })
  if (isLoading) return <Spinner />
  if (!data?.length) return <Empty title="You haven't listed any tickets" action={<Button onClick={onNew}><Plus className="size-4" /> Resell a ticket</Button>}>Bought a movie or event ticket you can't use? List it here instead of losing the money.</Empty>
  return (
    <Card className="overflow-hidden">
      <ErrorNote error={withdraw.error} />
      <div className="-mx-5 -my-5 overflow-x-auto">
        <table className="table">
          <thead><tr><th>Ticket</th><th>Show</th><th className="text-right">Printed</th><th className="text-right">Your price</th><th>Status</th><th>Payment</th><th></th></tr></thead>
          <tbody>{data.map((l) => (
            <tr key={l.id}>
              <td><span className="flex items-center gap-1.5 font-semibold"><KindIcon kind={l.kind} className="size-4 text-accent" /> {l.title}</span><span className="text-xs text-muted">{l.quantity} × · {l.venue}, {l.city}</span></td>
              <td className="text-sm whitespace-nowrap">{dateTime(l.showAt)}</td>
              <td className="text-right text-sm tabular-nums text-muted">{money(l.facePrice, l.currency)}</td>
              <td className="text-right font-semibold tabular-nums">{money(l.price, l.currency)}</td>
              <td><Badge tone={LISTING_STATUS[l.status].tone}>{LISTING_STATUS[l.status].label}</Badge>{l.reviewNote && <p className="text-[11px] text-muted">{l.reviewNote}</p>}</td>
              <td className="text-xs">{l.sale ? <>
                <Badge tone={TICKET_STATUS[l.sale.status].tone}>{TICKET_STATUS[l.sale.status].label}</Badge>
                <p className="mt-0.5">You get {money(l.sale.sellerPayout, l.currency)}{l.sale.payoutStatus === 'Settled' ? ' · paid out' : l.sale.payoutStatus === 'Pending' ? ' · payout due' : ''}</p>
                {l.sale.disputeReason && <p className="text-amber-700">Buyer: {l.sale.disputeReason}</p>}
                <Link to={`/print/ticket/${l.sale.reference}`} target="_blank" className="font-semibold text-brand underline">Invoice</Link>
              </> : '—'}</td>
              <td className="text-right whitespace-nowrap">
                {l.fileDeleted ? <span className="text-[11px] text-muted" title="Deleted after the show (privacy)">File deleted</span>
                  : <Button size="sm" variant="ghost" title="View ticket" onClick={() => void openPrivateFile(`/tickets/${l.id}/file`)}><FileText className="size-4" /></Button>}
                {(l.status === 'Live' || l.status === 'PendingReview') && <Button size="sm" variant="ghost" onClick={() => withdraw.mutate(l.id)}>Withdraw</Button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </Card>
  )
}

function Purchases() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['tickets', 'purchases'], queryFn: () => api.get<TicketSale[]>('/tickets/purchases') })
  const [report, setReport] = useState<TicketSale | null>(null)
  const [reason, setReason] = useState('')
  const confirm = useMutation({ mutationFn: (ref: string) => api.post(`/tickets/sales/${ref}/confirm`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ['tickets'] }) })
  const dispute = useMutation({ mutationFn: () => api.post(`/tickets/sales/${report!.reference}/dispute`, { reason }), onSuccess: () => { setReport(null); setReason(''); void qc.invalidateQueries({ queryKey: ['tickets'] }) } })
  if (isLoading) return <Spinner />
  if (!data?.length) return <Empty title="No ticket purchases yet" />
  return (
    <div className="space-y-3">
      <ErrorNote error={confirm.error} />
      {data.map((x) => (
        <div key={x.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="flex items-center gap-1.5 font-semibold"><KindIcon kind={x.kind} className="size-4 text-accent" /> {x.title}</p>
            <p className="text-xs text-muted">{x.venue}, {x.city} · {dateTime(x.showAt)} · {plural(x.quantity, 'ticket')}{x.seatInfo ? ` · ${x.seatInfo}` : ''}</p>
            <p className="text-xs">Paid {money(x.total, x.currency)} · <span className="font-mono">{x.reference}</span> · from {x.sellerName}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={TICKET_STATUS[x.status].tone}>{TICKET_STATUS[x.status].label}</Badge>
            {x.canDownload && <Button size="sm" onClick={() => void openPrivateFile(`/tickets/sales/${x.reference}/file`)}><Download className="size-3.5" /> Ticket</Button>}
            <Link to={`/print/ticket/${x.reference}`} target="_blank" className="text-sm font-semibold text-brand underline">Invoice</Link>
            {x.status === 'Paid' && <>
              <Button size="sm" variant="success" onClick={() => confirm.mutate(x.reference)} loading={confirm.isPending && confirm.variables === x.reference}><CheckCircle2 className="size-3.5" /> It worked</Button>
              <Button size="sm" variant="ghost" onClick={() => setReport(x)}><AlertTriangle className="size-3.5" /> Problem</Button>
            </>}
          </div>
        </div>
      ))}
      <Modal open={!!report} onClose={() => setReport(null)} title="Report a problem" size="sm">
        <p className="text-sm text-muted">The seller's payment stays on hold while {brandName()} checks. If the ticket didn't work, you'll be refunded.</p>
        <Textarea label="What happened?" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. QR code already used at the gate" />
        <ErrorNote error={dispute.error} />
        <Button className="mt-3 w-full" variant="danger" onClick={() => dispute.mutate()} loading={dispute.isPending}>Report problem</Button>
      </Modal>
    </div>
  )
}

function SellModal({ s, onClose, onDone }: { s: PublicSettings; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ kind: 'Movie' as TicketKind, title: '', venue: '', city: '', showAt: '', seatInfo: '', quantity: '1', bookingRef: '', facePrice: '', price: '', notes: '', sellerIdNumber: s.lastIdNumber ?? '' })
  const [declared, setDeclared] = useState(false)
  const blocked = blockedIn(s.blockedEvents, f.title, f.venue, f.notes, f.seatInfo)
  const notVerified = s.sellerCheck === 'Verified' && !s.sellerVerified
  const [file, setFile] = useState<{ fileId: string; name: string } | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const upload = useMutation({
    mutationFn: (fl: File) => { const fd = new FormData(); fd.append('file', fl); return api.post<{ fileId: string; name: string }>('/tickets/upload', fd) },
    onSuccess: setFile,
  })
  const face = Number(f.facePrice || 0)
  const cap = face > 0 ? maxPrice(face, s) : 0
  const price = Number(f.price || 0)
  const fee = Math.round(price * s.feePercent) / 100
  const buyerFee = s.feePayer === 'Buyer' ? fee : s.feePayer === 'Split' ? Math.round(fee * 50) / 100 : 0
  const payout = price - (fee - buyerFee)
  const tooHigh = price > cap && face > 0
  const save = useMutation({
    mutationFn: () => api.post('/tickets', { ...f, quantity: Number(f.quantity), facePrice: face, price, showAt: new Date(f.showAt).toISOString(), fileId: file?.fileId, currency: 'INR', declaredTransferable: declared }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['tickets'] }); onDone() },
  })
  return (
    <Modal open onClose={onClose} title="Resell a ticket" size="lg">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        {notVerified && <Notice tone="amber">Only verified agencies can resell tickets. Send your company documents on <Link className="font-semibold underline" to="/app/trust">Trust &amp; verification</Link> first.</Notice>}
        <div className="flex gap-2">
          {(['Movie', 'Event'] as const).map((k) => (
            <button type="button" key={k} onClick={() => setF({ ...f, kind: k })} className={cx('flex flex-1 items-center justify-center gap-2 rounded-lg border p-3 text-sm font-semibold', f.kind === k ? 'border-brand bg-brand-light text-brand' : 'border-line')}>
              <KindIcon kind={k} className="size-5" /> {k} ticket
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={f.kind === 'Movie' ? 'Movie name' : 'Event name'} value={f.title} onChange={set('title')} required />
          <Input label="Show date & time" type="datetime-local" value={f.showAt} onChange={set('showAt')} required />
          <Input label="Venue / theatre" value={f.venue} onChange={set('venue')} required />
          <Input label="City" value={f.city} onChange={set('city')} required />
          <Input label="Seats / section" value={f.seatInfo} onChange={set('seatInfo')} placeholder="e.g. Gold, H 11-12" />
          <Select label="Number of tickets" value={f.quantity} onChange={set('quantity')}>
            {Array.from({ length: s.maxPerShow }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}
          </Select>
        </div>
        {blocked && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800" data-blocked-warning>Tickets for <b>"{blocked}"</b> events can't be resold on {brandName()}: the organiser doesn't allow resale.</div>}
        <div className="rounded-lg border border-line p-3">
          <p className="label">Original ticket or invoice (required)</p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-brand">
              <Upload className="size-4" /> {file ? 'Replace file' : 'Upload PDF or photo'}
              <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
            </label>
            {upload.isPending && <span className="text-sm text-muted">Uploading…</span>}
            {file && <span className="flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="size-4" /> {file.name}</span>}
          </div>
          <p className="mt-1 text-xs text-muted">Kept private: only the buyer gets it, after paying. The same ticket can't be listed twice.</p>
          <ErrorNote error={upload.error} />
          <Input className="mt-3" label="Booking ID on the ticket" value={f.bookingRef} onChange={set('bookingRef')} required placeholder="e.g. BMS8812345" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={`Printed price for ${plural(Number(f.quantity), 'ticket')} (₹)`} type="number" min={1} step="0.01" value={f.facePrice} onChange={set('facePrice')} required hint="Total as shown on the ticket / invoice" />
          <Input label="Your selling price (₹)" type="number" min={1} step="0.01" value={f.price} onChange={set('price')} required
            hint={face > 0 ? `Up to ${money(cap)}${cap < face ? ` (so the buyer's total with fee stays within ${money(face)})` : ''}` : 'At or below the printed price'} />
        </div>
        {price > 0 && (
          <div className={cx('rounded-lg p-3 text-sm', tooHigh ? 'bg-red-50 text-red-800' : 'bg-paper')}>
            {tooHigh ? <>That's above the allowed {money(cap)}. Resale above the printed price isn't allowed.</> :
              <>Buyer pays <b>{money(price + buyerFee)}</b>{buyerFee > 0 && ` (incl. ${money(buyerFee)} fee)`} · you receive <b>{money(payout)}</b>{fee - buyerFee > 0 && ` (after ${money(fee - buyerFee)} fee)`}.</>}
          </div>
        )}
        <Textarea label="Note for buyers (optional)" rows={2} value={f.notes} onChange={set('notes')} placeholder="e.g. Can't travel that day" />
        {s.sellerCheck === 'IdNumber' && (
          <Input label={`Your ${s.idLabel} (seller check)`} value={f.sellerIdNumber} onChange={set('sellerIdNumber')} required placeholder={s.idLabel === 'PAN' ? 'ABCDE1234F' : ''}
            hint="Seen only by the network4Travel team; never shown to buyers." />
        )}
        {s.requireDeclaration && (
          <label className="flex items-start gap-2 rounded-lg border border-line p-3 text-sm" data-declaration>
            <input type="checkbox" className="mt-0.5 size-4 accent-brand" checked={declared} onChange={(e) => setDeclared(e.target.checked)} />
            <span>I confirm the organiser allows this ticket to be transferred, no name or ID is checked at entry, and I own it. I am responsible if the organiser refuses it; the buyer then gets a refund from the held payment.</span>
          </label>
        )}
        <ErrorNote error={save.error} />
        <p className="text-xs text-muted">{s.autoPublish ? 'Your ticket goes live straight away.' : `${brandName()} reviews each ticket before it goes live.`} Limit: {s.maxPerShow} tickets per show, {s.maxListingsPerMonth} listings a month{s.maxValuePerMonth > 0 ? `, ${money(s.maxValuePerMonth)} printed value a month` : ''}. The ticket file is deleted {s.deleteFilesAfterDays} days after the show.</p>
        <Button type="submit" className="w-full" loading={save.isPending} disabled={!file || tooHigh || !!blocked || notVerified || (s.requireDeclaration && !declared)}>List ticket for resale</Button>
      </form>
    </Modal>
  )
}

/** Printable resale invoice for the agent buyer or seller. */
export function TicketInvoicePage({ reference }: { reference: string }) {
  const { data, error } = useQuery({ queryKey: ['tickets', 'sale', reference], queryFn: () => api.get<TicketSale>(`/tickets/sales/${reference}`) })
  if (!data) return error ? <div className="p-6"><ErrorNote error={error} /></div> : <Spinner />
  return (
    <div className="mx-auto max-w-2xl p-6">
      <div className="mb-4 flex justify-end print:hidden"><Button onClick={() => window.print()}>Print</Button></div>
      <TicketInvoice sale={data} />
    </div>
  )
}
