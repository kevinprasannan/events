import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Copy, CreditCard, IndianRupee, Link2, MessageCircle, ReceiptText, Settings2, UserPlus, Wallet, X } from 'lucide-react'
import { AccountPanel, PAY_MODE } from '../../components/AgencyAccount'
import { useCheckout, type PaymentConfig } from '../../components/Checkout'
import { ManualRulesNote, PaymentClaims, PaymentProofForm, useManualRules, usePendingApprovals } from '../../components/PaymentProof'
import { useAuth } from '../../auth/AuthContext'
import { api, qs } from '../../lib/api'
import { date, money, planName } from '../../lib/format'
import { planRank, type Connection, type ConnectionKind, type LedgerEntry, type MarkupType } from '../../lib/types'
import { Badge, Button, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, StatusBadge, Tabs, Textarea, cx } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'
import { PremiumBadge } from '../../components/PremiumBadge'
import { brandName } from '../../lib/brand'

type Tab = 'inbox' | 'suppliers' | 'buyers'

export default function Network() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'inbox'
  const setTab = (t: Tab) => setParams({ tab: t })
  // The account panel (3 Dec 2026): ?account=ID (alerts and Payments follow-up link here).
  const accountId = Number(params.get('account')) || null
  const openAccount = (id: number | null) => { const p = new URLSearchParams(params); if (id) p.set('account', String(id)); else p.delete('account'); setParams(p) }
  const isSeller = !!user && planRank(user.plan) >= 2

  const [respond, setRespond] = useState<Connection | null>(null)
  const [terms, setTerms] = useState<Connection | null>(null)
  const [payment, setPayment] = useState<Connection | null>(null)
  const [ledger, setLedger] = useState<Connection | null>(null)
  const [invite, setInvite] = useState(false)
  const [payOnline, setPayOnline] = useState<Connection | null>(null)
  const payCfg = useQuery({ queryKey: ['payments', 'config'], queryFn: () => api.get<PaymentConfig>('/payments/config') })
  const pending = usePendingApprovals()

  const inbox = useQuery({ queryKey: ['connections', 'inbox'], queryFn: () => api.get<Connection[]>('/connections/inbox') })
  const list = useQuery({
    queryKey: ['connections', tab],
    queryFn: () => api.get<Connection[]>(`/connections${qs({ role: tab })}`),
    enabled: tab !== 'inbox',
  })

  const qc = useQueryClient()
  const quick = useMutation({
    mutationFn: ({ c, action }: { c: Connection; action: 'reject' | 'acceptInvite' | 'block' | 'unblock' }) => {
      if (action === 'reject') return api.post(`/connections/${c.id}/respond`, { accept: false })
      if (action === 'acceptInvite') return api.post(`/connections/${c.id}/respond`, { accept: true })
      return api.post(`/connections/${c.id}/block${action === 'unblock' ? '?unblock=true' : ''}`)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['connections'] }); void qc.invalidateQueries({ queryKey: ['dashboard'] }) },
  })

  const rows = tab === 'inbox' ? inbox.data : list.data
  const loading = tab === 'inbox' ? inbox.isLoading : list.isLoading

  return (
    <>
      <PageHeader
        title="Handshakes"
        subtitle="A handshake builds trust and gives a buyer a credit account. Mark each buyer as My agent (known before) or Handshake (met here). They get your price for that customer type, plus an optional extra markup."
        action={isSeller && <Button onClick={() => setInvite(true)}><UserPlus className="size-4" /> Invite an agent</Button>}
      />

      {isSeller && <JoinLinkCard />}

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'inbox', label: <>Requests {!!inbox.data?.length && <span className="ml-1 rounded-full bg-accent px-1.5 text-[11px] text-deep">{inbox.data.length}</span>}</> },
          { value: 'suppliers', label: 'My suppliers' },
          ...(isSeller ? [{ value: 'buyers' as Tab, label: 'My buyers' }] : []),
        ]}
      />

      <ErrorNote error={inbox.error || list.error || quick.error} />

      {loading ? <Spinner /> : !rows?.length ? (
        <Empty title={tab === 'inbox' ? 'No pending requests' : tab === 'suppliers' ? 'No suppliers yet' : 'No buyers yet'}>
          {tab === 'suppliers' && 'Browse the network and send a request to a supplier to get started.'}
          {tab === 'buyers' && 'Share your inventory on the network or invite agents directly.'}
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{tab === 'suppliers' ? 'Supplier' : tab === 'buyers' ? 'Buyer' : 'From'}</th>
                <th>Status</th>
                <th>Extra markup</th>
                <th className="text-right">Credit limit</th>
                <th className="text-right">Used</th>
                <th className="text-right">Available</th>
                <th className="text-right">Top-up</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const iAmSeller = c.seller.id === user?.id
                const other = iAmSeller ? c.buyer : c.seller
                return (
                  <tr key={c.id}>
                    <td className="min-w-52">
                      <p className="font-semibold">{other.agencyName} <PremiumBadge id={other.id} /></p>
                      <p className="text-xs text-muted">{other.contactName} · {other.city}</p>
                      {c.status === 'Accepted' && <Badge tone={c.kind === 'MyAgent' ? 'brand' : 'blue'} className="mt-1">{c.kind === 'MyAgent' ? 'My agent' : 'Handshake'}</Badge>}
                      {tab === 'inbox' && (
                        <p className="mt-1 text-xs">
                          <Badge tone={c.initiatedBySeller ? 'blue' : 'brand'}>{c.initiatedBySeller ? 'Invitation from seller' : 'Wants to buy from you'}</Badge>
                        </p>
                      )}
                      {c.inventoryTitle && <p className="mt-1 text-xs text-muted">About: {c.inventoryTitle}</p>}
                      {c.requestMessage && <p className="mt-1 max-w-xs text-xs text-ink/80 italic">“{c.requestMessage}”</p>}
                    </td>
                    <td><StatusBadge status={c.status} /><p className="mt-1 text-xs text-muted">{date(c.respondedAt ?? c.createdAt)}</p></td>
                    <td className="whitespace-nowrap">{c.markupType === 'Percent' ? `${c.markupValue}%` : money(c.markupValue)}</td>
                    <td className="text-right tabular-nums">{money(c.creditLimit)}</td>
                    <td className="text-right tabular-nums">{money(c.creditUsed)}</td>
                    <td className="text-right font-semibold tabular-nums">{c.payMode === 'Topup' ? '—' : money(c.creditAvailable)}
                      {!!c.overdue && c.overdue > 0 && <span className="block"><Badge tone="red">{money(c.overdue)} overdue</Badge></span>}
                      {!c.overdue && c.nextDue && <span className="block text-[11px] font-normal text-muted">next due {date(c.nextDue)}</span>}</td>
                    <td className="text-right tabular-nums" data-topup-cell>{c.payMode && c.payMode !== 'Credit' ? money(c.advanceBalance ?? 0) : '—'}
                      {c.status === 'Accepted' && <span className="block"><Badge tone={c.payMode === 'Topup' ? 'green' : c.payMode === 'Both' ? 'blue' : 'gray'}>{PAY_MODE[c.payMode ?? 'Credit']}</Badge></span>}
                      {c.termsText && <span className="block text-[11px] text-muted">{c.termsText}</span>}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        {c.canRespond && iAmSeller && <>
                          <Button size="sm" variant="success" onClick={() => setRespond(c)}><Check className="size-3.5" /> Accept</Button>
                          <Button size="sm" variant="outline" onClick={() => quick.mutate({ c, action: 'reject' })}><X className="size-3.5" /></Button>
                        </>}
                        {c.canRespond && !iAmSeller && <>
                          <Button size="sm" variant="success" onClick={() => quick.mutate({ c, action: 'acceptInvite' })}><Check className="size-3.5" /> Accept</Button>
                          <Button size="sm" variant="outline" onClick={() => quick.mutate({ c, action: 'reject' })}><X className="size-3.5" /></Button>
                        </>}
                        {iAmSeller && (() => { const n = pending.data?.filter((x) => x.connectionId === c.id).length ?? 0; return n > 0 && <Button size="sm" variant="accent" onClick={() => setLedger(c)}>{n} payment{n > 1 ? 's' : ''} to approve</Button> })()}
                        {(c.status === 'Accepted' || c.status === 'Blocked') && <>
                          <Button size="sm" variant="outline" onClick={() => openAccount(c.id)} title="Account: credit, top-up, payment terms, statements" data-open-account={c.id}><Wallet className="size-3.5" /> Account</Button>
                          <Button size="sm" variant="ghost" onClick={() => setLedger(c)} title="Ledger"><ReceiptText className="size-4" /></Button>
                        </>}
                        {iAmSeller && c.status === 'Accepted' && <>
                          <Button size="sm" variant="ghost" onClick={() => setTerms(c)} title="Markup & credit"><Settings2 className="size-4" /></Button>
                          <Button size="sm" variant="ghost" onClick={() => setPayment(c)} title="Record payment" disabled={c.creditUsed <= 0}><IndianRupee className="size-4" /></Button>
                          <Button size="sm" variant="ghost" onClick={async () => await confirmBox(`Block ${other.agencyName}? They won't be able to book your inventory.`) && quick.mutate({ c, action: 'block' })} title="Block"><Ban className="size-4" /></Button>
                        </>}
                        {iAmSeller && c.status === 'Blocked' && <Button size="sm" variant="outline" onClick={() => quick.mutate({ c, action: 'unblock' })}>Unblock</Button>}
                        {!iAmSeller && (c.status === 'Accepted' || c.status === 'Blocked') && (c.creditUsed > 0 || (c.payMode ?? 'Credit') !== 'Credit') && (
                          <Button size="sm" variant="accent" onClick={() => openAccount(c.id)}><CreditCard className="size-3.5" /> {c.creditUsed > 0 ? 'Pay' : 'Top up'}</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {respond && <TermsModal connection={respond} mode="accept" onClose={() => setRespond(null)} />}
      {terms && <TermsModal connection={terms} mode="edit" onClose={() => setTerms(null)} />}
      {payment && <PaymentModal connection={payment} onClose={() => setPayment(null)} />}
      {ledger && <LedgerModal connection={ledger} viewerId={user!.id} onClose={() => setLedger(null)} />}
      {invite && <InviteModal onClose={() => setInvite(false)} />}
      {accountId && <AccountPanel connectionId={accountId} onClose={() => openAccount(null)} />}
      {payOnline && <PayOnlineModal connection={payOnline} gateway={!!payCfg.data?.enabled} onClose={() => setPayOnline(null)} />}
    </>
  )
}

function KindPicker({ kind, setKind }: { kind: ConnectionKind; setKind: (k: ConnectionKind) => void }) {
  return (
    <div>
      <span className="label">Customer type</span>
      <div className="grid grid-cols-2 gap-2">
        {([['MyAgent', 'My agent', 'Someone you already know: gets your My-agent price'], ['Handshake', 'Handshake', `Met through ${brandName()}: gets your Handshake price`]] as const).map(([v, l, t]) => (
          <button type="button" key={v} onClick={() => setKind(v)} className={cx('rounded-lg border p-3 text-left text-sm', kind === v ? 'border-brand bg-brand-light' : 'border-line')}>
            <p className="font-semibold">{l}</p><p className="text-xs text-muted">{t}</p>
          </button>
        ))}
      </div>
    </div>
  )
}

function TermsFields({ markupType, setMarkupType, markupValue, setMarkupValue, creditLimit, setCreditLimit }: {
  markupType: MarkupType; setMarkupType: (v: MarkupType) => void
  markupValue: string; setMarkupValue: (v: string) => void
  creditLimit: string; setCreditLimit: (v: string) => void
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Select label="Markup type" value={markupType} onChange={(e) => setMarkupType(e.target.value as MarkupType)}>
        <option value="Fixed">Fixed (₹ per unit)</option>
        <option value="Percent">Percentage</option>
      </Select>
      <Input label={markupType === 'Percent' ? 'Extra markup %' : 'Extra markup ₹ / unit'} hint="Optional, on top of the type price" type="number" min={0} step="0.01" max={markupType === 'Percent' ? 100 : undefined} value={markupValue} onChange={(e) => setMarkupValue(e.target.value)} />
      <Input label="Credit limit (₹)" type="number" min={0} step="1" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} required />
    </div>
  )
}

function useInvalidateNetwork() {
  const qc = useQueryClient()
  return () => { void qc.invalidateQueries({ queryKey: ['connections'] }); void qc.invalidateQueries({ queryKey: ['dashboard'] }) }
}

function TermsModal({ connection: c, mode, onClose }: { connection: Connection; mode: 'accept' | 'edit'; onClose: () => void }) {
  const invalidate = useInvalidateNetwork()
  const [markupType, setMarkupType] = useState<MarkupType>(c.markupType)
  const [markupValue, setMarkupValue] = useState(String(c.markupValue))
  const [creditLimit, setCreditLimit] = useState(String(c.creditLimit))
  const [kind, setKind] = useState<ConnectionKind>(c.kind)
  const m = useMutation({
    mutationFn: () => {
      const body = { markupType, markupValue: Number(markupValue), creditLimit: Number(creditLimit), kind }
      return mode === 'accept' ? api.post(`/connections/${c.id}/respond`, { accept: true, ...body }) : api.put(`/connections/${c.id}/terms`, body)
    },
    onSuccess: () => { invalidate(); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={mode === 'accept' ? `Accept ${c.buyer.agencyName}` : `Terms for ${c.buyer.agencyName}`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <KindPicker kind={kind} setKind={setKind} />
        <TermsFields {...{ markupType, setMarkupType, markupValue, setMarkupValue, creditLimit, setCreditLimit }} />
        <p className="text-xs text-muted">The buyer pays your price for their customer type, plus any extra markup, and only sees the final price. The credit limit is the most they can owe you at one time.</p>
        {mode === 'edit' && <Notice>Currently used: <b>{money(c.creditUsed)}</b>. New bookings are blocked once used credit reaches the limit.</Notice>}
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>{mode === 'accept' ? 'Accept handshake' : 'Save terms'}</Button>
      </form>
    </Modal>
  )
}

function PaymentModal({ connection: c, onClose }: { connection: Connection; onClose: () => void }) {
  const invalidate = useInvalidateNetwork()
  const [amount, setAmount] = useState(String(c.creditUsed))
  const [note, setNote] = useState('')
  const [reference, setReference] = useState('')
  const [reason, setReason] = useState('')
  const rules = useManualRules(`c:${c.id}`).data
  const m = useMutation({
    mutationFn: () => api.post(`/connections/${c.id}/payments`, { amount: Number(amount), note: note || null, reference: reference || null, reason: reason || null }),
    onSuccess: () => { invalidate(); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={`Record payment from ${c.buyer.agencyName}`} size="sm">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <Notice>Outstanding: <b>{money(c.creditUsed)}</b>. Recording a payment frees up this buyer's credit{rules?.twoLevel ? ' once they confirm it' : ''}.</Notice>
        <ManualRulesNote rules={rules} recording />
        <Input label="Amount received (₹)" type="number" min={1} max={c.creditUsed} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <Input label={`Reference (NEFT UTR, cheque no., UPI ref)${rules?.referenceRequired ? '' : ' (optional)'}`} value={reference} onChange={(e) => setReference(e.target.value)} required={!!rules?.referenceRequired} />
        {rules?.reasonRequired && <Input label="Why not online? (required)" value={reason} onChange={(e) => setReason(e.target.value)} required />}
        <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending} disabled={rules?.allowed === false}>Record payment</Button>
      </form>
    </Modal>
  )
}

function LedgerModal({ connection: c, viewerId, onClose }: { connection: Connection; viewerId: number; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['connections', 'ledger', c.id], queryFn: () => api.get<LedgerEntry[]>(`/connections/${c.id}/ledger`) })
  const other = c.seller.id === viewerId ? c.buyer : c.seller
  const labels: Record<string, string> = { BookingDebit: 'Booking', Refund: 'Refund', Payment: 'Payment', Adjustment: 'Adjustment', TopUp: 'Top-up', AdvanceUse: 'Paid from top-up', AdvanceBack: 'Back to top-up', AdvanceReturn: 'Given back' }
  return (
    <Modal open onClose={onClose} title={`Credit ledger: ${other.agencyName}`} size="lg">
      <div className="mb-4 grid grid-cols-3 gap-3 text-center">
        <div className="rounded-lg bg-paper p-3"><p className="label">Limit</p><p className="font-bold">{money(c.creditLimit)}</p></div>
        <div className="rounded-lg bg-paper p-3"><p className="label">Used</p><p className="font-bold">{money(c.creditUsed)}</p></div>
        <div className="rounded-lg bg-paper p-3"><p className="label">Available</p><p className="font-bold text-emerald-700">{money(c.creditAvailable)}</p></div>
      </div>
      <div className="mb-4"><p className="label">Manual payments</p><PaymentClaims connectionId={c.id} /></div>
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : !data?.length ? <p className="py-6 text-center text-sm text-muted">No transactions yet.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Date</th><th>Type</th><th>Details</th><th className="text-right">Amount</th><th className="text-right">Balance</th></tr></thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap">{date(l.createdAt, true)}</td>
                  <td><Badge tone={l.amount > 0 ? 'amber' : 'green'}>{labels[l.type]}</Badge></td>
                  <td className="text-xs">{l.note}{l.bookingReference && <span className="block font-mono text-muted">{l.bookingReference}</span>}</td>
                  <td className={`text-right tabular-nums ${l.amount > 0 ? 'text-red-600' : 'text-emerald-700'}`}>{l.amount > 0 ? '+' : '−'}{money(Math.abs(l.amount))}</td>
                  <td className="text-right font-semibold tabular-nums">{money(l.balanceAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}

function PayOnlineModal({ connection: c, gateway, onClose }: { connection: Connection; gateway: boolean; onClose: () => void }) {
  const [amount, setAmount] = useState(String(c.creditUsed))
  const [mode, setMode] = useState<'online' | 'proof'>(gateway ? 'online' : 'proof')
  const checkout = useCheckout(() => onClose())
  return (
    <Modal open onClose={onClose} title={`Pay ${c.seller.agencyName}`} size="md">
      <p className="mb-3 text-sm">You owe <b>{money(c.creditUsed)}</b> on your credit account.</p>
      <div className="mb-4 grid grid-cols-2 gap-2">
        {([['online', 'Pay online', gateway ? 'Card / UPI / net banking: confirmed by the gateway, credit freed at once' : 'Not available yet'], ['proof', 'Paid already? Send proof', 'Bank / UPI / cash / cheque: the supplier approves it']] as const).map(([v, l, t]) => (
          <button type="button" key={v} disabled={v === 'online' && !gateway} onClick={() => setMode(v)} className={cx('rounded-lg border p-3 text-left text-sm disabled:opacity-50', mode === v ? 'border-brand bg-brand-light' : 'border-line')}>
            <p className="font-semibold">{l}</p><p className="text-xs text-muted">{t}</p>
          </button>
        ))}
      </div>
      {mode === 'online' ? (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void checkout.start('/payments/settlement-checkout', { connectionId: c.id, amount: Number(amount) }) }}>
          <Notice>Paying online frees your credit immediately; {brandName()} passes the money on to the supplier.</Notice>
          <Input label="Amount (₹)" type="number" min={1} max={c.creditUsed} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          <Button type="submit" variant="accent" className="w-full" loading={checkout.busy}>Pay {money(Number(amount) || 0)}</Button>
        </form>
      ) : <PaymentProofForm connectionId={c.id} amount={c.creditUsed} maxAmount={c.creditUsed} currency="INR" onDone={onClose} onCancel={onClose} />}
      <div className="mt-4"><PaymentClaims connectionId={c.id} compact /></div>
      {checkout.element}
    </Modal>
  )
}

function InviteModal({ onClose }: { onClose: () => void }) {
  const invalidate = useInvalidateNetwork()
  const [identifier, setIdentifier] = useState('')
  const [message, setMessage] = useState('')
  const [markupType, setMarkupType] = useState<MarkupType>('Fixed')
  const [markupValue, setMarkupValue] = useState('0')
  const [creditLimit, setCreditLimit] = useState('0')
  const [kind, setKind] = useState<ConnectionKind>('MyAgent')
  const m = useMutation({
    mutationFn: () => api.post('/connections/invite', { identifier, message, markupType, markupValue: Number(markupValue), creditLimit: Number(creditLimit), kind }),
    onSuccess: () => { invalidate(); onClose() },
  })
  return (
    <Modal open onClose={onClose} title="Invite an agent">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <p className="text-sm text-muted">Invite a registered agent to buy from you. Once they accept, you can share inventory with them as a selected agent.</p>
        <Input label="Agent's email, mobile or referral code" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
        <KindPicker kind={kind} setKind={setKind} />
        <TermsFields {...{ markupType, setMarkupType, markupValue, setMarkupValue, creditLimit, setCreditLimit }} />
        <Textarea label="Message" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Send invitation</Button>
      </form>
    </Modal>
  )
}

type JoinSettings = { enabled: boolean; kind: ConnectionKind; markupType: MarkupType; markupValue: number; creditLimit: number; approve: boolean; shareListings: boolean }
type JoinInfo = { code: string; link: string; settings: JoinSettings; joined: number; allowed: boolean }

/** The seller's join link (owner, 25 Nov 2026): known agents sign up from it and are connected at once with these terms (or after approval). */
function JoinLinkCard() {
  const q = useQuery({ queryKey: ['join', 'mine'], queryFn: () => api.get<JoinInfo>('/join/mine') })
  const [edit, setEdit] = useState(false)
  const [copied, setCopied] = useState(false)
  if (!q.data) return null
  const d = q.data, s = d.settings
  const copy = async () => { try { await navigator.clipboard.writeText(d.link); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* ignore */ } }
  const wa = `https://wa.me/?text=${encodeURIComponent(`Join me on ${brandName()} as my agent: see my prices and book online. ${d.link}`)}`
  return (
    <div className="card mb-4 p-4" data-join-card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-semibold"><Link2 className="size-4 text-brand" /> Your join link {!s.enabled && <Badge tone="gray">Off</Badge>}</p>
          <p className="text-xs text-muted">One link for all your products. Send it to the agents you already work with. They sign up (or log in) and are {s.approve ? 'sent to you for approval' : 'connected to you at once'} as {s.kind === 'MyAgent' ? 'My agent' : 'Handshake'}
            {s.markupValue > 0 ? `, markup ${s.markupType === 'Percent' ? `${s.markupValue}%` : s.markupValue}` : ''}{s.creditLimit > 0 ? `, credit ${s.creditLimit.toLocaleString('en-IN')}` : ', no credit'}. {d.joined} joined so far.</p>
          <code className="mt-2 block break-all rounded bg-paper px-2 py-1 text-sm" data-join-link>{d.link}</code>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={copy}><Copy className="size-3.5" /> {copied ? 'Copied' : 'Copy'}</Button>
          <a className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-paper" href={wa} target="_blank" rel="noreferrer"><MessageCircle className="size-3.5" /> WhatsApp</a>
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)} data-join-settings><Settings2 className="size-3.5" /> Settings</Button>
        </div>
      </div>
      {!d.allowed && <Notice tone="amber">The join link works from the {planName('BasicPlus')} plan (selling).</Notice>}
      {edit && <JoinSettingsModal s={s} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); void q.refetch() }} />}
    </div>
  )
}

function JoinSettingsModal({ s, onClose, onSaved }: { s: JoinSettings; onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(s.enabled)
  const [approve, setApprove] = useState(s.approve)
  const [shareListings, setShareListings] = useState(s.shareListings ?? true)
  const [kind, setKind] = useState<ConnectionKind>(s.kind)
  const [markupType, setMarkupType] = useState<MarkupType>(s.markupType)
  const [markupValue, setMarkupValue] = useState(String(s.markupValue))
  const [creditLimit, setCreditLimit] = useState(String(s.creditLimit))
  const m = useMutation({
    mutationFn: () => api.put('/join/mine', { enabled, approve, shareListings, kind, markupType, markupValue: Number(markupValue) || 0, creditLimit: Number(creditLimit) || 0 }),
    onSuccess: onSaved,
  })
  return (
    <Modal open onClose={onClose} title="Join link settings">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span><b>Join link on</b><span className="block text-xs text-muted">Off: the link stops working (agents already connected stay).</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
          <span><b>I approve each agent first</b><span className="block text-xs text-muted">They wait on Handshakes → Requests until you accept. Off: connected at once (safe when the credit below is 0).</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={shareListings} onChange={(e) => setShareListings(e.target.checked)} data-join-share />
          <span><b>Show my "Selected agents" listings to agents who join</b><span className="block text-xs text-muted">Every product (flights, hotels, holidays, cars, visas, events…): each agent who joins is ticked on all your listings shared with selected agents. Listings shared with all agents they see anyway.</span></span></label>
        <KindPicker kind={kind} setKind={setKind} />
        <TermsFields {...{ markupType, setMarkupType, markupValue, setMarkupValue, creditLimit, setCreditLimit }} />
        <p className="text-xs text-muted">These are the starting terms; change any agent's terms later on My buyers.</p>
        <ErrorNote error={m.error} />
        <Button type="submit" className="w-full" loading={m.isPending}>Save</Button>
      </form>
    </Modal>
  )
}
