import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlarmClock, ArrowLeft, AtSign, Archive, BarChart3, Inbox, ArchiveRestore, ArrowDownLeft, ArrowUpRight, CalendarDays, Download, Eraser, Globe, KanbanSquare, List, Mail, MessageCircle, NotebookPen, Phone, Plus, Search, Trash2, Trophy, UserRound, Users, XCircle,
} from 'lucide-react'
import { api, getToken } from '../../lib/api'
import { CustomerInput, type CustomerMatch } from '../../components/CustomerLookup'
import { date, money } from '../../lib/format'
import { endOfTodayIn, fmtZoned, fromZoned, hourIn, shortOf, toZoned, todayIn, useWorkZone, workShort, workZone, zoneFromPhone } from '../../lib/zone'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, PageHeader, Select, Spinner, Textarea, cx } from '../../components/ui'
import { confirmBox, promptBox } from '../../components/Dialogs'
import { useAuth } from '../../auth/AuthContext'
import { EmailEnquiriesPanel } from '../../components/EmailEnquiriesPanel'
import { EmailThreadView, type ThreadEmail } from '../../components/EmailThreadView'
import { CrmInbox, LeadInboxBar, LeadPicker } from '../../components/CrmInbox'
import { IntentChip, PriorityBadge, TriageBar } from '../../components/CrmTriage'
import { CrmDashboard } from '../../components/CrmDashboard'
import { CustomerInsight, LeadAvailability } from '../../components/CrmInsight'
import { brandName } from '../../lib/brand'

// ---------------- Types (match Infrastructure/Crm.cs) ----------------
type Stage = 'New' | 'Contacted' | 'Quoted' | 'Negotiating' | 'Won' | 'Lost'
type Kind = 'Incoming' | 'Outgoing' | 'Website' | 'Manual' | 'Email'
interface Lead {
  id: number; kind: Kind; stage: Stage; bookingId?: number | null; channelOrderId?: number | null; reference?: string | null; title: string
  contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null; company?: string | null; destination?: string | null; travelDate?: string | null; pax?: number | null
  intent?: string | null; mood?: string | null; triageReason?: string | null; relatedBookingId?: number | null
  value?: number | null; currency: string; lostReason?: string | null; priority: number; tags: string[]; assignedTo?: string | null; assignedStaffId?: number | null; source: string; notes?: string | null
  nextFollowUpAt?: string | null; overdue: boolean; createdAt: string; lastActivityAt: string; firstResponseAt?: string | null; closedAt?: string | null; bookingStatus?: string | null
  customerTimeZone?: string | null; customerZone?: string | null; archivedAt?: string | null
  unread?: boolean; starred?: boolean; spamAt?: string | null; spamReason?: string | null; lastText?: string | null
}
interface Cleanup { archiveAfterMonths: number; deleteAfterMonths: number; maxKeepMonths: number; archived: number; closed: number }
interface Activity { id: number; type: string; text: string; byName: string; at: string }
interface Detail { lead: Lead; activities: Activity[] }
interface Count { key: string; leads: number; won: number; lost: number; wonValue: number }
interface Report { days: number; total: number; open: number; won: number; lost: number; conversion: number; avgResponseHours?: number | null; wonValue: Record<string, number>; byStage: Record<string, number>; bySource: Count[]; byKind: Count[]; byAssignee: Count[]; lostReasons: Record<string, number>; overdue: number; dueToday: number }

const STAGES: Stage[] = ['New', 'Contacted', 'Quoted', 'Negotiating', 'Won', 'Lost']
const STAGE_TONE: Record<Stage, string> = { New: 'bg-sky-50 border-sky-200', Contacted: 'bg-violet-50 border-violet-200', Quoted: 'bg-amber-50 border-amber-200', Negotiating: 'bg-orange-50 border-orange-200', Won: 'bg-emerald-50 border-emerald-200', Lost: 'bg-zinc-50 border-zinc-200' }
const KIND: Record<Kind, { label: string; icon: typeof Globe; tone: 'blue' | 'brand' | 'accent' | 'gray' }> = {
  Incoming: { label: 'Incoming request', icon: ArrowDownLeft, tone: 'blue' }, Outgoing: { label: 'My request', icon: ArrowUpRight, tone: 'brand' },
  Website: { label: 'Website', icon: Globe, tone: 'accent' }, Manual: { label: 'Own lead', icon: UserRound, tone: 'gray' }, Email: { label: 'Email', icon: AtSign, tone: 'blue' },
}
const SOURCES = ['Marketplace', 'Website', 'Website enquiry', 'Walk-in', 'Phone', 'WhatsApp', 'Email', 'Referral', 'Social media', 'Other']
const ACT_ICON: Record<string, typeof Phone> = { Call: Phone, WhatsApp: MessageCircle, Email: Mail, Meeting: Users, Note: NotebookPen }
const LOST_REASONS = ['Price too high', 'Dates not available', 'Booked elsewhere', 'No answer', 'Plan cancelled', 'Other']
const local = (iso?: string | null) => (iso ? new Date(iso.endsWith('Z') || iso.includes('+') ? iso : iso + 'Z') : null)
// CRM times are on the work clock (a staff login's zone, else the agency's), labelled, not the device's (23 Nov 2026: "CRM follow-up, interzone").
const when = (iso?: string | null) => (iso ? fmtZoned(iso) : '')
const toInput = (iso?: string | null) => toZoned(iso)
const fromInput = (v: string) => fromZoned(v)
const wa = (phone?: string | null) => (phone ? `https://wa.me/${phone.replace(/\D/g, '').replace(/^0+/, '').replace(/^(\d{10})$/, '91$1')}` : null)

export default function Crm() {
  const wz = useWorkZone()
  const qc = useQueryClient()
  type View = 'inbox' | 'board' | 'list' | 'today' | 'dashboard' | 'reports' | 'archive'
  const [view, setViewRaw] = useState<View>(() => { try { return (localStorage.getItem('m4t.crm.view') as View) || 'board' } catch { return 'board' } })
  const setView = (v: View) => { setViewRaw(v); try { localStorage.setItem('m4t.crm.view', v) } catch { /* private window */ } }
  const [cleaning, setCleaning] = useState(false)
  const [kind, setKind] = useState<Kind | ''>('')
  const [q, setQ] = useState('')
  const ppl = usePeople()
  const isStaff = ppl.data?.myStaffId != null
  const [assignedPick, setAssigned] = useState<string | null>(null)
  // Staff logins open on "My leads" (24 Nov 2026); owners on everyone.
  const assigned = assignedPick ?? (isStaff ? '__mine' : '')
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  // The open lead lives in the address (?lead=ID), so the phone's / browser's Back closes it and returns to the list
  // (owner, 27 Nov 2026: "back button for new page"). Opened from here = one history step, closed by going back.
  const open = Number(sp.get('lead')) || null
  const pushed = useRef(false)
  const setOpen = (id: number | null) => {
    if (id != null) { pushed.current = true; setSp((p) => { const n = new URLSearchParams(p); n.set('lead', String(id)); return n }); return }
    if (pushed.current) { pushed.current = false; nav(-1); return }
    setSp((p) => { const n = new URLSearchParams(p); n.delete('lead'); return n }, { replace: true })
  }
  const [mailOpen, setMailOpen] = useState(sp.get('mail') === '1')
  const [adding, setAdding] = useState(false)
  const leads = useQuery({ enabled: view !== 'inbox' && view !== 'dashboard', queryKey: ['crm', 'leads', kind, view === 'archive'], queryFn: () => api.get<Lead[]>(`/crm/leads?archived=${view === 'archive'}${kind ? `&kind=${kind}` : ''}`) })
  const move = useMutation({
    mutationFn: ({ id, stage, lostReason }: { id: number; stage: Stage; lostReason?: string }) => api.post(`/crm/leads/${id}/stage`, { stage, lostReason }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm'] }) },
  })
  const all = leads.data ?? []
  const people = useMemo(() => [...new Set(all.map((l) => l.assignedTo).filter((x): x is string => !!x))].sort(), [all])
  const isMine = (l: Lead) => ppl.data && (ppl.data.myStaffId != null ? l.assignedStaffId === ppl.data.myStaffId : !l.assignedStaffId && l.assignedTo === ppl.data.myName)
  const shown = all.filter((l) => (!assigned || (assigned === '__mine' ? isMine(l) : l.assignedTo === assigned)) && (!q || `${l.title} ${l.contactName} ${l.contactPhone} ${l.company} ${l.destination} ${l.tags.join(' ')} ${l.reference}`.toLowerCase().includes(q.toLowerCase())))
  const dropTo = async (stage: Stage, id: number) => {
    const l = all.find((x) => x.id === id)
    if (!l || l.stage === stage) return
    if (stage === 'Lost') { const r = await promptBox(`Why was it lost?\n${LOST_REASONS.join(' / ')}`, 'Price too high'); if (!r?.trim()) return; move.mutate({ id, stage, lostReason: r }) }
    else move.mutate({ id, stage })
  }
  const today = shown.filter((l) => l.nextFollowUpAt && !['Won', 'Lost'].includes(l.stage) && local(l.nextFollowUpAt)! < endOfTodayIn(wz.zone))
    .sort((a, b) => a.nextFollowUpAt!.localeCompare(b.nextFollowUpAt!))
  const csv = async () => {
    const res = await fetch('/api/crm/leads.csv', { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
    const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = 'crm-leads.csv'; a.click()
  }
  return (
    <>
      <PageHeader compact title="CRM" subtitle="Requests, website and email enquiries and your own leads in one place. Follow up, quote, win."
        action={<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setMailOpen(true)} data-crm-mailin><AtSign className="size-4" /> Email enquiries</Button><Button variant="outline" onClick={() => setCleaning(true)} data-crm-cleanup><Eraser className="size-4" /> Clean-up</Button><Button variant="outline" onClick={() => void csv()}><Download className="size-4" /> CSV</Button><Button onClick={() => setAdding(true)}><Plus className="size-4" /> New lead</Button></div>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex max-w-full flex-wrap rounded-lg border border-line bg-white p-0.5">
          {([['inbox', 'Inbox', Inbox], ['board', 'Board', KanbanSquare], ['list', 'List', List], ['today', `Follow-ups${today.length ? ` (${today.length})` : ''}`, AlarmClock], ['dashboard', 'Dashboard', BarChart3], ['reports', 'Reports', Trophy], ['archive', 'Archive', Archive]] as const).map(([v, l, I]) => (
            <button key={v} type="button" onClick={() => setView(v)} data-crm-view={v} className={cx('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold', view === v ? 'bg-brand text-on-brand' : 'text-ink/70 hover:bg-paper')}><I className="size-4" /> {l}</button>
          ))}
        </div>
        {!['reports', 'inbox', 'dashboard'].includes(view) && <>
          <div className="flex flex-wrap gap-1">
            {(['', 'Incoming', 'Outgoing', 'Website', 'Email', 'Manual'] as const).map((k) => (
              <button key={k || 'all'} type="button" onClick={() => setKind(k)} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', kind === k ? 'border-brand bg-brand-light text-brand' : 'border-line bg-white')}>{k ? KIND[k].label : 'All'}</button>
            ))}
          </div>
          <div className="relative ml-auto"><Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" /><input type="search" enterKeyHint="search" className="input w-56 pl-8" placeholder="Search name, phone, place, tag" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <select className="input w-40" value={assigned} onChange={(e) => setAssigned(e.target.value)} aria-label="Assigned to" data-crm-assigned-filter><option value="">Everyone</option><option value="__mine">My leads</option>{people.map((p) => <option key={p}>{p}</option>)}</select>
        </>}
      </div>
      <ErrorNote error={leads.error || move.error} />
      {view === 'archive' && <p className="mb-3 text-sm text-muted" data-crm-archive-note>Closed leads (won / lost) you moved here, or that the clean-up archived. Search them here; open one to restore it.</p>}
      {view === 'inbox' ? <CrmInbox onOpen={setOpen} renderPane={(id, close) => <div className="rounded-2xl border border-line bg-white p-4"><LeadBody key={id} id={id} people={people} pane onClose={close} /></div>} />
        : view === 'dashboard' ? <CrmDashboard />
        : view === 'reports' ? <Reports /> : leads.isLoading ? <Spinner /> : view === 'archive' && all.length === 0 ? (
        <Empty title="The archive is empty">Open a won or lost lead and press "Move to archive", or let the clean-up archive old closed leads.</Empty>
      ) : all.length === 0 ? (
        <Empty title="No leads yet" action={<Button onClick={() => setAdding(true)}><Plus className="size-4" /> Add your first lead</Button>}>Offline and on-request bookings, website orders and enquiries appear here automatically.</Empty>
      ) : view === 'board' ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {STAGES.map((s) => {
            const col = shown.filter((l) => l.stage === s)
            const total = col.reduce((a, l) => (l.currency === 'INR' ? a + (l.value ?? 0) : a), 0)
            return (
              <div key={s} onDragOver={(e: DragEvent) => e.preventDefault()} onDrop={(e: DragEvent) => dropTo(s, Number(e.dataTransfer.getData('text/plain')))}
                className={cx('min-h-64 w-64 shrink-0 rounded-xl border p-2', STAGE_TONE[s])}>
                <div className="mb-2 flex items-baseline justify-between px-1"><p className="text-sm font-bold">{s} <span className="font-normal text-muted">{col.length}</span></p>{total > 0 && <span className="text-xs text-muted">{money(total)}</span>}</div>
                <div className="space-y-2">
                  {col.map((l) => <LeadCard key={l.id} l={l} onOpen={() => setOpen(l.id)} />)}
                  {col.length === 0 && <p className="px-1 py-6 text-center text-xs text-muted">Drop here</p>}
                </div>
              </div>
            )
          })}
        </div>
      ) : view === 'list' || view === 'archive' ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Lead</th><th>Type</th><th>Stage</th><th>Contact</th><th>Travel</th><th className="text-right">Value</th><th>Follow-up</th><th>Assigned</th></tr></thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id} className="cursor-pointer hover:bg-paper" onClick={() => setOpen(l.id)}>
                  <td className="max-w-72"><p className="truncate font-semibold">{l.title}</p><p className="text-xs text-muted">{l.company}{l.reference ? ` · ${l.reference}` : ''}</p></td>
                  <td><Badge tone={KIND[l.kind].tone}>{KIND[l.kind].label}</Badge></td>
                  <td><span className={cx('rounded-full border px-2 py-0.5 text-xs font-semibold', STAGE_TONE[l.stage])}>{l.stage}</span></td>
                  <td className="text-sm">{l.contactName}<br /><span className="text-xs text-muted">{l.contactPhone}</span></td>
                  <td className="text-sm">{l.destination}<br /><span className="text-xs text-muted">{l.travelDate ? date(l.travelDate) : ''}{l.pax ? ` · ${l.pax} guests` : ''}</span></td>
                  <td className="text-right tabular-nums">{l.value != null ? money(l.value, l.currency) : '—'}</td>
                  <td className={cx('text-xs', l.overdue && 'font-semibold text-red-600')}>{when(l.nextFollowUpAt)}</td>
                  <td className="text-sm">{l.assignedTo}{l.archivedAt && <span className="block text-[11px] text-muted">archived {date(l.archivedAt)}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        today.length === 0 ? <Empty title="Nothing to follow up today">Set a follow-up on a lead and it appears here; you also get an alert when it's due.</Empty> : (
          <div className="space-y-2">{today.map((l) => (
            <button key={l.id} type="button" onClick={() => setOpen(l.id)} className={cx('flex w-full flex-wrap items-center gap-3 rounded-xl border bg-white p-3 text-left hover:shadow', l.overdue ? 'border-red-300' : 'border-line')}>
              <AlarmClock className={cx('size-5', l.overdue ? 'text-red-600' : 'text-amber-600')} />
              <span className="min-w-0 flex-1"><b>{l.title}</b><br /><span className="text-sm text-muted">{l.contactName} · {l.contactPhone} {l.company ? `· ${l.company}` : ''}</span></span>
              <span className={cx('text-sm font-semibold', l.overdue ? 'text-red-600' : 'text-amber-700')}>{l.overdue ? 'Overdue · ' : ''}{when(l.nextFollowUpAt)}</span>
              <span className={cx('rounded-full border px-2 py-0.5 text-xs font-semibold', STAGE_TONE[l.stage])}>{l.stage}</span>
            </button>
          ))}</div>
        )
      )}
      {open != null && <LeadPanel id={open} people={people} onClose={() => setOpen(null)} />}
      {cleaning && <CleanupModal onClose={() => setCleaning(false)} />}
      {mailOpen && <MailInModal onClose={() => setMailOpen(false)} onOpenLead={(lid) => { setMailOpen(false); setOpen(lid) }} />}
      {adding && <NewLead people={people} onClose={(id) => { setAdding(false); if (id) setOpen(id) }} />}
    </>
  )
}

function LeadCard({ l, onOpen }: { l: Lead; onOpen: () => void }) {
  const K = KIND[l.kind]
  return (
    <div draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', String(l.id))} onClick={onOpen}
      className={cx('cursor-pointer rounded-lg border bg-white p-2.5 text-sm shadow-sm hover:shadow', l.priority >= 4 ? 'border-l-4 border-l-red-600 border-line' : l.priority === 3 ? 'border-l-4 border-l-accent border-line' : 'border-line')}>
      <div className="flex items-start gap-1.5"><K.icon className="mt-0.5 size-3.5 shrink-0 text-muted" /><p className="line-clamp-2 flex-1 font-semibold leading-snug">{l.title}</p></div>
      <p className="mt-1 truncate text-xs text-muted">{l.contactName ?? l.company}{l.company && l.contactName ? ` · ${l.company}` : ''}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <PriorityBadge p={l.priority} small /><IntentChip intent={l.intent} small />
        {l.value != null && <span className="text-xs font-semibold tabular-nums">{money(l.value, l.currency)}</span>}
        {l.tags.slice(0, 2).map((t) => <span key={t} className="rounded bg-paper px-1.5 text-[10px]">{t}</span>)}
        {l.nextFollowUpAt && !['Won', 'Lost'].includes(l.stage) && <span className={cx('ml-auto flex items-center gap-0.5 text-[10px] font-semibold', l.overdue ? 'text-red-600' : 'text-amber-700')}><AlarmClock className="size-3" />{when(l.nextFollowUpAt)}</span>}
      </div>
      {l.assignedTo && <p className="mt-1 text-[10px] text-muted">→ {l.assignedTo}</p>}
    </div>
  )
}

/** The customer's zone: chosen on the lead, else from the phone's country code, else the same as ours. */
const customerZoneOf = (l: Partial<Lead>) => l.customerTimeZone || zoneFromPhone(l.contactPhone) || l.customerZone || null

/** "Customer: 19:30 India time", red at night (before 08:00 or from 21:00 their time). Nothing when the customer is on our clock. */
function CustomerTime({ lead, at, block, plain }: { lead: Partial<Lead>; at?: string | null; block?: boolean; plain?: boolean }) {
  const { info } = useWorkZone()
  const z = customerZoneOf(lead)
  if (!at) return null
  if (!z || z === workZone()) return plain ? <span data-customer-time>Same as yours ({workShort()})</span> : null
  const h = hourIn(at, z); const night = h < 8 || h >= 21
  const text = `${plain ? '' : 'customer: '}${fmtZoned(at, z, !plain)} ${shortOf(z, info)}${night ? (plain ? ' (night there)' : ' (night for the customer)') : ''}`
  return <span data-customer-time className={cx(block ? 'block text-xs' : plain ? '' : 'ml-1', night ? 'font-semibold text-red-600' : plain ? '' : 'text-muted')}>{block || plain ? text : `· ${text}`}</span>
}

function CustomerZoneSelect({ v, set }: { v: Partial<Lead>; set: (p: Partial<Lead>) => void }) {
  const { info } = useWorkZone()
  const auto = zoneFromPhone(v.contactPhone)
  return (
    <Select label="Customer's time zone" value={v.customerTimeZone ?? ''} onChange={(e) => set({ customerTimeZone: e.target.value || null })}
      hint="Shows the customer's local time next to each follow-up, and warns when it is night for them.">
      <option value="">{auto ? `Automatic from the phone (${shortOf(auto, info)})` : `Automatic (same as yours: ${workShort()})`}</option>
      {(info?.options ?? []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </Select>
  )
}

interface Person { staffId?: number | null; name: string; kind: string; phone?: string | null }
interface People { people: Person[]; myStaffId?: number | null; myName: string }
const usePeople = () => useQuery({ queryKey: ['crm', 'people'], queryFn: () => api.get<People>('/crm/people'), staleTime: 60_000 })

/** "Assigned to": the owner and the agency's staff logins (Account → Staff logins), or another name typed by hand (24 Nov 2026). */
function AssignedTo({ v, set, typed }: { v: Partial<Lead>; set: (p: Partial<Lead>) => void; typed: string[] }) {
  const { data } = usePeople()
  const list = data?.people ?? []
  const [other, setOther] = useState(false)
  const value = v.assignedStaffId ? `s${v.assignedStaffId}` : other ? '__other' : !v.assignedTo ? '' : list.some((p) => !p.staffId && p.name === v.assignedTo) ? 'owner' : '__other'
  const choose = (x: string) => {
    if (x === '') { setOther(false); set({ assignedTo: null, assignedStaffId: null }) }
    else if (x === 'owner') { setOther(false); set({ assignedTo: list.find((p) => !p.staffId)?.name ?? null, assignedStaffId: null }) }
    else if (x === '__other') { setOther(true); set({ assignedStaffId: null, assignedTo: list.some((p) => p.name === v.assignedTo) ? '' : v.assignedTo ?? '' }) }
    else { setOther(false); const p = list.find((q) => `s${q.staffId}` === x); set({ assignedStaffId: p?.staffId ?? null, assignedTo: p?.name ?? null }) }
  }
  const staffCount = list.filter((p) => p.staffId).length
  return (
    <div data-crm-assigned>
      <Select label="Assigned to" value={value} onChange={(e) => choose(e.target.value)}
        hint={staffCount ? 'The staff member gets the lead and its follow-ups by WhatsApp and email.' : <>Add your team on <a className="font-semibold text-brand underline" href="/app/staff">Staff logins</a> to assign leads to them.</>}>
        <option value="">Nobody yet</option>
        {list.map((p) => <option key={p.staffId ?? 'owner'} value={p.staffId ? `s${p.staffId}` : 'owner'}>{p.name}{p.staffId ? (p.kind === 'Manager' ? ' (manager)' : '') : ' (owner)'}{data?.myStaffId === p.staffId || (!p.staffId && data?.myStaffId == null) ? ' · me' : ''}</option>)}
        <option value="__other">Someone else (type the name)</option>
      </Select>
      {value === '__other' && <>
        <Input className="mt-2" label="Name" list="crm-people" value={v.assignedTo ?? ''} onChange={(e) => set({ assignedTo: e.target.value, assignedStaffId: null })} placeholder="Name (no login)" />
        <datalist id="crm-people">{typed.map((p) => <option key={p} value={p} />)}</datalist>
      </>}
    </div>
  )
}

function LeadFields({ v, set, people }: { v: Partial<Lead>; set: (p: Partial<Lead>) => void; people: string[] }) {
  const pick = (c: CustomerMatch) => set({ contactName: c.name || v.contactName, contactPhone: c.phone ?? v.contactPhone, contactEmail: c.email ?? v.contactEmail })
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Input className="sm:col-span-2" label="Title" value={v.title ?? ''} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Kerala honeymoon for 2, December" />
      <CustomerInput label="Customer name" value={v.contactName ?? ''} onChange={(x) => set({ contactName: x })} onPick={pick} />
      <CustomerInput label="Mobile" phone required={v.kind == null || v.kind === 'Manual' || !!v.contactPhone} value={v.contactPhone ?? ''} onChange={(x) => set({ contactPhone: x })} placeholder="Type to find your customer" onPick={pick} />
      <CustomerInput label="Email" type="email" value={v.contactEmail ?? ''} onChange={(x) => set({ contactEmail: x })} onPick={pick} />
      <Input label="Company / agency" value={v.company ?? ''} onChange={(e) => set({ company: e.target.value })} />
      <Input label="Destination" value={v.destination ?? ''} onChange={(e) => set({ destination: e.target.value })} />
      <div className="grid grid-cols-2 gap-2"><Input label="Event date" type="date" value={v.travelDate?.slice(0, 10) ?? ''} onChange={(e) => set({ travelDate: e.target.value || null })} /><Input label="Pax" type="number" min={1} value={v.pax ?? ''} onChange={(e) => set({ pax: e.target.value ? Number(e.target.value) : null })} /></div>
      <div className="grid grid-cols-[1fr_80px] gap-2"><Input label="Expected value" type="number" min={0} value={v.value ?? ''} onChange={(e) => set({ value: e.target.value ? Number(e.target.value) : null })} /><Input label="Cur." value={v.currency ?? 'INR'} maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} /></div>
      <Select label="Priority" value={v.priority ?? 2} onChange={(e) => set({ priority: Number(e.target.value) })}><option value={4}>Critical</option><option value={3}>High (hot)</option><option value={2}>Normal</option><option value={1}>Low</option></Select>
      <Select label="Source" value={v.source ?? 'Phone'} onChange={(e) => set({ source: e.target.value })}>{SOURCES.map((s) => <option key={s}>{s}</option>)}</Select>
      <AssignedTo v={v} set={set} typed={people} />
      <Input label="Tags (comma separated)" value={(v.tags ?? []).join(', ')} onChange={(e) => set({ tags: e.target.value.split(',').map((t) => t.trimStart()) })} placeholder="Hot, Honeymoon, Corporate" />
      <Input label={`Next follow-up (${workShort()})`} type="datetime-local" value={toInput(v.nextFollowUpAt)} onChange={(e) => set({ nextFollowUpAt: fromInput(e.target.value) })} />
      <CustomerZoneSelect v={v} set={set} />
      <Textarea className="sm:col-span-2" label="Notes" rows={2} value={v.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />
    </div>
  )
}

const body = (v: Partial<Lead>) => ({ title: v.title, contactName: v.contactName, contactPhone: v.contactPhone, contactEmail: v.contactEmail, company: v.company, destination: v.destination,
  travelDate: v.travelDate || null, pax: v.pax ?? null, value: v.value ?? null, currency: v.currency, priority: v.priority, tags: (v.tags ?? []).map((t) => t.trim()).filter(Boolean),
  assignedTo: v.assignedTo, assignedStaffId: v.assignedStaffId ?? null, source: v.source, notes: v.notes, nextFollowUpAt: v.nextFollowUpAt ?? null, customerTimeZone: v.customerTimeZone || null })

function NewLead({ people, onClose }: { people: string[]; onClose: (id?: number) => void }) {
  const qc = useQueryClient()
  const [v, setV] = useState<Partial<Lead>>({ currency: 'INR', priority: 2, source: 'Phone', tags: [] })
  const m = useMutation({ mutationFn: () => api.post<Detail>('/crm/leads', body({ ...v, title: v.title || undefined })), onSuccess: (d) => { void qc.invalidateQueries({ queryKey: ['crm'] }); onClose(d.lead.id) } })
  return (
    <Modal open onClose={() => onClose()} title="New lead" size="lg">
      <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }}>
        <LeadFields v={v} set={(p) => setV((x) => ({ ...x, ...p }))} people={people} />
        <ErrorNote error={m.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => onClose()}>Cancel</Button><Button type="submit" loading={m.isPending}>Add lead</Button></div>
      </form>
    </Modal>
  )
}

function LeadPanel({ id, people, onClose }: { id: number; people: string[]; onClose: () => void }) {
  const [cur, setCur] = useState(id)
  const d = useQuery({ queryKey: ['crm', 'lead', cur], queryFn: () => api.get<Detail>(`/crm/leads/${cur}`) })
  return (
    <Modal open onClose={onClose} size="xl" title={
      <span className="flex items-center gap-2">
        <button type="button" onClick={onClose} className="-ml-1 grid size-9 shrink-0 place-items-center rounded-full text-ink hover:bg-paper md:hidden" aria-label="Back to the list" data-lead-back><ArrowLeft className="size-5" /></button>
        <span className="min-w-0 truncate">{d.data ? d.data.lead.title : 'Lead'}</span>
      </span>}>
      <LeadBody key={cur} id={cur} people={people} onClose={onClose} onSwitch={setCur} />
    </Modal>
  )
}

/** The lead itself: in the window (board, list…) or in the Inbox reading pane. */
function LeadBody({ id, people, onClose, onSwitch, pane }: { id: number; people: string[]; onClose: () => void; onSwitch?: (id: number) => void; pane?: boolean }) {
  const qc = useQueryClient()
  const [switched, setSwitched] = useState<number | null>(null)
  const [moving, setMoving] = useState<ThreadEmail | null>(null)
  const d = useQuery({ queryKey: ['crm', 'lead', id], queryFn: () => api.get<Detail>(`/crm/leads/${id}`) })
  const [edit, setEdit] = useState<Partial<Lead> | null>(null)
  const [type, setType] = useState('Call')
  // Leads that came by email start on "Email" (owner, 27 Nov 2026: "need default selection mail").
  const [typeSet, setTypeSet] = useState(false)
  useEffect(() => { if (!typeSet && d.data) { if (d.data.lead.kind === 'Email') setType('Email'); setTypeSet(true) } }, [d.data, typeSet])
  const [text, setText] = useState('')
  const [follow, setFollow] = useState('')
  const done = (x: Detail) => { qc.setQueryData(['crm', 'lead', id], x); void qc.invalidateQueries({ queryKey: ['crm', 'leads'] }); void qc.invalidateQueries({ queryKey: ['crm', 'summary'] }) }
  const { user } = useAuth()
  // Staff SLA (26 Nov 2026): a Staff login giving its own lead to someone else is a hand-over and needs a reason.
  const save = useMutation({
    mutationFn: async () => {
      const me = user?.staff
      let handoverReason: string | undefined
      if (me && me.role === 'Staff' && d.data?.lead.assignedStaffId === me.id && (edit?.assignedStaffId ?? null) !== me.id) {
        const r = await promptBox('Why are you handing this lead to someone else? The deadline stays as it was.', { title: 'Hand over the lead', required: true, minLength: 3, multiline: true, okLabel: 'Hand over' })
        if (r == null) throw new Error('Hand-over cancelled.')
        handoverReason = r
      }
      return api.put<Detail>(`/crm/leads/${id}`, { ...body(edit!), handoverReason })
    },
    onSuccess: (x) => { done(x); setEdit(null) },
  })
  const stage = useMutation({ mutationFn: ({ s, r }: { s: Stage; r?: string }) => api.post<Detail>(`/crm/leads/${id}/stage`, { stage: s, lostReason: r }), onSuccess: done })
  const act = useMutation({ mutationFn: () => api.post<Detail>(`/crm/leads/${id}/activities`, { type, text, nextFollowUpAt: fromInput(follow) }), onSuccess: (x) => { done(x); setText(''); setFollow('') } })
  const del = useMutation({ mutationFn: () => api.del(`/crm/leads/${id}`), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['crm'] }); onClose() } })
  const arch = useMutation({ mutationFn: (archive: boolean) => api.post<Detail>(`/crm/leads/${id}/archive`, { archive }), onSuccess: done })
  const moveM = useMutation({
    mutationFn: ({ emailId, to }: { emailId: number; to: number | null }) => api.post<Detail>(`/crm/emails/${emailId}/move`, { toLeadId: to }),
    onSuccess: (x) => { setMoving(null); void qc.invalidateQueries({ queryKey: ['crm'] }); if (onSwitch) onSwitch(x.lead.id); else setSwitched(x.lead.id) },
  })
  const quick = (h: number | 'tomorrow') => setFollow(h === 'tomorrow' ? `${todayIn(workZone(), 1)}T10:00` : toInput(new Date(Date.now() + h * 3600_000).toISOString()))
  const l = d.data?.lead
  if (switched != null && switched !== id) return <LeadBody key={switched} id={switched} people={people} onClose={onClose} pane={pane} />
  const goTo = (nid: number) => { if (onSwitch) onSwitch(nid); else setSwitched(nid) }
  const emailFirst = l?.kind === 'Email'
  const thread = l && <EmailThread lead={l} onMove={setMoving} onSent={() => { void qc.invalidateQueries({ queryKey: ['crm', 'lead', id] }); void qc.invalidateQueries({ queryKey: ['crm', 'leads'] }) }} />
  return (
    <>
      {!l ? <Spinner /> : (
        <div className={cx('grid gap-5', pane ? '2xl:grid-cols-[minmax(0,1fr)_320px]' : 'lg:grid-cols-[minmax(0,1fr)_340px]')} data-lead-body={l.id}>
          <div className="space-y-4">
            {pane && <div className="flex items-start gap-2"><h2 className="flex-1 text-lg font-bold leading-snug">{l.title}</h2><button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Close"><XCircle className="size-5" /></button></div>}
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={KIND[l.kind].tone}>{KIND[l.kind].label}</Badge>
              <span className="text-xs text-muted">{l.source} · added {when(l.createdAt)}</span>
              {l.reference && (l.bookingId ? <Link to={l.kind === 'Outgoing' ? '/app/trips' : '/app/sales'} className="text-xs font-semibold text-brand underline">{l.reference}{l.bookingStatus ? ` (${l.bookingStatus})` : ''}</Link> : <Link to="/app/websites?site=orders" className="text-xs font-semibold text-brand underline">{l.reference}</Link>)}
            </div>
            <div className="flex flex-wrap gap-1">
              {STAGES.map((s) => (
                <button key={s} type="button" disabled={stage.isPending} onClick={async () => { if (s === l.stage) return; if (s === 'Lost') { const r = await promptBox(`Why was it lost?\n${LOST_REASONS.join(' / ')}`, 'Price too high'); if (r?.trim()) stage.mutate({ s, r }) } else stage.mutate({ s }) }}
                  className={cx('rounded-full border px-3 py-1 text-xs font-semibold', l.stage === s ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand')}>
                  {s === 'Won' ? <><Trophy className="mr-1 inline size-3" />Won</> : s === 'Lost' ? <><XCircle className="mr-1 inline size-3" />Lost</> : s}
                </button>
              ))}
            </div>
            <LeadInboxBar lead={l} onMerged={goTo} onGone={onClose} />
            <TriageBar key={`${l.id}-${l.priority}-${l.intent}`} lead={l} />
            {/* Email leads: the conversation first (owner, 27 Nov 2026: "mainly email CRM ... scroll problem"). */}
            {emailFirst && thread}
            {l.stage === 'Lost' && l.lostReason && <p className="text-sm text-red-700">Lost: {l.lostReason}</p>}
            {edit ? (
              <div className="space-y-3 rounded-xl bg-paper p-3">
                <LeadFields v={edit} set={(p) => setEdit((x) => ({ ...x!, ...p }))} people={people} />
                <ErrorNote error={save.error} />
                <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></div>
              </div>
            ) : (
              <div className="rounded-xl border border-line p-3">
                <div className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <p><span className="text-xs text-muted">Customer</span><br /><b>{l.contactName ?? '—'}</b>{l.company ? <span className="text-muted"> · {l.company}</span> : null}</p>
                  <p><span className="text-xs text-muted">Contact</span><br />
                    {l.contactPhone && <a className="mr-2 font-semibold text-brand" href={`tel:${l.contactPhone}`}><Phone className="mr-0.5 inline size-3.5" />{l.contactPhone}</a>}
                    {wa(l.contactPhone) && <a className="mr-2 font-semibold text-emerald-700" href={wa(l.contactPhone)!} target="_blank" rel="noreferrer"><MessageCircle className="mr-0.5 inline size-3.5" />WhatsApp</a>}
                    {l.contactEmail && <a className="font-semibold text-brand" href={`mailto:${l.contactEmail}`}><Mail className="mr-0.5 inline size-3.5" />Email</a>}
                  </p>
                  <p><span className="text-xs text-muted">Event</span><br />{l.destination ?? '—'}{l.travelDate ? ` · ${date(l.travelDate)}` : ''}{l.pax ? ` · ${l.pax} guests` : ''}</p>
                  <p><span className="text-xs text-muted">Value</span><br /><b>{l.value != null ? money(l.value, l.currency) : '—'}</b> · {l.priority >= 4 ? 'Critical' : l.priority === 3 ? 'High priority' : l.priority === 1 ? 'Low priority' : 'Normal'}</p>
                  <p><span className="text-xs text-muted">Assigned to</span><br />{l.assignedTo ?? 'Nobody yet'}</p>
                  <p><span className="text-xs text-muted">Next follow-up ({workShort()})</span><br /><span className={cx(l.overdue && 'font-semibold text-red-600')}>{l.nextFollowUpAt ? when(l.nextFollowUpAt) : '—'}</span>{l.nextFollowUpAt && <CustomerTime lead={l} at={l.nextFollowUpAt} block />}</p>
                  <p><span className="text-xs text-muted">Customer's time now</span><br /><CustomerTime lead={l} at={new Date().toISOString()} plain /></p>
                </div>
                {!!l.tags.length && <div className="mt-2 flex flex-wrap gap-1">{l.tags.map((t) => <span key={t} className="rounded bg-paper px-2 py-0.5 text-xs">{t}</span>)}</div>}
                {l.notes && <p className="mt-2 text-sm whitespace-pre-line text-ink/80">{l.notes}</p>}
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEdit({ ...l })}>Edit details</Button>
                  {l.archivedAt ? <Button size="sm" variant="outline" loading={arch.isPending} onClick={() => arch.mutate(false)} data-crm-restore><ArchiveRestore className="size-4" /> Restore</Button>
                    : ['Won', 'Lost'].includes(l.stage) && <Button size="sm" variant="outline" loading={arch.isPending} onClick={() => arch.mutate(true)} data-crm-archive><Archive className="size-4" /> Move to archive</Button>}
                  {(l.kind === 'Manual' || l.kind === 'Email' || (l.spamAt && !l.bookingId && !l.channelOrderId)) && <Button size="sm" variant="ghost" onClick={async () => await confirmBox('Delete this lead?') && del.mutate()}><Trash2 className="size-4" /></Button>}
                </div>
              </div>
            )}
            {l.archivedAt && <p className="text-xs text-muted">In the archive since {date(l.archivedAt)}.</p>}
            {!emailFirst && thread}
            <p className="text-xs text-muted" data-continue-note>How a conversation continues: replies to your emails, and new emails from the same customer with the same subject (60 days), join this lead by themselves. Wrong lead? Use "Move to another lead" on the email, or Merge.</p>
            {moving && <LeadPicker title="Move this email to another lead" exclude={l.id} hint={`"${moving.subject ?? 'Email'}" moves to the lead you pick and the conversation continues there.`}
              onClose={() => setMoving(null)} onPick={(to) => moveM.mutate({ emailId: moving.id, to })} onNew={() => moveM.mutate({ emailId: moving.id, to: null })} />}
            <ErrorNote error={moveM.error} />
            <ErrorNote error={stage.error || del.error || arch.error} />
          </div>
          <div className="space-y-3">
            <CustomerInsight lead={l} />
            <LeadAvailability lead={l} />
            <div className="rounded-xl bg-paper p-3">
              <div className="mb-2 flex gap-1">
                {['Call', 'WhatsApp', 'Email', 'Meeting', 'Note'].map((t) => { const I = ACT_ICON[t]; return <button key={t} type="button" onClick={() => setType(t)} title={t} className={cx('flex-1 rounded-md border py-1.5 text-xs font-semibold', type === t ? 'border-brand bg-white text-brand' : 'border-transparent text-muted')}><I className="mx-auto size-4" />{t}</button> })}
              </div>
              <Textarea rows={2} placeholder={type === 'Call' ? 'What did they say?' : type === 'Note' ? 'Note' : `What did you send / agree?`} value={text} onChange={(e) => setText(e.target.value)} />
              <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
                <CalendarDays className="size-3.5 text-muted" /> Follow up:
                {([[1, '+1h'], [4, '+4h'], ['tomorrow', 'Tomorrow 10:00'], [72, '+3 days']] as const).map(([h, lbl]) => <button key={lbl} type="button" onClick={() => quick(h)} className="rounded border border-line bg-white px-1.5 py-0.5">{lbl}</button>)}
                <input type="datetime-local" className="input mt-1 w-full py-1 text-xs" value={follow} onChange={(e) => setFollow(e.target.value)} aria-label="Next follow-up" />
                <span className="mt-0.5 block text-[11px] text-muted">{workShort()}{follow ? <CustomerTime lead={l} at={fromInput(follow)} /> : null}</span>
              </div>
              <ErrorNote error={act.error} />
              <Button size="sm" className="mt-2 w-full" loading={act.isPending} disabled={!text.trim()} onClick={() => act.mutate()}>Log {type.toLowerCase()}</Button>
            </div>
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {d.data!.activities.map((a) => { const I = ACT_ICON[a.type] ?? NotebookPen; return (
                <div key={a.id} className="flex gap-2 text-sm">
                  <span className={cx('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full', a.type === 'Stage' ? 'bg-brand-light text-brand' : a.type === 'System' ? 'bg-paper text-muted' : 'bg-emerald-50 text-emerald-700')}><I className="size-3.5" /></span>
                  <div className="min-w-0"><p className={cx('whitespace-pre-line', a.type === 'Email' && 'line-clamp-4')} title={a.type === 'Email' ? a.text : undefined}>{a.text}</p><p className="text-[11px] text-muted">{a.type} · {a.byName} · {when(a.at)}</p></div>
                </div>
              ) })}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function Reports() {
  const [days, setDays] = useState(90)
  const r = useQuery({ queryKey: ['crm', 'report', days], queryFn: () => api.get<Report>(`/crm/report?days=${days}`) })
  if (r.isLoading) return <Spinner />
  if (!r.data) return <ErrorNote error={r.error} />
  const x = r.data
  const max = Math.max(1, ...STAGES.map((s) => x.byStage[s] ?? 0))
  const Table = ({ title, rows }: { title: string; rows: Count[] }) => (
    <Card title={title}>
      {rows.length === 0 ? <p className="text-sm text-muted">No data.</p> : (
        <table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr><th className="py-1">Name</th><th className="text-right">Leads</th><th className="text-right">Won</th><th className="text-right">Conv.</th><th className="text-right">Won value</th></tr></thead>
          <tbody>{rows.map((c) => <tr key={c.key} className="border-t border-line"><td className="py-1.5">{c.key}</td><td className="text-right tabular-nums">{c.leads}</td><td className="text-right tabular-nums">{c.won}</td><td className="text-right tabular-nums">{c.won + c.lost ? `${Math.round((100 * c.won) / (c.won + c.lost))}%` : '—'}</td><td className="text-right tabular-nums">{money(c.wonValue)}</td></tr>)}</tbody></table>
      )}
    </Card>
  )
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[30, 90, 180, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</Select></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {([['Leads', x.total], ['Open', x.open], ['Won', x.won], ['Conversion', `${x.conversion}%`], ['Avg first reply', x.avgResponseHours != null ? `${x.avgResponseHours} h` : '—'], ['Follow-ups overdue', x.overdue]] as const).map(([l, v]) => (
          <div key={l} className="rounded-xl border border-line bg-white p-3"><p className="text-xs text-muted">{l}</p><p className={cx('text-2xl font-bold', l === 'Follow-ups overdue' && Number(v) > 0 && 'text-red-600')}>{v}</p></div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Pipeline">
          <div className="space-y-2">{STAGES.map((s) => (
            <div key={s} className="flex items-center gap-2 text-sm"><span className="w-24">{s}</span><div className="h-5 flex-1 rounded bg-paper"><div className={cx('h-5 rounded', s === 'Won' ? 'bg-emerald-500' : s === 'Lost' ? 'bg-zinc-400' : 'bg-brand')} style={{ width: `${((x.byStage[s] ?? 0) / max) * 100}%` }} /></div><span className="w-8 text-right tabular-nums">{x.byStage[s] ?? 0}</span></div>
          ))}</div>
          <p className="mt-3 text-sm">Won value: {Object.entries(x.wonValue).map(([c, v]) => <b key={c} className="mr-2">{money(v, c)}</b>)}{Object.keys(x.wonValue).length === 0 && '—'}</p>
        </Card>
        <Card title="Why leads were lost">
          {Object.keys(x.lostReasons).length === 0 ? <p className="text-sm text-muted">No lost leads.</p> : <ul className="space-y-1 text-sm">{Object.entries(x.lostReasons).map(([k, v]) => <li key={k} className="flex justify-between border-b border-line py-1"><span>{k}</span><b>{v}</b></li>)}</ul>}
        </Card>
        <Table title="By source" rows={x.bySource} />
        <Table title="By type" rows={x.byKind} />
        <Table title="By staff" rows={x.byAssignee} />
      </div>
    </div>
  )
}

/** Clean-up of closed leads (owner, 25 Nov 2026: archive + automatic clean-up per agency + admin limit). */
function CleanupModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['crm', 'cleanup'], queryFn: () => api.get<Cleanup>('/crm/cleanup') })
  const [a, setA] = useState<string | null>(null)
  const [d, setD] = useState<string | null>(null)
  const c = q.data
  const archive = a ?? String(c?.archiveAfterMonths ?? 0), del = d ?? String(c?.deleteAfterMonths ?? 0)
  const save = useMutation({
    mutationFn: () => api.put<Cleanup>('/crm/cleanup', { archiveAfterMonths: Number(archive), deleteAfterMonths: Number(del) }),
    onSuccess: (x) => { qc.setQueryData(['crm', 'cleanup'], x); void qc.invalidateQueries({ queryKey: ['crm', 'leads'] }); onClose() },
  })
  const months = (max: number, min = 1) => [0, 1, 2, 3, 6, 9, 12, 18, 24, 36, 48, 60].filter((m) => m === 0 || (m >= min && (max === 0 || m <= max)))
  return (
    <Modal open onClose={onClose} title="Clean-up of closed leads">
      {!c ? <Spinner /> : (
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (Number(del) > 0 && !(await confirmBox(`Closed leads older than ${del} months will be deleted for good (with their notes and calls). Download the CSV first if you want a copy. Continue?`))) return; save.mutate() }} data-crm-cleanup-form>
          <p className="text-sm text-muted">Only closed leads (won or lost) are touched; open leads and bookings never are. {c.closed} closed, {c.archived} of them in the archive.</p>
          <Select label="Move closed leads to the archive after" value={archive} onChange={(e) => setA(e.target.value)} hint="Archived leads leave the board and list; you can still search and restore them on the Archive tab.">
            {months(0).map((m) => <option key={m} value={m}>{m === 0 ? 'Never (only when I move them)' : `${m} month${m > 1 ? 's' : ''} after closing`}</option>)}
          </Select>
          <Select label="Delete closed leads for good after" value={del} onChange={(e) => setD(e.target.value)} hint={c.maxKeepMonths > 0 ? `${brandName()} keeps closed leads at most ${c.maxKeepMonths} months, so older ones are deleted anyway.` : 'At least 6 months. Deleted leads cannot be brought back.'}>
            {months(c.maxKeepMonths, 6).map((m) => <option key={m} value={m}>{m === 0 ? (c.maxKeepMonths > 0 ? `Keep (up to ${brandName()}'s ${c.maxKeepMonths} months)` : 'Never') : `${m} months after closing`}</option>)}
          </Select>
          <ErrorNote error={save.error} />
          <Button type="submit" className="w-full" loading={save.isPending}>Save</Button>
        </form>
      )}
    </Modal>
  )
}

/** CRM → Email enquiries (owner, 25 Nov 2026): the agency's own enquiry address, on / off, how to forward from Gmail / Outlook, emails received. */
function MailInModal({ onClose, onOpenLead }: { onClose: () => void; onOpenLead: (id: number) => void }) {
  return (
    <Modal open onClose={onClose} title="Email enquiries" size="xl">
      <EmailEnquiriesPanel onOpenLead={onOpenLead} />
    </Modal>
  )
}

function EmailThread({ lead, onSent, onMove }: { lead: Lead; onSent: () => void; onMove?: (e: ThreadEmail) => void }) {
  return <EmailThreadView lead={lead} onSent={onSent} onMove={onMove} />
}
