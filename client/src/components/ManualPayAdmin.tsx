import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, CheckCircle2, FileText, ShieldCheck } from 'lucide-react'
import { api, getToken } from '../lib/api'
import { date, money } from '../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Spinner, Tabs, cx } from './ui'
import { toastError } from './Dialogs'
import { brandName } from '../lib/brand'

/** Match Infrastructure/ManualPayments.cs */
interface Settings {
  twoLevel: boolean; onlineFirst: boolean; maxPerPayment: Record<string, number>; maxPerMonth: Record<string, number>; trustedOnly: boolean; allowedPlans: string[]
  blockedAgencies: number[]; minSupplierTrust: number; proofRequired: boolean; blockDuplicateRefs: boolean; supplierHours: number; buyerHours: number
  autoConfirmSilentBuyer: boolean; assistant: boolean; assistantAi: boolean; autoApproveNewFlow?: boolean
  /** Owner, 27 Nov 2026: "New" = the seller checks twice; "Old" = supplier, then buyer agency. Solo sellers: Require / Alone / Wait (minutes). */
  flow: 'New' | 'Old'; solo: 'Require' | 'Alone' | 'Wait'; soloWaitMinutes: number; soloAllowed?: number[] | null
}
interface Row {
  id: number; status: string; stage: string; buyer: string; seller: string; bookingReference?: string | null; connectionId?: number | null; amount: number; receivedAmount?: number | null
  currency: string; method: string; reference?: string | null; origin: string; manualReason?: string | null; disputeReason?: string | null; adminNote?: string | null; createdAt: string
  supplierConfirmedAt?: string | null; escalatedAt?: string | null; hasFile: boolean; autoConfirmed: boolean
  flow: string; level1By?: string | null; level2By?: string | null; level2At?: string | null; singleApproval: boolean
}
const PLANS = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]
const CUR = ['INR', 'AED', 'USD']

function Toggle({ on, onChange, title, text }: { on: boolean; onChange: (v: boolean) => void; title: string; text: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 hover:border-brand/50">
      <input type="checkbox" className="mt-1 size-4 accent-[var(--color-brand)]" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span><b className="block text-sm">{title}</b><span className="text-xs text-muted">{text}</span></span>
    </label>
  )
}

/** Admin → Payments & payouts: manual payment rules, the payment assistant, and payments that need MP4. */
export function ManualPayAdmin() {
  return <><ManualPaySettings /><ManualPayList /></>
}

export function ManualPaySettings() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-manualpay'], queryFn: () => api.get<Settings>('/admin/manual-payments/settings') })
  const [s, setS] = useState<Settings | null>(null)
  const [blocked, setBlocked] = useState('')
  const [solo, setSolo] = useState('')
  useEffect(() => { if (q.data) { setS(q.data); setBlocked(q.data.blockedAgencies.join(', ')); setSolo((q.data.soloAllowed ?? []).join(', ')) } }, [q.data])
  const save = useMutation({
    mutationFn: (v: Settings) => api.put<Settings>('/admin/manual-payments/settings', v),
    onSuccess: (d) => { qc.setQueryData(['admin-manualpay'], d); setS(d); setBlocked(d.blockedAgencies.join(', ')); setSolo((d.soloAllowed ?? []).join(', ')) },
  })
  if (!s) return <Spinner />
  const set = (p: Partial<Settings>) => setS({ ...s, ...p })
  const num = (v: string) => Math.max(0, Number(v) || 0)
  return (
    <Card title={<span className="flex items-center gap-2"><ShieldCheck className="size-4 text-brand" /> Manual payments: online first, two-level check</span>} className="mt-6">
      <div className="space-y-4 p-5">
        <p className="text-sm text-muted">Online payments are marked paid at once. Anything paid outside the gateway (bank transfer, UPI, cash, cheque, seller's own link recorded by hand) follows these rules.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <Toggle on={s.twoLevel} onChange={(v) => set({ twoLevel: v })} title="Two-level verification" text={s.flow === 'New' ? 'Two checks at the seller (flow below). Paid only after level 2.' : 'Level 1: the supplier confirms the money arrived. Level 2: the buyer agency confirms the amount and reference. Paid only after both.'} />
          <Toggle on={s.onlineFirst} onChange={(v) => set({ onlineFirst: v })} title="Online first" text="When online payment is available, a manual payment needs a reason (shown to both sides and in the audit log)." />
          <Toggle on={s.proofRequired} onChange={(v) => set({ proofRequired: v })} title="Proof and reference required" text="A transaction reference for every method (cash = receipt number); buyers attach the proof file." />
          <Toggle on={s.blockDuplicateRefs} onChange={(v) => set({ blockDuplicateRefs: v })} title="Block duplicate references" text="The same UTR / UPI / cheque number can't be used for two payments." />
          <Toggle on={s.trustedOnly} onChange={(v) => set({ trustedOnly: v })} title="Trusted agencies only" text="Only the plans ticked below may pay manually; blocked agencies and suppliers under the minimum trust score are online only." />
          <Toggle on={s.autoConfirmSilentBuyer} onChange={(v) => set({ autoConfirmSilentBuyer: v })} title="Old flow: confirm level 2 automatically" text="If the buyer agency doesn't confirm within its time limit, the payment is confirmed automatically (else reminders are sent)." />
          <Toggle on={!!s.autoApproveNewFlow} onChange={(v) => set({ autoApproveNewFlow: v })} title="New flow: approve level 2 automatically" text="Off (recommended): a second person at the seller must always approve; after the time limit the owner and Managers are reminded. On: approved automatically after the time limit." />
        </div>

        <div className="rounded-lg border border-line p-3" data-manualpay-flow>
          <p className="label">Confirmation flow</p>
          <div className="grid gap-2 md:grid-cols-2">
            {([['New', 'New: seller checks twice', 'The buyer sends the payment with proof. Level 1: a person at the seller (owner, Manager or Staff) checks the bank and marks "Money arrived" with the amount. Level 2: a different person (owner or Manager) approves. The buyer sees Sent → Received by seller → Approved / paid.'],
              ['Old', 'Old: supplier, then buyer agency', 'Level 1: the supplier confirms the money arrived. Level 2: the buyer agency confirms the amount and reference.']] as const).map(([k, t, d]) => (
              <label key={k} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-3', s.flow === k ? 'border-brand bg-brand-light/40' : 'border-line')}>
                <input type="radio" name="mp-flow" className="mt-1" checked={s.flow === k} onChange={() => set({ flow: k })} />
                <span><b className="block text-sm">{t}</b><span className="text-xs text-muted">{d}</span></span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">Payments already in progress finish in the flow they started with.</p>
          {s.flow === 'New' && <>
            <p className="label mt-3">Solo sellers (no second person: the owner did level 1 and there is no active Manager login)</p>
            <div className="grid gap-2 md:grid-cols-3">
              {([['Require', 'Require a second person', `Level 2 can't be finished: "Add a staff login (Manager) to approve manual payments, or ask ${brandName()} to allow single-person approval."`],
                ['Alone', 'Owner alone', "The owner's level 1 counts as both (marked \"single approval\" in the audit)."],
                ['Wait', 'Owner twice, with a wait', 'The owner may approve level 2 alone after the wait below, typing the amount again.']] as const).map(([k, t, d]) => (
                <label key={k} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-3', s.solo === k ? 'border-brand bg-brand-light/40' : 'border-line')}>
                  <input type="radio" name="mp-solo" className="mt-1" checked={s.solo === k} onChange={() => set({ solo: k })} />
                  <span><b className="block text-sm">{t}</b><span className="text-xs text-muted">{d}</span></span>
                </label>
              ))}
            </div>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <Input label="Wait before the owner approves alone (minutes)" type="number" min={1} max={1440} value={s.soloWaitMinutes} onChange={(e) => set({ soloWaitMinutes: num(e.target.value) || 1 })} disabled={s.solo !== 'Wait'} />
              <Input label="Agencies allowed single approval (IDs, comma separated)" value={solo} onChange={(e) => setSolo(e.target.value)} placeholder="e.g. 12, 40" hint="These agencies' owners approve alone, whatever the choice above." />
            </div>
          </>}
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <p className="label">Limits (0 = no limit)</p>
            <div className="table-wrap">
              <table className="table"><thead><tr><th>Currency</th><th>Per payment</th><th>Per agency per month</th></tr></thead>
                <tbody>{CUR.map((c) => (
                  <tr key={c}><td className="font-semibold">{c}</td>
                    <td><input className="input w-32" type="number" min={0} value={s.maxPerPayment[c] ?? 0} onChange={(e) => set({ maxPerPayment: { ...s.maxPerPayment, [c]: num(e.target.value) } })} /></td>
                    <td><input className="input w-36" type="number" min={0} value={s.maxPerMonth[c] ?? 0} onChange={(e) => set({ maxPerMonth: { ...s.maxPerMonth, [c]: num(e.target.value) } })} /></td></tr>
                ))}</tbody></table>
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <p className="label">Plans that may pay manually</p>
              <div className="flex flex-wrap gap-2">{PLANS.map(([k, l]) => (
                <label key={k} className={cx('flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm', s.allowedPlans.includes(k) ? 'border-brand bg-brand-light/60 text-brand' : 'border-line')}>
                  <input type="checkbox" className="hidden" checked={s.allowedPlans.includes(k)} onChange={(e) => set({ allowedPlans: e.target.checked ? [...s.allowedPlans, k] : s.allowedPlans.filter((x) => x !== k) })} />{l}
                </label>
              ))}</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Blocked agency IDs (comma separated)" value={blocked} onChange={(e) => setBlocked(e.target.value)} placeholder="e.g. 12, 40" />
              <Input label="Minimum supplier trust score" type="number" min={0} max={100} value={s.minSupplierTrust} onChange={(e) => set({ minSupplierTrust: num(e.target.value) })} />
              <Input label="Level 1 time limit (hours, supplier)" type="number" min={1} max={720} value={s.supplierHours} onChange={(e) => set({ supplierHours: num(e.target.value) || 1 })} hint="Then the seller and the buyer are alerted." />
              <Input label={s.flow === 'New' ? 'Level 2 time limit (hours, seller approval)' : 'Level 2 time limit (hours, buyer)'} type="number" min={1} max={720} value={s.buyerHours} onChange={(e) => set({ buyerHours: num(e.target.value) || 1 })} hint={s.flow === 'New' ? 'Then the owner and Managers are reminded.' : undefined} />
            </div>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Toggle on={s.assistant} onChange={(v) => set({ assistant: v })} title="Payment assistant (chat bot)" text="A small helper in the agent portal: what to pay or collect, where a manual payment stands, how to pay, the rules. Answers from each agency's own data." />
          <Toggle on={s.assistantAi} onChange={(v) => set({ assistantAi: v })} title="AI answers (Gemini)" text="Free-text questions the rules can't answer go to Gemini with the agency's payment facts (uses the platform Gemini key; 40 AI answers per person a day)." />
        </div>
        <p className="text-xs text-muted">The assistant's name and picture: <a href="/admin/assistant" className="font-semibold text-brand hover:underline">All settings → Assistant</a>.</p>
        <ErrorNote error={save.error} />
        <div className="flex items-center gap-3">
          <Button loading={save.isPending} onClick={() => save.mutate({ ...s, blockedAgencies: blocked.split(/[,\s]+/).map(Number).filter((n) => n > 0), soloAllowed: solo.split(/[,\s]+/).map(Number).filter((n) => n > 0) })}>Save rules</Button>
          {save.isSuccess && <span className="flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="size-4" /> Saved</span>}
          <span className="flex items-center gap-1 text-xs text-muted"><Bot className="size-3.5" /> Changes apply to new manual payments.</span>
        </div>
      </div>
    </Card>
  )
}

async function openProof(id: number) {
  const res = await fetch(`/api/payment-claims/${id}/file`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
  if (!res.ok) { toastError('Could not open the file.'); return }
  window.open(URL.createObjectURL(await res.blob()), '_blank')
}

export function ManualPayList() {
  const [tab, setTab] = useState<'attention' | 'open' | 'all'>('attention')
  const q = useQuery({ queryKey: ['admin-manualpay-list', tab], queryFn: () => api.get<Row[]>(`/admin/manual-payments?status=${tab}`) })
  // MP4 is the technology provider: disputed / late manual payments are settled by the agencies; admin only follows them here.
  return (
    <Card title="Manual payments" className="mt-6">
      <div className="p-5">
        <Tabs value={tab} onChange={(v) => setTab(v as typeof tab)} tabs={[{ value: 'attention', label: 'Disputed / late' }, { value: 'open', label: 'Open (any level)' }, { value: 'all', label: 'All' }]} />
        <ErrorNote error={q.error} />
        {q.isLoading ? <Spinner /> : !q.data?.length ? <p className="py-6 text-center text-sm text-muted">{tab === 'attention' ? 'No disputed or overdue manual payments.' : 'No manual payments.'}</p> : (
          <div className="space-y-2">
            {q.data.map((r) => {
              const open = ['Pending', 'PendingBuyer', 'PendingApproval', 'Disputed'].includes(r.status)
              return (
                <div key={r.id} className={cx('rounded-lg border p-3 text-sm', r.status === 'Disputed' ? 'border-red-200 bg-red-50/40' : r.escalatedAt && open ? 'border-amber-300 bg-amber-50/50' : 'border-line')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="tabular-nums">{money(r.receivedAmount ?? r.amount, r.currency)}</b>
                    <span className="text-muted">{r.buyer} → {r.seller} · {r.bookingReference ?? 'credit account'} · {r.method}{r.reference ? ` · ref ${r.reference}` : ''}</span>
                    <Badge tone={r.status === 'Approved' ? 'green' : r.status === 'Disputed' || r.status === 'Rejected' ? 'red' : 'amber'} className="ml-auto">{r.status === 'PendingBuyer' || r.status === 'PendingApproval' ? 'Level 2' : r.status === 'Pending' ? 'Level 1' : r.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">{r.stage} · {r.origin === 'Seller' ? 'recorded by the supplier' : 'sent by the buyer'} {date(r.createdAt, true)}{r.escalatedAt ? ` · overdue since ${date(r.escalatedAt, true)}` : ''}</p>
                  <p className="mt-1 text-xs text-muted" data-admin-flow>{r.flow === 'New' ? 'Flow: seller checks twice' : 'Flow: supplier, then buyer'}{r.level1By ? ` · level 1: ${r.level1By}` : ''}{r.level2By ? ` · level 2: ${r.level2By}` : ''}{r.singleApproval ? ' · single approval' : ''}</p>
                  {r.manualReason && <p className="mt-1 text-xs">Why not online: "{r.manualReason}"</p>}
                  {r.disputeReason && <p className="mt-1 text-xs text-red-700">Dispute: {r.disputeReason}</p>}
                  {r.adminNote && <p className="mt-1 text-xs">{brandName()}: {r.adminNote}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {r.hasFile && <Button size="sm" variant="ghost" onClick={() => void openProof(r.id)}><FileText className="size-3.5" /> Proof</Button>}
                    {open && <span className="text-xs text-muted">Settled between the agencies ({brandName()} follows only).</span>}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Card>
  )
}

