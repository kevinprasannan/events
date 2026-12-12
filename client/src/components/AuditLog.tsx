// Audit / activity log (rebuilt 28 Nov 2026, owner: "audit log not good"; chose: hide the noise by default, summary on top, a clean timeline,
// quick filters + click to drill). Emails / notifications sent stay out of "All" (they are on Email & alerts → Delivery log too) unless the
// "Emails & notifications" chip is picked; tiles for the period (click = filter); rows grouped by day, one line each, click = details panel
// with old → new values; click a person or an account to see only theirs; every filter lives in the address, so a link can be shared.
import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { AlertTriangle, BookOpen, Building2, Download, Filter, Globe, IndianRupee, KeyRound, LogOut, Mail, MapPinned, Pencil, Search, Settings, ShieldAlert, SlidersHorizontal, User, X } from 'lucide-react'
import { api, getToken, qs } from '../lib/api'
import { parseServerDate } from '../lib/format'
import { Badge, Button, Empty, ErrorNote, Modal, Spinner, cx } from './ui'
import { toastError } from './Dialogs'

export type AuditCategory = 'Change' | 'Booking' | 'Money' | 'Security' | 'Notification' | 'Settings'
interface Change { field: string; old?: string | null; new?: string | null }
export interface AuditRow {
  id: number; at: string; category: AuditCategory; severity: 'Info' | 'Warning' | 'Critical'; action: string; title: string
  entityType?: string | null; entityId?: string | null; actorName?: string | null; actorRole: string; ip?: string | null; changes: Change[]
  account?: string | null; otherParty?: string | null; accountId?: number | null; otherPartyId?: number | null
  /** Where the IP is (city, country), its network, and warning signs (New IP, New country, VPN / data centre, Failed login…). */
  ipPlace?: string | null; ipCountry?: string | null; ipNetwork?: string | null; flags?: string[]
}
interface Page { items: AuditRow[]; total: number; page: number; pageSize: number; categories: AuditCategory[] }
interface Top { name: string; count: number; id?: number | null }
interface Summary { total: number; critical: number; warnings: number; failedLogins: number; logins: number; settings: number; money: number; bookings: number; changes: number; messages: number; topPeople: Top[]; topAccounts: Top[]; newIpLogins: number; suspicious: number; logouts: number }

export const CATEGORY_LABEL: Record<AuditCategory, string> = {
  Change: 'Changes', Booking: 'Bookings', Money: 'Money', Security: 'Logins & security', Notification: 'Emails & notifications', Settings: 'Platform settings',
}
const CATEGORY_ICON: Record<AuditCategory, typeof Pencil> = { Change: Pencil, Booking: BookOpen, Money: IndianRupee, Security: KeyRound, Notification: Mail, Settings: Settings }
const CATEGORY_TINT: Record<AuditCategory, string> = {
  Change: 'bg-brand-light text-brand', Booking: 'bg-sky-100 text-sky-700', Money: 'bg-emerald-100 text-emerald-700', Security: 'bg-rose-100 text-rose-700',
  Notification: 'bg-amber-100 text-amber-700', Settings: 'bg-slate-100 text-slate-700',
}
const FLAG_TONE: Record<string, string> = {
  'New IP': 'bg-amber-100 text-amber-800', 'New country': 'bg-red-100 text-red-700', 'VPN / data centre': 'bg-red-100 text-red-700', 'Failed login': 'bg-red-100 text-red-700',
  'Security alert': 'bg-red-100 text-red-700', Blocked: 'bg-red-100 text-red-700', 'Logged out': 'bg-slate-100 text-slate-700', 'Idle logout': 'bg-slate-100 text-slate-700',
}
const flagEmoji = (cc?: string | null) => cc && /^[A-Z]{2}$/i.test(cc) ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : ''
const FLAGS = ({ flags }: { flags?: string[] }) => flags?.length ? <>{flags.map((f) => <span key={f} className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', FLAG_TONE[f] ?? 'bg-slate-100 text-slate-700')} data-audit-flag={f}>{f}</span>)}</> : null

/** Admin: type an agency name, pick it = only that agency's log. */
function AgencyPicker({ value, onPick }: { value: string; onPick: (id: number | null, name: string) => void }) {
  const [text, setText] = useState(value)
  const [open, setOpen] = useState(false)
  const q = useQuery({
    queryKey: ['audit-agency', text], enabled: open && text.trim().length >= 2, placeholderData: keepPreviousData,
    queryFn: () => api.get<{ items: { id: number; agencyName: string; city?: string; email: string }[] }>(`/admin/users${qs({ q: text.trim(), pageSize: 8 })}`),
  })
  return (
    <div className="relative min-w-52" data-audit-agency>
      <Building2 className="absolute top-2.5 left-3 size-4 text-muted" />
      <input className="input pl-9" placeholder="Agency…" value={text} onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setText(e.target.value); setOpen(true); if (!e.target.value) onPick(null, '') }} data-audit-agency-input />
      {open && (q.data?.items.length ?? 0) > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-line bg-white py-1 shadow-lift">
          {q.data!.items.map((u) => (
            <li key={u.id}><button type="button" className="block w-full px-3 py-1.5 text-left text-sm hover:bg-paper" onMouseDown={(e) => e.preventDefault()}
              onClick={() => { setText(u.agencyName); setOpen(false); onPick(u.id, u.agencyName) }} data-audit-agency-pick={u.id}>
              <b>{u.agencyName}</b><span className="block truncate text-xs text-muted">{u.city ? `${u.city} · ` : ''}{u.email}</span></button></li>
          ))}
        </ul>
      )}
    </div>
  )
}

const pretty = (f: string) => f.replace(/Json$/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const RANGES: [string, string, number | null][] = [['today', 'Today', 0], ['7d', '7 days', 6], ['30d', '30 days', 29], ['all', 'All time', null]]
const rangeFrom = (r: string) => { const d = RANGES.find((x) => x[0] === r)?.[2]; if (d == null) return undefined; const t = new Date(); t.setDate(t.getDate() - d); return ymd(t) }
const dayLabel = (d: Date) => {
  const t = new Date(); const y = new Date(); y.setDate(t.getDate() - 1)
  if (d.toDateString() === t.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
}

/** The audit / activity log. `endpoint` decides whose rows are shown (the server scopes them). */
export function AuditLogView({ endpoint, admin }: { endpoint: string; admin?: boolean }) {
  const [sp, setSp] = useSearchParams()
  const get = (k: string) => sp.get(k) ?? ''
  const set = (patch: Record<string, string | null>) => setSp((p) => {
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k) }
    if (!('page' in patch)) p.delete('page')
    return p
  }, { replace: true })
  const range = get('range') || (get('from') || get('to') ? 'custom' : '7d')
  const from = range === 'custom' ? get('from') : rangeFrom(range)
  const to = range === 'custom' ? get('to') : undefined
  const category = get('cat') as AuditCategory | ''
  const page = Number(get('page') || 1)
  const [showFilters, setShowFilters] = useState(false)
  const [detail, setDetail] = useState<AuditRow | null>(null)
  const [typed, setTyped] = useState(get('q'))

  const base = { from: from || undefined, to: to || undefined, userId: get('user') || undefined, actor: get('actor') || undefined, actorRole: get('who') || undefined }
  const params = { ...base, category: category || undefined, q: get('q') || undefined, severity: get('sev') || undefined, flag: get('flag') || undefined, page, pageSize: 50 }
  const q = useQuery({ queryKey: ['audit', endpoint, params], queryFn: () => api.get<Page>(`${endpoint}${qs(params)}`), placeholderData: keepPreviousData })
  const sum = useQuery({ queryKey: ['audit-summary', endpoint, base], queryFn: () => api.get<Summary>(`${endpoint}/summary${qs(base)}`), placeholderData: keepPreviousData })
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1

  const exportCsv = async () => {
    const res = await fetch(`/api${endpoint}/export${qs({ ...params, page: undefined, pageSize: undefined })}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
    if (!res.ok) return toastError('Export failed.')
    const url = URL.createObjectURL(await res.blob())
    const a = document.createElement('a'); a.href = url; a.download = `audit-log-${ymd(new Date())}.csv`; a.click(); URL.revokeObjectURL(url)
  }

  // Rows grouped by day.
  const groups = useMemo(() => {
    const out: { day: string; rows: AuditRow[] }[] = []
    for (const r of q.data?.items ?? []) {
      const d = dayLabel(parseServerDate(r.at))
      if (out[out.length - 1]?.day !== d) out.push({ day: d, rows: [] })
      out[out.length - 1].rows.push(r)
    }
    return out
  }, [q.data])

  type Chip = { label: string; clear: Record<string, null> }
  const chips: Chip[] = []
  if (get('actor')) chips.push({ label: `Person: ${get('actor')}`, clear: { actor: null } })
  if (get('user')) chips.push({ label: `Account: ${get('userName') || '#' + get('user')}`, clear: { user: null, userName: null } })
  if (get('q')) chips.push({ label: `Search: ${get('q')}`, clear: { q: null } })
  if (get('sev')) chips.push({ label: get('sev') === 'Critical' ? 'Critical only' : 'Warnings & critical', clear: { sev: null } })
  if (get('who')) chips.push({ label: `Role: ${get('who')}`, clear: { who: null } })
  if (get('flag')) chips.push({ label: get('flag') === 'newip' ? 'Logins from a new IP' : get('flag') === 'logouts' ? 'Logged out / disconnected' : 'Suspicious only', clear: { flag: null } })

  const s = sum.data
  const Tile = ({ label, value, tone, active, onClick, icon }: { label: string; value?: number; tone?: string; active?: boolean; onClick: () => void; icon: ReactNode }) => (
    <button type="button" onClick={onClick} data-audit-tile={label}
      className={cx('card hx-lift flex items-center gap-3 p-3 text-left', active && 'ring-2 ring-brand', tone)}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-paper">{icon}</span>
      <span className="min-w-0"><span className="block text-xl font-bold tabular-nums">{value ?? '…'}</span><span className="block truncate text-xs text-muted">{label}</span></span>
    </button>
  )

  return (
    <div className="space-y-4" data-audit>
      {/* Period */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="no-scrollbar flex max-w-full overflow-x-auto rounded-xl border border-line bg-white p-1" role="tablist" aria-label="Period">
          {RANGES.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={range === k} onClick={() => set({ range: k, from: null, to: null })} data-audit-range={k}
              className={cx('shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold', range === k ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink')}>{l}</button>
          ))}
          <button type="button" role="tab" aria-selected={range === 'custom'} onClick={() => { set({ range: 'custom' }); setShowFilters(true) }}
            className={cx('shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold', range === 'custom' ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink')}>Dates…</button>
        </div>
        <form className="relative min-w-48 flex-1" onSubmit={(e) => { e.preventDefault(); set({ q: typed.trim() || null }) }}>
          <Search className="absolute top-2.5 left-3 size-4 text-muted" />
          <input type="search" className="input pl-9" placeholder="Search: reference, listing, person, IP… (Enter)" value={typed}
            onChange={(e) => { setTyped(e.target.value); if (!e.target.value) set({ q: null }) }} data-audit-search />
        </form>
        {admin && <AgencyPicker key={get('user') ? 'u' + get('user') : 'none'} value={get('userName')} onPick={(id, n) => set({ user: id ? String(id) : null, userName: id ? n : null })} />}
        <Button variant="outline" size="sm" onClick={() => setShowFilters((v) => !v)} data-audit-more><SlidersHorizontal className="size-4" /> More filters</Button>
        {admin && <Button variant="outline" size="sm" onClick={() => void exportCsv()}><Download className="size-4" /> CSV</Button>}
      </div>
      {showFilters && (
        <div className="card flex flex-wrap items-end gap-3 p-3" data-audit-filters>
          {range === 'custom' && (<>
            <label><span className="label">From</span><input type="date" className="input" value={get('from')} onChange={(e) => set({ range: 'custom', from: e.target.value || null })} /></label>
            <label><span className="label">To</span><input type="date" className="input" value={get('to')} onChange={(e) => set({ range: 'custom', to: e.target.value || null })} /></label>
          </>)}
          {admin && (
            <label><span className="label">Who did it</span>
              <select className="input" value={get('who')} onChange={(e) => set({ who: e.target.value || null })}>
                <option value="">Anyone</option>{['Admin', 'Agent', 'Staff', 'Sub-agent', 'Traveller', 'API partner', 'System', 'Visitor'].map((r) => <option key={r}>{r}</option>)}
              </select></label>
          )}
          <label><span className="label">Importance</span>
            <select className="input" value={get('sev')} onChange={(e) => set({ sev: e.target.value || null })} data-audit-sev>
              <option value="">Everything</option><option value="Warning">Warnings & critical</option><option value="Critical">Critical only</option>
            </select></label>
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8" data-audit-summary>
        <Tile label="Activity" value={s?.total} icon={<Filter className="size-4 text-brand" />} active={!category && !get('sev') && !get('q') && !get('flag')} onClick={() => { setTyped(''); set({ cat: null, sev: null, q: null, flag: null }) }} />
        <Tile label="Critical" value={s?.critical} tone={s?.critical ? 'border-l-4 border-l-red-500' : ''} icon={<ShieldAlert className="size-4 text-red-600" />} active={get('sev') === 'Critical'} onClick={() => set({ sev: 'Critical', cat: null, flag: null })} />
        <Tile label="Suspicious" value={s?.suspicious} tone={s?.suspicious ? 'border-l-4 border-l-red-500' : ''} icon={<AlertTriangle className="size-4 text-red-600" />} active={get('flag') === 'suspicious'} onClick={() => set({ flag: 'suspicious', cat: null, sev: null })} />
        <Tile label="Logins from a new IP" value={s?.newIpLogins} tone={s?.newIpLogins ? 'border-l-4 border-l-amber-500' : ''} icon={<Globe className="size-4 text-amber-600" />} active={get('flag') === 'newip'} onClick={() => set({ flag: 'newip', cat: null, sev: null })} />
        <Tile label="Failed logins" value={s?.failedLogins} icon={<KeyRound className="size-4 text-rose-600" />} active={get('q') === 'auth.login_failed'} onClick={() => { setTyped('auth.login_failed'); set({ q: 'auth.login_failed', cat: null, flag: null }) }} />
        <Tile label="Logged out" value={s?.logouts} icon={<LogOut className="size-4 text-slate-600" />} active={get('flag') === 'logouts'} onClick={() => set({ flag: 'logouts', cat: null, sev: null })} />
        <Tile label="Money" value={s?.money} icon={<IndianRupee className="size-4 text-emerald-600" />} active={category === 'Money'} onClick={() => set({ cat: 'Money', sev: null, flag: null })} />
        {admin
          ? <Tile label="Settings changed" value={s?.settings} icon={<Settings className="size-4 text-slate-600" />} active={category === 'Settings'} onClick={() => set({ cat: 'Settings', sev: null })} />
          : <Tile label="Bookings" value={s?.bookings} icon={<BookOpen className="size-4 text-sky-600" />} active={category === 'Booking'} onClick={() => set({ cat: 'Booking', sev: null })} />}
      </div>

      {/* Categories */}
      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1" data-audit-cats>
        <button onClick={() => set({ cat: null })} className={cx('shrink-0 rounded-full border px-3 py-1.5 text-sm font-semibold', !category ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>All</button>
        {(q.data?.categories ?? []).map((c) => (
          <button key={c} onClick={() => set({ cat: c })} data-audit-cat={c}
            className={cx('shrink-0 rounded-full border px-3 py-1.5 text-sm font-semibold', category === c ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white', c === 'Notification' && category !== c && 'text-muted')}>
            {CATEGORY_LABEL[c]}{c === 'Notification' && s ? ` (${s.messages})` : ''}
          </button>
        ))}
      </div>
      {!category && <p className="-mt-2 text-xs text-muted" data-audit-noise>Emails and notifications sent are not in "All" ({s?.messages ?? 0} in this period): pick "Emails & notifications" to see them.</p>}

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" data-audit-chips>
          {chips.map((c) => (
            <span key={c.label} className="inline-flex items-center gap-1 rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand">{c.label}
              <button type="button" aria-label={`Remove ${c.label}`} onClick={() => { if ('q' in c.clear) setTyped(''); set(c.clear) }}><X className="size-3.5" /></button></span>
          ))}
          <button type="button" className="text-xs font-semibold text-muted hover:underline" onClick={() => { setTyped(''); set({ actor: null, user: null, userName: null, q: null, sev: null, who: null, flag: null }) }}>Clear all</button>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0">
          <ErrorNote error={q.error} />
          {q.isLoading ? <Spinner /> : !q.data?.items.length ? <Empty title="Nothing in this view">Try a longer period or clear a filter.</Empty> : (<>
            <div className="space-y-4" data-audit-list>
              {groups.map((g) => (
                <section key={g.day}>
                  <h3 className="mb-1.5 text-xs font-bold tracking-wide text-muted uppercase">{g.day} <span className="font-normal normal-case">· {g.rows.length}</span></h3>
                  <div className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line bg-white">
                    {g.rows.map((r) => <Row key={r.id} r={r} admin={admin} onOpen={() => setDetail(r)} onIp={(ip) => { setTyped(ip); set({ q: ip }) }}
                      onActor={(n) => set({ actor: n })} onAccount={(id, n) => set({ user: String(id), userName: n })} />)}
                  </div>
                </section>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between text-sm text-muted">
              <span>{q.data.total.toLocaleString()} entries</span>
              <span className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>Previous</Button>
                {page} / {pages}
                <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>Next</Button>
              </span>
            </div>
          </>)}
        </div>
        {/* Most active */}
        {s && (s.topPeople.length > 0 || (admin && s.topAccounts.length > 0)) && (
          <aside className="space-y-3 max-xl:hidden" data-audit-top>
            {s.topPeople.length > 0 && <TopList title="Most active people" items={s.topPeople} onPick={(t) => set({ actor: t.name })} />}
            {admin && s.topAccounts.length > 0 && <TopList title="Busiest accounts" items={s.topAccounts} onPick={(t) => t.id && set({ user: String(t.id), userName: t.name })} />}
          </aside>
        )}
      </div>
      {detail && <Detail r={detail} admin={admin} onClose={() => setDetail(null)}
        onActor={(n) => { setDetail(null); set({ actor: n }) }} onAccount={(id, n) => { setDetail(null); set({ user: String(id), userName: n }) }} />}
    </div>
  )
}

function TopList({ title, items, onPick }: { title: string; items: Top[]; onPick: (t: Top) => void }) {
  const max = Math.max(1, ...items.map((i) => i.count))
  return (
    <div className="card p-3">
      <p className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{title}</p>
      <ul className="space-y-1.5">{items.map((t) => (
        <li key={t.name}><button type="button" className="w-full text-left text-sm hover:text-brand" onClick={() => onPick(t)}>
          <span className="flex justify-between gap-2"><span className="truncate">{t.name}</span><span className="tabular-nums text-muted">{t.count}</span></span>
          <span className="mt-0.5 block h-1 rounded-full bg-line"><span className="block h-1 rounded-full bg-brand/60" style={{ width: `${(t.count / max) * 100}%` }} /></span>
        </button></li>
      ))}</ul>
    </div>
  )
}

function Row({ r, admin, onOpen, onActor, onAccount, onIp }: { r: AuditRow; admin?: boolean; onOpen: () => void; onActor: (n: string) => void; onAccount: (id: number, n: string) => void; onIp: (ip: string) => void }) {
  const Icon = CATEGORY_ICON[r.category]
  const time = parseServerDate(r.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return (
    <div className={cx('flex items-start gap-3 px-3 py-2.5 text-sm hover:bg-paper/60', r.severity === 'Critical' ? 'border-l-4 border-l-red-500' : r.severity === 'Warning' ? 'border-l-4 border-l-amber-400' : 'border-l-4 border-l-transparent')} data-audit-row={r.id}>
      <span className="w-11 shrink-0 pt-0.5 text-xs text-muted tabular-nums">{time}</span>
      <span className={cx('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg', CATEGORY_TINT[r.category])} title={CATEGORY_LABEL[r.category]}><Icon className="size-3.5" /></span>
      <span className="min-w-0 flex-1">
        <button type="button" onClick={onOpen} className="block w-full text-left" data-audit-open={r.id}>
          <span className="line-clamp-2 font-medium sm:line-clamp-1" title={r.title}>
            {r.severity === 'Critical' && <ShieldAlert className="mr-1 inline size-4 align-text-bottom text-red-600" />}
            {r.severity === 'Warning' && <AlertTriangle className="mr-1 inline size-4 align-text-bottom text-amber-600" />}
            {r.title}
          </span>
        </button>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
          {r.actorName ? <button type="button" className="font-semibold text-ink/80 hover:text-brand hover:underline" onClick={() => onActor(r.actorName!)} data-audit-actor>{r.actorName}</button> : <span>System</span>}
          <span>· {r.actorRole}</span>
          {admin && r.account && r.accountId != null && <>· <button type="button" className="hover:text-brand hover:underline" onClick={() => onAccount(r.accountId!, r.account!)} data-audit-account>{r.account}</button></>}
          {admin && r.otherParty && r.otherPartyId != null && <>↔ <button type="button" className="hover:text-brand hover:underline" onClick={() => onAccount(r.otherPartyId!, r.otherParty!)}>{r.otherParty}</button></>}
          {r.changes.length > 0 && <Badge tone="gray">{r.changes.length} change{r.changes.length === 1 ? '' : 's'}</Badge>}
        </span>
        {(r.ip || (r.flags?.length ?? 0) > 0) && (
          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-audit-ip>
            {r.ip && <button type="button" className="inline-flex items-center gap-1 rounded-md bg-paper px-1.5 py-0.5 font-mono text-[11px] text-ink/80 hover:text-brand" title="Show everything from this IP" onClick={() => onIp(r.ip!)}>
              <MapPinned className="size-3 text-muted" />{r.ip}</button>}
            {r.ipPlace && <span className="text-muted">{flagEmoji(r.ipCountry)} {r.ipPlace}</span>}
            {r.ipNetwork && <span className="max-w-48 truncate text-muted" title={r.ipNetwork}>· {r.ipNetwork}</span>}
            <FLAGS flags={r.flags} />
          </span>
        )}
      </span>
    </div>
  )
}

function Detail({ r, admin, onClose, onActor, onAccount }: { r: AuditRow; admin?: boolean; onClose: () => void; onActor: (n: string) => void; onAccount: (id: number, n: string) => void }) {
  const at = parseServerDate(r.at)
  const Line = ({ k, children }: { k: string; children: ReactNode }) => <div className="grid grid-cols-[8rem_1fr] gap-2 py-1.5 text-sm"><span className="text-muted">{k}</span><span className="min-w-0 break-words">{children}</span></div>
  return (
    <Modal open onClose={onClose} title={r.title.length > 70 ? r.title.slice(0, 70) + '…' : r.title} size="lg">
      <div className="space-y-4" data-audit-detail>
        <div className="flex flex-wrap gap-2">
          <Badge tone={r.severity === 'Critical' ? 'red' : r.severity === 'Warning' ? 'amber' : 'gray'}>{r.severity}</Badge>
          <Badge tone="brand">{CATEGORY_LABEL[r.category]}</Badge>
          <span className="font-mono text-xs text-muted">{r.action}</span>
        </div>
        {r.title.length > 70 && <p className="text-sm">{r.title}</p>}
        <div className="divide-y divide-line rounded-xl border border-line px-3">
          <Line k="When">{at.toLocaleString()}</Line>
          <Line k="Who">{r.actorName ?? 'System'} <span className="text-muted">({r.actorRole})</span>
            {r.actorName && <button type="button" className="ml-2 text-xs font-semibold text-brand hover:underline" onClick={() => onActor(r.actorName!)}><User className="mr-0.5 inline size-3" />Only this person</button>}</Line>
          {r.account && <Line k="Account">{r.account}{admin && r.accountId != null && <button type="button" className="ml-2 text-xs font-semibold text-brand hover:underline" onClick={() => onAccount(r.accountId!, r.account!)}>Only this account</button>}</Line>}
          {r.otherParty && <Line k="Other party">{r.otherParty}</Line>}
          {r.entityType && <Line k="Item">{pretty(r.entityType)}{r.entityId ? ` #${r.entityId}` : ''}</Line>}
          {r.ip && <Line k="IP address"><span className="font-mono">{r.ip}</span>{r.ipPlace && <span className="ml-2">{flagEmoji(r.ipCountry)} {r.ipPlace}</span>}
            {r.ipNetwork && <span className="block text-xs text-muted">{r.ipNetwork}</span>}</Line>}
          {(r.flags?.length ?? 0) > 0 && <Line k="Warning signs"><span className="flex flex-wrap gap-1.5"><FLAGS flags={r.flags} /></span></Line>}
        </div>
        {r.changes.length > 0 && (
          <div>
            <p className="label">What changed</p>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="table text-sm" data-audit-changes>
                <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
                <tbody>{r.changes.map((c, i) => (
                  <tr key={i} className="align-top">
                    <td className="font-semibold whitespace-nowrap">{pretty(c.field)}</td>
                    <td className="max-w-64 break-words text-red-700">{c.old ?? <span className="text-muted">—</span>}</td>
                    <td className="max-w-64 break-words text-emerald-700">{c.new ?? <span className="text-muted">—</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
