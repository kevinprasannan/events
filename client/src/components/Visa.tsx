import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BadgeCheck, CalendarClock, Check, CheckCircle2, Circle, CircleDot, Download, FileCheck2, FileText, FileX2, Globe2, History, Info, Landmark, Minus, Plane, Plus, Stamp, Timer, Trash2, Upload, Users, XCircle, Zap } from 'lucide-react'
import { api, getToken } from '../lib/api'
import { useUploadMb } from '../lib/uploadLimits'
import { date, money, plural } from '../lib/format'
import { Badge, Button, ErrorNote, Input, Select, Textarea, cx } from './ui'
import { OcrResultCard, ScanButton, type OcrResult } from './Ocr'
import { ChatPanel } from './ChatPanel'
import { PlaceInput } from './PlaceInput'
import { promptBox, toastError } from './Dialogs'

// ---------------- Types (match Infrastructure/Visas.cs) ----------------
export interface VisaDoc { name: string; description?: string | null; mandatory: boolean; perTraveller: boolean; frontBack?: boolean }
export interface VisaInfo {
  country: string; visaType: string; entry: string; validityDays?: number | null; stayDays?: number | null; processingDays: number
  embassyFee: number; serviceFee: number; childEmbassyFee?: number | null; childServiceFee?: number | null
  express: boolean; expressDays?: number | null; expressFee?: number | null; eVisa: boolean
  documents: VisaDoc[]; eligibility?: string[] | null; rejectionPolicy?: string | null; faqs?: { question: string; answer: string }[] | null; notes?: string[] | null
}
export interface VisaView extends Omit<VisaInfo, 'embassyFee' | 'serviceFee' | 'childEmbassyFee' | 'childServiceFee' | 'expressFee'> { prices: { adult?: number | null; child?: number | null; expressExtra?: number | null } }
export interface VisaPick { adults: number; children: number; express: boolean }
export type VisaStatus = 'DocumentsPending' | 'DocumentsReceived' | 'Submitted' | 'InProcess' | 'Approved' | 'Rejected' | 'Delivered' | 'Cancelled' | 'InfoRequested'
export type VisaStage = 'Documents' | 'Verification' | 'Preparation' | 'QualityCheck' | 'ReadyToSubmit' | 'WithAuthority' | 'Collection' | 'Completed'
interface VisaDocDto { id: number; docName: string; part?: string | null; fileName: string; status: 'Uploaded' | 'Accepted' | 'Rejected'; note?: string | null; uploadedBy: string; uploadedAt: string }
interface VisaApp {
  id: number; travellerIndex: number; travellerName: string; status: VisaStatus; expectedBy?: string | null; delayed: boolean; visaNumber?: string | null; portalRef?: string | null; courierRef?: string | null
  rejectionReason?: string | null; hasVisaFile: boolean; documents: VisaDocDto[]; timeline: { status: VisaStatus; note?: string | null; by: string; at: string; stage?: VisaStage | null }[]; missingDocs: string[]
  stage: VisaStage; official: string; infoRequest?: string | null; infoDueAt?: string | null
  passport?: { name?: string | null; number?: string | null; expiry?: string | null; nationality?: string | null } | null; checks?: { level: 'warning' | 'info'; text: string }[] | null
}
interface VisaTrackerData { bookingId: number; reference: string; country: string; visaType: string; eVisa: boolean; express: boolean; processingDays: number; checklist: VisaDoc[]; applications: VisaApp[]; canProcess: boolean; canUpload: boolean; overall: string; bookingStatus: string; supplier?: string | null; requestedBy?: string | null }

export const VISA_STEPS: VisaStatus[] = ['DocumentsPending', 'DocumentsReceived', 'Submitted', 'InProcess', 'Approved', 'Delivered']
export const VISA_LABEL: Record<VisaStatus, string> = {
  DocumentsPending: 'Documents pending', DocumentsReceived: 'Documents received', Submitted: 'Submitted to embassy', InProcess: 'In process',
  Approved: 'Approved', Rejected: 'Rejected', Delivered: 'Visa delivered', Cancelled: 'Cancelled', InfoRequested: 'Additional information required',
}
export const STAGES: VisaStage[] = ['Documents', 'Verification', 'Preparation', 'QualityCheck', 'ReadyToSubmit', 'WithAuthority', 'Collection', 'Completed']
export const STAGE_LABEL: Record<VisaStage, string> = {
  Documents: 'Collecting documents', Verification: 'Verification', Preparation: 'Preparation', QualityCheck: 'Quality check', ReadyToSubmit: 'Ready to submit',
  WithAuthority: 'With the embassy', Collection: 'Delivery', Completed: 'Completed',
}
const OFFICIAL_STEPS = ['Not submitted', 'Submitted', 'Processing', 'Decision']
export const VISA_TONE: Record<VisaStatus, 'amber' | 'blue' | 'green' | 'red' | 'gray' | 'brand'> = {
  DocumentsPending: 'amber', DocumentsReceived: 'blue', Submitted: 'blue', InProcess: 'brand', Approved: 'green', Rejected: 'red', Delivered: 'green', Cancelled: 'gray', InfoRequested: 'amber',
}
const TYPES = ['Tourist', 'Business', 'Student', 'Transit', 'Job Seeker', 'Work', 'Medical', 'Visit family']

export function newVisa(): VisaInfo {
  return {
    country: '', visaType: 'Tourist', entry: 'Single', validityDays: 60, stayDays: 30, processingDays: 5, embassyFee: 0, serviceFee: 0, childEmbassyFee: null, childServiceFee: null,
    express: false, expressDays: null, expressFee: null, eVisa: true,
    documents: [{ name: 'Passport', description: 'Coloured copies of the front and last page\nValid for 6+ months from the date of entry', mandatory: true, perTraveller: true, frontBack: true }, { name: 'Pan card', description: 'Scanned copy of the PAN card', mandatory: true, perTraveller: true, frontBack: true }, { name: 'Passport-size photo', description: 'White background, 35 x 45 mm', mandatory: true, perTraveller: true }],
    eligibility: [], rejectionPolicy: 'Embassy fees are not refunded once submitted.', faqs: [], notes: [],
  }
}

/** Opens (or downloads) a private file. Every view and download is recorded in the document activity. */
async function openPrivate(url: string, download = false) {
  const res = await fetch(`/api${url}${download ? (url.includes('?') ? '&' : '?') + 'download=true' : ''}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
  if (!res.ok) { toastError('Could not open the file.'); return }
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  if (!download) { window.open(href, '_blank'); return }
  const name = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get('Content-Disposition') ?? '')?.[1]
  const link = document.createElement('a'); link.href = href; link.download = name ? decodeURIComponent(name) : 'document'; link.click()
  setTimeout(() => URL.revokeObjectURL(href), 10_000)
}

// ---------------- Seller editor ----------------
export function VisaEditor({ value, onChange, currency }: { value: VisaInfo; onChange: (v: VisaInfo) => void; currency: string }) {
  const set = (p: Partial<VisaInfo>) => onChange({ ...value, ...p })
  const num = (v: string) => (v === '' ? null : Number(v))
  const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
  const docs = value.documents
  const setDoc = (k: number, p: Partial<VisaDoc>) => set({ documents: docs.map((d, j) => (j === k ? { ...d, ...p } : d)) })
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-4">
        <PlaceInput mode="country" label="Country" required value={value.country} onChange={(v) => set({ country: v })} placeholder="United Arab Emirates" className="sm:col-span-2" />
        <Select label="Visa type" value={value.visaType} onChange={(e) => set({ visaType: e.target.value })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
        <Select label="Entry" value={value.entry} onChange={(e) => set({ entry: e.target.value })}><option>Single</option><option>Multiple</option></Select>
        <Input label="Validity (days)" type="number" min={1} value={value.validityDays ?? ''} onChange={(e) => set({ validityDays: num(e.target.value) })} />
        <Input label="Stay (days)" type="number" min={1} value={value.stayDays ?? ''} onChange={(e) => set({ stayDays: num(e.target.value) })} />
        <Input label="Processing (working days)" type="number" min={1} required value={value.processingDays} onChange={(e) => set({ processingDays: Number(e.target.value) || 1 })} />
        <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" className="accent-brand" checked={value.eVisa} onChange={(e) => set({ eVisa: e.target.checked })} /> E-visa (PDF)</label>
      </div>
      <div className="rounded-lg bg-paper p-3">
        <p className="mb-2 text-sm font-semibold">Price per applicant ({currency}, your net)</p>
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label="Embassy fee (adult)" type="number" min={0} value={value.embassyFee || ''} onChange={(e) => set({ embassyFee: Number(e.target.value) })} />
          <Input label="Service fee (adult)" type="number" min={0} value={value.serviceFee || ''} onChange={(e) => set({ serviceFee: Number(e.target.value) })} />
          <Input label="Embassy fee (child)" type="number" min={0} value={value.childEmbassyFee ?? ''} onChange={(e) => set({ childEmbassyFee: num(e.target.value) })} hint="Empty = adult" />
          <Input label="Service fee (child)" type="number" min={0} value={value.childServiceFee ?? ''} onChange={(e) => set({ childServiceFee: num(e.target.value) })} hint="Empty = adult" />
        </div>
        <div className="mt-3 grid items-end gap-3 sm:grid-cols-4">
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="accent-brand" checked={value.express} onChange={(e) => set({ express: e.target.checked, expressDays: e.target.checked ? value.expressDays ?? 2 : null, expressFee: e.target.checked ? value.expressFee ?? 0 : null })} /> Express service</label>
          {value.express && <Input label="Express (working days)" type="number" min={1} value={value.expressDays ?? ''} onChange={(e) => set({ expressDays: num(e.target.value) })} />}
          {value.express && <Input label="Express fee per person" type="number" min={0} value={value.expressFee ?? ''} onChange={(e) => set({ expressFee: num(e.target.value) })} />}
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold">Documents checklist</p>
          <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ documents: [...docs, { name: '', description: '', mandatory: true, perTraveller: true }] })}><Plus className="size-3.5" /> Add document</button></div>
        {docs.map((d, k) => (
          <div key={k} className="grid items-start gap-2 rounded-lg border border-line p-2 sm:grid-cols-[1fr_1.6fr_auto_auto_auto_auto]">
            <input className="input" placeholder="Document, e.g. Pan card" value={d.name} onChange={(e) => setDoc(k, { name: e.target.value })} />
            <textarea className="input" rows={2} placeholder={'Instructions, one per line, e.g.\nUpload coloured copies of the front and last page\nValid for 6 months from the date of entry'} value={d.description ?? ''} onChange={(e) => setDoc(k, { description: e.target.value })} />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" className="accent-brand" checked={d.mandatory} onChange={(e) => setDoc(k, { mandatory: e.target.checked })} /> Required</label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" className="accent-brand" checked={d.perTraveller} onChange={(e) => setDoc(k, { perTraveller: e.target.checked })} /> Per person</label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" className="accent-brand" checked={!!d.frontBack} onChange={(e) => setDoc(k, { frontBack: e.target.checked })} /> Front &amp; back</label>
            <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ documents: docs.filter((_, j) => j !== k) })} aria-label="Remove"><Trash2 className="size-4" /></button>
          </div>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Textarea label="Eligibility (one per line)" rows={3} value={(value.eligibility ?? []).join('\n')} onChange={(e) => set({ eligibility: lines(e.target.value) })} />
        <Textarea label="Important info (one per line)" rows={3} value={(value.notes ?? []).join('\n')} onChange={(e) => set({ notes: lines(e.target.value) })} placeholder="All Indian passport holders require a valid visa to enter Dubai" />
      </div>
      <Textarea label="Rejection and refund policy" rows={2} value={value.rejectionPolicy ?? ''} onChange={(e) => set({ rejectionPolicy: e.target.value })} />
      <div className="space-y-2">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold">Frequently asked questions</p>
          <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ faqs: [...(value.faqs ?? []), { question: '', answer: '' }] })}><Plus className="size-3.5" /> Add question</button></div>
        {(value.faqs ?? []).map((f, k) => (
          <div key={k} className="grid items-start gap-2 rounded-lg border border-line p-2 sm:grid-cols-[1fr_1.6fr_auto]">
            <input className="input" placeholder="What if I stay beyond the allowed days?" value={f.question} onChange={(e) => set({ faqs: (value.faqs ?? []).map((x, j) => (j === k ? { ...x, question: e.target.value } : x)) })} />
            <textarea className="input" rows={2} placeholder="Answer" value={f.answer} onChange={(e) => set({ faqs: (value.faqs ?? []).map((x, j) => (j === k ? { ...x, answer: e.target.value } : x)) })} />
            <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ faqs: (value.faqs ?? []).filter((_, j) => j !== k) })} aria-label="Remove question"><Trash2 className="size-4" /></button>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------- Buyer page ----------------
export function VisaPage({ v, currency }: { v: VisaView; currency: string }) {
  const facts: [React.ReactNode, string, string | null][] = [
    [<Stamp className="size-5" />, 'Visa', `${v.visaType} · ${v.entry.toLowerCase()} entry`],
    [<Timer className="size-5" />, 'Processing', `${v.processingDays} working days${v.express ? ` (express ${v.expressDays})` : ''}`],
    [<CalendarClock className="size-5" />, 'Stay / validity', [v.stayDays ? `${v.stayDays} days stay` : null, v.validityDays ? `valid ${v.validityDays} days` : null].filter(Boolean).join(' · ') || null],
    [<FileText className="size-5" />, 'Delivered as', v.eVisa ? 'E-visa (PDF)' : 'Sticker on passport'],
  ]
  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand to-accent p-6 text-white">
        <Globe2 className="absolute -right-6 -bottom-6 size-40 opacity-15" />
        <p className="text-xs font-semibold tracking-wide uppercase opacity-80">{v.visaType} visa</p>
        <p className="text-3xl font-bold">{v.country}</p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
          {v.eVisa && <span className="rounded-full bg-white/20 px-2.5 py-1">E-visa</span>}
          {v.express && <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1"><Zap className="size-3" />Express {plural(v.expressDays, 'day')}</span>}
          <span className="rounded-full bg-white/20 px-2.5 py-1">{v.entry} entry</span>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {facts.filter(([, , x]) => x).map(([icon, label, x]) => <div key={label} className="flex items-start gap-3 rounded-xl bg-paper p-3"><span className="text-brand">{icon}</span><span><span className="block text-xs text-muted">{label}</span><b className="text-sm">{x}</b></span></div>)}
      </div>
      {v.prices.adult != null && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Adult</p><b className="text-xl">{money(v.prices.adult, currency)}</b></div>
          <div className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Child</p><b className="text-xl">{money(v.prices.child, currency)}</b></div>
          {v.express && <div className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Express, extra per person</p><b className="text-xl">+{money(v.prices.expressExtra, currency)}</b></div>}
        </div>
      )}
      <div><p className="mb-2 text-lg font-bold">Documents you need</p>
        <ul className="grid gap-2 sm:grid-cols-2">{v.documents.map((d) => (
          <li key={d.name} className="flex items-start gap-2 rounded-xl border border-line p-3 text-sm"><FileCheck2 className={cx('mt-0.5 size-4 shrink-0', d.mandatory ? 'text-brand' : 'text-muted')} />
            <span><b>{d.name}</b>{!d.mandatory && <span className="text-xs text-muted"> (optional)</span>}{!d.perTraveller && <span className="text-xs text-muted"> · one per booking</span>}{d.frontBack && <span className="text-xs text-muted"> · front and back</span>}{d.description && <span className="block text-xs whitespace-pre-line text-muted">{d.description}</span>}</span></li>
        ))}</ul></div>
      {!!v.eligibility?.length && <div><p className="mb-2 text-lg font-bold">Who can apply</p><ul className="space-y-1 text-sm">{v.eligibility.map((x) => <li key={x} className="flex items-start gap-2"><Check className="mt-0.5 size-4 text-emerald-600" />{x}</li>)}</ul></div>}
      {!!v.notes?.length && <div><p className="mb-2 text-lg font-bold">Important info</p><ul className="list-disc space-y-1 pl-5 text-sm">{v.notes.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      {v.rejectionPolicy && <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><b>Rejection and refunds:</b> {v.rejectionPolicy}</div>}
      {!!v.faqs?.length && <div><p className="mb-2 text-lg font-bold">Questions</p>{v.faqs.map((f) => <details key={f.question} className="border-b border-line py-2 text-sm"><summary className="cursor-pointer font-semibold">{f.question}</summary><p className="mt-1 text-muted">{f.answer}</p></details>)}</div>}
    </div>
  )
}

/** Booking: adults, children, express. */
export function VisaPicker({ v, value, onChange, currency }: { v: VisaView; value: VisaPick; onChange: (p: VisaPick) => void; currency: string }) {
  const Row = ({ k, label, price }: { k: 'adults' | 'children'; label: string; price?: number | null }) => (
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="text-sm"><b>{label}</b>{price != null && <span className="block text-xs text-muted">{money(price, currency)}</span>}</span>
      <span className="flex items-center gap-2">
        <button type="button" className="rounded-full border border-line p-1 disabled:opacity-30" disabled={value[k] <= (k === 'adults' ? 0 : 0)} onClick={() => onChange({ ...value, [k]: Math.max(0, value[k] - 1) })} aria-label={`Fewer ${label}`}><Minus className="size-4" /></button>
        <b className="w-5 text-center tabular-nums">{value[k]}</b>
        <button type="button" className="rounded-full border border-line p-1" onClick={() => onChange({ ...value, [k]: Math.min(30, value[k] + 1) })} aria-label={`More ${label}`}><Plus className="size-4" /></button>
      </span>
    </div>
  )
  return (
    <div className="space-y-2">
      <p className="label">Applicants</p>
      <div className="divide-y divide-line rounded-xl border border-line"><Row k="adults" label="Adults (12+)" price={v.prices.adult} /><Row k="children" label="Children" price={v.prices.child} /></div>
      {v.express && (
        <div className="grid grid-cols-2 gap-2">{([false, true] as const).map((x) => (
          <button key={String(x)} type="button" onClick={() => onChange({ ...value, express: x })} className={cx('rounded-xl border p-3 text-left text-sm', value.express === x ? 'border-brand bg-brand-light' : 'border-line')}>
            <b>{x ? 'Express' : 'Standard'}</b><span className="block text-xs text-muted">{x ? `${v.expressDays} working day(s), +${money(v.prices.expressExtra, currency)} each` : `${v.processingDays} working days`}</span></button>
        ))}</div>
      )}
    </div>
  )
}

// ---------------- Tracker ----------------
/** Two independent tracks: the agency's own work, and the official embassy status (never mixed). */
function Tracks({ a }: { a: VisaApp }) {
  const si = STAGES.indexOf(a.stage)
  const refused = a.official === 'Refused', cancelled = a.official === 'Cancelled'
  const oi = a.official === 'Not submitted' ? 0 : a.official === 'Submitted' ? 1 : a.official === 'Processing' || a.official === 'Additional information requested' ? 2 : 3
  const row = (title: string, icon: React.ReactNode, steps: string[], idx: number, last: { label: string; tone: 'ok' | 'bad' | 'warn' } | null, hint: string) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="flex w-36 shrink-0 items-center gap-1.5 text-[11px] font-bold tracking-wide text-muted uppercase" title={hint}>{icon}{title}</span>
      <ol className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1">
        {steps.map((st, k) => {
          const done = k < idx || (k === idx && k === steps.length - 1 && last?.tone !== 'bad' && last?.tone !== 'warn')
          const cur = k === idx
          const label = cur && last ? last.label : st
          const bad = cur && last?.tone === 'bad', warn = cur && last?.tone === 'warn'
          return (
            <li key={st} className="flex shrink-0 items-center gap-1">
              {bad ? <XCircle className="size-4 text-red-600" /> : warn ? <AlertTriangle className="size-4 text-amber-600" /> : done ? <CheckCircle2 className="size-4 text-emerald-600" /> : cur ? <CircleDot className="size-4 text-brand" /> : <Circle className="size-4 text-gray-300" />}
              <span className={cx('text-[11px] whitespace-nowrap', cur ? 'font-bold' : 'font-semibold', bad ? 'text-red-700' : warn ? 'text-amber-800' : cur ? 'text-brand' : done ? 'text-ink' : 'text-muted')}>{label}</span>
              {k < steps.length - 1 && <span className={cx('mx-1 h-0.5 w-4', k < idx ? 'bg-emerald-500' : 'bg-gray-200')} />}
            </li>
          )
        })}
      </ol>
    </div>
  )
  return (
    <div className="space-y-1.5 rounded-lg border border-line bg-paper/60 p-2.5">
      {row('Agency work', <Users className="size-3.5" />, STAGES.map((x) => STAGE_LABEL[x]), si, null, "The supplier's own work on the file")}
      {row('Official status', <Landmark className="size-3.5" />, OFFICIAL_STEPS, oi,
        refused ? { label: 'Refused', tone: 'bad' } : cancelled ? { label: 'Cancelled', tone: 'bad' } : a.official === 'Approved' ? { label: 'Approved', tone: 'ok' } : a.official === 'Additional information requested' ? { label: 'More information requested', tone: 'warn' } : null,
        'What the embassy / immigration portal says, recorded by the supplier')}
      <p className="text-[10px] text-muted">The official status is recorded by the supplier from the embassy / visa portal. The agency work is the supplier's own progress and is never an official update.</p>
    </div>
  )
}

/** Who viewed, downloaded, uploaded, reviewed or changed what (loaded when opened). */
function Activity({ appId }: { appId: number }) {
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['visa-activity', appId], queryFn: () => api.get<{ action: string; title: string; by: string; role: string; at: string; ip?: string | null }[]>(`/visa/applications/${appId}/activity`), enabled: open })
  return (
    <details className="text-xs" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="flex cursor-pointer items-center gap-1 font-semibold text-muted"><History className="size-3.5" /> Document activity (every view, download and change)</summary>
      {!q.data ? <p className="mt-2 text-muted">{q.isLoading ? 'Loading…' : ''}</p> : !q.data.length ? <p className="mt-2 text-muted">Nothing yet.</p> : (
        <div className="mt-2 max-h-60 overflow-y-auto rounded border border-line">
          <table className="w-full text-left">
            <tbody className="divide-y divide-line">
              {q.data.map((x, k) => (
                <tr key={k}><td className="px-2 py-1 whitespace-nowrap text-muted">{date(x.at, true)}</td><td className="px-2 py-1 font-semibold whitespace-nowrap">{x.action}</td>
                  <td className="px-2 py-1">{x.title}</td><td className="px-2 py-1 whitespace-nowrap">{x.by}{x.ip ? <span className="text-muted"> · {x.ip}</span> : null}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}

/** Passport details for the checks: typed, or taken from the scanner after a person confirmed them. */
function PassportForm({ a, onChange, scanned }: { a: VisaApp; onChange: () => void; scanned?: OcrResult | null }) {
  const p = a.passport ?? {}
  const [f, setF] = useState({ name: p.name ?? '', number: p.number ?? '', expiry: p.expiry?.slice(0, 10) ?? '', nationality: p.nationality ?? '' })
  const save = useMutation({ mutationFn: (body: object) => api.post(`/visa/applications/${a.id}/passport`, body), onSuccess: onChange })
  const fromScan = scanned ? { name: scanned.fullName ?? [scanned.givenNames, scanned.surname].filter(Boolean).join(' '), number: scanned.documentNumber ?? '', expiry: scanned.expiryDate?.slice(0, 10) ?? '', nationality: scanned.nationality ?? '' } : null
  return (
    <details className="text-sm" open={!!scanned}>
      <summary className="cursor-pointer text-xs font-semibold text-brand">Passport details {p.number ? `· ${p.number}${p.expiry ? `, expires ${date(p.expiry)}` : ''}` : '(for the checks)'}</summary>
      {fromScan && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-sky-50 p-2 text-xs">
          <span>From the scan: <b>{fromScan.name}</b> · {fromScan.number} · expires {fromScan.expiry || '?'}. Check them against the passport first.</span>
          <Button size="sm" variant="outline" loading={save.isPending} onClick={() => { setF(fromScan); save.mutate({ ...fromScan, expiry: fromScan.expiry || null, fromScan: true }) }}>Use these details</Button>
        </div>
      )}
      <form className="mt-2 grid gap-2 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...f, expiry: f.expiry || null, fromScan: false }) }}>
        <input className="input py-1.5 sm:col-span-2" placeholder="Name as on the passport" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className="input py-1.5" placeholder="Passport no." value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} />
        <input className="input py-1.5" type="date" title="Expiry date" aria-label="Passport expiry date" value={f.expiry} onChange={(e) => setF({ ...f, expiry: e.target.value })} />
        <Button type="submit" size="sm" variant="outline" loading={save.isPending}>Save</Button>
      </form>
      <ErrorNote error={save.error} />
    </details>
  )
}

function AppCard({ a, t, onChange }: { a: VisaApp; t: VisaTrackerData; onChange: () => void }) {
  const [otherName, setOtherName] = useState('')
  const visaMb = useUploadMb('visa')
  const [scanned, setScanned] = useState<{ r: OcrResult; file: File } | null>(null)
  const [portalRef, setPortalRef] = useState(a.portalRef ?? '')
  const portal = useMutation({ mutationFn: () => api.post(`/visa/applications/${a.id}/portal-ref`, { portalRef }), onSuccess: onChange })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [next, setNext] = useState<VisaStatus | ''>('')
  const [f, setF] = useState({ note: '', expectedBy: a.expectedBy?.slice(0, 10) ?? '', visaNumber: '', courierRef: '', rejectionReason: '', infoDueAt: '' })
  const [nextStage, setNextStage] = useState<VisaStage | ''>('')
  const [stageNote, setStageNote] = useState('')
  const stage = useMutation({ mutationFn: () => api.post(`/visa/applications/${a.id}/stage`, { stage: nextStage, note: stageNote || null }), onSuccess: () => { setNextStage(''); setStageNote(''); onChange() } })
  const closed = ['Approved', 'Rejected', 'Delivered', 'Cancelled'].includes(a.status)
  const upload = async (file: File, path: string, extra?: Record<string, string>, key = 'file') => {
    setBusy(key); setErr(null)
    try { const fd = new FormData(); fd.append('file', file); Object.entries(extra ?? {}).forEach(([k, v]) => fd.append(k, v)); await api.post(path, fd); onChange() } catch (e) { setErr(e) } finally { setBusy(null) }
  }
  const review = useMutation({ mutationFn: ({ id, accept, note }: { id: number; accept: boolean; note?: string }) => api.post(`/visa/documents/${id}/review`, { accept, note: note ?? null }), onSuccess: onChange })
  const status = useMutation({
    mutationFn: () => api.post(`/visa/applications/${a.id}/status`, { status: next, note: f.note || null, expectedBy: f.expectedBy || null, visaNumber: f.visaNumber || null, courierRef: f.courierRef || null, rejectionReason: f.rejectionReason || null, infoDueAt: next === 'InfoRequested' ? f.infoDueAt || null : null }),
    onSuccess: () => { setNext(''); setF({ ...f, note: '' }); onChange() },
  })
  const pending = t.bookingStatus === 'Pending'
  const nextOptions: VisaStatus[] = a.status === 'Approved' ? ['Delivered'] : closed ? [] : (pending ? ['DocumentsReceived'] : ['DocumentsReceived', 'Submitted', 'InProcess', 'InfoRequested', 'Approved', 'Rejected', 'Cancelled']).filter((s) => s !== a.status) as VisaStatus[]
  const decided = ['Approved', 'Rejected', 'Delivered'].includes(a.status)
  const stageOptions: VisaStage[] = (pending ? ['Verification'] : decided ? ['Collection', 'Completed'] : ['Documents', 'Verification', 'Preparation', 'QualityCheck', 'ReadyToSubmit']).filter((x) => x !== a.stage) as VisaStage[]
  const warnings = (a.checks ?? []).filter((c) => c.level === 'warning')
  return (
    <div className={cx('space-y-3 rounded-xl border p-4', a.delayed ? 'border-red-300 bg-red-50/40' : 'border-line bg-white')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">{a.travellerName}</p>
        <span className="flex items-center gap-2">{a.delayed && <Badge tone="red"><AlertTriangle className="size-3" /> Delayed</Badge>}<Badge tone={VISA_TONE[a.status]}>{VISA_LABEL[a.status]}</Badge></span>
      </div>
      <Tracks a={a} />
      {a.status === 'InfoRequested' && a.infoRequest && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" /> Additional information required{a.infoDueAt ? ` · reply by ${date(a.infoDueAt)}` : ''}</p>
          <p className="mt-0.5">{a.infoRequest}</p>
          {!t.canProcess && <p className="mt-1 text-xs">Upload it under "Other documents" below or answer in the visa chat. The supplier is alerted.</p>}
        </div>
      )}
      {!!a.checks?.length && (
        <div className={cx('rounded-lg border p-2.5 text-xs', warnings.length ? 'border-amber-300 bg-amber-50/70' : 'border-line bg-white')}>
          <p className="mb-1 font-semibold text-ink">Checks <span className="font-normal text-muted">· suggestions for a person to confirm, never a decision</span></p>
          <ul className="space-y-0.5">{a.checks.map((c, k) => <li key={k} className="flex items-start gap-1.5">{c.level === 'warning' ? <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" /> : <Info className="mt-0.5 size-3.5 shrink-0 text-sky-600" />}<span>{c.text}</span></li>)}</ul>
        </div>
      )}
      {(t.canUpload || t.canProcess) && !closed && (
        <div className="space-y-2">
          <ScanButton context="visa" applicationId={a.id} label="Scan passport to check" onResult={(r: OcrResult, file: File) => setScanned({ r, file })} />
          {scanned && <OcrResultCard r={scanned.r} useLabel={t.checklist.some((d) => d.name === 'Passport' && d.frontBack) ? 'Save this image as Passport (front)' : 'Save this image as the passport'}
            onUse={t.checklist.some((d) => d.name === 'Passport') ? () => { void upload(scanned.file, `/visa/applications/${a.id}/documents`, { docName: 'Passport', ...(t.checklist.find((d) => d.name === 'Passport')?.frontBack ? { part: 'Front' } : {}) }, 'Passport|Front'); setScanned(null) } : undefined} />}
          {scanned && scanned.r.fullName && scanned.r.fullName.toLowerCase().replace(/\s+/g, ' ') !== a.travellerName.toLowerCase().replace(/\s+/g, ' ') && <p className="text-xs font-semibold text-amber-800">The name on the passport ({scanned.r.fullName}) differs from the booking ({a.travellerName}).</p>}
        </div>
      )}
      {(t.canUpload || t.canProcess) && !closed && <PassportForm key={`${a.passport?.number}|${a.passport?.expiry}`} a={a} onChange={onChange} scanned={scanned?.r} />}
      <p className="flex flex-wrap gap-x-4 text-xs text-muted">
        {a.expectedBy && <span>Expected by <b className={a.delayed ? 'text-red-700' : 'text-ink'}>{date(a.expectedBy)}</b></span>}
        {a.portalRef && <span>Embassy / portal no. <b className="text-ink">{a.portalRef}</b></span>}
        {a.visaNumber && <span>Visa no. <b className="text-ink">{a.visaNumber}</b></span>}
        {a.courierRef && <span>Courier <b className="text-ink">{a.courierRef}</b></span>}
        {a.rejectionReason && <span className="text-red-700">Reason: {a.rejectionReason}</span>}
      </p>
      {a.hasVisaFile && <span className="flex flex-wrap gap-2"><Button size="sm" variant="success" onClick={() => void openPrivate(`/visa/applications/${a.id}/visa-file`)}><Plane className="size-4" /> View the visa</Button>
        <Button size="sm" variant="outline" onClick={() => void openPrivate(`/visa/applications/${a.id}/visa-file`, true)}><Download className="size-4" /> Download</Button></span>}

      <div>
        <p className="label">Documents{a.missingDocs.length > 0 ? <span className="ml-2 font-normal text-amber-800 normal-case">Missing: {a.missingDocs.join(', ')}</span> : a.documents.length > 0 && <span className="ml-2 font-normal text-emerald-700 normal-case">All required documents uploaded</span>}</p>
        <div className="divide-y divide-line rounded-lg border border-line">
          {t.checklist.filter((d) => d.perTraveller || a.travellerIndex === 0).map((d) => (
            <div key={d.name} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{d.name}{d.mandatory ? '' : <span className="font-normal text-muted"> (optional)</span>}{!d.perTraveller && <span className="font-normal text-muted"> · one per booking</span>}</p>
                {d.description && <p className="line-clamp-2 text-xs whitespace-pre-line text-muted">{d.description}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {(d.frontBack ? ['Front', 'Back'] : [null]).map((part) => (
                  <Slot key={part ?? 'one'} label={part} docs={a.documents.filter((x) => x.docName === d.name && (part == null || x.part === part))}
                    canUpload={(t.canUpload || t.canProcess) && !closed} canReview={t.canProcess && !closed} busy={busy === `${d.name}|${part}`}
                    onUpload={(file) => void upload(file, `/visa/applications/${a.id}/documents`, { docName: d.name, ...(part ? { part } : {}) }, `${d.name}|${part}`)}
                    onReview={(id, accept, note) => review.mutate({ id, accept, note })} />
                ))}
              </div>
            </div>
          ))}
          <div className="px-3 py-2">
            <p className="text-sm font-semibold">Other documents <span className="font-normal text-muted">(anything else the supplier or embassy asks for)</span></p>
            <div className="mt-1 flex flex-wrap gap-2">
              {a.documents.filter((x) => x.docName === 'Other').map((x) => <Slot key={x.id} label={x.part} docs={[x]} canUpload={false} canReview={t.canProcess && !closed} busy={false} onUpload={() => {}} onReview={(id, accept, note) => review.mutate({ id, accept, note })} />)}
            </div>
            {(t.canUpload || t.canProcess) && !closed && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input className="input w-56 py-1.5 text-sm" placeholder="Document name, e.g. Bank statement" value={otherName} onChange={(e) => setOtherName(e.target.value)} />
                <label className={cx('inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold', otherName.trim() ? 'cursor-pointer text-brand' : 'cursor-not-allowed text-muted opacity-60')}><Upload className="size-4" />{busy === 'other' ? 'Uploading…' : 'Upload'}
                  <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" disabled={!otherName.trim()} onChange={(e) => { const x = e.target.files?.[0]; if (x) void upload(x, `/visa/applications/${a.id}/documents`, { docName: 'Other', part: otherName.trim() }, 'other').then(() => setOtherName('')); e.target.value = '' }} /></label>
              </div>
            )}
          </div>
        </div>
        <p className="mt-1 text-xs text-muted">PDF, JPG or PNG up to {visaMb} MB. Stored privately: only the agencies on this booking and MP4 can open them, and every view and download is recorded.</p>
      </div>

      {t.canProcess && !['Rejected', 'Delivered', 'Cancelled'].includes(a.status) && (
        <form className="flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); portal.mutate() }}>
          <input className="input w-60 py-1.5" placeholder="Embassy / visa portal application no." value={portalRef} onChange={(e) => setPortalRef(e.target.value)} />
          <Button type="submit" size="sm" variant="outline" loading={portal.isPending} disabled={portalRef === (a.portalRef ?? '')}>Save portal no.</Button>
          <span className="text-xs text-muted">From the government / embassy portal where you applied.</span>
        </form>
      )}
      {t.canProcess && stageOptions.length > 0 && (
        <div className="space-y-2 rounded-lg border border-line p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><Users className="size-4" /> Agency work <span className="font-normal text-muted">· your own progress (not an official update)</span></p>
          <div className="flex flex-wrap items-center gap-2">
            <select className="input w-56" value={nextStage} onChange={(e) => setNextStage(e.target.value as VisaStage)} aria-label="Agency step"><option value="">Choose a step</option>{stageOptions.map((x) => <option key={x} value={x}>{STAGE_LABEL[x]}</option>)}</select>
            <input className="input w-64" placeholder="Note (optional)" value={stageNote} onChange={(e) => setStageNote(e.target.value)} />
            <Button size="sm" variant="outline" disabled={!nextStage} loading={stage.isPending} onClick={() => stage.mutate()}>Save step</Button>
          </div>
          <ErrorNote error={stage.error} />
        </div>
      )}
      {t.canProcess && nextOptions.length > 0 && (
        <div className="space-y-2 rounded-lg bg-paper p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><Landmark className="size-4" /> Official status <span className="font-normal text-muted">· only what the embassy / visa portal says</span></p>
          <div className="grid gap-2 sm:grid-cols-3">
            <select className="input" value={next} onChange={(e) => setNext(e.target.value as VisaStatus)} aria-label="Next status"><option value="">Choose</option>{nextOptions.map((s) => <option key={s} value={s}>{VISA_LABEL[s]}</option>)}</select>
            <input className="input" type="date" value={f.expectedBy} onChange={(e) => setF({ ...f, expectedBy: e.target.value })} aria-label="Expected by" title="Expected by" />
            <input className="input" placeholder={next === 'InfoRequested' ? 'What is needed? (required)' : 'Note for the buyer (optional)'} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            {next === 'InfoRequested' && <label className="flex items-center gap-2 text-xs text-muted">Reply by<input className="input" type="date" value={f.infoDueAt} onChange={(e) => setF({ ...f, infoDueAt: e.target.value })} aria-label="Reply by" /></label>}
            {(next === 'Approved' || next === 'Delivered') && <input className="input" placeholder="Visa number" value={f.visaNumber} onChange={(e) => setF({ ...f, visaNumber: e.target.value })} />}
            {next === 'Delivered' && !t.eVisa && <input className="input" placeholder="Courier and tracking no." value={f.courierRef} onChange={(e) => setF({ ...f, courierRef: e.target.value })} />}
            {next === 'Rejected' && <input className="input sm:col-span-2" placeholder="Embassy's reason" value={f.rejectionReason} onChange={(e) => setF({ ...f, rejectionReason: e.target.value })} />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!next} loading={status.isPending} onClick={() => status.mutate()}>Save</Button>
            {(a.status === 'Approved' || a.status === 'Delivered') && (
              <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-brand"><BadgeCheck className="size-4" />{a.hasVisaFile ? 'Replace the visa file' : 'Attach the e-visa'}
                <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; if (x) void upload(x, `/visa/applications/${a.id}/visa-file`); e.target.value = '' }} /></label>
            )}
          </div>
        </div>
      )}
      <ErrorNote error={err ?? review.error ?? status.error} />
      <details className="text-xs"><summary className="cursor-pointer font-semibold text-muted">Timeline ({a.timeline.length})</summary>
        <ol className="mt-2 space-y-1 border-l-2 border-line pl-3">{a.timeline.map((e, k) => <li key={k}>{e.stage ? <><span className="text-muted">Agency:</span> <b>{STAGE_LABEL[e.stage]}</b></> : <><span className="text-muted">Official:</span> <b>{VISA_LABEL[e.status]}</b></>} · {date(e.at, true)} · {e.by}{e.note ? ` · ${e.note}` : ''}</li>)}</ol>
      </details>
      <Activity appId={a.id} />
    </div>
  )
}

/** One upload slot (a document, or one side of it): the latest file with its review, or an upload button. */
function Slot({ label, docs, canUpload, canReview, busy, onUpload, onReview }: {
  label?: string | null; docs: VisaDocDto[]; canUpload: boolean; canReview: boolean; busy: boolean; onUpload: (f: File) => void; onReview: (id: number, accept: boolean, note?: string) => void
}) {
  const d = docs[docs.length - 1]
  const tone = !d ? 'border-dashed border-line' : d.status === 'Accepted' ? 'border-emerald-300 bg-emerald-50/60' : d.status === 'Rejected' ? 'border-red-300 bg-red-50/60' : 'border-sky-200 bg-sky-50/60'
  return (
    <div className={cx('w-44 rounded-lg border p-2 text-xs', tone)}>
      {label && <p className="font-semibold">{label}</p>}
      {d ? (
        <>
          <button type="button" className="flex max-w-full items-center gap-1 font-semibold text-brand underline" onClick={() => void openPrivate(`/visa/documents/${d.id}/file`)} title={d.fileName}>
            {d.status === 'Accepted' ? <FileCheck2 className="size-3.5 shrink-0 text-emerald-600" /> : d.status === 'Rejected' ? <FileX2 className="size-3.5 shrink-0 text-red-600" /> : <FileText className="size-3.5 shrink-0" />}<span className="truncate">{d.fileName}</span></button>
          <button type="button" className="inline-flex items-center gap-0.5 text-[11px] text-muted hover:text-brand" onClick={() => void openPrivate(`/visa/documents/${d.id}/file`, true)}><Download className="size-3" /> Download</button>
          <p className="text-muted">{d.status === 'Uploaded' ? 'Waiting for review' : d.status}{d.note ? `: ${d.note}` : ''}</p>
          {canReview && d.status === 'Uploaded' && (
            <span className="mt-1 flex gap-1">
              <button type="button" className="rounded bg-emerald-600 px-2 py-0.5 font-semibold text-white" onClick={() => onReview(d.id, true)}>Accept</button>
              <button type="button" className="rounded border border-line bg-white px-2 py-0.5 font-semibold" onClick={async () => { const note = await promptBox('What is wrong with this document?'); if (note) onReview(d.id, false, note) }}>Reject</button>
            </span>
          )}
        </>
      ) : <p className="text-muted">Not uploaded</p>}
      {canUpload && (!d || d.status === 'Rejected') && (
        <label className="mt-1 inline-flex cursor-pointer items-center gap-1 font-semibold text-brand"><Upload className="size-3.5" />{busy ? 'Uploading…' : d ? 'Upload again' : 'Upload'}
          <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; if (x) onUpload(x); e.target.value = '' }} /></label>
      )}
    </div>
  )
}

/** The visa tracker of a booking: one card per applicant. */
export function VisaTracker({ bookingId }: { bookingId: number }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['visa', bookingId], queryFn: () => api.get<VisaTrackerData>(`/bookings/${bookingId}/visa`), refetchInterval: 60_000 })
  if (q.isLoading) return <p className="text-sm text-muted">Loading the visa tracker…</p>
  if (!q.data) return <ErrorNote error={q.error} />
  const t = q.data
  const refresh = () => { void q.refetch(); void qc.invalidateQueries({ queryKey: ['visa-desk'] }) }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="label mb-0">Visa application · {t.country} {t.visaType}{t.express ? ' · Express' : ''}</h4>
        <span className="text-xs text-muted">{t.overall} · {t.canProcess ? 'You process this visa' : 'Upload the documents; the supplier updates the status'}</span>
      </div>
      {(t.supplier || t.requestedBy) && (
        <p className="flex flex-wrap gap-x-4 text-sm">
          {t.supplier && <span><span className="text-muted">Supplier (received the request):</span> <b>{t.supplier}</b></span>}
          {t.requestedBy && <span><span className="text-muted">Requested by:</span> <b>{t.requestedBy}</b></span>}
          <span className="text-muted">Booking {t.reference}</span>
        </p>
      )}
      {t.bookingStatus === 'Pending' && <AcceptRequest t={t} onChange={refresh} />}
      {!t.applications.length ? <p className="text-sm text-muted">The booking is closed.</p> : t.applications.map((a) => <AppCard key={a.id} a={a} t={t} onChange={refresh} />)}
      <div>
        <h4 className="label">Visa chat <span className="font-normal normal-case text-muted">· buyer agency and supplier · status changes appear here</span></h4>
        <ChatPanel kind="Visa" id={t.bookingId} height="h-64" quick={t.canProcess ? undefined : ['Visa status?', 'Missing documents?', 'Expected date?', 'Refund if rejected?']}
          empty={t.canProcess ? 'Questions from the buyer appear here. Status changes are posted automatically.' : 'Ask anything about this visa. The visa assistant answers status and document questions at once; the supplier answers the rest.'} />
      </div>
    </div>
  )
}

/** A new visa request: the supplier accepts (confirms the booking) right here, then processes it; the buyer sees it's waiting. */
function AcceptRequest({ t, onChange }: { t: VisaTrackerData; onChange: () => void }) {
  const qc = useQueryClient()
  const [ref, setRef] = useState('')
  const accept = useMutation({
    mutationFn: () => api.post(`/bookings/${t.bookingId}/confirm`, { note: 'Visa request accepted. Processing has started.', supplierReference: ref || null, ticketDetails: null, attachmentUrl: null }),
    onSuccess: () => { onChange(); void qc.invalidateQueries({ queryKey: ['bookings'] }) },
  })
  if (!t.canProcess)
    return <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><b>Waiting for the supplier to accept this visa request.</b> You can upload the documents now; you'll get an alert when it's accepted and at every step.</div>
  return (
    <div className="space-y-2 rounded-lg border border-brand/30 bg-brand-light p-3">
      <p className="text-sm font-semibold text-brand">New visa request: accept it to start processing</p>
      <p className="text-xs text-muted">Accepting confirms the booking for the buyer. Then update each traveller's status (documents received, submitted, approved…); the buyer is alerted at every step.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-56 py-1.5" placeholder="Your reference (optional)" value={ref} onChange={(e) => setRef(e.target.value)} />
        <Button size="sm" loading={accept.isPending} onClick={() => accept.mutate()}>Accept &amp; confirm</Button>
        <span className="text-xs text-muted">To decline, open it under Sales.</span>
      </div>
      <ErrorNote error={accept.error} />
    </div>
  )
}
