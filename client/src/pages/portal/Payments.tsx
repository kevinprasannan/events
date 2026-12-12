import { useMemo, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlarmClock, BellRing, CalendarClock, CheckCircle2, ChevronDown, CreditCard, FileCheck2, HandCoins, MessageCircle, NotebookPen, Phone, Scale, Search, Wallet } from 'lucide-react'
import { api } from '../../lib/api'
import { categoryIcon } from '../../lib/categories'
import { date, money, plural } from '../../lib/format'
import type { Booking } from '../../lib/types'
import { SIDE, SideChip } from '../../components/BookingSide'
import { Badge, Button, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Tabs, Textarea, cx } from '../../components/ui'
import { PayForecast } from '../../components/PayForecast'
import { CashFlowView } from '../../components/CashFlow'
import { useCheckout, type PaymentConfig } from '../../components/Checkout'
import { ManualRulesNote, PaymentClaims, PaymentProofForm, useManualRules } from '../../components/PaymentProof'
import { BookingDetail } from './Bookings'
import { alertBox } from '../../components/Dialogs'

// ---------- Types (match Infrastructure/PaymentFollowUp.cs) ----------
interface Instalment { label: string; amount: number; due?: string | null; paid: number; isPaid: boolean; overdue: boolean }
export interface PayItem {
  key: string; kind: 'booking' | 'credit'; bookingId?: number | null; connectionId?: number | null; reference?: string | null; title: string; category?: string | null
  counterpartyId: number; counterparty: string; phone?: string | null; currency: string; total: number; paid: number; outstanding: number; dueNow: number
  nextLabel?: string | null; nextDue?: string | null; nextAmount: number; overdueDays: number; bucket: Bucket; travelDate?: string | null; status?: string | null
  instalments: Instalment[]; proofId?: number | null; proofAmount?: number | null; creditLimit?: number | null; lastPaymentAt?: string | null
  promiseDate?: string | null; lastNote?: string | null; lastReminderAt?: string | null; reminders: number; paymentLink?: string | null
  /** The open manual payment: level 1 with the supplier, level 2 with the buyer (old flow) / with the seller's approver (new flow, "approve"), or disputed. */
  proofStage?: 'supplier' | 'buyer' | 'approve' | 'disputed' | null
  /** Seller side: who marked it received (level 1). */
  proofBy?: string | null
}
type Bucket = 'overdue' | 'week' | 'later' | 'nodate' | 'credit'
interface PayTotal { currency: string; overdue: number; week: number; later: number; noDate: number; credit: number; total: number }
interface PayFollow { role: 'collect' | 'pay'; items: PayItem[]; totals: PayTotal[]; counts: { overdue: number; week: number; later: number; noDate: number; credit: number; proofs: number } }
interface PayNote { id: number; kind: 'Note' | 'Reminder' | 'AutoReminder' | 'Received'; text: string; promiseDate?: string | null; amount?: number | null; createdAt: string; mine: boolean }

type Filter = 'all' | Bucket | 'proofs'
const BUCKET_LABEL: Record<Bucket, string> = { overdue: 'Overdue', week: 'Due in 7 days', later: 'Later', nodate: 'No date yet', credit: 'Credit accounts' }

export default function Payments() {
  const [sp, setSp] = useSearchParams()
  // Third tab Cash flow (3 Dec 2026): money in vs out per week and per agency.
  const tab = (sp.get('tab') === 'pay' ? 'pay' : sp.get('tab') === 'flow' ? 'flow' : 'collect') as 'collect' | 'pay' | 'flow'
  // List (as before) or Forecast: when the money comes in / goes out by week (3 Dec 2026).
  const view = sp.get('view') === 'forecast' ? 'forecast' : 'list'
  const setView = (v: 'list' | 'forecast') => setSp({ ...(tab === 'pay' ? { tab: 'pay' } : {}), ...(v === 'forecast' ? { view: 'forecast' } : {}) })
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const { data, isLoading, error } = useQuery({ queryKey: ['payfollow', tab], queryFn: () => api.get<PayFollow>(`/payfollow?role=${tab}`), enabled: tab !== 'flow' })
  const summary = useQuery({ queryKey: ['payfollow', 'summary'], queryFn: () => api.get<{ collectOverdue: number; collectProofs: number; payOverdue: number; payWeek: number; payConfirm: number }>('/payfollow/summary') })

  const items = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (data?.items ?? []).filter((i) => (filter === 'all' || (filter === 'proofs' ? i.proofId != null : i.bucket === filter))
      && (!s || [i.counterparty, i.reference, i.title].some((x) => x?.toLowerCase().includes(s))))
  }, [data, filter, q])

  const collect = tab === 'collect'
  const t = data?.totals ?? []
  return (
    <>
      <PageHeader title="Payments follow-up" action={tab === 'flow' ? undefined : <SideChip side={collect ? 'receive' : 'pay'} className="px-2.5 py-1 text-xs" />} subtitle={tab === 'flow' ? 'Money coming in and going out, week by week: the net, the running balance and, per agency, what they owe you and what you owe them.' : collect ? 'Money other agents owe you: overdue first. Remind, note promises and record what you receive.' : 'What you owe your suppliers and when. Pay online or send the payment proof.'} />
      <Tabs value={tab} onChange={(v) => { setSp(v === 'flow' ? { tab: 'flow' } : { ...(v === 'pay' ? { tab: 'pay' } : {}), ...(view === 'forecast' ? { view: 'forecast' } : {}) }); setFilter('all') }} tabs={[
        { value: 'collect', label: <span className="flex items-center gap-1.5"><span className={cx('size-2 rounded-full', SIDE.receive.dot)} />To collect{!!summary.data?.collectOverdue && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white">{summary.data.collectOverdue}</span>}</span> },
        { value: 'pay', label: <span className="flex items-center gap-1.5"><span className={cx('size-2 rounded-full', SIDE.pay.dot)} />To pay{!!((summary.data?.payOverdue ?? 0) + (summary.data?.payConfirm ?? 0)) && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white">{(summary.data?.payOverdue ?? 0) + (summary.data?.payConfirm ?? 0)}</span>}</span> },
        { value: 'flow', label: <span className="flex items-center gap-1.5" data-pay-flow-tab><Scale className="size-4" /> Cash flow</span> },
      ]} />

      {tab === 'flow' ? <CashFlowView /> : <>
      <div className="mb-4 flex gap-1 rounded-lg border border-line bg-white p-1 text-sm sm:w-fit" data-pay-view>
        {([['list', 'List'], ['forecast', collect ? 'Forecast: when I get paid' : 'Forecast: when I pay']] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => setView(v)} className={cx('flex-1 whitespace-nowrap rounded-md px-3 py-1.5 font-medium', view === v ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink')} data-pay-view-btn={v}>{l}</button>
        ))}
      </div>
      {view === 'forecast' ? <PayForecast collect={collect} /> : <>
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : data && (
        <>
          {/* Totals per currency: overdue, due this week, later, credit accounts */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {([['overdue', 'Overdue', AlarmClock, 'text-red-600', (x: PayTotal) => x.overdue, data.counts.overdue],
              ['week', 'Due in 7 days', CalendarClock, 'text-amber-600', (x: PayTotal) => x.week, data.counts.week],
              ['later', 'Later', CalendarClock, 'text-brand', (x: PayTotal) => x.later + x.noDate, data.counts.later + data.counts.noDate],
              ['credit', 'Credit accounts', Wallet, 'text-brand', (x: PayTotal) => x.credit, data.counts.credit],
              ['proofs', 'Manual payments', FileCheck2, 'text-emerald-700', null, data.counts.proofs]] as const).map(([k, label, Icon, tone, val, count]) => (
              <button key={k} type="button" onClick={() => setFilter(filter === k ? 'all' : k)}
                className={cx('card p-4 text-left transition-colors hover:border-brand/50', filter === k && 'border-brand ring-1 ring-brand')}>
                <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted uppercase"><Icon className={cx('size-4', tone)} /> {label}</p>
                {val ? (t.length ? t.map((x) => <p key={x.currency} className={cx('mt-1 text-lg font-bold tabular-nums', k === 'overdue' && val(x) > 0 && 'text-red-600')}>{money(val(x), x.currency)}</p>) : <p className="mt-1 text-lg font-bold">0</p>)
                  : <p className="mt-1 text-lg font-bold">{count}</p>}
                <p className="text-xs text-muted">{plural(count, 'item')}</p>
              </button>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            {(['all', 'overdue', 'week', 'later', 'nodate', 'credit', 'proofs'] as Filter[]).map((f) => (
              <button key={f} type="button" onClick={() => setFilter(f)}
                className={cx('rounded-full border px-3 py-1 text-sm font-medium', filter === f ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>
                {f === 'all' ? `All (${data.items.length})` : f === 'proofs' ? 'Manual payments' : BUCKET_LABEL[f]}
              </button>
            ))}
            <div className="relative ml-auto w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
              <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search agency, reference or product" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>

          <div className="mt-4 space-y-5">
            {items.length === 0 ? (
              <Empty title={data.items.length ? 'Nothing matches' : collect ? 'Nothing to collect' : 'Nothing to pay'}>
                {data.items.length ? 'Try another filter.' : collect ? 'Unpaid bookings, instalments and credit balances from your buyers show here.' : 'Unpaid bookings, instalments and credit balances with your suppliers show here.'}
              </Empty>
            ) : filter === 'proofs' ? <PayGroup key={`${tab}-proofs-${q}`} title="Manual payments" items={items} collect={collect} />
              : GROUPS.map(([b, title]) => {
                const g = items.filter((i) => (b === 'later' ? i.bucket === 'later' : i.bucket === b))
                return g.length > 0 && <PayGroup key={`${tab}-${b}-${q}`} bucket={b} title={title} items={g} collect={collect} />
              })}
          </div>
        </>
      )}
      </>}
      </>}
    </>
  )
}

// Groups (27 Nov 2026, design review: the page was ~27,000 px on a phone): each group shows its first SHOW items and "Show more";
// the totals above always count everything.
const SHOW = 10
const GROUPS: [Bucket, string][] = [['overdue', 'Overdue'], ['week', 'Due in 7 days'], ['later', 'Later'], ['nodate', 'No date yet'], ['credit', 'Credit accounts']]

function PayGroup({ title, items, collect, bucket }: { title: string; items: PayItem[]; collect: boolean; bucket?: Bucket }) {
  const [n, setN] = useState(SHOW)
  return (
    <section className="space-y-3" data-pay-group={bucket ?? 'proofs'}>
      <h2 className={cx('flex items-center gap-2 pt-1 text-sm font-semibold', bucket === 'overdue' ? 'text-red-700' : 'text-ink')}>{title}<span className="rounded-full bg-paper px-2 text-xs font-bold text-muted tabular-nums">{items.length}</span></h2>
      {items.slice(0, n).map((i) => <PayCard key={i.key} i={i} collect={collect} />)}
      {items.length > n && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => setN((x) => x + SHOW * 2)} data-show-more>Show more ({items.length - n} more)</Button>
        </div>
      )}
    </section>
  )
}

function PayCard({ i, collect }: { i: PayItem; collect: boolean }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [modal, setModal] = useState<null | 'remind' | 'received' | 'note' | 'proof' | 'booking' | 'claims'>(null)
  const [booking, setBooking] = useState<Booking | null>(null)
  const payCfg = useQuery({ queryKey: ['payments', 'config'], queryFn: () => api.get<PaymentConfig>('/payments/config'), enabled: !collect })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['payfollow'] }); void qc.invalidateQueries({ queryKey: ['bookings'] }) }
  const checkout = useCheckout(refresh)
  const Icon = i.kind === 'credit' ? Wallet : categoryIcon((i.category ?? 'Holidays') as never)
  const payNow = i.bucket === 'overdue' ? i.dueNow : i.nextAmount
  const pct = i.total > 0 ? Math.min(100, (i.paid / i.total) * 100) : 0
  const openBooking = async () => { if (!i.bookingId) return; setBooking(await api.get<Booking>(`/bookings/${i.bookingId}`)); setModal('booking') }
  const wa = (i.phone ?? '').replace(/\D/g, '')
  const waNumber = wa.length === 10 ? `91${wa}` : wa

  return (
    <div className={cx('card overflow-hidden', i.bucket === 'overdue' && 'border-red-200', SIDE[collect ? 'receive' : 'pay'].edge)}>
      <div className="flex flex-wrap gap-x-4 gap-y-2 p-4">
        <Icon className={cx('mt-0.5 size-5 shrink-0', i.bucket === 'overdue' ? 'text-red-600' : 'text-brand')} />
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold">{i.counterparty}</p>
          <p className="text-sm text-muted">{i.kind === 'credit' ? <>Credit account{i.creditLimit ? ` · limit ${money(i.creditLimit, i.currency)}` : ''}{i.lastPaymentAt ? ` · last paid ${date(i.lastPaymentAt)}` : ' · no payment yet'}</>
            : <>{i.title} · <button type="button" className="font-mono text-xs text-brand hover:underline" onClick={() => void openBooking()}>{i.reference}</button>{i.travelDate && ` · travel ${date(i.travelDate)}`}</>}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {i.bucket === 'overdue' && <Badge tone="red"><AlarmClock className="size-3" /> Overdue {plural(i.overdueDays, 'day')}</Badge>}
            {i.bucket === 'week' && <Badge tone="amber">{i.nextDue?.slice(0, 10) === new Date().toISOString().slice(0, 10) ? 'Due today' : `Due ${date(i.nextDue)}`}</Badge>}
            {i.bucket === 'later' && <Badge tone="gray">Due {date(i.nextDue)}</Badge>}
            {i.bucket === 'nodate' && <Badge tone="gray">{i.status === 'Pending' ? 'Request not confirmed yet' : 'No due date'}</Badge>}
            {i.nextLabel && i.instalments.length > 1 && <Badge tone="brand">{i.nextLabel}</Badge>}
            {i.proofStage === 'supplier' && <Badge tone={collect ? 'red' : 'amber'}><FileCheck2 className="size-3" /> {money(i.proofAmount ?? 0, i.currency)} · level 1: {collect ? 'confirm receipt' : 'with the supplier'}</Badge>}
            {i.proofStage === 'buyer' && <Badge tone={collect ? 'amber' : 'red'}><FileCheck2 className="size-3" /> {money(i.proofAmount ?? 0, i.currency)} · level 2: {collect ? 'waiting for the buyer' : 'confirm the payment'}</Badge>}
            {i.proofStage === 'approve' && <Badge tone={collect ? 'red' : 'amber'} data-proof-approve><FileCheck2 className="size-3" /> {money(i.proofAmount ?? 0, i.currency)} · {collect ? `level 2: approve${i.proofBy ? ` (level 1 by ${i.proofBy})` : ''}` : 'received by the seller, waiting for their approval'}</Badge>}
            {i.proofStage === 'disputed' && <Badge tone="red"><FileCheck2 className="size-3" /> {money(i.proofAmount ?? 0, i.currency)} disputed · settle it with the other agency</Badge>}
            {i.promiseDate && <Badge tone={new Date(i.promiseDate) < new Date(new Date().toDateString()) ? 'red' : 'blue'}>Promised by {date(i.promiseDate)}</Badge>}
            {i.reminders > 0 && <span className="text-muted"><BellRing className="mr-0.5 inline size-3" />Reminded {i.reminders}× · last {date(i.lastReminderAt)}</span>}
          </div>
          {i.lastNote && <p className="mt-1.5 line-clamp-2 text-xs text-muted"><NotebookPen className="mr-1 inline size-3" />{i.lastNote}</p>}
        </div>
        <div className="text-right max-sm:basis-full max-sm:pl-9 max-sm:text-left">
          <p className="text-xs text-muted">{i.kind === 'credit' ? 'Outstanding' : i.bucket === 'overdue' ? 'Due now' : 'Next payment'}</p>
          <p className={cx('text-xl font-bold tabular-nums', i.bucket === 'overdue' && 'text-red-600')}>{money(i.kind === 'credit' ? i.outstanding : payNow, i.currency)}</p>
          {i.kind === 'booking' && <p className="text-xs text-muted">{money(i.outstanding, i.currency)} of {money(i.total, i.currency)} to pay</p>}
          {i.kind === 'booking' && <div className="mt-1 ml-auto h-1.5 w-32 rounded-full bg-paper max-sm:ml-0"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-paper/40 px-4 py-2.5">
        {collect ? (
          <>
            <Button size="sm" variant="accent" onClick={() => setModal('remind')}><BellRing className="size-3.5" /> Remind</Button>
            <Button size="sm" variant="success" onClick={() => setModal('received')}><HandCoins className="size-3.5" /> Received</Button>
            <Button size="sm" variant="outline" onClick={() => setModal('note')}><NotebookPen className="size-3.5" /> Note / promise</Button>
            {i.kind === 'credit' && i.connectionId && <Link to={`/app/network?tab=buyers&account=${i.connectionId}`} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold hover:border-brand" data-open-account><Wallet className="size-3.5" /> Account & statements</Link>}
            {i.proofId && <Button size="sm" variant={i.proofStage === 'supplier' || i.proofStage === 'approve' ? 'success' : 'outline'} onClick={() => setModal('claims')}><FileCheck2 className="size-3.5" /> {i.proofStage === 'supplier' ? 'Confirm receipt' : i.proofStage === 'approve' ? 'Approve (level 2)' : 'Manual payment'}</Button>}
            {i.phone && <a href={`tel:${i.phone}`} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold hover:border-brand"><Phone className="size-3.5" /> Call</a>}
            {i.phone && <a target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold hover:border-brand"
              href={`https://wa.me/${waNumber}?text=${encodeURIComponent(i.kind === 'credit' ? `Hi, a friendly reminder: ${money(i.outstanding, i.currency)} is outstanding on your credit account with us.` : `Hi, a friendly reminder for ${i.reference} (${i.title}): ${money(payNow, i.currency)} ${i.bucket === 'overdue' ? 'is overdue' : `is due ${i.nextDue ? date(i.nextDue) : ''}`}.`)}`}>
              <MessageCircle className="size-3.5 text-[#25D366]" /> WhatsApp</a>}
          </>
        ) : i.kind === 'booking' ? (
          <>
            {i.proofId ? (i.proofStage === 'buyer'
              ? <Button size="sm" variant="success" onClick={() => setModal('claims')}><CheckCircle2 className="size-3.5" /> Confirm payment</Button>
              : <Button size="sm" variant="outline" onClick={() => setModal('claims')}><FileCheck2 className="size-3.5" /> {i.proofStage === 'disputed' ? 'Disputed payment' : i.proofStage === 'approve' ? 'Received by the seller' : 'With the supplier (level 1)'}</Button>) : (
              <>
                {(payCfg.data?.enabled && i.currency === 'INR') && <Button size="sm" variant="accent" loading={checkout.busy} onClick={() => void checkout.start('/payments/booking-checkout', { bookingId: i.bookingId, amount: payNow || i.outstanding })}><CreditCard className="size-3.5" /> Pay {money(payNow || i.outstanding, i.currency)}</Button>}
                {i.paymentLink && <a href={i.paymentLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"><CreditCard className="size-3.5" /> Seller's payment link</a>}
                <Button size="sm" variant="outline" onClick={() => setModal('proof')}>Paid already? Send proof</Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={() => void openBooking()}>Open booking</Button>
          </>
        ) : (
          <>
            {i.proofStage === 'buyer' && <Button size="sm" variant="success" onClick={() => setModal('claims')}><CheckCircle2 className="size-3.5" /> Confirm payment</Button>}
            {i.proofId && i.proofStage !== 'buyer' && <Button size="sm" variant="outline" onClick={() => setModal('claims')}><FileCheck2 className="size-3.5" /> Manual payment</Button>}
            <Link to={`/app/network?tab=suppliers${i.connectionId ? `&account=${i.connectionId}` : ''}`} className="text-sm font-semibold text-brand" data-open-account>Pay: pick the bookings</Link>
          </>
        )}
        {(i.instalments.length > 1 || collect) && (
          <button type="button" className="ml-auto flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink" onClick={() => setOpen((o) => !o)}>
            {i.instalments.length > 1 ? 'Instalments & history' : 'History'} <ChevronDown className={cx('size-3.5 transition-transform', open && 'rotate-180')} />
          </button>
        )}
      </div>

      {open && (
        <div className="grid gap-4 border-t border-line p-4 md:grid-cols-2">
          {i.instalments.length > 0 && (
            <div>
              <p className="label">Payment schedule</p>
              <ul className="space-y-1.5 text-sm">
                {i.instalments.map((s, k) => (
                  <li key={k} className="flex items-center gap-2">
                    {s.isPaid ? <CheckCircle2 className="size-4 text-emerald-600" /> : <span className={cx('size-4 rounded-full border-2', s.overdue ? 'border-red-500' : 'border-line')} />}
                    <span className="flex-1">{s.label}<span className="block text-xs text-muted">{s.due ? `due ${date(s.due)}` : 'when confirmed'}{s.paid > 0 && !s.isPaid ? ` · ${money(s.paid, i.currency)} paid` : ''}</span></span>
                    <b className={cx('tabular-nums', s.overdue && 'text-red-600')}>{money(s.amount, i.currency)}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <History itemKey={i.key} />
        </div>
      )}

      {modal === 'remind' && <RemindModal i={i} payNow={payNow} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'received' && <ReceivedModal i={i} payNow={payNow} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'note' && <NoteModal i={i} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'proof' && i.bookingId && (
        <Modal open onClose={() => setModal(null)} title={`Send payment proof · ${i.reference}`}>
          <PaymentProofForm bookingId={i.bookingId} amount={payNow || i.outstanding} maxAmount={i.outstanding} currency={i.currency} onDone={() => { setModal(null); refresh() }} onCancel={() => setModal(null)} />
        </Modal>
      )}
      {modal === 'claims' && (
        <Modal open onClose={() => { setModal(null); refresh() }} title={`Manual payment · ${i.reference ?? `credit account with ${i.counterparty}`}`}>
          <p className="mb-3 text-sm text-muted">A manual payment counts only after both levels shown on it: level 1, the money is confirmed as arrived; level 2, it is approved (by a second person at the seller) or confirmed (by the buyer agency, older flow).</p>
          {i.bookingId ? <PaymentClaims bookingId={i.bookingId} /> : <PaymentClaims connectionId={i.connectionId!} />}
        </Modal>
      )}
      {modal === 'booking' && booking && <BookingDetail booking={booking} onClose={() => { setModal(null); refresh() }} onChange={setBooking} />}
      {checkout.element}
    </div>
  )
}

function History({ itemKey }: { itemKey: string }) {
  const { data, isLoading } = useQuery({ queryKey: ['payfollow', 'notes', itemKey], queryFn: () => api.get<PayNote[]>(`/payfollow/notes?key=${encodeURIComponent(itemKey)}`) })
  const label: Record<PayNote['kind'], string> = { Note: 'Note', Reminder: 'Reminder', AutoReminder: 'Automatic reminder', Received: 'Received' }
  return (
    <div>
      <p className="label">History</p>
      {isLoading ? <Spinner /> : !data?.length ? <p className="text-sm text-muted">No reminders or notes yet.</p> : (
        <ul className="max-h-60 space-y-2 overflow-y-auto text-sm">
          {data.map((n) => (
            <li key={n.id} className="rounded-lg bg-paper px-3 py-2">
              <p className="text-xs text-muted"><b className={cx(n.kind === 'Received' ? 'text-emerald-700' : n.kind === 'Note' ? 'text-ink' : 'text-accent')}>{label[n.kind]}</b> · {date(n.createdAt, true)}{n.promiseDate && ` · promised by ${date(n.promiseDate)}`}</p>
              <p className="whitespace-pre-line">{n.text}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RemindModal({ i, payNow, onClose, onDone }: { i: PayItem; payNow: number; onClose: () => void; onDone: () => void }) {
  const [msg, setMsg] = useState('')
  const m = useMutation({ mutationFn: () => api.post('/payfollow/remind', { key: i.key, message: msg || null }), onSuccess: () => { onDone(); onClose() } })
  return (
    <Modal open onClose={onClose} title={`Remind ${i.counterparty}`} size="sm">
      <Notice>They get an alert, an email and a WhatsApp: {i.kind === 'credit' ? `${money(i.outstanding, i.currency)} outstanding on the credit account` : `${money(payNow, i.currency)} for ${i.reference}${i.nextDue ? (i.bucket === 'overdue' ? `, overdue since ${date(i.nextDue)}` : `, due ${date(i.nextDue)}`) : ''}`}.</Notice>
      <Textarea label="Add a short note (optional)" className="mt-3" rows={3} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. Please pay today so we can issue the tickets." />
      <ErrorNote error={m.error} />
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="accent" loading={m.isPending} onClick={() => m.mutate()}><BellRing className="size-4" /> Send reminder</Button></div>
    </Modal>
  )
}

function ReceivedModal({ i, payNow, onClose, onDone }: { i: PayItem; payNow: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(payNow > 0 ? payNow : i.outstanding))
  const [via, setVia] = useState<'Offline' | 'Online'>('Offline')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const rules = useManualRules(i.key).data
  const m = useMutation({ mutationFn: () => api.post<{ message: string; waiting: boolean }>('/payfollow/received', { key: i.key, amount: Number(amount), via, reference: reference || null, note: note || null, reason: reason || null }),
    onSuccess: async (r) => { onDone(); if (r.waiting) await alertBox(r.message); onClose() } })
  return (
    <Modal open onClose={onClose} title={`Payment received from ${i.counterparty}`} size="sm">
      <div className="space-y-3">
        <ManualRulesNote rules={rules} recording />
        <p className="text-sm text-muted">{i.kind === 'credit' ? 'Frees up their credit once verified.' : `${i.reference}: ${money(i.outstanding, i.currency)} still to pay. Enter part or all of it.`}</p>
        <Input label={`Amount (${i.currency})`} type="number" min={1} max={i.outstanding} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <div className="flex gap-2">
          {i.outstanding !== payNow && payNow > 0 && <button type="button" className="rounded-full border border-line px-2.5 py-0.5 text-xs" onClick={() => setAmount(String(payNow))}>Due now {money(payNow, i.currency)}</button>}
          <button type="button" className="rounded-full border border-line px-2.5 py-0.5 text-xs" onClick={() => setAmount(String(i.outstanding))}>All {money(i.outstanding, i.currency)}</button>
        </div>
        <Select label="How" value={via} onChange={(e) => setVia(e.target.value as 'Offline' | 'Online')}>
          <option value="Offline">Bank / UPI / cash / cheque</option><option value="Online">My own payment link / gateway</option>
        </Select>
        <Input label={`Reference (UTR / UPI / receipt no.)${rules?.referenceRequired ? '' : ' (optional)'}`} value={reference} onChange={(e) => setReference(e.target.value)} />
        {rules?.reasonRequired && <Textarea label="Why not online? (required)" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. bank transfer agreed with the buyer" />}
        {i.kind === 'credit' && <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />}
        <ErrorNote error={m.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="success" loading={m.isPending} onClick={() => m.mutate()} disabled={!(Number(amount) > 0) || rules?.allowed === false}>Record payment</Button></div>
      </div>
    </Modal>
  )
}

function NoteModal({ i, onClose, onDone }: { i: PayItem; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('')
  const [promise, setPromise] = useState('')
  const m = useMutation({ mutationFn: () => api.post('/payfollow/notes', { key: i.key, text: text || null, promiseDate: promise || null }), onSuccess: () => { onDone(); onClose() } })
  return (
    <Modal open onClose={onClose} title={`Follow-up note · ${i.counterparty}`} size="sm">
      <div className="space-y-3">
        <Textarea label="What was agreed" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Spoke to Ravi, pays half on Friday, rest before departure." />
        <Input label="Promised to pay by (optional)" type="date" min={new Date().toISOString().slice(0, 10)} value={promise} onChange={(e) => setPromise(e.target.value)} />
        <p className="text-xs text-muted">Notes are private to your agency.</p>
        <ErrorNote error={m.error} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()} disabled={!text.trim() && !promise}>Save</Button></div>
      </div>
    </Modal>
  )
}
