// One agency's account with a supplier (owner, 3 Dec 2026): credit or top-up (the seller decides per My agent / Handshake buyer after checking
// trust), payment days per booking or a weekly / fortnightly / monthly statement, stop new credit when overdue, reminders; the buyer pays several
// bookings at once (picks them, else oldest due first) and anything over becomes top-up balance. Opened from Handshakes (?account=ID), Payments
// follow-up and the alerts. Server: Infrastructure/AgencyAccounts.cs (/api/agency-accounts).
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, CheckCircle2, CreditCard, Download, Printer, Receipt, Settings2, Undo2, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { csvText } from '../lib/csv'
import type { AccountPayMode, LedgerEntry } from '../lib/types'
import { useCheckout } from './Checkout'
import { ManualRulesNote, PaymentClaims, PaymentProofForm, useManualRules } from './PaymentProof'
import { Badge, Button, ErrorNote, Input, Modal, Notice, Select, Spinner, Tabs, cx } from './ui'
import { brandName } from '../lib/brand'

export interface AccountTerms { kind: 'Booking' | 'Statement'; days: number; from: 'Booked' | 'Confirmed' | 'BeforeTravel'; cycle: 'Weekly' | 'Fortnightly' | 'Monthly'; stopWhenOverdue: boolean; allowUntil?: string | null; remind: boolean; remindBefore: number; remindEvery: number }
export interface AcctOpen { bookingId: number; reference: string; title: string; currency: string; total: number; paid: number; outstanding: number; due?: string | null; overdueDays: number; status: string; bookedAt: string; travelDate?: string | null; statementStart?: string | null }
export interface AcctStatement { start: string; end: string; due?: string | null; opening: number; bookings: number; refunds: number; payments: number; closing: number; outstanding: number; count: number; state: string }
export interface Account {
  connectionId: number; status: string; kind: string; iAmSeller: boolean; otherId: number; otherName: string; currency: string; payMode: AccountPayMode
  creditLimit: number; creditUsed: number; creditLeft: number; advance: number; canBook: number; terms: AccountTerms; termsText?: string | null; overdue: number; overdueCount: number
  nextDue?: string | null; nextDueAmount: number; held?: string | null; open: AcctOpen[]; statements: AcctStatement[]; payOnline: boolean; payOnlineVia?: string | null; maxPayment: number
}
interface StatementDetail { statement: AcctStatement; lines: { id: number; type: string; amount: number; balanceAfter: number; note?: string | null; reference?: string | null; at: string }[]; bookings: AcctOpen[]; buyer: string; seller: string; currency: string }
export interface AccountBrief { connected: boolean; connectionId?: number; payMode: AccountPayMode; advance: number; creditLeft: number; held?: string | null; termsText?: string | null; currency: string }

export const PAY_MODE: Record<AccountPayMode, string> = { Credit: 'Credit', Topup: 'Top-up only', Both: 'Top-up + credit' }
const LEDGER: Record<string, string> = { BookingDebit: 'Booking', Refund: 'Freed (cancelled)', Payment: 'Payment', Adjustment: 'Price change', TopUp: 'Top-up', AdvanceUse: 'Paid from top-up', AdvanceBack: 'Back to top-up', AdvanceReturn: 'Given back' }
const TOPUP_TYPES = ['TopUp', 'AdvanceUse', 'AdvanceBack', 'AdvanceReturn']

/** The buyer's account with one supplier, for the booking window. */
export function useAccountWith(sellerId?: number | null, enabled = true) {
  return useQuery({ queryKey: ['agency-account', 'with', sellerId], queryFn: () => api.get<AccountBrief>(`/agency-accounts/with/${sellerId}`), enabled: !!sellerId && enabled, staleTime: 30_000 })
}

type Tab = 'due' | 'statements' | 'ledger' | 'settings'

export function AccountPanel({ connectionId, onClose, startTab }: { connectionId: number; onClose: () => void; startTab?: Tab }) {
  const q = useQuery({ queryKey: ['agency-account', connectionId], queryFn: () => api.get<Account>(`/agency-accounts/${connectionId}`) })
  const a = q.data
  const [tab, setTab] = useState<Tab>(startTab ?? 'due')
  const [picked, setPicked] = useState<number[]>([])
  const [pay, setPay] = useState<null | 'pay' | 'topup' | 'record'>(null)
  const [statement, setStatement] = useState<string | null>(null)
  const pickedTotal = useMemo(() => (a?.open ?? []).filter((o) => picked.includes(o.bookingId)).reduce((s, o) => s + o.outstanding, 0), [a, picked])
  return (
    <Modal open side onClose={onClose} title={a ? `Account: ${a.otherName}` : 'Account'} size="xl">
      <div data-agency-account>
        <ErrorNote error={q.error} />
        {!a ? <Spinner /> : <>
          <p className="mb-3 text-sm text-muted">{a.iAmSeller ? `What ${a.otherName} buys from you and pays you.` : `Your account with ${a.otherName}.`} <Badge tone={a.payMode === 'Credit' ? 'brand' : a.payMode === 'Topup' ? 'green' : 'blue'}>{PAY_MODE[a.payMode]}</Badge>
            {a.termsText && <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold"><CalendarClock className="size-3.5" />{a.termsText}</span>}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-account-tiles>
            {a.payMode !== 'Topup' && <Tile label="Credit left" value={money(a.creditLeft, a.currency)} sub={`of ${money(a.creditLimit, a.currency)} · used ${money(a.creditUsed, a.currency)}`} />}
            {a.payMode !== 'Credit' && <Tile label="Top-up balance" value={money(a.advance, a.currency)} sub="paid in advance, not used yet" tone="green" />}
            <Tile label="Overdue" value={money(a.overdue, a.currency)} sub={a.overdueCount ? `${a.overdueCount} booking${a.overdueCount > 1 ? 's' : ''}` : 'nothing overdue'} tone={a.overdue > 0 ? 'red' : undefined} />
            <Tile label="Next due" value={a.nextDue ? money(a.nextDueAmount, a.currency) : '—'} sub={a.nextDue ? `by ${date(a.nextDue)}` : a.termsText ? 'nothing due' : 'no payment days set'} />
          </div>
          {a.held && <div className="mt-3"><Notice tone="amber"><span data-account-held><AlertTriangle className="mr-1 inline size-4" />{a.held}. {a.iAmSeller ? 'Their new bookings on the account go as requests until it is paid.' : 'New bookings on your account go as requests until it is paid.'}</span></Notice></div>}
          {!a.held && a.terms.allowUntil && a.overdue > 0 && <div className="mt-3"><Notice>Bookings on the account allowed although overdue until {date(a.terms.allowUntil, true)}.</Notice></div>}

          <div className="mt-4 flex flex-wrap gap-2">
            {!a.iAmSeller && a.status === 'Accepted' && <>
              {a.creditUsed > 0 && <Button variant="accent" onClick={() => setPay('pay')} data-account-pay><CreditCard className="size-4" /> {picked.length ? `Pay ${picked.length} selected (${money(pickedTotal, a.currency)})` : 'Pay'}</Button>}
              {a.payMode !== 'Credit' && <Button variant="outline" onClick={() => setPay('topup')} data-account-topup><Wallet className="size-4" /> Top up</Button>}
            </>}
            {a.iAmSeller && a.status === 'Accepted' && (a.creditUsed > 0 || a.payMode !== 'Credit') &&
              <Button variant="accent" onClick={() => setPay('record')} data-account-record><Receipt className="size-4" /> {a.creditUsed > 0 ? 'Record a payment' : 'Add top-up received'}</Button>}
          </div>

          <div className="mt-4">
            <Tabs<Tab> value={tab} onChange={setTab} tabs={[
              { value: 'due', label: `To pay (${a.open.length})` },
              ...(a.terms.kind === 'Statement' ? [{ value: 'statements' as Tab, label: 'Statements' }] : []),
              { value: 'ledger', label: 'Ledger' },
              ...(a.iAmSeller ? [{ value: 'settings' as Tab, label: <><Settings2 className="mr-1 inline size-3.5" />Credit, top-up & terms</> }] : []),
            ]} />
            {tab === 'due' && <OpenList a={a} picked={picked} setPicked={setPicked} />}
            {tab === 'statements' && <Statements a={a} onOpen={setStatement} />}
            {tab === 'ledger' && <Ledger id={a.connectionId} currency={a.currency} />}
            {tab === 'settings' && a.iAmSeller && <SettingsForm a={a} />}
          </div>
          <div className="mt-4"><p className="label">Manual payments</p><PaymentClaims connectionId={a.connectionId} compact /></div>
        </>}
      </div>
      {a && pay && <PayBox a={a} mode={pay} picked={pay === 'topup' ? [] : picked} pickedTotal={pay === 'topup' ? 0 : pickedTotal} onClose={() => { setPay(null); setPicked([]) }} />}
      {a && statement && <StatementView id={a.connectionId} start={statement} onClose={() => setStatement(null)} />}
    </Modal>
  )
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'red' | 'green' }) {
  return (
    <div className={cx('rounded-lg border p-3', tone === 'red' ? 'border-red-200 bg-red-50' : tone === 'green' ? 'border-emerald-200 bg-emerald-50' : 'border-line bg-paper')}>
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className={cx('text-lg font-bold tabular-nums', tone === 'red' && 'text-red-700', tone === 'green' && 'text-emerald-700')}>{value}</p>
      {sub && <p className="text-[11px] text-muted">{sub}</p>}
    </div>
  )
}

function OpenList({ a, picked, setPicked }: { a: Account; picked: number[]; setPicked: (v: number[]) => void }) {
  if (!a.open.length) return <p className="py-6 text-center text-sm text-muted" data-account-empty><CheckCircle2 className="mr-1 inline size-4 text-emerald-600" />Nothing to pay on the account.</p>
  const toggle = (id: number) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])
  const all = picked.length === a.open.length
  return (
    <div>
      <p className="mb-2 text-xs text-muted">{a.iAmSeller ? 'Tick the bookings a payment is for (none = oldest due first).' : 'Tick the bookings you are paying (none = oldest due first). Anything more than you owe stays as top-up balance.'}</p>
      <div className="divide-y divide-line rounded-lg border border-line">
        <label className="flex items-center gap-2 bg-paper px-3 py-2 text-xs font-semibold"><input type="checkbox" checked={all} onChange={() => setPicked(all ? [] : a.open.map((o) => o.bookingId))} /> Select all ({a.open.length})</label>
        {a.open.map((o) => (
          <label key={o.bookingId} className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-paper" data-account-open={o.reference}>
            <input type="checkbox" className="mt-1" checked={picked.includes(o.bookingId)} onChange={() => toggle(o.bookingId)} />
            <span className="min-w-0 flex-1">
              <span className="font-mono text-xs font-semibold text-brand">{o.reference}</span> <span className="font-semibold">{o.title}</span>
              <span className="block text-xs text-muted">Booked {date(o.bookedAt)}{o.travelDate ? ` · event ${date(o.travelDate)}` : ''}{o.paid > 0 ? ` · paid ${money(o.paid, o.currency)} of ${money(o.total, o.currency)}` : ''}{o.status === 'Pending' ? ' · waiting for the seller' : ''}</span>
            </span>
            <span className="text-right">
              <span className="block font-bold tabular-nums">{money(o.outstanding, o.currency)}</span>
              {o.due ? <span className={cx('text-xs font-semibold', o.overdueDays > 0 ? 'text-red-600' : 'text-muted')}>{o.overdueDays > 0 ? `${o.overdueDays} day${o.overdueDays > 1 ? 's' : ''} overdue` : `due ${date(o.due)}`}</span> : <span className="text-xs text-muted">no due date</span>}
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}

function PayBox({ a, mode, picked, pickedTotal, onClose }: { a: Account; mode: 'pay' | 'topup' | 'record'; picked: number[]; pickedTotal: number; onClose: () => void }) {
  const qc = useQueryClient()
  const done = () => { void qc.invalidateQueries({ queryKey: ['agency-account'] }); void qc.invalidateQueries({ queryKey: ['connections'] }); void qc.invalidateQueries({ queryKey: ['payfollow'] }); onClose() }
  const suggested = mode === 'topup' ? 0 : picked.length ? pickedTotal : a.overdue > 0 ? a.overdue : a.creditUsed
  const [amount, setAmount] = useState(suggested > 0 ? String(Math.round(suggested * 100) / 100) : '')
  const [how, setHow] = useState<'online' | 'proof'>(a.payOnline ? 'online' : 'proof')
  const [reference, setReference] = useState(''), [note, setNote] = useState(''), [reason, setReason] = useState('')
  const rules = useManualRules(`c:${a.connectionId}`).data
  const checkout = useCheckout(() => done())
  const n = Number(amount) || 0
  const extra = Math.max(0, n - (mode === 'topup' ? 0 : a.creditUsed))
  const record = useMutation({
    mutationFn: () => api.post(`/connections/${a.connectionId}/payments`, { amount: n, reference: reference || null, note: note || null, reason: reason || null, bookingIds: picked }),
    onSuccess: done,
  })
  const title = mode === 'record' ? `Payment received from ${a.otherName}` : mode === 'topup' ? `Top up with ${a.otherName}` : `Pay ${a.otherName}`
  return (
    <Modal open onClose={onClose} title={title} size="md">
      <div className="space-y-4" data-account-paybox={mode}>
        <Notice>
          {picked.length ? <>For {picked.length} booking{picked.length > 1 ? 's' : ''}: <b>{money(pickedTotal, a.currency)}</b>. </> : mode !== 'topup' && a.creditUsed > 0 ? <>Owed on the account: <b>{money(a.creditUsed, a.currency)}</b>; paid oldest due first. </> : null}
          {a.payMode !== 'Credit' ? (extra > 0 ? <>{money(extra, a.currency)} will be <b>top-up balance</b> for the next bookings.</> : mode === 'topup' ? 'The money stays as top-up balance: bookings paid from it are confirmed at once on instant listings.' : '') : ''}
        </Notice>
        <Input label={`Amount (${a.currency})`} type="number" min={1} max={a.maxPayment} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required data-account-amount />
        {mode === 'record' ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); record.mutate() }}>
            <ManualRulesNote rules={rules} recording />
            <Input label={`Reference (NEFT UTR, cheque no., UPI ref)${rules?.referenceRequired ? '' : ' (optional)'}`} value={reference} onChange={(e) => setReference(e.target.value)} required={!!rules?.referenceRequired} />
            {rules?.reasonRequired && <Input label="Why not online? (required)" value={reason} onChange={(e) => setReason(e.target.value)} required />}
            <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <ErrorNote error={record.error} />
            <Button type="submit" className="w-full" loading={record.isPending} disabled={n <= 0 || rules?.allowed === false}>Record {money(n, a.currency)}</Button>
          </form>
        ) : <>
          <div className="grid grid-cols-2 gap-2">
            {([['online', 'Pay online', a.payOnline ? (a.payOnlineVia === 'seller' ? "Card / UPI / net banking to the supplier's own gateway" : `Card / UPI / net banking through ${brandName()}`) : 'Not available for this supplier'], ['proof', 'Paid already? Send proof', 'Bank / UPI / cash / cheque: the supplier checks it']] as const).map(([v, l, t]) => (
              <button type="button" key={v} disabled={v === 'online' && !a.payOnline} onClick={() => setHow(v)} className={cx('rounded-lg border p-3 text-left text-sm disabled:opacity-50', how === v ? 'border-brand bg-brand-light' : 'border-line')}>
                <p className="font-semibold">{l}</p><p className="text-xs text-muted">{t}</p>
              </button>
            ))}
          </div>
          {how === 'online'
            ? <Button variant="accent" className="w-full" loading={checkout.busy} disabled={n <= 0} onClick={() => void checkout.start('/payments/settlement-checkout', { connectionId: a.connectionId, amount: n, bookingIds: picked })}>Pay {money(n, a.currency)}</Button>
            : <PaymentProofForm key={amount} connectionId={a.connectionId} amount={n} maxAmount={a.maxPayment} currency={a.currency} bookingIds={picked} onDone={done} onCancel={onClose} />}
        </>}
        {checkout.element}
      </div>
    </Modal>
  )
}

function Statements({ a, onOpen }: { a: Account; onOpen: (start: string) => void }) {
  if (!a.statements.length) return <p className="py-6 text-center text-sm text-muted">No statements yet.</p>
  const tone = (s: string) => s === 'Overdue' ? 'red' : s === 'Due' ? 'amber' : s === 'Paid' ? 'green' : s === 'Running' ? 'blue' : 'gray'
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Period</th><th className="text-right">Bookings</th><th className="text-right">Paid</th><th className="text-right">Still to pay</th><th>Due</th><th /></tr></thead>
        <tbody>
          {a.statements.map((s) => (
            <tr key={s.start} data-account-statement={s.start.slice(0, 10)} className="cursor-pointer" onClick={() => onOpen(s.start.slice(0, 10))}>
              <td className="whitespace-nowrap">{date(s.start)} – {date(s.end)}<span className="block text-xs text-muted">{s.count} booking{s.count === 1 ? '' : 's'}</span></td>
              <td className="text-right tabular-nums">{money(s.bookings, a.currency)}</td>
              <td className="text-right tabular-nums">{money(s.payments, a.currency)}</td>
              <td className="text-right font-semibold tabular-nums">{money(s.outstanding, a.currency)}</td>
              <td className="whitespace-nowrap">{s.state === 'Running' ? '—' : date(s.due)}<span className="block"><Badge tone={tone(s.state)}>{s.state === 'Running' ? 'This period' : s.state}</Badge></span></td>
              <td><Button size="sm" variant="ghost">Open</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function StatementView({ id, start, onClose }: { id: number; start: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['agency-account', id, 'statement', start], queryFn: () => api.get<StatementDetail>(`/agency-accounts/${id}/statements/${start}`) })
  const d = q.data
  const csv = () => {
    if (!d) return
    const rows: unknown[][] = [['Statement', `${d.seller} → ${d.buyer}`], ['Period', `${date(d.statement.start)} – ${date(d.statement.end)}`], ['Due', date(d.statement.due)], [],
      ['Date', 'Type', 'Booking', 'Details', 'Amount', 'Balance'], ...d.lines.map((l) => [date(l.at, true), LEDGER[l.type] ?? l.type, l.reference ?? '', l.note ?? '', l.amount, l.balanceAfter]), [],
      ['Booking', 'Product', 'Total', 'Paid', 'Still to pay', 'Due'], ...d.bookings.map((b) => [b.reference, b.title, b.total, b.paid, b.outstanding, date(b.due)])]
    const url = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv' }))
    const el = document.createElement('a'); el.href = url; el.download = `statement-${start}.csv`; el.click(); URL.revokeObjectURL(url)
  }
  return (
    <Modal open onClose={onClose} title="Statement" size="lg">
      <ErrorNote error={q.error} />
      {!d ? <Spinner /> : (
        <div className="space-y-4 print:text-black" data-statement-view>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><p className="text-lg font-bold">{d.seller}</p><p className="text-sm">Statement for <b>{d.buyer}</b> · {date(d.statement.start)} – {date(d.statement.end)}</p>
              <p className="text-sm text-muted">Pay by {date(d.statement.due)}</p></div>
            <div className="flex gap-2 print:hidden"><Button size="sm" variant="outline" onClick={csv}><Download className="size-4" /> CSV</Button><Button size="sm" variant="outline" onClick={() => window.print()}><Printer className="size-4" /> Print / PDF</Button></div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <Tile label="Opening" value={money(d.statement.opening, d.currency)} />
            <Tile label="Bookings" value={money(d.statement.bookings, d.currency)} />
            <Tile label="Cancelled" value={money(d.statement.refunds, d.currency)} />
            <Tile label="Paid" value={money(d.statement.payments, d.currency)} tone="green" />
            <Tile label="Still to pay" value={money(d.statement.outstanding, d.currency)} tone={d.statement.state === 'Overdue' ? 'red' : undefined} />
          </div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Booking</th><th>Product</th><th className="text-right">Total</th><th className="text-right">Paid</th><th className="text-right">Still to pay</th></tr></thead>
            <tbody>{d.bookings.map((b) => <tr key={b.bookingId}><td className="font-mono text-xs">{b.reference}</td><td>{b.title}<span className="block text-xs text-muted">{date(b.bookedAt)} · {b.status}</span></td>
              <td className="text-right tabular-nums">{money(b.total, b.currency)}</td><td className="text-right tabular-nums">{money(b.paid, b.currency)}</td><td className="text-right font-semibold tabular-nums">{money(b.outstanding, b.currency)}</td></tr>)}</tbody>
          </table></div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Date</th><th>Type</th><th>Details</th><th className="text-right">Amount</th><th className="text-right">Balance</th></tr></thead>
            <tbody>{d.lines.map((l) => <tr key={l.id}><td className="whitespace-nowrap">{date(l.at, true)}</td><td>{LEDGER[l.type] ?? l.type}</td><td className="text-xs">{l.note}{l.reference && <span className="block font-mono text-muted">{l.reference}</span>}</td>
              <td className="text-right tabular-nums">{money(l.amount, d.currency)}</td><td className="text-right tabular-nums">{money(l.balanceAfter, d.currency)}</td></tr>)}</tbody>
          </table></div>
        </div>
      )}
    </Modal>
  )
}

function Ledger({ id, currency }: { id: number; currency: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['connections', 'ledger', id], queryFn: () => api.get<LedgerEntry[]>(`/connections/${id}/ledger`) })
  if (isLoading) return <Spinner />
  return (
    <>
      <ErrorNote error={error} />
      {!data?.length ? <p className="py-6 text-center text-sm text-muted">No transactions yet.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Type</th><th>Details</th><th className="text-right">Amount</th><th className="text-right">Balance</th></tr></thead>
            <tbody>
              {data.map((l) => {
                const topup = TOPUP_TYPES.includes(l.type)
                const good = topup ? l.amount > 0 : l.amount < 0
                return (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap">{date(l.createdAt, true)}</td>
                    <td><Badge tone={topup ? 'blue' : l.amount > 0 ? 'amber' : 'green'}>{LEDGER[l.type] ?? l.type}</Badge></td>
                    <td className="text-xs">{l.note}{l.bookingReference && <span className="block font-mono text-muted">{l.bookingReference}</span>}</td>
                    <td className={cx('text-right tabular-nums', good ? 'text-emerald-700' : 'text-red-600')}>{l.amount > 0 ? '+' : '−'}{money(Math.abs(l.amount), currency)}</td>
                    <td className="text-right font-semibold tabular-nums">{money(l.balanceAfter, currency)}<span className="block text-[10px] font-normal text-muted">{topup ? 'top-up' : 'credit used'}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function SettingsForm({ a }: { a: Account }) {
  const qc = useQueryClient()
  const [payMode, setPayMode] = useState<AccountPayMode>(a.payMode)
  const [limit, setLimit] = useState(String(a.creditLimit))
  const [t, setT] = useState<AccountTerms>(a.terms)
  const [allowDays, setAllowDays] = useState('3')
  const [back, setBack] = useState(''), [backNote, setBackNote] = useState('')
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['agency-account'] }); void qc.invalidateQueries({ queryKey: ['connections'] }) }
  const save = useMutation({ mutationFn: () => api.put(`/agency-accounts/${a.connectionId}/settings`, { payMode, terms: t, creditLimit: payMode === 'Topup' ? null : Number(limit) || 0 }), onSuccess: refresh })
  const allow = useMutation({ mutationFn: (days: number) => api.post(`/agency-accounts/${a.connectionId}/allow`, { days }), onSuccess: refresh })
  const giveBack = useMutation({ mutationFn: () => api.post(`/agency-accounts/${a.connectionId}/return`, { amount: Number(back), note: backNote }), onSuccess: () => { setBack(''); setBackNote(''); refresh() } })
  const set = <K extends keyof AccountTerms>(k: K, v: AccountTerms[K]) => setT({ ...t, [k]: v })
  return (
    <div className="space-y-5" data-account-settings>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <div>
          <p className="label">How {a.otherName} pays you</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {([['Credit', 'Credit', 'They book up to a credit limit and pay later (you trust them).'], ['Topup', 'Top-up only', 'They pay you in advance; bookings are paid from that balance. No credit.'], ['Both', 'Top-up + credit', 'The top-up balance pays first; when it is not enough, their credit.']] as const).map(([v, l, d]) => (
              <button type="button" key={v} onClick={() => setPayMode(v)} data-paymode={v} className={cx('rounded-lg border p-3 text-left text-sm', payMode === v ? 'border-brand bg-brand-light' : 'border-line')}>
                <p className="font-semibold">{l}</p><p className="text-xs text-muted">{d}</p>
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">Instant (Online) listings and instant supplier-API fares confirm at once only when the balance or credit covers the whole booking; otherwise the booking goes to you as a request.</p>
        </div>
        {payMode !== 'Topup' && <Input label={`Credit limit (${a.currency})`} type="number" min={0} step="1" value={limit} onChange={(e) => setLimit(e.target.value)} />}
        <div className="rounded-lg border border-line p-3">
          <p className="label">Payment terms</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="They pay" value={t.kind} onChange={(e) => set('kind', e.target.value as AccountTerms['kind'])} data-terms-kind>
              <option value="Booking">Per booking (payment days)</option><option value="Statement">By statement (credit period)</option>
            </Select>
            {t.kind === 'Booking'
              ? <Select label="Counted from" value={t.from} onChange={(e) => set('from', e.target.value as AccountTerms['from'])}>
                  <option value="Booked">Booking date</option><option value="Confirmed">Confirmation</option><option value="BeforeTravel">Before the event date</option>
                </Select>
              : <Select label="Statement" value={t.cycle} onChange={(e) => set('cycle', e.target.value as AccountTerms['cycle'])} data-terms-cycle>
                  <option value="Weekly">Weekly (Monday to Sunday)</option><option value="Fortnightly">Fortnightly (1–15, 16–end)</option><option value="Monthly">Monthly</option>
                </Select>}
            <Input label={t.kind === 'Statement' ? 'Pay within (days after the statement)' : t.from === 'BeforeTravel' ? 'Days before the event' : 'Pay within (days)'} type="number" min={0} max={180}
              value={String(t.days)} onChange={(e) => set('days', Math.max(0, Number(e.target.value) || 0))} hint={t.kind === 'Booking' && t.from !== 'BeforeTravel' ? '0 = no due date' : undefined} data-terms-days />
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={t.stopWhenOverdue} onChange={(e) => set('stopWhenOverdue', e.target.checked)} />
            <span><b>Stop new credit when a payment is overdue</b><span className="block text-xs text-muted">Their new bookings go to you as requests until it is paid. You can let them through for a few days below.</span></span></label>
          <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={t.remind} onChange={(e) => set('remind', e.target.checked)} />
            <span><b>Remind them</b> (bell, email, WhatsApp when they picked it){t.kind === 'Statement' ? ' and send each statement' : ''}</span></label>
          {t.remind && <div className="mt-2 grid grid-cols-2 gap-3">
            <Input label="Days before the due date" type="number" min={0} max={30} value={String(t.remindBefore)} onChange={(e) => set('remindBefore', Math.max(0, Number(e.target.value) || 0))} />
            <Input label="When overdue, every (days)" type="number" min={1} max={30} value={String(t.remindEvery)} onChange={(e) => set('remindEvery', Math.max(1, Number(e.target.value) || 1))} />
          </div>}
        </div>
        <ErrorNote error={save.error} />
        <Button type="submit" loading={save.isPending} data-account-save>Save</Button>
      </form>

      {a.terms.stopWhenOverdue && <div className="rounded-lg border border-line p-3">
        <p className="label">Payment overdue but you trust them?</p>
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Allow bookings on the account for (days)" type="number" min={1} max={60} value={allowDays} onChange={(e) => setAllowDays(e.target.value)} />
          <Button variant="outline" loading={allow.isPending} onClick={() => allow.mutate(Number(allowDays) || 1)} data-account-allow>Allow</Button>
          {a.terms.allowUntil && <Button variant="ghost" onClick={() => allow.mutate(0)}>Stop allowing</Button>}
        </div>
        {a.terms.allowUntil && <p className="mt-1 text-xs text-muted">Allowed until {date(a.terms.allowUntil, true)}.</p>}
        <ErrorNote error={allow.error} />
      </div>}

      {a.advance > 0 && <div className="rounded-lg border border-line p-3">
        <p className="label"><Undo2 className="mr-1 inline size-3.5" />Give top-up money back</p>
        <p className="mb-2 text-xs text-muted">Paid back to them outside {brandName()} (bank transfer). Balance {money(a.advance, a.currency)}.</p>
        <div className="grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
          <Input label="Amount" type="number" min={1} max={a.advance} value={back} onChange={(e) => setBack(e.target.value)} />
          <Input label="How (e.g. NEFT ref)" value={backNote} onChange={(e) => setBackNote(e.target.value)} />
          <Button variant="outline" loading={giveBack.isPending} disabled={!(Number(back) > 0) || backNote.trim().length < 3} onClick={() => giveBack.mutate()}>Record</Button>
        </div>
        <ErrorNote error={giveBack.error} />
      </div>}
    </div>
  )
}
