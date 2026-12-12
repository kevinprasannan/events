import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileText, Paperclip, ShieldCheck, Undo2, XCircle } from 'lucide-react'
import { api, getToken } from '../lib/api'
import { useUploadMb } from '../lib/uploadLimits'
import { date, money, todayIso } from '../lib/format'
import { Badge, Button, ErrorNote, Input, Notice, Select, Textarea, cx } from './ui'
import { alertBox, confirmBox, promptBox, toastError } from './Dialogs'
import { brandName } from '../lib/brand'

// ---------------- Types (match Infrastructure/PaymentClaims.cs and ManualPayments.cs) ----------------
export type ClaimStatus = 'Pending' | 'PendingBuyer' | 'PendingApproval' | 'Disputed' | 'Approved' | 'Rejected' | 'Withdrawn'
export interface PaymentClaim {
  id: number; status: ClaimStatus; connectionId?: number | null; bookingId?: number | null; bookingReference?: string | null
  amount: number; currency: string; method: string; reference?: string | null; paidOn: string; note?: string | null; hasFile: boolean; fileName?: string | null
  reviewNote?: string | null; createdAt: string; reviewedAt?: string | null; buyer: string; seller: string; isSeller: boolean
  origin: 'Buyer' | 'Seller'; receivedAmount?: number | null; supplierConfirmedAt?: string | null; buyerConfirmedAt?: string | null; autoConfirmed: boolean
  manualReason?: string | null; disputeReason?: string | null; adminNote?: string | null; escalatedAt?: string | null; stage: string; level: number
  /** "New" = the seller checks twice (level 1 "Money arrived" + level 2 approval by a different person); "Old" = supplier, then buyer agency. */
  flow: 'New' | 'Old'; level1By?: string | null; level2By?: string | null; level2At?: string | null; singleApproval: boolean
  /** Seller side, new flow: what this person may do next, and why not / how long to wait. */
  myStep?: 'level1' | 'level2' | 'level2-retype' | null; myStepNote?: string | null
}
export interface ManualRules {
  twoLevel: boolean; onlineAvailable: boolean; reasonRequired: boolean; referenceRequired: boolean; allowed: boolean; notAllowedWhy?: string | null
  maxPerPayment?: number | null; leftThisMonth?: number | null; currency: string; supplierHours: number; buyerHours: number; flow?: 'New' | 'Old'
}
export const PAY_METHODS = ['Bank transfer', 'UPI', 'Cash', 'Cheque', 'Card', 'Other']
const TONE = { Pending: 'amber', PendingBuyer: 'amber', PendingApproval: 'amber', Disputed: 'red', Approved: 'green', Rejected: 'red', Withdrawn: 'gray' } as const
const LABEL = { Pending: 'Level 1: supplier', PendingBuyer: 'Level 2: buyer', PendingApproval: 'Level 2: approval', Disputed: 'Disputed', Approved: 'Verified', Rejected: 'Rejected', Withdrawn: 'Withdrawn' } as const
/** New flow, as the buyer sees it: Sent → Received by seller → Approved / paid. */
const LABEL_NEW = { Pending: 'Sent', PendingBuyer: 'Level 2', PendingApproval: 'Received by seller', Disputed: 'Disputed', Approved: 'Approved / paid', Rejected: 'Rejected', Withdrawn: 'Withdrawn' } as const
const OPEN: ClaimStatus[] = ['Pending', 'PendingBuyer', 'PendingApproval', 'Disputed']

async function openProof(id: number) {
  const res = await fetch(`/api/payment-claims/${id}/file`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
  if (!res.ok) { toastError('Could not open the file.'); return }
  window.open(URL.createObjectURL(await res.blob()), '_blank')
}

/** The admin rules for a manual payment on one item: "b:{bookingId}" or "c:{connectionId}". */
export function useManualRules(key: string | null) {
  return useQuery({ queryKey: ['manual-rules', key], queryFn: () => api.get<ManualRules>(`/manual-payments/rules?key=${key}`), enabled: !!key, staleTime: 30_000 })
}

/** What happens to a manual payment, and the limits, in a short note. */
export function ManualRulesNote({ rules, recording }: { rules?: ManualRules; recording?: boolean }) {
  if (!rules) return null
  if (!rules.allowed) return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"><AlertTriangle className="mr-1 inline size-4" />{rules.notAllowedWhy}</div>
  const limits = [rules.maxPerPayment ? `up to ${money(rules.maxPerPayment, rules.currency)} each` : null, rules.leftThisMonth != null ? `${money(rules.leftThisMonth, rules.currency)} left this month` : null].filter(Boolean)
  return (
    <Notice>
      <ShieldCheck className="mr-1 inline size-4" />
      {rules.twoLevel && rules.flow === 'New'
        ? recording
          ? <>Seller checks twice: recording it is level 1 (you); a different person, the owner or a Manager, approves it (level 2, within {rules.buyerHours} h). It counts after level 2.</>
          : <>Seller checks twice: a person at the supplier checks the money arrived (level 1, within {rules.supplierHours} h), then a second person there approves it (level 2). It counts after level 2; you see each step here.</>
        : rules.twoLevel
        ? recording
          ? <>Two-level check: you record it now (level 1), then the buyer agency confirms the amount and reference (level 2, within {rules.buyerHours} h). It counts after both.</>
          : <>Two-level check: the supplier confirms the money arrived (level 1, within {rules.supplierHours} h), then you confirm the amount and reference (level 2). It counts after both.</>
        : <>The supplier approves it with the proof before it counts.</>}
      {limits.length > 0 && <span className="mt-1 block text-xs">Manual payment limits: {limits.join(' · ')}.</span>}
      {rules.onlineAvailable && <span className="mt-1 block text-xs font-semibold">Online payment is available and is marked paid at once{rules.reasonRequired ? '; a manual payment needs a reason' : ''}.</span>}
    </Notice>
  )
}

/** Buyer: send a payment made outside the gateway, with its proof. Supplier (level 1) then buyer (level 2) confirm before it counts. */
export function PaymentProofForm({ connectionId, bookingId, amount, maxAmount, currency, onDone, onCancel, bookingIds }: {
  connectionId?: number; bookingId?: number; amount: number; maxAmount?: number; currency: string; onDone: () => void; onCancel?: () => void
  /** Account payments (3 Dec 2026): the bookings this money is for (none = oldest due first). */
  bookingIds?: number[]
}) {
  const qc = useQueryClient()
  const rules = useManualRules(bookingId ? `b:${bookingId}` : connectionId ? `c:${connectionId}` : null).data
  const [value, setValue] = useState(String(amount))
  const [method, setMethod] = useState('Bank transfer')
  const [reference, setReference] = useState('')
  const [paidOn, setPaidOn] = useState(todayIso())
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const proofMb = useUploadMb('payments')
  const m = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      if (connectionId) fd.append('connectionId', String(connectionId))
      if (bookingId) fd.append('bookingId', String(bookingId))
      if (bookingIds?.length) fd.append('bookingIds', bookingIds.join(','))
      fd.append('amount', value); fd.append('method', method); fd.append('reference', reference); fd.append('paidOn', paidOn); fd.append('note', note); fd.append('reason', reason)
      if (file) fd.append('file', file)
      return api.post<PaymentClaim>('/payment-claims', fd)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['payment-claims'] }); void qc.invalidateQueries({ queryKey: ['bookings'] }); void qc.invalidateQueries({ queryKey: ['payfollow'] }); onDone() },
  })
  const submit = (e: FormEvent) => { e.preventDefault(); m.mutate() }
  const refNeeded = method !== 'Cash' || !!rules?.referenceRequired
  return (
    <form onSubmit={submit} className="space-y-3">
      <ManualRulesNote rules={rules} />
      {rules?.allowed !== false && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={`Amount (${currency})`} type="number" min={1} max={maxAmount ?? rules?.maxPerPayment ?? undefined} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} required />
          <Select label="How you paid" value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map((x) => <option key={x}>{x}</option>)}</Select>
          <Input label={method === 'Cash' ? `Receipt number${refNeeded ? '' : ' (optional)'}` : 'Transaction reference (UTR / UPI / cheque no.)'} value={reference} onChange={(e) => setReference(e.target.value)} required={refNeeded} />
          <Input label="Paid on" type="date" max={todayIso()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required />
        </div>
        {rules?.reasonRequired && <Textarea label="Why not online? (required)" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5}
          placeholder="e.g. the payment page failed, bank transfer agreed with the supplier" />}
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-line px-3 py-3 text-sm hover:border-brand">
          <Paperclip className="size-4 text-brand" />
          <span className="flex-1">{file ? file.name : `Attach the proof: screenshot, receipt or bank advice (PDF, JPG, PNG, up to ${proofMb} MB)`}</span>
          <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          {file && <span className="text-xs text-emerald-700">attached</span>}
        </label>
        <Textarea label="Note for the supplier (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </>}
      <ErrorNote error={m.error} />
      <div className="flex justify-end gap-2">
        {onCancel && <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>}
        {rules?.allowed !== false && <Button type="submit" loading={m.isPending} disabled={!file}>Send for confirmation</Button>}
      </div>
    </form>
  )
}

/** Level 1 → level 2 → verified, as three small steps. */
export function ClaimSteps({ c }: { c: PaymentClaim }) {
  if (c.flow === 'New') return <ClaimStepsNew c={c} />
  const done1 = !!c.supplierConfirmedAt || c.status === 'Approved'
  const done2 = c.status === 'Approved'
  const step = (n: number, label: string, done: boolean, now: boolean) => (
    <span className={cx('flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold', done ? 'bg-emerald-50 text-emerald-700' : now ? 'bg-amber-50 text-amber-800' : 'bg-paper text-muted')}>
      {done ? <CheckCircle2 className="size-3" /> : <span className="grid size-3 place-items-center rounded-full border border-current text-[8px]">{n}</span>} {label}
    </span>
  )
  if (c.status === 'Rejected' || c.status === 'Withdrawn') return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {step(1, 'Supplier confirms receipt', done1, c.status === 'Pending')}
      <span className="text-muted">→</span>
      {step(2, c.autoConfirmed ? 'Buyer (auto after time limit)' : 'Buyer confirms amount', done2, c.status === 'PendingBuyer')}
      {c.status === 'Disputed' && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">Disputed: settle it with the other agency</span>}
    </div>
  )
}

/** New flow: Sent → Received by seller (level 1) → Approved / paid (level 2), with who did each step for the seller. */
function ClaimStepsNew({ c }: { c: PaymentClaim }) {
  if (c.status === 'Rejected' || c.status === 'Withdrawn') return null
  const done1 = !!c.supplierConfirmedAt || c.status === 'Approved'
  const done2 = c.status === 'Approved'
  const step = (n: number, label: string, done: boolean, now: boolean) => (
    <span className={cx('flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold', done ? 'bg-emerald-50 text-emerald-700' : now ? 'bg-amber-50 text-amber-800' : 'bg-paper text-muted')}>
      {done ? <CheckCircle2 className="size-3" /> : <span className="grid size-3 place-items-center rounded-full border border-current text-[8px]">{n}</span>} {label}
    </span>
  )
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1" data-claim-flow="new">
      {step(0, c.origin === 'Seller' ? 'Recorded by the seller' : 'Sent', true, false)}
      <span className="text-muted">→</span>
      {step(1, c.isSeller && c.level1By ? `Money arrived · ${c.level1By}` : 'Received by seller', done1, c.status === 'Pending')}
      <span className="text-muted">→</span>
      {step(2, c.singleApproval ? 'Approved (single approval)' : c.autoConfirmed ? 'Approved (auto after time limit)' : c.isSeller && c.level2By ? `Approved · ${c.level2By}` : 'Approved / paid', done2, c.status === 'PendingApproval')}
      {c.status === 'Disputed' && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">Disputed: settle it with the other agency</span>}
    </div>
  )
}

/** Manual payments on a booking / credit account with each side's next step. */
export function PaymentClaims({ connectionId, bookingId, compact }: { connectionId?: number; bookingId?: number; compact?: boolean }) {
  const qc = useQueryClient()
  const key = ['payment-claims', connectionId ?? null, bookingId ?? null]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<PaymentClaim[]>(`/payment-claims?${connectionId ? `connectionId=${connectionId}` : `bookingId=${bookingId}`}`) })
  const list = q.data ?? []
  if (!list.length) return compact ? null : <p className="text-sm text-muted">No manual payments yet.</p>
  return <div className="space-y-2">{list.map((c) => <ClaimCard key={c.id} c={c} onChange={() => { void qc.invalidateQueries({ queryKey: ['payment-claims'] }) }} />)}</div>
}

/** One manual payment and the buttons for whoever acts next. */
export function ClaimCard({ c, onChange }: { c: PaymentClaim; onChange?: () => void }) {
  const qc = useQueryClient()
  const after = () => {
    for (const k of ['payment-claims', 'bookings', 'connections', 'payfollow', 'payfollow-summary', 'manual-mine']) void qc.invalidateQueries({ queryKey: [k] })
    onChange?.()
  }
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post(path, body),
    onSuccess: after,
  })
  const amt = c.receivedAmount ?? c.amount
  const open = OPEN.includes(c.status)
  return (
    <div className={cx('rounded-lg border p-3 text-sm', open ? (c.status === 'Disputed' ? 'border-red-200 bg-red-50/40' : 'border-amber-300 bg-amber-50/60') : 'border-line')}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="tabular-nums">{money(amt, c.currency)}</b>
        {c.receivedAmount != null && c.receivedAmount !== c.amount && <span className="text-xs text-muted line-through">{money(c.amount, c.currency)}</span>}
        <span className="text-muted">{c.method}{c.reference ? <> · ref <span className="font-mono">{c.reference}</span></> : null} · {date(c.paidOn)}</span>
        <Badge tone={TONE[c.status]} className="ml-auto">{(c.flow === 'New' ? LABEL_NEW : LABEL)[c.status]}</Badge>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span>{c.isSeller ? `From ${c.buyer}` : `To ${c.seller}`} · {c.origin === 'Seller' ? 'recorded by the supplier' : 'sent with proof'} {date(c.createdAt, true)}{c.bookingReference ? ` · ${c.bookingReference}` : ''}</span>
        {c.hasFile && <button type="button" onClick={() => void openProof(c.id)} className="flex items-center gap-1 font-semibold text-brand underline"><FileText className="size-3.5" /> View proof</button>}
      </div>
      <ClaimSteps c={c} />
      <p className="mt-1 text-xs text-muted">{c.stage}{c.escalatedAt && open ? ' · past the time limit: reminders sent' : ''}</p>
      {c.isSeller && c.flow === 'New' && c.myStepNote && <p className="mt-1 text-xs font-semibold text-amber-800" data-mystep-note>{c.myStepNote}</p>}
      {c.manualReason && <p className="mt-1 text-xs">Why not online: "{c.manualReason}"</p>}
      {c.note && <p className="mt-1 text-xs">"{c.note}"</p>}
      {c.disputeReason && <p className="mt-1 text-xs text-red-700">Doesn't match: {c.disputeReason}</p>}
      {c.adminNote && <p className="mt-1 text-xs">{brandName()}: {c.adminNote}</p>}
      {c.reviewNote && <p className={`mt-1 text-xs ${c.status === 'Rejected' ? 'text-red-700' : 'text-emerald-700'}`}>{c.status === 'Rejected' ? 'Reason' : 'Supplier note'}: {c.reviewNote}</p>}
      <ErrorNote error={act.error} />
      <div className="mt-2 flex flex-wrap gap-2">
        {c.isSeller && c.flow === 'New' && c.status === 'Pending' && c.myStep === 'level1' && <>
          <Button size="sm" variant="success" loading={act.isPending} data-act="level1" onClick={async () => {
            const v = await promptBox(`Level 1: check your bank. How much arrived from ${c.buyer}? (they said ${money(c.amount, c.currency)})`, String(c.amount))
            if (v == null) return
            const n = Number(v); if (!(n > 0)) return await alertBox('Enter the amount received.')
            act.mutate({ path: `/payment-claims/${c.id}/approve`, body: { note: null, amount: n } })
          }}><CheckCircle2 className="size-3.5" /> Money arrived</Button>
          <Button size="sm" variant="outline" loading={act.isPending} onClick={async () => { const r = await promptBox('Why are you rejecting this payment? The buyer will see this.'); if (r?.trim()) act.mutate({ path: `/payment-claims/${c.id}/reject`, body: { note: r } }) }}><XCircle className="size-3.5" /> Reject</Button>
        </>}
        {c.isSeller && c.flow === 'New' && c.status === 'PendingApproval' && (c.myStep === 'level2' || c.myStep === 'level2-retype') && <>
          <Button size="sm" variant="success" loading={act.isPending} data-act="level2" onClick={async () => {
            if (c.myStep === 'level2-retype') {
              const v = await promptBox(`You are approving alone: type the amount received again (${c.currency}).`)
              if (v == null) return
              const n = Number(v); if (!(n > 0)) return await alertBox('Type the amount received.')
              act.mutate({ path: `/payment-claims/${c.id}/approve`, body: { note: null, amount: n } })
            } else if (await confirmBox(`Level 2: approve ${money(amt, c.currency)} from ${c.buyer}${c.level1By ? ` (marked received by ${c.level1By})` : ''}? It is then marked paid.`))
              act.mutate({ path: `/payment-claims/${c.id}/approve`, body: { note: null } })
          }}><CheckCircle2 className="size-3.5" /> Approve (level 2)</Button>
          <Button size="sm" variant="outline" loading={act.isPending} onClick={async () => { const r = await promptBox('Why are you rejecting this payment? The buyer will see this.'); if (r?.trim()) act.mutate({ path: `/payment-claims/${c.id}/reject`, body: { note: r } }) }}><XCircle className="size-3.5" /> Reject</Button>
        </>}
        {!c.isSeller && c.flow === 'New' && c.status === 'PendingApproval' && c.origin === 'Buyer' && c.receivedAmount != null && c.receivedAmount !== c.amount &&
          <Button size="sm" variant="outline" loading={act.isPending} onClick={async () => { const r = await promptBox(`The seller marked ${money(c.receivedAmount ?? 0, c.currency)} as received; you sent ${money(c.amount, c.currency)}. What doesn't match? The seller is told and can correct it.`); if (r?.trim()) act.mutate({ path: `/manual-payments/${c.id}/dispute`, body: { reason: r } }) }}><AlertTriangle className="size-3.5" /> Doesn't match</Button>}
        {c.isSeller && c.flow !== 'New' && c.status === 'Pending' && <>
          <Button size="sm" variant="success" loading={act.isPending} onClick={async () => {
            const v = await promptBox(`Level 1: how much arrived in your account from ${c.buyer}? (they said ${money(c.amount, c.currency)})`, String(c.amount))
            if (v == null) return
            const n = Number(v); if (!(n > 0)) return await alertBox('Enter the amount received.')
            act.mutate({ path: `/payment-claims/${c.id}/approve`, body: { note: null, amount: n } })
          }}><CheckCircle2 className="size-3.5" /> Confirm received</Button>
          <Button size="sm" variant="outline" loading={act.isPending} onClick={async () => { const r = await promptBox('Why are you rejecting this payment? The buyer will see this.'); if (r?.trim()) act.mutate({ path: `/payment-claims/${c.id}/reject`, body: { note: r } }) }}><XCircle className="size-3.5" /> Reject</Button>
        </>}
        {!c.isSeller && c.status === 'Pending' && <Button size="sm" variant="outline" loading={act.isPending} onClick={() => act.mutate({ path: `/payment-claims/${c.id}/withdraw` })}><Undo2 className="size-3.5" /> Withdraw</Button>}
        {!c.isSeller && c.status === 'PendingBuyer' && <>
          <Button size="sm" variant="success" loading={act.isPending} onClick={async () => await confirmBox(`Level 2: confirm that ${money(amt, c.currency)}${c.reference ? ` (ref ${c.reference})` : ''} to ${c.seller} is right? It is then marked paid.`) && act.mutate({ path: `/manual-payments/${c.id}/confirm` })}><CheckCircle2 className="size-3.5" /> Confirm payment</Button>
          <Button size="sm" variant="outline" loading={act.isPending} onClick={async () => { const r = await promptBox("What doesn't match (amount, reference, date)? The supplier is told and can correct it."); if (r?.trim()) act.mutate({ path: `/manual-payments/${c.id}/dispute`, body: { reason: r } }) }}><AlertTriangle className="size-3.5" /> Doesn't match</Button>
        </>}
        {!c.isSeller && c.status === 'Disputed' &&
          <Button size="sm" variant="success" loading={act.isPending} onClick={async () => await confirmBox(c.flow === 'New' ? `Sorted out with ${c.seller}? Accept ${money(amt, c.currency)} as received; they then approve it.` : `Sorted out with ${c.seller}? Confirm ${money(amt, c.currency)} as paid.`) && act.mutate({ path: `/manual-payments/${c.id}/confirm` })}><CheckCircle2 className="size-3.5" /> Confirm after all</Button>}
        {c.isSeller && c.status === 'Disputed' &&
          <Button size="sm" variant="success" loading={act.isPending} onClick={async () => {
            const v = await promptBox(`Correct the payment after talking to ${c.buyer}: how much arrived?`, String(amt))
            if (v == null) return
            const n = Number(v); if (!(n > 0)) return await alertBox('Enter the amount that arrived.')
            act.mutate({ path: `/manual-payments/${c.id}/correct`, body: { amount: n, note: await promptBox('Note for the buyer (optional)') || null } })
          }}><CheckCircle2 className="size-3.5" /> Correct the amount</Button>}
        {c.isSeller && c.origin === 'Seller' && (c.status === 'PendingBuyer' || c.status === 'PendingApproval' || c.status === 'Disputed') &&
          <Button size="sm" variant="ghost" loading={act.isPending} onClick={async () => await confirmBox('Cancel the payment you recorded?') && act.mutate({ path: `/manual-payments/${c.id}/cancel` })}><Undo2 className="size-3.5" /> Cancel</Button>}
      </div>
    </div>
  )
}

/** Seller: payments waiting for level 1, or (new flow) for level 2 approval (for badges). */
export function usePendingApprovals() {
  return useQuery({ queryKey: ['payment-claims', 'seller-pending'], refetchInterval: 60_000,
    queryFn: async () => (await api.get<PaymentClaim[]>('/payment-claims?role=seller')).filter((c) => c.status === 'Pending' || c.status === 'PendingApproval') })
}
