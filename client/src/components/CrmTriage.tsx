// CRM email sorting (owner, 28 Nov 2026: "CRM mail read need to give priority high critical, enquiry booking cancel reschedule need to separate ...
// client escalation"): priority badge (Critical / High / Normal / Low), type chip (Enquiry, Booking, Cancellation, Reschedule, Escalation, Payment,
// Documents), the client's mood, and the bar on a lead to see why and correct it by hand (optionally remembered for that sender).
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertOctagon, CalendarClock, CreditCard, FileText, Frown, HelpCircle, Smile, ShoppingBag, Siren, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import { cx } from './ui'

export const INTENTS = ['Enquiry', 'Booking', 'Cancellation', 'Reschedule', 'Escalation', 'Payment', 'Documents'] as const
export type Intent = (typeof INTENTS)[number]
export const INTENT_LABEL: Record<Intent, string> = { Enquiry: 'Enquiry', Booking: 'Booking', Cancellation: 'Cancellation', Reschedule: 'Reschedule', Escalation: 'Escalation', Payment: 'Payment', Documents: 'Documents & visa' }
const INTENT_ICON: Record<Intent, typeof HelpCircle> = { Enquiry: HelpCircle, Booking: ShoppingBag, Cancellation: XCircle, Reschedule: CalendarClock, Escalation: Siren, Payment: CreditCard, Documents: FileText }
const INTENT_TONE: Record<Intent, string> = {
  Enquiry: 'bg-sky-50 text-sky-800 ring-sky-200', Booking: 'bg-emerald-50 text-emerald-800 ring-emerald-200', Cancellation: 'bg-rose-50 text-rose-800 ring-rose-200',
  Reschedule: 'bg-amber-50 text-amber-800 ring-amber-200', Escalation: 'bg-red-100 text-red-800 ring-red-300', Payment: 'bg-violet-50 text-violet-800 ring-violet-200', Documents: 'bg-slate-100 text-slate-700 ring-slate-200',
}
export const PRIORITY_NAME: Record<number, string> = { 4: 'Critical', 3: 'High', 2: 'Normal', 1: 'Low' }

/** Critical / High as a coloured badge; Normal / Low only when asked (full). */
export function PriorityBadge({ p, full, small }: { p?: number | null; full?: boolean; small?: boolean }) {
  const v = p ?? 2
  if (v < 3 && !full) return null
  return (
    <span data-priority={v} className={cx('inline-flex items-center gap-1 rounded-full font-bold ring-1', small ? 'px-1.5 text-[10px]' : 'px-2 py-0.5 text-xs',
      v >= 4 ? 'bg-red-600 text-white ring-red-700' : v === 3 ? 'bg-amber-100 text-amber-900 ring-amber-300' : v === 1 ? 'bg-paper text-muted ring-line' : 'bg-white text-ink/70 ring-line')}>
      {v >= 4 && <AlertOctagon className={small ? 'size-3' : 'size-3.5'} />}{PRIORITY_NAME[v] ?? 'Normal'}
    </span>
  )
}

export function IntentChip({ intent, small }: { intent?: string | null; small?: boolean }) {
  if (!intent || !(INTENTS as readonly string[]).includes(intent)) return null
  const k = intent as Intent; const I = INTENT_ICON[k]
  return <span data-intent={k} className={cx('inline-flex items-center gap-1 rounded-full font-semibold ring-1', small ? 'px-1.5 text-[10px]' : 'px-2 py-0.5 text-xs', INTENT_TONE[k])}><I className={small ? 'size-3' : 'size-3.5'} />{INTENT_LABEL[k]}</span>
}

export function MoodIcon({ mood }: { mood?: string | null }) {
  if (mood === 'upset') return <span title="The client sounds upset" aria-label="Upset" data-mood="upset" className="text-red-600"><Frown className="size-4" /></span>
  if (mood === 'happy') return <span title="The client sounds happy" aria-label="Happy" data-mood="happy" className="text-emerald-600"><Smile className="size-4" /></span>
  return null
}

interface TriageLead { id: number; priority: number; intent?: string | null; mood?: string | null; triageReason?: string | null; relatedBookingId?: number | null; contactEmail?: string | null }

/** On a lead: priority, type, mood, why; "Change" to correct it (and remember the priority for this sender). */
export function TriageBar({ lead, onSaved }: { lead: TriageLead; onSaved?: () => void }) {
  const qc = useQueryClient()
  const [edit, setEdit] = useState(false)
  const [intent, setIntent] = useState(lead.intent ?? 'Enquiry')
  const [prio, setPrio] = useState(lead.priority)
  const [remember, setRemember] = useState(false)
  const save = useMutation({
    mutationFn: () => api.post(`/crm/leads/${lead.id}/triage`, { intent, priority: prio, remember }),
    onSuccess: () => { setEdit(false); void qc.invalidateQueries({ queryKey: ['crm'] }); onSaved?.() },
  })
  if (!lead.intent && lead.priority < 3 && !edit) return (
    <button type="button" className="text-xs font-semibold text-brand underline" onClick={() => setEdit(true)} data-triage-edit>Set type / priority</button>
  )
  return (
    <div className={cx('rounded-xl border px-3 py-2 text-sm', lead.priority >= 4 ? 'border-red-300 bg-red-50' : lead.priority === 3 ? 'border-amber-300 bg-amber-50' : 'border-line bg-paper/60')} data-triage-bar>
      {!edit ? (
        <div className="flex flex-wrap items-center gap-2">
          <PriorityBadge p={lead.priority} full /><IntentChip intent={lead.intent} /><MoodIcon mood={lead.mood} />
          {lead.triageReason && <span className="min-w-0 flex-1 text-xs text-ink/70" data-triage-reason>{lead.triageReason.replace(/^[^:]*:\s*/, '')}</span>}
          {lead.relatedBookingId && <Link to={`/app/sales?booking=${lead.relatedBookingId}`} className="text-xs font-semibold text-brand underline" data-related-booking>Open the booking (cancel / change)</Link>}
          <button type="button" className="ml-auto text-xs font-semibold text-brand underline" onClick={() => setEdit(true)} data-triage-edit>Change</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2" data-triage-form>
          <select className="input w-auto py-1 text-sm" value={intent} onChange={(e) => setIntent(e.target.value)} aria-label="Type">{INTENTS.map((x) => <option key={x} value={x}>{INTENT_LABEL[x]}</option>)}</select>
          <select className="input w-auto py-1 text-sm" value={prio} onChange={(e) => setPrio(Number(e.target.value))} aria-label="Priority">{[4, 3, 2, 1].map((x) => <option key={x} value={x}>{PRIORITY_NAME[x]}</option>)}</select>
          {lead.contactEmail && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} data-triage-remember /> Always at least this priority for {lead.contactEmail}</label>}
          <span className="ml-auto flex gap-2">
            <button type="button" className="text-xs text-muted underline" onClick={() => setEdit(false)}>Cancel</button>
            <button type="button" className="rounded-lg bg-brand px-3 py-1 text-xs font-semibold text-on-brand" disabled={save.isPending} onClick={() => save.mutate()} data-triage-save>Save</button>
          </span>
        </div>
      )}
    </div>
  )
}
