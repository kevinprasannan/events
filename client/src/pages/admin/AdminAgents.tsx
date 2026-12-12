import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Crown, History, MailCheck, MailWarning, Search, UserRoundCheck } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { ManagerModal, OTHER, useHeardFromOptions, useManagers } from '../../components/Onboarding'
import { api, qs } from '../../lib/api'
import { PLAN_NAMES, date, plural } from '../../lib/format'
import { PLAN_ORDER, type AccountStatus, type Paged, type PlanTier, type User } from '../../lib/types'
import { Badge, Button, Empty, ErrorNote, Input, Modal, Notice, PageHeader, Spinner, StatusBadge, Textarea } from '../../components/ui'
import { confirmBox, promptBox } from '../../components/Dialogs'
import { PremiumBadge } from '../../components/PremiumBadge'
import { VipButton } from './AdminBadges'
import { AgencyInterestPanel, InterestLine, useInterestBriefs } from '../../components/AgencyInterest'
import { BUSINESS_TYPES, businessLabel } from '../../components/BusinessType'

export const PLAN_TONE: Record<PlanTier, 'gray' | 'blue' | 'green' | 'brand' | 'accent'> = { Basic: 'gray', BasicPlus: 'blue', Premium: 'green', PremiumPlus: 'brand', PremiumPlusApi: 'accent' }

interface PlanChangeResult { user: User; oldPlan: string; newPlan: string; validUntil?: string | null; listingsPaused: number; listingsRestored: number; notified: boolean; message: string }
type Toast = { tone: 'green' | 'red'; title: string; text: string }

function planState(u: User): { label: string; tone: 'green' | 'amber' | 'red' | 'gray' } {
  if (u.plan === 'Basic') return { label: 'Free', tone: 'gray' }
  if (!u.planExpiresAt) return { label: 'No end date', tone: 'gray' }
  const days = Math.ceil((new Date(u.planExpiresAt).getTime() - Date.now()) / 86_400_000)
  if (days < 0) return { label: `Ended ${-days}d ago`, tone: 'red' }
  if (days <= 30) return { label: `${days}d left`, tone: 'amber' }
  return { label: `${days}d left`, tone: 'green' }
}

/** Sign-up email check (28 Nov 2026): the admin switch + how approval works today. */
function SignupBar() {
  const qc = useQueryClient()
  const s = useQuery({ queryKey: ['admin', 'signup-settings'], queryFn: () => api.get<{ verifyEmail: boolean; verifyForcedByConfig: boolean; autoApprove: boolean }>('/admin/signup-settings') })
  const save = useMutation({ mutationFn: (on: boolean) => api.put('/admin/signup-settings', { verifyEmail: on }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'signup-settings'] }) })
  if (!s.data) return null
  const d = s.data
  return (
    <div className="card mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm" data-signup-bar>
      <MailCheck className="size-5 shrink-0 text-brand" />
      <label className="flex items-center gap-2">
        <input type="checkbox" className="size-4 accent-brand" checked={d.verifyEmail} disabled={d.verifyForcedByConfig || save.isPending}
          onChange={(e) => save.mutate(e.target.checked)} data-signup-verify />
        <span><b>New agencies confirm their email</b> before they can log in{d.verifyForcedByConfig ? ' (fixed in the server settings)' : ''}</span>
      </label>
      <span className="text-muted">
        Approval: {d.autoApprove ? 'automatic (they can log in once the email is confirmed)' : 'by an admin with Approve'}. On approval the agency gets an email with its login, a Log in button and a "set or reset your password" link.
      </span>
    </div>
  )
}

/** The agency's sign-up email state + actions (resend the link, mark confirmed, send the login email again). */
function EmailState({ u, onDone }: { u: User; onDone: (title: string, text: string, ok: boolean) => void }) {
  const qc = useQueryClient()
  const act = useMutation({
    mutationFn: (what: 'signup-email' | 'confirm-email') => api.post<{ message: string; devLink?: string | null }>(`/admin/users/${u.id}/${what}`, {}),
    onSuccess: (r) => { onDone(u.agencyName, r.message + (r.devLink ? ` Development link: ${r.devLink}` : ''), true); void qc.invalidateQueries({ queryKey: ['admin', 'users'] }) },
    onError: (e) => onDone('Not sent', e instanceof Error ? e.message : 'Something went wrong.', false),
  })
  if (u.emailUnconfirmed) return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-email-unconfirmed={u.id}>
      <Badge tone="amber"><MailWarning className="size-3" />Email not confirmed</Badge>
      <button type="button" className="text-xs font-semibold text-brand hover:underline" disabled={act.isPending} onClick={() => act.mutate('signup-email')} data-resend-link={u.id}>Resend link</button>
      <button type="button" className="text-xs font-semibold text-muted hover:underline" disabled={act.isPending}
        onClick={async () => { if (await confirmBox(`Mark ${u.email} as confirmed without the agency clicking the link? Only if you checked it (e.g. on a call).`)) act.mutate('confirm-email') }} data-mark-confirmed={u.id}>Mark confirmed</button>
    </span>
  )
  if (u.status !== 'Active') return null
  return <button type="button" className="text-xs font-semibold text-brand hover:underline" disabled={act.isPending} onClick={() => act.mutate('signup-email')} data-send-login={u.id}>Send login email</button>
}

export function AdminAgents() {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [status, setStatus] = useState<AccountStatus | ''>('')
  const [plan, setPlan] = useState<PlanTier | ''>('')
  const [manager, setManager] = useState(params.get('manager') ?? '')
  const [source, setSource] = useState(params.get('source') ?? '')
  const [type, setType] = useState(params.get('type') ?? '')
  const [changing, setChanging] = useState<User | null>(null)
  const [managing, setManaging] = useState<User | null>(null)
  const managers = useManagers()
  const sources = useHeardFromOptions()
  const managerName = (id?: number | null) => id ? managers.data?.find((m) => m.id === id)?.name ?? `Admin ${id}` : null
  const [changed, setChanged] = useState<Record<number, string>>({}) // user id -> what changed; the row stays highlighted
  const [toast, setToast] = useState<Toast | null>(null)
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'users', q, status, plan, manager, source, type],
    queryFn: () => api.get<Paged<User>>(`/admin/users${qs({ q, status, plan, manager, source, type })}`),
  })
  // Click an agency = what it wanted at sign-up next to what it is now (11 Dec 2026); ?open=ID from alerts and the to-do.
  const openId = Number(params.get('open')) || null
  const setOpen = (id: number | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set('open', String(id)); else n.delete('open'); return n })
  const briefs = useInterestBriefs((data?.items ?? []).map((u) => u.id))
  const openUser = data?.items.find((u) => u.id === openId)
  const show = (t: Toast) => { setToast(t); window.setTimeout(() => setToast((c) => (c === t ? null : c)), 8000) }
  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: { status: AccountStatus; reason?: string }; label: string }) => api.put<User>(`/admin/users/${id}`, body),
    onSuccess: (u, v) => {
      setChanged((c) => ({ ...c, [u.id]: v.label }))
      show({ tone: 'green', title: `${u.agencyName}: ${v.label.toLowerCase()}`, text: u.status === 'Active' ? (u.emailUnconfirmed ? 'Approved. Its email is not confirmed yet, so it got the confirm link again; it can log in after clicking it.' : 'The agency got the approval email (login, Log in button, set-password link) and can log in.') : 'The agency can no longer log in.' })
      void qc.invalidateQueries({ queryKey: ['admin'] })
    },
    onError: (e) => show({ tone: 'red', title: 'Not saved', text: e instanceof Error ? e.message : 'Something went wrong.' }),
  })
  const emailDone = (title: string, text: string, ok: boolean) => show({ tone: ok ? 'green' : 'red', title, text })
  const onPlanChanged = (r: PlanChangeResult) => {
    setChanging(null)
    const what = r.oldPlan === r.newPlan ? 'Plan renewed' : `${r.oldPlan} → ${r.newPlan}`
    setChanged((c) => ({ ...c, [r.user.id]: what }))
    show({
      tone: 'green', title: `${r.user.agencyName}: ${what}`,
      text: (r.validUntil ? `Valid until ${date(r.validUntil)}. ` : '') + (r.listingsPaused ? `${plural(r.listingsPaused, 'listing')} paused. ` : '') +
        (r.listingsRestored ? `${plural(r.listingsRestored, 'listing')} restored. ` : '') + 'Agency and admins alerted. Recorded in the audit log as Critical.',
    })
    void qc.invalidateQueries({ queryKey: ['admin'] })
  }

  return (
    <>
      <PageHeader title="Agents" subtitle={data ? `${data.total} accounts` : undefined} />
      <SignupBar />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-2.5 left-3 size-4 text-muted" />
          <input type="search" enterKeyHint="search" className="input pl-9" placeholder="Search name, agency, email, phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value as AccountStatus)} aria-label="Status">
          <option value="">All statuses</option><option>Pending</option><option>Active</option><option>Suspended</option>
        </select>
        <select className="input w-auto" value={plan} onChange={(e) => setPlan(e.target.value as PlanTier)} aria-label="Plan">
          <option value="">All plans</option>{PLAN_ORDER.map((p) => <option key={p} value={p}>{PLAN_NAMES[p]}</option>)}
        </select>
        <select className="input w-auto" value={manager} onChange={(e) => setManager(e.target.value)} aria-label="Account manager" data-filter-manager>
          <option value="">All managers</option><option value="me">My agencies</option><option value="none">No manager</option>
          {(managers.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name} ({m.agencies})</option>)}
        </select>
        <select className="input w-auto" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Came to know us by" data-filter-source>
          <option value="">All sources</option><option value="none">Not asked</option>
          {(sources.data?.sources ?? []).map((s) => <option key={s}>{s}</option>)}
        </select>
        <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)} aria-label="Business type" data-filter-type>
          <option value="">All business types</option>
          {BUSINESS_TYPES.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          <option value="none">Not chosen yet</option>
        </select>
      </div>
      <ErrorNote error={error} />
      {isLoading ? <Spinner /> : !data?.items.length ? <Empty title="No agents found" /> : (<>
        {/* Phones (27 Nov 2026, design review): one card per agency, plan, status, manager and the actions visible without sliding sideways. */}
        <div className="card divide-y divide-line overflow-hidden md:hidden" data-agent-cards>
          {data.items.map((u) => {
            const st = planState(u)
            const hit = changed[u.id]
            return (
              <div key={u.id} className={hit ? 'bg-emerald-50 p-4 outline-2 -outline-offset-2 outline-emerald-400' : 'p-4'} data-agent-card={u.id} data-changed={hit ? 'true' : undefined}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold"><button type="button" className="text-left hover:text-brand hover:underline" onClick={() => setOpen(u.id)} data-open-agency={u.id}>{u.agencyName}</button> <PremiumBadge id={u.id} /></p>
                    <p className="text-xs text-muted">{u.businessType && <span className="font-semibold text-ink" data-agent-type={u.businessType}>{businessLabel(u.businessType)} · </span>}{u.city}, {u.country}{u.gstNumber && ` · GST ${u.gstNumber}`}</p>
                    <InterestLine b={briefs.data?.[u.id]} />
                  </div>
                  <StatusBadge status={u.status} />
                </div>
                <div className="mt-1"><EmailState u={u} onDone={emailDone} /></div>
                {hit && <Badge tone="green" className="mt-1"><CheckCircle2 className="size-3" />Changed: {hit}</Badge>}
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <Badge tone={PLAN_TONE[u.plan]}><Crown className="size-3" />{PLAN_NAMES[u.plan]}</Badge>
                  <Badge tone={st.tone}>{st.label}</Badge>
                  {u.planExpiresAt && u.plan !== 'Basic' && <span className="text-muted">until {date(u.planExpiresAt)}</span>}
                </div>
                <p className="mt-2 text-xs break-words">{u.fullName} · <a href={`mailto:${u.email}`} className="text-brand">{u.email}</a> · <a href={`tel:${u.phone}`} className="text-brand">{u.phone}</a></p>
                <p className="mt-1 text-xs" data-agent-manager={u.accountManagerId ?? ''}>
                  {managerName(u.accountManagerId) ? <span className="font-semibold">{managerName(u.accountManagerId)}</span> : <span className="text-amber-700">No manager</span>}
                  <span className="text-muted"> · {u.heardFrom ? (u.heardFrom === OTHER && u.heardFromText ? `Other: ${u.heardFromText}` : u.heardFrom) : 'Source not asked'} · joined {date(u.createdAt)}</span>
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setManaging(u)} data-set-manager={u.id}><UserRoundCheck className="size-3.5" /> Manager</Button>
                  <Button size="sm" variant="outline" onClick={() => setChanging(u)}><Crown className="size-3.5" /> Change plan</Button>
                  {u.status !== 'Active' && <Button size="sm" variant="success" onClick={() => update.mutate({ id: u.id, body: { status: 'Active' }, label: u.status === 'Pending' ? 'Approved' : 'Reactivated' })}>{u.status === 'Pending' ? 'Approve' : 'Reactivate'}</Button>}
                  <VipButton id={u.id} name={u.agencyName} />
                  {u.status === 'Active' && <Button size="sm" variant="outline" onClick={async () => { const r = await promptBox(`Suspend ${u.agencyName}? Give the reason (the agency is told by email):`); if (r?.trim()) update.mutate({ id: u.id, body: { status: 'Suspended', reason: r.trim() }, label: 'Suspended' }) }}>Suspend</Button>}
                </div>
              </div>
            )
          })}
        </div>
        <div className="table-wrap max-md:hidden">
          <table className="table">
            <thead><tr><th>Agency</th><th>Contact</th><th>Joined</th><th>Manager · source</th><th>Plan</th><th>Valid until</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.items.map((u) => {
                const st = planState(u)
                const hit = changed[u.id]
                return (
                  <tr key={u.id} className={hit ? 'bg-emerald-50 outline-2 -outline-offset-2 outline-emerald-400' : undefined} data-changed={hit ? 'true' : undefined}>
                    <td className="min-w-48">
                      <p className="font-semibold"><button type="button" className="text-left hover:text-brand hover:underline" onClick={() => setOpen(u.id)} data-open-agency={u.id}>{u.agencyName}</button> <PremiumBadge id={u.id} /></p>
                      <p className="text-xs text-muted">{u.businessType && <span className="font-semibold text-ink" data-agent-type={u.businessType}>{businessLabel(u.businessType)} · </span>}{u.city}, {u.country}{u.gstNumber && ` · GST ${u.gstNumber}`}</p>
                      <InterestLine b={briefs.data?.[u.id]} />
                      {hit && <Badge tone="green" className="mt-1"><CheckCircle2 className="size-3" />Changed: {hit}</Badge>}
                    </td>
                    <td className="text-xs">{u.fullName}<br />{u.email}<br />{u.phone}</td>
                    <td className="text-xs whitespace-nowrap">{date(u.createdAt)}</td>
                    <td className="text-xs" data-agent-manager={u.accountManagerId ?? ''}>
                      {managerName(u.accountManagerId) ? <span className="font-semibold">{managerName(u.accountManagerId)}</span> : <span className="text-amber-700">No manager</span>}
                      <br /><span className="text-muted">{u.heardFrom ? (u.heardFrom === OTHER && u.heardFromText ? `Other: ${u.heardFromText}` : u.heardFrom) : 'Source not asked'}</span>
                    </td>
                    <td><Badge tone={PLAN_TONE[u.plan]}><Crown className="size-3" />{PLAN_NAMES[u.plan]}</Badge></td>
                    <td className="text-xs whitespace-nowrap">{u.planExpiresAt && u.plan !== 'Basic' ? date(u.planExpiresAt) : '—'}<br /><Badge tone={st.tone}>{st.label}</Badge></td>
                    <td><StatusBadge status={u.status} /><div className="mt-1"><EmailState u={u} onDone={emailDone} /></div></td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => setManaging(u)} data-set-manager={u.id}><UserRoundCheck className="size-3.5" /> Manager</Button>
                        <Button size="sm" variant="outline" onClick={() => setChanging(u)}><Crown className="size-3.5" /> Change plan</Button>
                        {u.status !== 'Active' && <Button size="sm" variant="success" onClick={() => update.mutate({ id: u.id, body: { status: 'Active' }, label: u.status === 'Pending' ? 'Approved' : 'Reactivated' })}>{u.status === 'Pending' ? 'Approve' : 'Reactivate'}</Button>}
                        <VipButton id={u.id} name={u.agencyName} />
                        {u.status === 'Active' && <Button size="sm" variant="outline" onClick={async () => { const r = await promptBox(`Suspend ${u.agencyName}? Give the reason (the agency is told by email):`); if (r?.trim()) update.mutate({ id: u.id, body: { status: 'Suspended', reason: r.trim() }, label: 'Suspended' }) }}>Suspend</Button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </>)}
      {managing && <ManagerModal user={managing} onClose={() => setManaging(null)} onDone={(u) => {
        setManaging(null); setChanged((c) => ({ ...c, [u.id]: 'Manager / source' }))
        show({ tone: 'green', title: `${u.agencyName}: saved`, text: u.accountManagerId ? `Account manager: ${managerName(u.accountManagerId) ?? ''}. The manager and the agency were told.` : 'No account manager.' })
      }} />}
      {openId && <AgencyInterestPanel id={openId} onClose={() => setOpen(null)} onChangePlan={openUser ? () => { setOpen(null); setChanging(openUser) } : undefined} />}
      {changing && <ChangePlanModal user={changing} onClose={() => setChanging(null)} onDone={onPlanChanged} />}
      {toast && (
        <div role="status" className={`fixed right-4 bottom-4 z-50 max-w-sm rounded-xl border p-4 shadow-lg ${toast.tone === 'green' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-800'}`}>
          <div className="flex items-start gap-3">
            {toast.tone === 'green' ? <CheckCircle2 className="mt-0.5 size-5 shrink-0" /> : <AlertTriangle className="mt-0.5 size-5 shrink-0" />}
            <div className="text-sm"><p className="font-semibold">{toast.title}</p><p>{toast.text}</p></div>
            <button type="button" className="ml-auto text-lg leading-none opacity-60 hover:opacity-100" onClick={() => setToast(null)} aria-label="Close">×</button>
          </div>
        </div>
      )}
    </>
  )
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const addMonths = (m: number) => { const d = new Date(); d.setMonth(d.getMonth() + m); return isoDay(d) }
const PRESETS = [[1, '1 month'], [3, '3 months'], [6, '6 months'], [12, '1 year'], [24, '2 years']] as const

interface PlanHistoryRow { at: string; title: string; actor: string; actorRole: string; validUntil?: string | null; reason?: string | null; severity: string }

function ChangePlanModal({ user, onClose, onDone }: { user: User; onClose: () => void; onDone: (r: PlanChangeResult) => void }) {
  const [tier, setTier] = useState<PlanTier>(user.plan === 'Basic' ? 'BasicPlus' : user.plan)
  const [until, setUntil] = useState(addMonths(12))
  const [paid, setPaid] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const history = useQuery({ queryKey: ['admin', 'plan-history', user.id], queryFn: () => api.get<PlanHistoryRow[]>(`/admin/users/${user.id}/plan-history`) })
  const m = useMutation({
    mutationFn: () => api.post<PlanChangeResult>(`/admin/users/${user.id}/plan`, {
      plan: tier, validUntil: tier === 'Basic' ? null : until, paid: paid ? Number(paid) : null, reference: reference || null, note: note.trim(),
    }),
    onSuccess: onDone,
  })
  const down = PLAN_ORDER.indexOf(tier) < PLAN_ORDER.indexOf(user.plan)
  const action = tier === user.plan ? 'Renew' : down ? 'Downgrade' : 'Upgrade'

  if (confirming) {
    return (
      <Modal open onClose={onClose} title="Confirm critical change" size="md">
        <div className="space-y-4">
          <div className="flex gap-3 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
            <AlertTriangle className="mt-0.5 size-5 shrink-0" />
            <p>Changing a plan changes what <b>{user.agencyName}</b> can sell and share. It is recorded in the audit log as <b>Critical</b>, admins get a "Plan changed" alert, and the agency is alerted in-app and by email.</p>
          </div>
          <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-muted">Change</dt>
            <dd><Badge tone={PLAN_TONE[user.plan]}>{PLAN_NAMES[user.plan]}</Badge> → <Badge tone={PLAN_TONE[tier]}>{PLAN_NAMES[tier]}</Badge> <b className={down ? 'text-red-700' : 'text-emerald-700'}>({action})</b></dd>
            <dt className="text-muted">Valid until</dt><dd>{tier === 'Basic' ? 'No end date (free plan)' : date(until)}</dd>
            {tier === 'Basic' && <><dt className="text-muted">Listings</dt><dd className="text-red-700">The agency's own listings will be paused</dd></>}
            <dt className="text-muted">Payment</dt><dd>{paid ? `${paid}${reference ? ` (ref ${reference})` : ''}` : 'None (complimentary)'}</dd>
            <dt className="text-muted">Reason</dt><dd>{note}</dd>
          </dl>
          <ErrorNote error={m.error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>Back</Button>
            <Button type="button" variant="accent" loading={m.isPending} onClick={() => m.mutate()}>Yes, {action.toLowerCase()} plan</Button>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal open onClose={onClose} title={`Change plan: ${user.agencyName}`} size="md">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setConfirming(true) }}>
        <p className="text-sm">Now on <Badge tone={PLAN_TONE[user.plan]}>{PLAN_NAMES[user.plan]}</Badge>{user.plan !== 'Basic' && user.planExpiresAt && <> until <b>{date(user.planExpiresAt)}</b></>}</p>
        <div>
          <p className="label">New plan</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {PLAN_ORDER.map((p) => (
              <button type="button" key={p} onClick={() => setTier(p)} className={`rounded-lg border p-2 text-left text-sm ${tier === p ? 'border-brand bg-brand-light font-semibold' : 'border-line'}`}>
                {PLAN_NAMES[p]}{p === user.plan && <span className="block text-xs font-normal text-muted">current</span>}
              </button>
            ))}
          </div>
        </div>
        {tier !== 'Basic' ? (
          <div>
            <Input label="Valid until" type="date" required min={isoDay(new Date(Date.now() + 86_400_000))} value={until} onChange={(e) => setUntil(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-1">
              {PRESETS.map(([mo, l]) => (
                <button type="button" key={mo} onClick={() => setUntil(addMonths(mo))} className={`rounded-full border px-2.5 py-0.5 text-xs ${until === addMonths(mo) ? 'border-brand bg-brand-light text-brand' : 'border-line'}`}>{l}</button>
              ))}
            </div>
          </div>
        ) : (
          <Notice tone="amber">Basic is buy-only. The agency's own listings are paused (not deleted) and come back when you set a selling plan again.</Notice>
        )}
        {down && tier !== 'Basic' && <Notice tone="amber">This is a downgrade. Listings shared beyond what {PLAN_NAMES[tier]} allows stay as they are until the seller edits them.</Notice>}
        {tier !== 'Basic' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Payment received (optional)" inputMode="decimal" placeholder="Empty = free / complimentary" value={paid} onChange={(e) => setPaid(e.target.value.replace(/[^\d.]/g, ''))} />
            <Input label="Payment reference" placeholder="UTR / cheque / invoice no." value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
        )}
        <Textarea label="Reason (required: shown to the agency and in the audit log)" required rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Paid by bank transfer for 1 year" />
        <p className="flex items-center gap-2 text-xs text-muted"><AlertTriangle className="size-3.5 shrink-0" /> Critical change: the agency and all admins are alerted, and it is recorded in the audit log.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="accent" disabled={!note.trim()}>{action} to {PLAN_NAMES[tier]}…</Button>
        </div>
        <div className="border-t border-line pt-3">
          <p className="label flex items-center gap-1"><History className="size-3.5" /> Plan history (from the audit log)</p>
          {history.isLoading ? <p className="text-xs text-muted">Loading…</p> : !history.data?.length ? <p className="text-xs text-muted">No plan changes recorded yet.</p> : (
            <ul className="max-h-44 space-y-2 overflow-y-auto text-xs">
              {history.data.map((h, i) => (
                <li key={i} className="rounded-md bg-paper p-2">
                  <p className="flex items-center justify-between gap-2"><b>{h.title.split(': ').slice(2).join(': ') || h.title}</b>{h.severity === 'Critical' && <Badge tone="red">Critical</Badge>}</p>
                  <p className="text-muted">{date(h.at, true)} · by {h.actor}{h.validUntil ? ` · until ${date(h.validUntil)}` : ''}</p>
                  {h.reason && <p>{h.reason}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </form>
    </Modal>
  )
}
