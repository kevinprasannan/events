// CRM inbox, labels and spam (owner, 27 Nov 2026: "CRM how set a lead continue .. like inboxes or labels .. delete spam mail"; chose Inbox + labels,
// Spam folder + block sender). Folders on the left, the leads in the middle, the open lead on the right (phones: the lead opens as a window).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlarmClock, Archive, ArchiveRestore, AtSign, CheckCheck, Globe, Inbox, Layers, Mail, MailOpen, Plus, Search, Settings2, ShieldAlert, ShieldCheck, Siren, Star, Tag, Trash2, UserRound, X,
} from 'lucide-react'
import { INTENTS, INTENT_LABEL, IntentChip, MoodIcon, PriorityBadge } from './CrmTriage'
import { api } from '../lib/api'
import { fmtZoned } from '../lib/zone'
import { Button, ErrorNote, Modal, Select, Spinner, cx } from './ui'
import { confirmBox } from './Dialogs'

export interface InboxLead {
  id: number; kind: string; stage: string; title: string; contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null; company?: string | null
  tags: string[]; unread?: boolean; starred?: boolean; spamAt?: string | null; spamReason?: string | null; lastText?: string | null; lastActivityAt: string; overdue: boolean
  nextFollowUpAt?: string | null; reference?: string | null; assignedTo?: string | null; bookingId?: number | null; channelOrderId?: number | null
  priority?: number; intent?: string | null; mood?: string | null
}
export interface CrmLabel { name: string; color: string }
interface LabelCount extends CrmLabel { count: number }
interface InboxSettings { labels: CrmLabel[]; blocked: string[]; autoSpam: boolean; spamDays: number }
interface Folders { counts: Record<string, number>; labels: LabelCount[]; settings: InboxSettings; canManage: boolean }

export const LABEL_TONE: Record<string, { chip: string; dot: string }> = {
  red: { chip: 'bg-red-50 text-red-800 ring-red-200', dot: 'bg-red-500' }, orange: { chip: 'bg-orange-50 text-orange-800 ring-orange-200', dot: 'bg-orange-500' },
  amber: { chip: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-500' }, lime: { chip: 'bg-lime-50 text-lime-800 ring-lime-200', dot: 'bg-lime-500' },
  green: { chip: 'bg-emerald-50 text-emerald-800 ring-emerald-200', dot: 'bg-emerald-500' }, teal: { chip: 'bg-teal-50 text-teal-800 ring-teal-200', dot: 'bg-teal-500' },
  sky: { chip: 'bg-sky-50 text-sky-800 ring-sky-200', dot: 'bg-sky-500' }, blue: { chip: 'bg-blue-50 text-blue-800 ring-blue-200', dot: 'bg-blue-500' },
  violet: { chip: 'bg-violet-50 text-violet-800 ring-violet-200', dot: 'bg-violet-500' }, pink: { chip: 'bg-pink-50 text-pink-800 ring-pink-200', dot: 'bg-pink-500' },
  slate: { chip: 'bg-slate-100 text-slate-800 ring-slate-200', dot: 'bg-slate-500' }, gray: { chip: 'bg-zinc-100 text-zinc-700 ring-zinc-200', dot: 'bg-zinc-400' },
}
const COLORS = ['red', 'orange', 'amber', 'lime', 'green', 'teal', 'sky', 'blue', 'violet', 'pink', 'slate']

export const useCrmFolders = () => useQuery({ queryKey: ['crm', 'folders'], queryFn: () => api.get<Folders>('/crm/folders'), staleTime: 15_000 })

export function LabelChip({ name, labels, onRemove, small }: { name: string; labels?: CrmLabel[]; onRemove?: () => void; small?: boolean }) {
  const c = labels?.find((l) => l.name.toLowerCase() === name.toLowerCase())?.color ?? 'gray'
  const t = LABEL_TONE[c] ?? LABEL_TONE.gray
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full font-semibold ring-1', t.chip, small ? 'px-1.5 py-0 text-[10px]' : 'px-2 py-0.5 text-xs')} data-crm-label={name}>
      <span className={cx('size-1.5 rounded-full', t.dot)} />{name}
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Remove label ${name}`} className="-mr-0.5 opacity-60 hover:opacity-100"><X className="size-3" /></button>}
    </span>
  )
}

/** The bulk / single actions, with the toast message from the server. */
export function useCrmBulk() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { ids: number[]; action: string; label?: string; block?: string }) => api.post<{ done: number; skipped: number; message: string }>('/crm/leads/bulk', b),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm'] }) },
  })
}

/** "Report spam": choose whether future emails from the sender / domain go straight to Spam. */
export function SpamDialog({ email, count, onDone, onClose }: { email?: string | null; count: number; onDone: (block: string) => void; onClose: () => void }) {
  const [block, setBlock] = useState('sender')
  const domain = email?.includes('@') ? '@' + email.split('@')[1] : null
  return (
    <Modal open onClose={onClose} title={count > 1 ? `Report ${count} leads as spam` : 'Report spam'}>
      <div className="space-y-3" data-spam-dialog>
        <p className="text-sm text-muted">Spam leaves the inbox, the board, counts, reports and SLA, and is deleted for good after the days set in spam settings. "Not spam" brings it back.</p>
        {[['none', 'Only move it to Spam', 'Later emails from them still arrive as leads.'], ['sender', `Move to Spam and block ${count > 1 ? 'the senders' : email ?? 'the sender'}`, 'Their future emails go straight to Spam.'],
          ...(domain && count === 1 ? [['domain', `Block the whole domain ${domain}`, 'Every address at that company. Not for Gmail, Yahoo and the like.']] : [])].map(([v, l, h]) => (
          <label key={v} className={cx('flex cursor-pointer gap-3 rounded-xl border p-3', block === v ? 'border-brand bg-brand-light/40' : 'border-line')}>
            <input type="radio" name="block" className="mt-1" checked={block === v} onChange={() => setBlock(v)} />
            <span><b className="text-sm">{l}</b><span className="block text-xs text-muted">{h}</span></span>
          </label>
        ))}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => onDone(block)} data-spam-confirm><ShieldAlert className="size-4" /> Report spam</Button></div>
      </div>
    </Modal>
  )
}

/** Pick another lead (merge into / move an email to). */
export function LeadPicker({ title, exclude, hint, onPick, onNew, onClose }: { title: string; exclude?: number; hint?: string; onPick: (id: number) => void; onNew?: () => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t) }, [q])
  const r = useQuery({ queryKey: ['crm', 'pick', debounced], queryFn: () => api.get<InboxLead[]>(`/crm/leads?folder=open${debounced ? `&q=${encodeURIComponent(debounced)}` : ''}`) })
  const list = (r.data ?? []).filter((l) => l.id !== exclude).slice(0, 30)
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-3" data-lead-picker>
        {hint && <p className="text-sm text-muted">{hint}</p>}
        <div className="relative"><Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" /><input autoFocus className="input w-full pl-8" placeholder="Search name, email, phone, title" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="max-h-80 space-y-1 overflow-y-auto">
          {r.isLoading ? <Spinner /> : list.length === 0 ? <p className="py-6 text-center text-sm text-muted">No open leads match.</p> : list.map((l) => (
            <button key={l.id} type="button" onClick={() => onPick(l.id)} className="w-full rounded-lg border border-line p-2 text-left hover:border-brand" data-pick-lead={l.id}>
              <b className="block truncate text-sm">#{l.id} · {l.title}</b><span className="text-xs text-muted">{l.contactName} {l.contactEmail ?? l.contactPhone} · {l.stage}</span>
            </button>
          ))}
        </div>
        {onNew && <Button variant="outline" className="w-full" onClick={onNew}><Plus className="size-4" /> Make it a new lead</Button>}
      </div>
    </Modal>
  )
}

/** Manage labels: name + colour; renames follow on the leads, removed labels come off them. */
export function LabelsModal({ labels, onClose }: { labels: CrmLabel[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [rows, setRows] = useState(labels.map((l) => ({ ...l, orig: l.name })))
  const save = useMutation({
    mutationFn: () => api.put('/crm/labels', {
      labels: rows.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), color: r.color })),
      renames: Object.fromEntries(rows.filter((r) => r.orig && r.name.trim() && r.orig !== r.name.trim()).map((r) => [r.orig, r.name.trim()])),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title="Labels">
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); const gone = labels.filter((l) => !rows.some((r) => r.orig === l.name)); if (gone.length && !(await confirmBox(`Remove ${gone.map((g) => `"${g.name}"`).join(', ')} from every lead?`))) return; save.mutate() }} data-labels-form>
        <p className="text-sm text-muted">Labels sort leads like folders in an email inbox (Hot, Honeymoon, Corporate…). Tick them on a lead or on many at once.</p>
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className={cx('size-4 shrink-0 rounded-full', LABEL_TONE[r.color]?.dot)} />
            <input className="input flex-1" value={r.name} maxLength={30} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Label name" />
            <select className="input w-28" value={r.color} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} aria-label="Colour">{COLORS.map((c) => <option key={c}>{c}</option>)}</select>
            <button type="button" className="text-muted hover:text-red-600" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove label"><Trash2 className="size-4" /></button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { name: '', color: COLORS[rows.length % COLORS.length], orig: '' }])} data-label-add><Plus className="size-4" /> Add a label</Button>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>Save labels</Button></div>
      </form>
    </Modal>
  )
}

/** Spam settings (owner or Manager): automatic spam guess, days kept, blocked senders / domains. */
export function SpamSettingsModal({ s, canManage, onClose }: { s: InboxSettings; canManage: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const [auto, setAuto] = useState(s.autoSpam)
  const [days, setDays] = useState(s.spamDays)
  const [blocked, setBlocked] = useState(s.blocked.join('\n'))
  const save = useMutation({
    mutationFn: () => api.put('/crm/spam-settings', { autoSpam: auto, spamDays: days, blocked: blocked.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm'] }); onClose() },
  })
  return (
    <Modal open onClose={onClose} title="Spam settings">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-spam-settings>
        <label className="flex gap-3"><input type="checkbox" className="mt-1" checked={auto} disabled={!canManage} onChange={(e) => setAuto(e.target.checked)} data-auto-spam />
          <span><b className="text-sm">Guess spam automatically</b><span className="block text-xs text-muted">New emails that look like newsletters, mailings, no-reply / marketing senders or typical spam ("SEO services", "you have won"…) go to Spam instead of the inbox. Replies to your own emails never do.</span></span></label>
        <Select label="Delete spam for good after" value={days} disabled={!canManage} onChange={(e) => setDays(Number(e.target.value))}>{[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</Select>
        <label className="block text-sm font-semibold">Blocked senders and domains
          <textarea className="input mt-1 h-36 w-full font-mono text-xs" disabled={!canManage} value={blocked} onChange={(e) => setBlocked(e.target.value)} placeholder={'seo.guy@example.com\n@spammy-company.com'} data-blocked-list />
          <span className="block text-xs font-normal text-muted">One per line: an address, or @domain for the whole company. Their emails and website enquiries go straight to Spam.</span>
        </label>
        {!canManage && <p className="text-xs text-amber-700">Only the agency owner or a Manager can change these.</p>}
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Close</Button>{canManage && <Button type="submit" loading={save.isPending}>Save</Button>}</div>
      </form>
    </Modal>
  )
}

const FOLDERS: { key: string; label: string; icon: typeof Inbox }[] = [
  { key: 'all', label: 'Inbox', icon: Inbox }, { key: 'urgent', label: 'Urgent', icon: Siren }, { key: 'unread', label: 'Unread', icon: Mail }, { key: 'mine', label: 'My leads', icon: UserRound },
  { key: 'due', label: 'Follow-up due', icon: AlarmClock }, { key: 'starred', label: 'Starred', icon: Star }, { key: 'email', label: 'Email', icon: AtSign },
  { key: 'website', label: 'Website', icon: Globe }, { key: 'open', label: 'Open', icon: Layers }, { key: 'archive', label: 'Archive', icon: Archive }, { key: 'spam', label: 'Spam', icon: ShieldAlert },
]

const ago = (iso: string) => {
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : iso + 'Z'); const m = (Date.now() - d.getTime()) / 60000
  return m < 1 ? 'now' : m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : m < 10080 ? `${Math.round(m / 1440)}d` : fmtZoned(d.toISOString()).split(',')[0]
}

export function CrmInbox({ renderPane, onOpen }: { renderPane: (id: number, close: () => void) => ReactNode; onOpen: (id: number) => void }) {
  const qc = useQueryClient()
  const [folder, setFolder] = useState('all')
  const [label, setLabel] = useState<string | null>(null)
  const [intent, setIntent] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<number[]>([])
  const [current, setCurrent] = useState<number | null>(null)
  const [spamAsk, setSpamAsk] = useState<number[] | null>(null)
  const [labelsOpen, setLabelsOpen] = useState(false)
  const [spamSet, setSpamSet] = useState(false)
  const f = useCrmFolders()
  const bulk = useCrmBulk()
  const url = `/crm/leads?${folder === 'mine' ? 'mine=true' : folder !== 'all' ? `folder=${folder}` : ''}${label ? `&tag=${encodeURIComponent(label)}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}${intent ? `&intent=${intent}` : ''}`
  const leads = useQuery({ queryKey: ['crm', 'inbox', folder, label, q, intent], queryFn: () => api.get<InboxLead[]>(url) })
  const list = leads.data ?? []
  const labels = f.data?.labels ?? []
  useEffect(() => { setSel([]) }, [folder, label, q, intent])
  const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches
  // Desktop: the inbox is a full-screen view (folders, list and the lead each scroll on their own); opening a lead brings it fully into view
  // (owner, 27 Nov 2026: "CRM ... email ... scroll and some thing problem").
  const grid = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLElement>(null)
  useEffect(() => { pane.current?.scrollTo({ top: 0 }) }, [current])
  const fit = () => {
    const g = grid.current; if (!g) return
    const top = g.getBoundingClientRect().top
    if (top > 140 || top < 100) g.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
  }
  const open = (id: number) => { if (wide) { setCurrent(id); fit() } else onOpen(id); qc.setQueryData<InboxLead[]>(['crm', 'inbox', folder, label, q, intent], (x) => x?.map((l) => (l.id === id ? { ...l, unread: false } : l))) }
  const act = (action: string, ids = sel, extra?: { label?: string; block?: string }) => bulk.mutate({ ids, action, ...extra }, { onSuccess: () => setSel([]) })
  const allSel = list.length > 0 && sel.length === list.length
  const selLeads = useMemo(() => list.filter((l) => sel.includes(l.id)), [list, sel])
  const c = f.data?.counts ?? {}
  return (
    <div ref={grid} className="grid gap-4 lg:h-[calc(100dvh-9rem)] lg:min-h-[30rem] lg:scroll-mt-[8rem] lg:grid-cols-[210px_minmax(0,360px)_minmax(0,1fr)]" data-crm-inbox>
      {/* Folders + labels */}
      <aside className="min-w-0 lg:overflow-y-auto lg:pr-1">
        <nav className="no-scrollbar flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
          {FOLDERS.map(({ key, label: l, icon: I }) => (
            <button key={key} type="button" onClick={() => { setFolder(key); setLabel(null) }} data-folder={key} aria-current={folder === key && !label ? 'page' : undefined}
              className={cx('flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold whitespace-nowrap', folder === key && !label ? 'bg-brand text-on-brand' : 'text-ink/75 hover:bg-white')}>
              <I className="size-4" /> {l}
              {(c[key] ?? 0) > 0 && <span className={cx('ml-auto rounded-full px-1.5 text-[11px] tabular-nums', folder === key && !label ? 'bg-white/25' : key === 'urgent' ? 'bg-red-600 text-white' : key === 'unread' || key === 'due' ? 'bg-accent-dark text-white' : 'text-muted')}>{c[key]}</span>}
            </button>
          ))}
        </nav>
        <div className="mt-4 hidden lg:block">
          <div className="mb-1 flex items-center justify-between px-3 text-xs font-bold tracking-wide text-muted uppercase">Labels<button type="button" onClick={() => setLabelsOpen(true)} className="hover:text-brand" aria-label="Manage labels" data-labels-manage><Settings2 className="size-3.5" /></button></div>
          {labels.map((l) => (
            <button key={l.name} type="button" onClick={() => { setLabel(label === l.name ? null : l.name); setFolder('all') }} data-label-folder={l.name}
              className={cx('flex w-full items-center gap-2 rounded-lg px-3 py-1 text-sm', label === l.name ? 'bg-white font-semibold shadow-sm' : 'text-ink/75 hover:bg-white')}>
              <span className={cx('size-2.5 rounded-full', LABEL_TONE[l.color]?.dot)} /> <span className="truncate">{l.name}</span>{l.count > 0 && <span className="ml-auto text-[11px] text-muted">{l.count}</span>}
            </button>
          ))}
          <button type="button" onClick={() => setSpamSet(true)} className="mt-3 flex items-center gap-2 px-3 text-xs font-semibold text-muted hover:text-brand" data-spam-settings-open><ShieldCheck className="size-3.5" /> Spam settings</button>
        </div>
        <div className="mt-2 flex gap-1 overflow-x-auto lg:hidden">
          {labels.map((l) => <button key={l.name} type="button" onClick={() => setLabel(label === l.name ? null : l.name)} className={cx('shrink-0 rounded-full', label === l.name && 'ring-2 ring-brand')}><LabelChip name={l.name} labels={labels} small /></button>)}
          <button type="button" onClick={() => setLabelsOpen(true)} className="shrink-0 text-xs font-semibold text-brand">Labels…</button>
          <button type="button" onClick={() => setSpamSet(true)} className="shrink-0 text-xs font-semibold text-brand">Spam…</button>
        </div>
      </aside>

      {/* Leads */}
      <section className="min-w-0 rounded-2xl border border-line bg-white lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden">
        <div className="sticky top-0 z-10 space-y-2 rounded-t-2xl border-b border-line bg-white/95 p-2 backdrop-blur">
          <div className="flex items-center gap-2">
            <input type="checkbox" aria-label="Select all" checked={allSel} onChange={() => setSel(allSel ? [] : list.map((l) => l.id))} data-select-all />
            <div className="relative flex-1"><Search className="absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted" /><input type="search" className="input w-full py-1.5 pl-7 text-sm" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          </div>
          {sel.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 text-xs" data-bulk-bar>
              <b className="mr-1">{sel.length} selected</b>
              {folder === 'spam' ? <>
                <Button size="sm" variant="outline" onClick={() => act('notspam')} data-bulk="notspam"><ShieldCheck className="size-3.5" /> Not spam</Button>
                {f.data?.canManage && <Button size="sm" variant="outline" onClick={async () => { if (await confirmBox(`Delete ${sel.length} spam lead(s) for good?`)) act('delete') }} data-bulk="delete"><Trash2 className="size-3.5" /> Delete forever</Button>}
              </> : <>
                <Button size="sm" variant="outline" onClick={() => act('read')} data-bulk="read"><MailOpen className="size-3.5" /> Read</Button>
                <Button size="sm" variant="outline" onClick={() => act('unread')} data-bulk="unread"><Mail className="size-3.5" /> Unread</Button>
                <Button size="sm" variant="outline" onClick={() => act(selLeads.every((l) => l.starred) ? 'unstar' : 'star')} data-bulk="star"><Star className="size-3.5" /> Star</Button>
                <select className="input w-auto py-1 text-xs" value="" onChange={(e) => { if (e.target.value) act(e.target.value.startsWith('-') ? 'unlabel' : 'label', sel, { label: e.target.value.replace(/^-/, '') }) }} aria-label="Label" data-bulk-label>
                  <option value="">Label…</option>{labels.map((l) => <option key={l.name} value={l.name}>+ {l.name}</option>)}{labels.map((l) => <option key={'-' + l.name} value={'-' + l.name}>− {l.name}</option>)}
                </select>
                {folder === 'archive' ? <Button size="sm" variant="outline" onClick={() => act('unarchive')}><ArchiveRestore className="size-3.5" /> Restore</Button> : <Button size="sm" variant="outline" onClick={() => act('archive')} data-bulk="archive"><Archive className="size-3.5" /> Archive</Button>}
                <Button size="sm" variant="outline" onClick={() => setSpamAsk(sel)} data-bulk="spam"><ShieldAlert className="size-3.5" /> Spam</Button>
                {f.data?.canManage && <Button size="sm" variant="ghost" onClick={async () => { if (await confirmBox(`Delete ${sel.length} lead(s)? Only your own, email and spam leads are deleted; others are skipped.`)) act('delete') }} aria-label="Delete"><Trash2 className="size-3.5" /></Button>}
              </>}
            </div>
          )}
          {folder !== 'spam' && (
            <div className="no-scrollbar flex gap-1 overflow-x-auto" data-intent-filter>
              <button type="button" onClick={() => setIntent(null)} className={cx('shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold', !intent ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>All types</button>
              {INTENTS.map((x) => <button key={x} type="button" onClick={() => setIntent(intent === x ? null : x)} data-intent-pick={x} className={cx('shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold', intent === x ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>{INTENT_LABEL[x]}</button>)}
            </div>
          )}
          {folder === 'spam' && sel.length === 0 && <p className="px-1 text-xs text-muted">Spam is deleted for good after {f.data?.settings.spamDays ?? 30} days.</p>}
          {label && <p className="px-1 text-xs">Label <LabelChip name={label} labels={labels} small onRemove={() => setLabel(null)} /></p>}
        </div>
        <ErrorNote error={leads.error || bulk.error} />
        {leads.isLoading ? <Spinner /> : list.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted"><CheckCheck className="mx-auto mb-2 size-8 text-emerald-500" />{folder === 'spam' ? 'No spam. Nice and clean.' : folder === 'unread' ? 'All caught up.' : 'Nothing here.'}</div>
        ) : (
          <ul className="max-h-[70dvh] divide-y divide-line overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1" data-inbox-list>
            {list.map((l) => (
              <li key={l.id} className={cx('group flex cursor-pointer gap-2 px-2 py-2.5 hover:bg-paper', current === l.id && 'bg-brand-light/40', l.unread && 'bg-sky-50/50')} onClick={() => open(l.id)} data-inbox-lead={l.id} data-unread={l.unread ? '1' : undefined}>
                <div className="flex flex-col items-center gap-1 pt-0.5" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label={`Select ${l.title}`} checked={sel.includes(l.id)} onChange={() => setSel(sel.includes(l.id) ? sel.filter((x) => x !== l.id) : [...sel, l.id])} />
                  <button type="button" aria-label={l.starred ? 'Remove star' : 'Star'} onClick={() => act(l.starred ? 'unstar' : 'star', [l.id])} data-star={l.id}><Star className={cx('size-4', l.starred ? 'fill-amber-400 text-amber-500' : 'text-zinc-300 hover:text-amber-500')} /></button>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    {l.unread && <span className="size-2 shrink-0 rounded-full bg-sky-500" aria-label="Unread" />}
                    <span className={cx('truncate text-sm', l.unread ? 'font-bold' : 'font-semibold text-ink/85')}>{l.contactName || l.contactEmail || l.company || 'Unknown'}</span>
                    <span className={cx('ml-auto shrink-0 text-[11px]', l.overdue ? 'font-semibold text-red-600' : 'text-muted')}>{l.overdue ? 'overdue' : ago(l.lastActivityAt)}</span>
                  </div>
                  <p className={cx('truncate text-sm', l.unread ? 'font-semibold' : 'text-ink/80')}>{l.title}</p>
                  <p className="line-clamp-1 text-xs text-muted">{(l.lastText ?? '').replace(/\s+/g, ' ')}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <PriorityBadge p={l.priority} small /><IntentChip intent={l.intent} small />{l.mood === 'upset' && <MoodIcon mood="upset" />}
                    <span className="rounded bg-paper px-1.5 text-[10px] font-semibold text-muted">{l.kind === 'Incoming' ? 'Request' : l.kind === 'Outgoing' ? 'My request' : l.kind === 'Manual' ? 'Own' : l.kind}</span>
                    <span className="rounded bg-paper px-1.5 text-[10px] text-muted">{l.stage}</span>
                    {l.tags.slice(0, 3).map((t) => <LabelChip key={t} name={t} labels={labels} small />)}
                    {l.spamReason && <span className="text-[10px] text-red-700">{l.spamReason}</span>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Reading pane (desktop) */}
      <section ref={pane} className="hidden min-h-0 min-w-0 lg:block lg:overflow-y-auto lg:overscroll-contain lg:rounded-2xl" data-reading-pane>
        {current ? renderPane(current, () => setCurrent(null)) : (
          <div className="grid h-full min-h-80 place-items-center rounded-2xl border border-dashed border-line text-center text-sm text-muted">
            <div><Inbox className="mx-auto mb-2 size-10 text-brand/40" />Pick a lead to read it here.<br /><span className="text-xs">New emails and enquiries are bold until someone opens them.</span></div>
          </div>
        )}
      </section>

      {spamAsk && <SpamDialog count={spamAsk.length} email={list.find((l) => l.id === spamAsk[0])?.contactEmail} onClose={() => setSpamAsk(null)}
        onDone={(block) => { act('spam', spamAsk, { block }); if (current && spamAsk.includes(current)) setCurrent(null); setSpamAsk(null) }} />}
      {labelsOpen && f.data && <LabelsModal labels={f.data.settings.labels} onClose={() => setLabelsOpen(false)} />}
      {spamSet && f.data && <SpamSettingsModal s={f.data.settings} canManage={f.data.canManage} onClose={() => setSpamSet(false)} />}
    </div>
  )
}

/** On a lead: labels to tick, star, spam / not spam, merge. Used inside the lead view. */
export function LeadInboxBar({ lead, onMerged, onGone }: { lead: InboxLead; onMerged: (id: number) => void; onGone: () => void }) {
  const qc = useQueryClient()
  const f = useCrmFolders()
  const bulk = useCrmBulk()
  const [spam, setSpam] = useState(false)
  const [merge, setMerge] = useState(false)
  const [pick, setPick] = useState(false)
  const labels = f.data?.labels ?? []
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['crm'] }) }
  const run = (action: string, extra?: { label?: string; block?: string }, after?: () => void) => bulk.mutate({ ids: [lead.id], action, ...extra }, { onSuccess: () => { refresh(); after?.() } })
  const mergeM = useMutation({ mutationFn: (into: number) => api.post<{ lead: { id: number } }>(`/crm/leads/${lead.id}/merge`, { intoId: into }), onSuccess: (d) => { refresh(); onMerged(d.lead.id) } })
  const canSpam = !lead.bookingId && !lead.channelOrderId
  const free = labels.filter((l) => !lead.tags.some((t) => t.toLowerCase() === l.name.toLowerCase()))
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-lead-inbox-bar>
      <button type="button" onClick={() => run(lead.starred ? 'unstar' : 'star')} aria-label={lead.starred ? 'Remove star' : 'Star'} data-lead-star><Star className={cx('size-5', lead.starred ? 'fill-amber-400 text-amber-500' : 'text-zinc-300 hover:text-amber-500')} /></button>
      {lead.tags.map((t) => <LabelChip key={t} name={t} labels={labels} onRemove={() => run('unlabel', { label: t })} />)}
      <div className="relative">
        <button type="button" onClick={() => setPick(!pick)} className="inline-flex items-center gap-1 rounded-full border border-dashed border-line px-2 py-0.5 text-xs font-semibold text-muted hover:border-brand hover:text-brand" data-lead-add-label><Tag className="size-3" /> Label</button>
        {pick && (
          <div className="absolute left-0 z-20 mt-1 w-48 rounded-xl border border-line bg-white p-1 shadow-lg" onMouseLeave={() => setPick(false)}>
            {free.length === 0 && <p className="p-2 text-xs text-muted">All labels are on. Manage labels from the Inbox.</p>}
            {free.map((l) => <button key={l.name} type="button" className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-paper" onClick={() => { setPick(false); run('label', { label: l.name }) }} data-pick-label={l.name}><span className={cx('size-2.5 rounded-full', LABEL_TONE[l.color]?.dot)} />{l.name}</button>)}
          </div>
        )}
      </div>
      <span className="ml-auto flex flex-wrap gap-1">
        {lead.unread === false && <Button size="sm" variant="ghost" onClick={() => run('unread')} title="Mark unread"><Mail className="size-4" /></Button>}
        {canSpam && <Button size="sm" variant="ghost" onClick={() => setMerge(true)} data-lead-merge title="Merge into another lead (same customer)"><Layers className="size-4" /> Merge</Button>}
        {lead.spamAt ? <Button size="sm" variant="outline" onClick={() => run('notspam')} data-lead-notspam><ShieldCheck className="size-4" /> Not spam</Button>
          : canSpam && <Button size="sm" variant="ghost" onClick={() => setSpam(true)} data-lead-spam><ShieldAlert className="size-4" /> Spam</Button>}
      </span>
      {lead.spamAt && <p className="w-full rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-800" data-lead-spam-note>In Spam{lead.spamReason ? `: ${lead.spamReason}` : ''}. It doesn't count anywhere and is deleted after the spam days.</p>}
      {spam && <SpamDialog count={1} email={lead.contactEmail} onClose={() => setSpam(false)} onDone={(block) => { setSpam(false); run('spam', { block }, onGone) }} />}
      {merge && <LeadPicker title="Merge into another lead" exclude={lead.id} hint={`Everything on "${lead.title}" (notes, calls, emails) moves into the lead you pick, and this one is removed. Use it when the same customer wrote twice.`}
        onClose={() => setMerge(false)} onPick={async (id) => { if (await confirmBox(`Merge this lead into #${id}?`)) { setMerge(false); mergeM.mutate(id) } }} />}
      <ErrorNote error={bulk.error || mergeM.error} />
    </div>
  )
}
