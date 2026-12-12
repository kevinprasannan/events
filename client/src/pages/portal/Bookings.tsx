import { useEffect, useState } from 'react'
import { TicketList } from '../../components/Event'
import { ManualRulesNote, PaymentClaims, PaymentProofForm, useManualRules } from '../../components/PaymentProof'
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CreditCard, FileText, Mail, MessageCircle, Paperclip, Phone, Receipt, Search, Upload } from 'lucide-react'
import { useCheckout, type PaymentConfig } from '../../components/Checkout'
import { ChatPanel, PLATFORM_NOTICE } from '../../components/ChatPanel'
import { SIDE, SideBand, SideChip, sideOf } from '../../components/BookingSide'
import { CorrectionRequestBox } from '../../components/BookingCorrections'
import { ManualBookingsCard, OfflineActions } from '../../components/OfflineDeals'
import { ChangesBox, PendingChangesCard } from '../../components/BookingChanges'
import { VisaTracker } from '../../components/Visa'
import { TravellerDocsBox } from '../../components/TravellerDocs'
import { Link, useSearchParams } from 'react-router-dom'
import { api, qs } from '../../lib/api'
import { categoryIcon } from '../../lib/categories'
import { AirssistBox } from '../../components/AirportServices'
import { AirportzoBox } from '../../components/Airportzo'
import { Sports365Box } from '../../components/Sports365'
import { TIER_LABELS, date, money } from '../../lib/format'
import type { Booking } from '../../lib/types'
import { ToRateCard } from '../../components/Sla'
import { Badge, Button, ButtonLink, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, StatusBadge, Tabs, Textarea, cx } from '../../components/ui'
import { FlightJourney, withoutJourney } from '../../components/FlightJourney'
import { confirmBox } from '../../components/Dialogs'
import { PremiumBadge } from '../../components/PremiumBadge'
import { BookingFx } from '../../lib/fx'
import { BookingTimeline } from '../../components/BookingTimeline'
import { BookingChecklist } from '../../components/TripChecklist'
import { BookingRewards } from '../../components/Rewards'

type Scope = 'trips' | 'upcoming' | 'sales' | 'cancellations'

const META: Record<Scope, { title: string; subtitle: string; empty: string }> = {
  trips: { title: 'My Trips', subtitle: 'Everything you have booked: from connected suppliers and in-house.', empty: 'No trips yet. Book from the network or your own inventory.' },
  upcoming: { title: 'Upcoming Trips', subtitle: 'Confirmed bookings with a travel date ahead.', empty: 'No upcoming trips.' },
  sales: { title: 'Sales', subtitle: 'Bookings other agents made on your inventory, and orders from your own websites and API. Confirm offline requests here.', empty: 'No sales yet. Share your inventory with agents to start selling.' },
  cancellations: { title: 'My Cancellations', subtitle: 'Cancelled, rejected and cancellation-requested bookings, for purchases and sales.', empty: 'No cancellations.' },
}

type BookingTab = 'action' | 'pending' | 'confirmed' | 'closed' | 'all'
interface BookingPage { items: Booking[]; total: number; page: number; pageSize: number; counts: Record<BookingTab, number> }
const PAGE_SIZE = 25
const TAB_LABEL: Record<BookingTab, string> = { action: 'Needs action', pending: 'Pending', confirmed: 'Confirmed', closed: 'Cancelled & rejected', all: 'All' }

export default function Bookings({ scope }: { scope: Scope }) {
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(sp.get('q') ?? '')
  // The same page serves Trips and Sales: follow ?q= links (To-do, alerts) when the route changes.
  useEffect(() => { setQ(sp.get('q') ?? '') }, [sp, scope])
  // Status tabs + paging (27 Nov 2026, design review: Sales was ~20,000 px on a phone): 25 at a time with "Load more"; the counts come
  // with each page (GET /bookings?page=&pageSize=&tab=). Upcoming and Cancellations are short lists already, so they page without tabs.
  const tabbed = scope === 'trips' || scope === 'sales'
  const tabParam = sp.get('tab') as BookingTab | null
  const tab: BookingTab = tabbed && tabParam && tabParam in TAB_LABEL ? tabParam : 'all'
  const setTab = (t: BookingTab) => { const n = new URLSearchParams(sp); if (t === 'all') n.delete('tab'); else n.set('tab', t); setSp(n, { replace: true }) }
  const { data, isLoading, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['bookings', scope, q, tab],
    queryFn: ({ pageParam }) => api.get<BookingPage>(`/bookings${qs({ scope, q, tab, page: pageParam, pageSize: PAGE_SIZE })}`),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
  })
  const items = data?.pages.flatMap((p) => p.items) ?? []
  const first = data?.pages[0]
  const meta = META[scope]

  return (
    <>
      <PageHeader title={meta.title} subtitle={meta.subtitle} action={scope === 'sales' ? <ButtonLink to="/app/manual-booking" variant="outline" size="sm">+ Manual booking</ButtonLink> : undefined} />
      {scope === 'trips' && <ToRateCard />}
      <div className="relative mb-4 max-w-sm">
        <Search className="absolute top-2.5 left-3 size-4 text-muted" />
        <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search reference, product or customer" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ErrorNote error={error} />
      {(scope === 'trips' || scope === 'upcoming') && <PendingChangesCard />}
      {tabbed && first && (
        <div data-booking-tabs>
          <Tabs value={tab} onChange={setTab} tabs={(Object.keys(TAB_LABEL) as BookingTab[]).map((t) => ({
            value: t,
            label: <span className="flex items-center gap-1.5" data-booking-tab={t}>{TAB_LABEL[t]}<span className={cx('rounded-full px-1.5 text-xs font-bold tabular-nums', t === 'action' && first.counts[t] > 0 ? 'bg-red-600 text-white' : 'bg-paper text-muted')} data-count>{first.counts[t] ?? 0}</span></span>,
          }))} />
        </div>
      )}
      {isLoading ? <Spinner /> : <BookingTable bookings={items} empty={tab === 'all' ? meta.empty : `Nothing under "${TAB_LABEL[tab]}".`} />}
      {first && items.length > 0 && (
        <div className="mt-3 flex flex-col items-center gap-2" data-booking-paging>
          <p className="text-xs text-muted" data-shown>Showing {items.length} of {first.total}</p>
          {hasNextPage && <Button variant="outline" loading={isFetchingNextPage} onClick={() => void fetchNextPage()} data-load-more>Load more</Button>}
        </div>
      )}
      {scope === 'trips' && <ManualBookingsCard />}
    </>
  )
}

export function BookingTable({ bookings, empty, bare }: { bookings: Booking[]; empty: string; bare?: boolean }) {
  const [sp] = useSearchParams()
  const [open, setOpen] = useState<Booking | null>(null)
  // A notification link (?booking=ID[&chat=1]) opens that booking, scrolled to its chat.
  const linked = Number(sp.get('booking')) || null
  useEffect(() => {
    if (!linked) return
    let gone = false
    api.get<Booking>(`/bookings/${linked}`).then((b) => {
      if (gone) return
      setOpen(b)
      if (sp.get('chat') === '1') setTimeout(() => document.getElementById('booking-chat')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 500)
    }).catch(() => { /* not this agency's booking */ })
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked])
  if (!bookings.length) return bare ? <p className="p-5 text-sm text-muted">{empty}</p> : <Empty title="Nothing here yet">{empty}</Empty>

  return (
    <>
      {/* Phones: one card per booking, everything visible without sliding sideways. */}
      <div className={cx('divide-y divide-line md:hidden', !bare && 'card overflow-hidden')}>
        {bookings.map((b) => {
          const Icon = categoryIcon(b.category)
          return (
            <button type="button" key={b.id} onClick={() => setOpen(b)} className={cx('block w-full px-4 py-3 text-left active:bg-paper', SIDE[sideOf(b)].edge)}>
              <div className="flex items-start gap-3">
                <Icon className="mt-0.5 size-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-snug">{b.inventoryTitle}</p>
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted"><SideChip side={sideOf(b)} compact />{b.webOrder ? <WebOrderChip b={b} /> : b.source === 'InHouse' ? 'In-house' : <>{b.isSeller ? 'to' : 'from'} {b.isSeller ? b.buyer.agencyName : b.seller.agencyName} <PremiumBadge id={b.isSeller ? b.buyer.id : b.seller.id} compact /></>}</p>
                </div>
                <span className="text-right text-sm font-bold whitespace-nowrap tabular-nums">{money(b.totalAmount, b.currency)}<span className="block text-xs font-normal text-muted">{b.quantity} × {money(b.unitPrice, b.currency)}</span></span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-7 text-xs">
                <StatusBadge status={b.status} />
                {b.cancellationRequested && <Badge tone="red">Cancel requested</Badge>}
                <PaymentBadge b={b} />
                <span className="ml-auto text-muted">Travel {date(b.travelDate)}</span>
              </div>
              <p className="mt-1 pl-7 font-mono text-[11px] text-brand">{b.reference} · <span className="font-sans text-muted">{date(b.createdAt)}</span></p>
            </button>
          )
        })}
      </div>
      <div className={cx('max-md:hidden', bare ? 'overflow-x-auto' : 'table-wrap')}>
        <table className="table">
          <thead>
            <tr><th>Reference</th><th>Product</th><th>Counterparty</th><th>Travel</th><th className="text-right">Amount</th><th>Status</th></tr>
          </thead>
          <tbody>
            {bookings.map((b) => {
              const Icon = categoryIcon(b.category)
              return (
                <tr key={b.id} className="cursor-pointer hover:bg-paper/50" onClick={() => setOpen(b)}>
                  <td className={cx('font-mono text-xs font-semibold text-brand', SIDE[sideOf(b)].edge)}>{b.reference}<div className="font-sans font-normal text-muted">{date(b.createdAt)}</div></td>
                  <td className="min-w-48"><div className="flex items-start gap-2"><Icon className="mt-0.5 size-4 shrink-0 text-muted" /><span>{b.inventoryTitle}<span className="block text-xs text-muted">{b.quantity} × {money(b.unitPrice, b.currency)}</span></span></div></td>
                  <td className="whitespace-nowrap">
                    {b.webOrder ? <WebOrderChip b={b} /> : b.source === 'InHouse' ? <SideChip side="own" /> : (
                      <>{b.isSeller ? b.buyer.agencyName : b.seller.agencyName} <PremiumBadge id={b.isSeller ? b.buyer.id : b.seller.id} compact /><span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted"><SideChip side={sideOf(b)} />{b.isSeller ? 'Buyer' : 'Seller'}</span></>
                    )}
                  </td>
                  <td className="whitespace-nowrap">{date(b.travelDate)}</td>
                  <td className="text-right font-semibold whitespace-nowrap tabular-nums">{b.webOrder ? <>{money(b.webOrder.total, b.webOrder.currency)}<span className="block text-xs font-normal text-muted">cost {money(b.totalAmount, b.currency)}</span></> : money(b.totalAmount, b.currency)}</td>
                  <td>
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={b.status} />
                      {b.cancellationRequested && <Badge tone="red">Cancel requested</Badge>}
                      <PaymentBadge b={b} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {open && <BookingDetail booking={open} onClose={() => setOpen(null)} onChange={setOpen} />}
    </>
  )
}

export function PaymentBadge({ b }: { b: Booking }) {
  if (b.paymentMethod !== 'Direct' || b.status === 'Rejected') return null
  if (b.paymentStatus === 'Paid') return <Badge tone="green">Paid{b.paidVia === 'Online' ? ' online' : ''}</Badge>
  if (b.paymentStatus === 'Requested') return <Badge tone="accent">Payment requested</Badge>
  return <Badge tone="amber">Payment pending</Badge>
}

function ContactCard({ b }: { b: Booking }) {
  const c = b.counterparty
  if (!c) return null
  const wa = c.phone.replace(/\D/g, '')
  const waNumber = wa.length === 10 ? `91${wa}` : wa
  const msg = encodeURIComponent(`Hi ${c.contactName}, regarding Marketplace4Travel booking ${b.reference} (${b.inventoryTitle}).`)
  return (
    <div className="rounded-lg border border-line p-4">
      <p className="label">{b.isSeller ? 'Buyer contact' : 'Seller contact'}</p>
      <p className="font-semibold">{c.agencyName} <PremiumBadge id={b.isSeller ? b.buyer.id : b.seller.id} /> <span className="text-sm font-normal text-muted">· {c.contactName}, {c.city}</span></p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-brand"><Phone className="size-3.5" /> {c.phone}</a>
        <a href={`https://wa.me/${waNumber}?text=${msg}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-brand"><MessageCircle className="size-3.5 text-[#25D366]" /> WhatsApp</a>
        <a href={`mailto:${c.email}?subject=${encodeURIComponent('Booking ' + b.reference)}`} className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-brand"><Mail className="size-3.5" /> {c.email}</a>
      </div>
    </div>
  )
}

function PaymentPanel({ b, onChange }: { b: Booking; onChange: (b: Booking) => void }) {
  const qc = useQueryClient()
  const payCfg = useQuery({ queryKey: ['payments', 'config'], queryFn: () => api.get<PaymentConfig>('/payments/config') })
  const [mark, setMark] = useState(false)
  const [via, setVia] = useState<'Offline' | 'Online'>('Offline')
  const [ref, setRef] = useState('')
  const left = Math.max(0, b.totalAmount - (b.paymentStatus === 'Paid' ? b.totalAmount : b.paidAmount ?? 0))
  const [amt, setAmt] = useState(String(left))
  const [report, setReport] = useState(false)
  const after = (u: Booking) => { onChange(u); setMark(false); setReport(false); void qc.invalidateQueries({ queryKey: ['bookings'] }) }
  const [reason, setReason] = useState('')
  const rules = useManualRules(mark ? `b:${b.id}` : null).data
  const markPaid = useMutation({ mutationFn: () => api.post<Booking>(`/bookings/${b.id}/payment/mark-paid`, { via, reference: ref, amount: Number(amt) || null, reason: reason || null }),
    onSuccess: (u) => { after(u); void qc.invalidateQueries({ queryKey: ['payment-claims'] }) } })
  const requestPay = useMutation({ mutationFn: () => api.post<Booking>(`/bookings/${b.id}/payment/request`), onSuccess: after })
  const checkout = useCheckout(() => { void api.get<Booking>(`/bookings/${b.id}`).then(onChange) })

  if (b.paymentMethod !== 'Direct') {
    return b.paymentMethod === 'Credit' ? <p className="text-sm text-muted"><CreditCard className="mr-1 inline size-4" />Charged to the buyer's credit account.</p> : null
  }
  const closed = b.status === 'Cancelled' || b.status === 'Rejected'
  // Owner, 24 Nov 2026 ("booked the ticket still asking payment"): a Request only booking takes no money until the seller answers
  // (accepts, asks for payment or sends a link); same rule as MarketService.AwaitingSellerAnswer on the server.
  const awaitingSeller = (b.bookingMode === 'RequestOnly' || !!b.overCredit) && b.status === 'Pending' && !b.payOnline && b.paymentStatus !== 'Requested' && !b.paymentLink
  const online = !!b.sellerGateway || (!!payCfg.data?.enabled && b.currency === 'INR')
  const [link, setLink] = useState(b.paymentLink ?? '')
  const saveLink = useMutation({ mutationFn: () => api.put<Booking>(`/bookings/${b.id}/payment-link`, { link: link || null }), onSuccess: after })
  if (awaitingSeller && !b.isSeller) return (
    <div className="space-y-2" data-awaiting-seller>
      <div className="flex flex-wrap items-center gap-2"><Badge tone="gray">No payment yet</Badge><span className="text-sm font-semibold">{money(b.totalAmount, b.currency)}</span></div>
      <p className="text-sm text-muted">{b.overCredit ? `${b.heldReason ? `${b.heldReason}, so it went as a request.` : 'This was more than your credit with the seller, so it went as a request.'} ` : 'This is a booking request. '}The seller accepts it first (or sends a new price); you pay after that, and you'll be told.</p>
    </div>
  )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <PaymentBadge b={b} />
        <span className="text-sm font-semibold">{money(b.totalAmount, b.currency)}</span>
        {b.overCredit && <Badge tone="amber">{b.heldReason ? `${b.heldReason}: request, paid separately` : "Over the buyer's credit: request, paid separately"}</Badge>}
        {!!b.advanceUsed && b.advanceUsed > 0 && <Badge tone="green"><span data-paid-topup>Paid from the top-up balance ({money(b.advanceUsed, b.currency)})</span></Badge>}
        {b.paymentStatus !== 'Paid' && (b.paidAmount ?? 0) > 0 && <span className="text-xs text-muted">paid {money(b.paidAmount!, b.currency)} · <b className="text-ink">{money(left, b.currency)} still to pay</b></span>}
        {b.sellerGateway && b.paymentStatus !== 'Paid' && <Badge tone="green">Pays to the seller's {b.sellerGateway}</Badge>}
        {b.paymentStatus === 'Paid' && <span className="text-xs text-muted">{b.paidVia === 'Online' ? (b.sellerGateway ? `paid to the seller's ${b.sellerGateway}` : 'via Marketplace4Travel') : 'received by seller'}{b.paymentReference && <> · ref <span className="font-mono">{b.paymentReference}</span></>} · {date(b.paidAt, true)}</span>}
      </div>
      {b.buyerPaymentNote && b.paymentStatus !== 'Paid' && <Notice tone="amber">Buyer says: "{b.buyerPaymentNote}"</Notice>}
      {!b.isSeller && b.payOnline && b.status === 'Pending' && b.paymentStatus !== 'Paid' && b.payBy && <Notice tone="amber">Pay now to confirm instantly. Unpaid bookings are cancelled at {date(b.payBy, true)}.</Notice>}
      {!closed && b.paymentStatus !== 'Paid' && b.paymentLink && !b.isSeller && (
        <a href={b.paymentLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"><CreditCard className="size-3.5" /> Pay on the seller's link</a>
      )}
      {!closed && b.paymentStatus !== 'Paid' && b.isSeller && (
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Your payment link for this booking" className="min-w-64 flex-1" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://rzp.io/l/… or upi://pay?…" />
          <Button size="sm" variant="outline" onClick={() => saveLink.mutate()} loading={saveLink.isPending} disabled={link === (b.paymentLink ?? '')}>{b.paymentLink ? 'Update link' : 'Send link'}</Button>
          <ErrorNote error={saveLink.error} />
        </div>
      )}

      {!closed && b.paymentStatus !== 'Paid' && (b.isSeller ? (
        mark ? (
          <div className="space-y-3 rounded-lg bg-paper p-3">
            <div className="grid grid-cols-2 gap-2">
              {([['Offline', 'Offline', 'Bank / UPI / cash'], ['Online', 'My own link', 'Paid via your gateway']] as const).map(([v, l, t]) => (
                <button type="button" key={v} onClick={() => setVia(v)} className={cx('rounded-lg border bg-white p-2 text-left text-sm', via === v ? 'border-brand ring-1 ring-brand' : 'border-line')}><p className="font-semibold">{l}</p><p className="text-xs text-muted">{t}</p></button>
              ))}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input label={`Amount received (${b.currency})`} type="number" min={1} max={left} step="0.01" value={amt} onChange={(e) => setAmt(e.target.value)} hint={Number(amt) < left ? 'Part payment: the rest stays to pay' : 'Everything still to pay'} />
              <Input label={`Reference (UTR / UPI / receipt no.)${rules?.referenceRequired ? '' : ' (optional)'}`} value={ref} onChange={(e) => setRef(e.target.value)} />
            </div>
            <ManualRulesNote rules={rules} recording />
            {rules?.reasonRequired && <Textarea label="Why not online? (required)" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. bank transfer agreed with the buyer" />}
            <ErrorNote error={markPaid.error} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setMark(false)}>Cancel</Button>
              <Button size="sm" variant="success" onClick={() => markPaid.mutate()} loading={markPaid.isPending} disabled={rules?.allowed === false}>{rules?.twoLevel ? 'Record (buyer confirms)' : 'Mark as received'}</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="success" onClick={() => setMark(true)}>Payment received</Button>
            {online && b.paymentStatus !== 'Requested' && <Button size="sm" variant="outline" onClick={() => requestPay.mutate()} loading={requestPay.isPending}><CreditCard className="size-3.5" /> Ask buyer to pay online</Button>}
            {b.paymentStatus === 'Requested' && <span className="self-center text-xs text-muted">Waiting for the buyer to pay online.</span>}
            <ErrorNote error={requestPay.error} />
          </div>
        )
      ) : (
        report ? (
          <div className="rounded-lg bg-paper p-3">
            <PaymentProofForm bookingId={b.id} amount={left} maxAmount={left} currency={b.currency} onDone={() => { setReport(false); void api.get<Booking>(`/bookings/${b.id}`).then(onChange) }} onCancel={() => setReport(false)} />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {online && <Button size="sm" variant="accent" onClick={() => void checkout.start('/payments/booking-checkout', { bookingId: b.id })} loading={checkout.busy}><CreditCard className="size-3.5" /> Pay now {money(left, b.currency)}</Button>}
            <Button size="sm" variant="outline" onClick={() => setReport(true)}>Paid manually? Send proof</Button>
          </div>
        )
      ))}
      <PaymentClaims bookingId={b.id} compact />
      {checkout.element}
    </div>
  )
}

/** Escalation on a booking: acknowledge (supplier), SLA delay marker, the PNR chat, and a complaint link. */
function EscalationBox({ b, onChange }: { b: Booking; onChange: (b: Booking) => void }) {
  const ack = useMutation({ mutationFn: () => api.post<Booking>(`/bookings/${b.id}/acknowledge`), onSuccess: onChange })
  if (b.source !== 'Network') return null
  return (
    <div className="space-y-3">
      {b.isSeller && b.status === 'Pending' && !b.acknowledgedAt && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>Let the buyer know you've seen this request. Unacknowledged requests alert the buyer and count as an SLA delay on your score.</span>
          <Button size="sm" variant="accent" loading={ack.isPending} onClick={() => ack.mutate()}>Acknowledge</Button>
        </div>
      )}
      {b.acknowledgedAt && b.status === 'Pending' && <p className="text-xs text-emerald-700">Acknowledged by the supplier on {date(b.acknowledgedAt, true)}.</p>}
      {(b.slaDelayed || b.escalatedAt) && <p className="flex items-center gap-1 text-xs text-red-700"><AlertTriangle className="size-3.5" /> SLA delay recorded{b.escalatedAt ? `: escalated on ${date(b.escalatedAt, true)} (not acknowledged in time)` : ''}.</p>}
      <ErrorNote error={ack.error} />
      <div>
        <div className="mb-1 flex items-center justify-between"><h4 className="label">Chat about this booking</h4>
          {!b.isSeller && <Link to={`/app/supplier-requests?booking=${b.id}`} className="text-xs font-semibold text-brand underline" title="Sends a request to the supplier (not guaranteed)">Request to supplier</Link>}</div>
        <div id="booking-chat"><ChatPanel kind="Booking" id={b.id} height="h-56" /></div>
        <p className="mt-1 text-[11px] text-muted" data-platform-notice>Between the buyer agency and the supplier. {PLATFORM_NOTICE}</p>
      </div>
    </div>
  )
}

/** Supplier trust on a booking: refunds for cancelled, directly paid bookings; the buyer's rating after travel. */
function TrustActions({ b, onChange }: { b: Booking; onChange: (b: Booking) => void }) {
  const [note, setNote] = useState('')
  const [stars, setStars] = useState(0)
  const [ref, setRef] = useState('')
  const act = useMutation({ mutationFn: ({ path, body }: { path: string; body: unknown }) => api.post<Booking>(`/bookings/${b.id}/${path}`, body), onSuccess: onChange })
  const paidCancelled = b.status === 'Cancelled' && b.paymentStatus === 'Paid' && b.paidVia !== 'Online' && b.source === 'Network'
  const travelled = b.status === 'Confirmed' && new Date(b.travelDate ?? b.confirmedAt ?? b.createdAt) < new Date(new Date().toDateString())
  if (!paidCancelled && !(travelled && !b.isSeller && b.source === 'Network') && !b.autoExpiredAt) return null
  return (
    <div className="space-y-2 rounded-lg border border-line p-3">
      {b.autoExpiredAt && <p className="text-sm text-amber-800">This request expired on {date(b.autoExpiredAt, true)} because the seller didn't answer in time.</p>}
      {paidCancelled && (b.refundedAt
        ? <p className="text-sm text-emerald-700">Refund marked sent on {date(b.refundedAt)}{b.refundReference ? ` (ref ${b.refundReference})` : ''}.</p>
        : <p className="text-sm text-amber-800">Refund due for this cancelled booking (paid directly to the seller).</p>)}
      {paidCancelled && b.isSeller && !b.refundedAt && (
        <div className="flex flex-wrap items-end gap-2"><Input label="Refund reference" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UTR / transaction no." />
          <Button size="sm" variant="success" loading={act.isPending} onClick={() => act.mutate({ path: 'refunded', body: { reference: ref || null } })}>Mark refunded</Button></div>
      )}
      {paidCancelled && !b.isSeller && (b.refundDisputedAt
        ? <p className="text-sm text-red-700">You raised a refund dispute on {date(b.refundDisputedAt)}: {b.refundDisputeNote}</p>
        : <div className="space-y-2"><Textarea label="Refund not received?" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tell us what happened" />
            <Button size="sm" variant="outline" disabled={!note.trim()} loading={act.isPending} onClick={() => act.mutate({ path: 'refund-dispute', body: { note } })}>Raise a dispute</Button></div>)}
      {travelled && !b.isSeller && b.source === 'Network' && (b.myRating
        ? <p className="text-sm">You rated {b.seller.agencyName}: <b className="text-amber-600">{'★'.repeat(b.myRating)}{'☆'.repeat(5 - b.myRating)}</b></p>
        : <div className="space-y-2"><p className="label">Rate {b.seller.agencyName}</p>
            <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" onClick={() => setStars(n)} className={cx('text-2xl', n <= stars ? 'text-amber-500' : 'text-gray-300')} aria-label={`${n} star`}>★</button>)}</div>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional comment for other agents" />
            <Button size="sm" disabled={!stars} loading={act.isPending} onClick={() => act.mutate({ path: 'rate', body: { stars, comment: note || null } })}>Send rating</Button></div>)}
      <ErrorNote error={act.error} />
    </div>
  )
}

export function BookingDetail({ booking: b, onClose, onChange }: { booking: Booking; onClose: () => void; onChange: (b: Booking) => void }) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const [ful, setFul] = useState({ supplierReference: b.supplierReference ?? '', ticketDetails: b.ticketDetails ?? '', attachmentUrl: b.attachmentUrl ?? '' })
  const [editFul, setEditFul] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<unknown>(null)

  const after = (updated: Booking) => {
    onChange(updated)
    setNote('')
    setEditFul(false)
    void qc.invalidateQueries({ queryKey: ['bookings'] })
    void qc.invalidateQueries({ queryKey: ['dashboard'] })
    void qc.invalidateQueries({ queryKey: ['connections'] })
  }
  const act = useMutation({
    mutationFn: (action: string) => api.post<Booking>(`/bookings/${b.id}/${action}`, action === 'confirm' ? { note: note || null, ...ful } : { note: note || null }),
    onSuccess: after,
  })
  const saveFul = useMutation({ mutationFn: () => api.put<Booking>(`/bookings/${b.id}/fulfilment`, ful), onSuccess: after })

  const upload = async (file?: File) => {
    if (!file) return
    setUploading(true); setUploadError(null)
    try { setFul((f) => ({ ...f, attachmentUrl: '' })); const r = await api.upload(file); setFul((f) => ({ ...f, attachmentUrl: r.url })) }
    catch (e) { setUploadError(e) } finally { setUploading(false) }
  }

  const closed = b.status === 'Cancelled' || b.status === 'Rejected'
  const [counter, setCounter] = useState({ open: false, price: '', note: '' })
  const sendCounter = useMutation({ mutationFn: () => api.post<Booking>(`/bookings/${b.id}/counter`, { unitPrice: Number(counter.price), note: counter.note || null }), onSuccess: (u) => { setCounter({ open: false, price: '', note: '' }); after(u) } })
  const answer = useMutation({ mutationFn: (accept: boolean) => api.post<Booking>(`/bookings/${b.id}/counter/${accept ? 'accept' : 'decline'}`, { note: null }), onSuccess: after })
  const sellerPending = b.isSeller && b.status === 'Pending'
  const sellerCancelReq = b.isSeller && b.cancellationRequested && !closed
  const canEditFulfilment = b.isSeller && !closed

  const fulfilmentFields = (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={b.category === 'Airline' ? 'PNR' : 'Confirmation / reference no.'} value={ful.supplierReference} onChange={(e) => setFul({ ...ful, supplierReference: e.target.value })} />
        <div>
          <span className="label">E-ticket / voucher file</span>
          <div className="flex items-center gap-2">
            <label className="cursor-pointer rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-brand">
              <Upload className="mr-1 inline size-4" />{uploading ? 'Uploading…' : ful.attachmentUrl ? 'Replace' : 'Upload PDF / image'}
              <input type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => void upload(e.target.files?.[0])} />
            </label>
            {ful.attachmentUrl && <a href={ful.attachmentUrl} target="_blank" rel="noreferrer" className="text-sm font-semibold text-brand underline">View</a>}
            {ful.attachmentUrl && <button type="button" className="text-xs text-red-600" onClick={() => setFul({ ...ful, attachmentUrl: '' })}>Remove</button>}
          </div>
        </div>
      </div>
      <Textarea label="Ticket / service details" rows={2} value={ful.ticketDetails} onChange={(e) => setFul({ ...ful, ticketDetails: e.target.value })} placeholder="Ticket numbers, room numbers, pickup time, driver contact…" />
      <ErrorNote error={uploadError} />
    </div>
  )

  return (
    <Modal open side onClose={onClose} title={<span className="flex items-center gap-2"><span className="font-mono">{b.reference}</span><SideChip side={sideOf(b)} /></span>} size="lg" className={SIDE[sideOf(b)].frame}>
      <div className="space-y-5">
        <SideBand b={b} />
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={b.status} />
          {b.cancellationRequested && <Badge tone="red">Cancellation requested</Badge>}
          <Badge tone="brand">{b.webOrder ? (b.webOrder.site === 'API' ? 'API order' : 'Website order') : b.source === 'InHouse' ? 'In-house' : 'Network'}</Badge>
          <span className="text-xs text-muted">Booked {date(b.createdAt, true)}</span>
          <div className="ml-auto flex gap-2">
            <a href={`/print/voucher/${b.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-brand hover:text-brand"><FileText className="size-3.5" /> Voucher</a>
            {b.invoiceNumber && <a href={`/print/invoice/${b.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-brand hover:text-brand"><Receipt className="size-3.5" /> Invoice</a>}
          </div>
        </div>

        {b.webOrder && (
          <div data-web-order className="rounded-xl border border-line bg-paper/60 px-4 py-3 text-sm">
            <p><span className="font-semibold">{b.webOrder.site === 'API' ? 'API order' : 'Website order'}</span> <span className="font-mono">{b.webOrder.reference}</span> · {b.webOrder.site}</p>
            <p className="mt-0.5 text-muted">Customer pays {money(b.webOrder.total, b.webOrder.currency)} · your cost {money(b.totalAmount, b.currency)} · margin {money(b.webOrder.total - b.totalAmount, b.currency)}. Payment and the customer's order are on <Link to="/app/websites?site=orders" className="font-semibold text-brand underline">My websites → Orders</Link>.</p>
          </div>
        )}

        <div>
          <h3 className="font-semibold">{b.inventoryTitle}</h3>
          {(b.origin || b.destination) && <p className="text-sm text-muted">{[b.origin, b.destination].filter(Boolean).join(' → ')}</p>}
        </div>

        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div><dt className="label">Travel date</dt><dd>{date(b.travelDate)}</dd></div>
          <div><dt className="label">Quantity</dt><dd>{b.quantity}{b.nights > 1 && ` × ${b.nights} nights`}</dd></div>
          <div><dt className="label">Unit price</dt><dd>{money(b.unitPrice, b.currency)}</dd></div>
          <div><dt className="label">Total</dt><dd className="font-bold">{money(b.totalAmount, b.currency)}</dd>
            {!!b.platformFee && <dd className="text-xs text-muted">incl. platform fee {money(b.platformFee, b.currency)}</dd>}
            {!!b.discount && <dd className="text-xs font-semibold text-emerald-700">after − {money(b.discount, b.currency)} {b.offer}</dd>}</div>
          {b.source === 'Network' && <BookingFx total={b.totalAmount} currency={b.currency} fx={b.fxAtBooking} isSeller={b.isSeller} bookedAt={b.createdAt} />}
          {b.isSeller && b.source === 'Network' && <>
            <div><dt className="label">Your own price</dt><dd>{money(b.unitNet, b.currency)}</dd></div>
            <div><dt className="label">Margin / unit</dt><dd className="text-emerald-700">{money(b.unitMarkup, b.currency)}</dd></div>
            <div><dt className="label">Customer type</dt><dd>{TIER_LABELS[b.customerTier]}</dd></div>
          </>}
          <div><dt className="label">Seller</dt><dd>{b.seller.agencyName} <PremiumBadge id={b.seller.id} /></dd></div>
          <div><dt className="label">Buyer</dt><dd>{b.buyer.agencyName} <PremiumBadge id={b.buyer.id} /></dd></div>
          {b.invoiceNumber && <div><dt className="label">Invoice</dt><dd className="font-mono text-xs">{b.invoiceNumber}</dd></div>}
        </dl>

        {b.source === 'Network' && <BookingTimeline bookingId={b.id} stamp={[b.status, b.paymentStatus, b.paidAmount, b.counterAt, b.cancellationRequested, b.supplierReference, b.acknowledgedAt, b.travelDate].join('|')} />}
        {(b.status === 'Confirmed' || b.status === 'Pending') && b.travelDate && <BookingChecklist bookingId={b.id} stamp={[b.status, b.supplierReference, b.ticketDetails, b.travelDate].join('|')} />}
        <BookingRewards bookingId={b.id} canGive={b.status === 'Confirmed'} />

        {b.isSeller && b.upstreamReference && (
          <Notice tone={b.upstreamStatus === 'Confirmed' ? 'green' : b.upstreamStatus === 'Pending' ? 'amber' : 'brand'}>
            Resale: your purchase from your supplier is <span className="font-mono font-semibold">{b.upstreamReference}</span>, status <b>{b.upstreamStatus}</b>.
            {b.upstreamStatus === 'Pending' && ' You can confirm this sale once your supplier confirms.'}
          </Notice>
        )}

        {b.source === 'Network' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <ContactCard b={b} />
            <div className={cx('rounded-lg border border-line p-4', SIDE[b.isSeller ? 'receive' : 'pay'].edge)}>
              <p className="label flex items-center gap-2">Payment <SideChip side={b.isSeller ? 'receive' : 'pay'} /></p>
              <PaymentPanel b={b} onChange={onChange} />
            </div>
          </div>
        )}

        {/* Fulfilment: PNR / ticket */}
        {(b.supplierReference || b.ticketDetails || b.attachmentUrl || canEditFulfilment) && !sellerPending && (
          <div className="rounded-lg border border-line p-4">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-sm font-semibold">Ticket & confirmation</h4>
              {canEditFulfilment && !editFul && <button className="text-xs font-semibold text-brand" onClick={() => setEditFul(true)}>{b.supplierReference || b.ticketDetails ? 'Edit' : 'Add details'}</button>}
            </div>
            {editFul ? (
              <div className="space-y-3">
                {fulfilmentFields}
                <ErrorNote error={saveFul.error} />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditFul(false)}>Cancel</Button>
                  <Button size="sm" onClick={() => saveFul.mutate()} loading={saveFul.isPending} disabled={uploading}>Save</Button>
                </div>
              </div>
            ) : (b.supplierReference || b.ticketDetails || b.attachmentUrl) ? (
              <div className="space-y-1 text-sm">
                {b.supplierReference && <p>{b.category === 'Airline' ? 'PNR' : 'Confirmation no.'}: <b className="font-mono">{b.supplierReference}</b></p>}
                {b.ticketDetails && <p className="whitespace-pre-line">{b.ticketDetails}</p>}
                {b.attachmentUrl && <a href={b.attachmentUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand underline"><Paperclip className="size-3.5" /> E-ticket / voucher file</a>}
              </div>
            ) : <p className="text-sm text-muted">No ticket details yet.</p>}
          </div>
        )}

        {(b.customerName || b.travellers.length > 0) && (
          <div>
            <h4 className="label">Travellers</h4>
            {b.customerName && <p className="text-sm">Lead: <b>{b.customerName}</b> {b.customerPhone && <span className="text-muted">· {b.customerPhone}</span>}</p>}
            {b.travellers.length > 0 && (
              <ul className="mt-2 divide-y divide-line rounded-lg border border-line text-sm">
                {b.travellers.map((t, i) => (
                  <li key={i} className="flex flex-wrap gap-x-4 px-3 py-2"><b>{t.name}</b>{t.age && <span>{t.age} yrs</span>}{t.gender && <span>{t.gender}</span>}{t.documentNumber && <span className="font-mono text-muted">{t.documentNumber}</span>}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {(b.journey?.length || b.returnJourney?.length) ? (
          <div data-booking-journey><h4 className="label">Flights &amp; connections</h4>
            {!!b.journey?.length && <FlightJourney legs={b.journey} title={b.returnJourney?.length ? 'Onward' : undefined} />}
            {!!b.returnJourney?.length && <FlightJourney legs={b.returnJourney} title="Return" className="mt-2" />}
          </div>
        ) : null}
        {withoutJourney(b.serviceDetails) && <div><h4 className="label">Service</h4><p className="text-sm font-semibold">{(b.journey?.length || b.returnJourney?.length) ? withoutJourney(b.serviceDetails) : b.serviceDetails}</p></div>}
        {b.category === 'AirportService' && <AirssistBox bookingId={b.id} />}
        {b.category === 'AirportService' && <AirportzoBox bookingId={b.id} />}
        {b.category === 'Event' && <Sports365Box bookingId={b.id} onNone={() => b.status !== 'Cancelled' && b.status !== 'Rejected' && <div><h4 className="label">E-tickets</h4><TicketList load={() => api.get(`/events/bookings/${b.id}/tickets`)} /></div>} />}
        {b.notes && <div><h4 className="label">Buyer notes</h4><p className="text-sm whitespace-pre-line">{b.notes}</p></div>}
        {b.sellerNotes && <div><h4 className="label">Seller notes</h4><p className="text-sm whitespace-pre-line">{b.sellerNotes}</p></div>}
        {b.isSeller && (b.supplierPnr || b.costAmount != null) && (
          <div className="rounded-lg border border-dashed border-line p-3 text-sm" data-supplier-pnr>
            <h4 className="label">Only you see this</h4>
            {b.supplierPnr && <p>Your PNR: <b className="font-mono">{b.supplierPnr}</b></p>}
            {b.costAmount != null && <p>Your buying cost: <b>{money(b.costAmount, b.currency)}</b> · profit <b className={b.totalAmount - (b.platformFee ?? 0) - b.costAmount < 0 ? 'text-red-700' : 'text-emerald-700'}>{money(b.totalAmount - (b.platformFee ?? 0) - b.costAmount, b.currency)}</b></p>}
          </div>
        )}
        {b.cancelReason && <div><h4 className="label">Cancellation reason</h4><p className="text-sm">{b.cancelReason}</p></div>}
        <TrustActions b={b} onChange={onChange} />
        {b.category === 'Visa' && b.source === 'Network' ? <VisaTracker bookingId={b.id} /> : <TravellerDocsBox bookingId={b.id} />}
        <ChangesBox b={b} />
        <OfflineActions b={b} onChange={onChange} />
        <EscalationBox b={b} onChange={onChange} />
        <CorrectionRequestBox bookingId={b.id} />

        {b.counterUnitPrice != null && b.status === 'Pending' && (
          <div className="rounded-lg border border-accent/40 bg-accent-light p-3 text-sm">
            <p className="font-semibold">{b.isSeller ? 'You offered a new price' : `${b.seller.agencyName} offered a new price`}: {money(b.counterUnitPrice, b.currency)} per unit · total {money(b.counterUnitPrice * b.quantity * Math.max(1, b.nights), b.currency)}</p>
            {b.counterNote && <p className="mt-1 text-muted">"{b.counterNote}"</p>}
            {b.isSeller ? <p className="mt-1 text-xs text-muted">Waiting for the buyer to accept or decline.</p> : (
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="success" onClick={() => answer.mutate(true)} loading={answer.isPending}>Accept new price</Button>
                <Button size="sm" variant="outline" onClick={() => answer.mutate(false)} loading={answer.isPending}>Decline</Button>
              </div>
            )}
            <ErrorNote error={answer.error} />
          </div>
        )}

        {!closed && (
          <div className="space-y-3 border-t border-line pt-4">
            {sellerCancelReq && (
              <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-800">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> The buyer asked to cancel this booking. Approving releases the stock and credits the buyer back.
              </div>
            )}
            {sellerPending && (
              <div className="rounded-lg bg-paper p-3">
                <p className="mb-2 text-sm font-semibold">Issue the ticket: confirm with ticket details{b.paymentMethod === 'Direct' && b.paymentStatus !== 'Paid' ? ' (payment not yet recorded)' : ''}</p>
                {fulfilmentFields}
              </div>
            )}
            <Textarea label="Note (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={sellerPending ? 'Message to the buyer, or reason for rejection' : 'Reason'} />
            <ErrorNote error={act.error} />
            <div className="flex flex-wrap justify-end gap-2">
              {sellerPending && counter.open && (
                <div className="flex w-full flex-wrap items-end gap-2 rounded-lg bg-paper p-3">
                  <Input label={`New price per unit (${b.currency})`} type="number" min={0} step="0.01" className="w-44" value={counter.price} onChange={(e) => setCounter({ ...counter, price: e.target.value })} />
                  <Input label="Message (optional)" className="min-w-48 flex-1" value={counter.note} onChange={(e) => setCounter({ ...counter, note: e.target.value })} placeholder="e.g. Best I can do for these dates" />
                  <Button size="sm" onClick={() => sendCounter.mutate()} loading={sendCounter.isPending} disabled={!counter.price}>Send to buyer</Button>
                  <ErrorNote error={sendCounter.error} />
                </div>
              )}
              {sellerPending && <>
                {b.source === 'Network' && b.paymentStatus !== 'Paid' && <Button variant="outline" onClick={() => setCounter((c) => ({ ...c, open: !c.open, price: c.price || String(b.unitPrice) }))}>Counter</Button>}
                <Button variant="outline" onClick={() => act.mutate('reject')} loading={act.isPending}>Reject</Button>
                <Button variant="success" onClick={() => act.mutate('confirm')} loading={act.isPending} disabled={uploading}>Confirm & issue ticket</Button>
              </>}
              {sellerCancelReq && <>
                <Button variant="outline" onClick={() => act.mutate('decline-cancellation')} loading={act.isPending}>Keep booking</Button>
                <Button variant="danger" onClick={() => act.mutate('cancel')} loading={act.isPending}>Approve cancellation</Button>
              </>}
              {b.isSeller && !sellerPending && !sellerCancelReq && (
                <Button variant="danger" onClick={async () => await confirmBox('Cancel this booking? Stock and credit will be released.') && act.mutate('cancel')} loading={act.isPending}>Cancel booking</Button>
              )}
              {!b.isSeller && !b.cancellationRequested && (
                <Button variant="danger" onClick={() => act.mutate('cancel')} loading={act.isPending}>
                  {b.status === 'Pending' ? 'Cancel request' : 'Request cancellation'}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

/** A website / API order of the agency's own stock, shown in Sales (8 Dec 2026). */
function WebOrderChip({ b }: { b: Booking }) {
  const w = b.webOrder!
  return <span data-web-order-chip className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">{w.site === 'API' ? 'API order' : 'Website order'} · {w.site}</span>
}
