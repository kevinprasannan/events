import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FileText, IdCard, Trash2, Upload } from 'lucide-react'
import { api, getToken } from '../lib/api'
import { date } from '../lib/format'
import { ErrorNote, cx } from './ui'
import { toastError } from './Dialogs'

// ---------------- Types (match Infrastructure/TravellerDocs.cs and DocRules.cs) ----------------
/** Passport / PanCard / Other (older rows) plus the ID types by market (26 Nov 2026). */
export type TDocType = 'Passport' | 'Aadhaar' | 'PanCard' | 'DrivingLicence' | 'VoterId' | 'EmiratesId' | 'NationalId' | 'Other'
export interface DocIdType { code: TDocType; label: string; back: boolean; backRequired: boolean; note?: string | null }
/** What the booking asks for (server: DocRules.For). need: none / anyId / passport; mode: required (before booking) / optional / later (due daysBefore days before travel). */
export interface DocRule { need: 'none' | 'anyId' | 'passport'; mode: 'required' | 'optional' | 'later'; daysBefore: number; required: boolean; international: boolean; source: 'default' | 'seller' | 'visa'; reason: string; types: DocIdType[]; defaultNeed: string; defaultMode: string }
interface TDoc { id: number; travellerIndex: number; docType: TDocType; part?: string | null; fileName: string; uploadedBy: string; uploadedAt: string; mine: boolean }
interface TDocs { bookingId: number; travellers: { index: number; name: string; documents: TDoc[]; complete: boolean }[]; canUpload: boolean; rule?: DocRule | null; dueBy?: string | null; missing: number; isSeller: boolean; overdue: boolean }
/** Passport files picked in the booking form before the booking exists (older name, kept). */
export interface PassportFiles { front?: File | null; back?: File | null }
/** An ID picked in the booking form: its type, front / back and (Aadhaar) the masked tick. */
export interface IdFiles { type?: TDocType; front?: File | null; back?: File | null; masked?: boolean }

const LABEL: Record<string, string> = { Passport: 'Passport', Aadhaar: 'Aadhaar (masked)', PanCard: 'PAN card', DrivingLicence: 'Driving licence', VoterId: 'Voter ID', EmiratesId: 'Emirates ID', NationalId: 'National ID' }
/** Fallback list when a booking has no rule (older servers): the old passport + PAN slots. */
const OLD_TYPES: DocIdType[] = [{ code: 'Passport', label: 'Passport', back: true, backRequired: true }, { code: 'PanCard', label: 'PAN card', back: true, backRequired: false }]

async function openPrivate(url: string) {
  const res = await fetch(`/api${url}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
  if (!res.ok) { toastError('Could not open the file.'); return }
  window.open(URL.createObjectURL(await res.blob()), '_blank')
}

export async function uploadTravellerDoc(bookingId: number, travellerIndex: number, docType: TDocType, part: string, file: File, masked = false) {
  const fd = new FormData()
  fd.append('travellerIndex', String(travellerIndex)); fd.append('docType', docType); fd.append('part', part); fd.append('file', file)
  if (masked) fd.append('masked', 'true')
  return api.post(`/bookings/${bookingId}/traveller-docs`, fd)
}

/** Has this traveller's pick everything the rule needs (front, back when both sides are needed, the masked tick for Aadhaar)? */
export function idComplete(rule: DocRule, v?: IdFiles) {
  if (rule.need === 'none') return true
  const t = rule.types.find((x) => x.code === (v?.type ?? rule.types[0]?.code))
  if (!t || !v?.front) return false
  if (t.backRequired && !v.back) return false
  return t.code !== 'Aadhaar' || !!v.masked
}

/** Booking form: passport front and back for one traveller (files are uploaded once the booking is placed). */
export function PassportPicker({ value, onChange, required }: { value?: PassportFiles; onChange: (v: PassportFiles) => void; required?: boolean }) {
  const side = (k: 'front' | 'back', label: string) => (
    <label className={cx('inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold', value?.[k] ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : required ? 'border-amber-300 text-amber-800' : 'border-line text-brand')}>
      <Upload className="size-3.5" />{value?.[k] ? `${label}: ${value[k]!.name.slice(0, 18)}` : `Passport ${label.toLowerCase()}${required ? ' *' : ''}`}
      <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onChange({ ...value, [k]: f }); e.target.value = '' }} />
    </label>
  )
  return <span className="inline-flex flex-wrap gap-2">{side('front', 'Front')}{side('back', 'Back')}</span>
}

/** Booking form: the traveller's ID by the rule: a type drop-down (when there is a choice), front / back pickers, the masked-Aadhaar tick. */
export function IdDocPicker({ rule, value, onChange }: { rule: DocRule; value?: IdFiles; onChange: (v: IdFiles) => void }) {
  if (rule.need === 'none' || rule.types.length === 0) return null
  const type = rule.types.find((x) => x.code === value?.type) ?? rule.types[0]
  const required = rule.required
  const side = (k: 'front' | 'back', label: string, need: boolean) => (
    <label data-doc-side={k} className={cx('inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold', value?.[k] ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : need ? 'border-amber-300 text-amber-800' : 'border-line text-brand')}>
      <Upload className="size-3.5" />{value?.[k] ? `${label}: ${value[k]!.name.slice(0, 18)}` : `${type.code === 'Aadhaar' ? 'Aadhaar' : type.label} ${label.toLowerCase()}${need ? ' *' : ''}`}
      <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onChange({ ...value, type: type.code, [k]: f }); e.target.value = '' }} />
    </label>
  )
  return (
    <span className="inline-flex flex-wrap items-center gap-2" data-id-picker>
      {rule.types.length > 1 && (
        <select className="input w-auto py-1 text-xs" aria-label="ID type" data-id-type value={type.code} onChange={(e) => onChange({ type: e.target.value as TDocType })}>
          {rule.types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
        </select>
      )}
      {side('front', 'Front', required)}
      {type.back && side('back', 'Back', required && type.backRequired)}
      {type.code === 'Aadhaar' && (
        <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-900" title={type.note ?? ''}>
          <input type="checkbox" className="accent-brand" data-aadhaar-masked checked={!!value?.masked} onChange={(e) => onChange({ ...value, type: 'Aadhaar', masked: e.target.checked })} />
          This is a masked Aadhaar (last 4 digits only)
        </label>
      )}
    </span>
  )
}

/** Booking detail: each traveller's documents by the booking's rule (due date for "upload later"), plus other documents. */
export function TravellerDocsBox({ bookingId }: { bookingId: number }) {
  const q = useQuery({ queryKey: ['traveller-docs', bookingId], queryFn: () => api.get<TDocs>(`/bookings/${bookingId}/traveller-docs`) })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [other, setOther] = useState<Record<number, string>>({})
  const [pick, setPick] = useState<Record<number, TDocType>>({})
  const [masked, setMasked] = useState<Record<number, boolean>>({})
  const [open, setOpen] = useState(false)
  const del = useMutation({ mutationFn: (id: number) => api.del(`/traveller-docs/${id}`), onSuccess: () => void q.refetch() })
  if (!q.data) return null
  const t = q.data
  const rule = t.rule
  const none = rule?.need === 'none'
  const hasDocs = t.travellers.some((p) => p.documents.length > 0)
  // No documents asked and none uploaded: a small link only (documents stay possible).
  if (none && !hasDocs && !open) {
    return t.canUpload ? <button type="button" className="text-xs font-semibold text-brand underline" data-docs-add onClick={() => setOpen(true)}>Add a traveller's document</button> : null
  }
  const types: DocIdType[] = rule && rule.types.length ? rule.types : OLD_TYPES
  const up = async (i: number, docType: TDocType, part: string, file: File, isMasked = false) => {
    const key = `${i}|${docType}|${part}`; setBusy(key); setErr(null)
    try { await uploadTravellerDoc(t.bookingId, i, docType, part, file, isMasked); await q.refetch(); if (docType === 'Other') setOther((o) => ({ ...o, [i]: '' })) } catch (e) { setErr(e) } finally { setBusy(null) }
  }
  const Slot = ({ i, docType, part, docs, label }: { i: number; docType: TDocType; part: 'Front' | 'Back'; docs: TDoc[]; label: string }) => {
    const d = docs.filter((x) => x.docType === docType && x.part === part).at(-1)
    const aadhaarBlocked = docType === 'Aadhaar' && !masked[i]
    return (
      <div className={cx('w-40 rounded-lg border p-2 text-xs max-sm:w-[calc(50%-0.25rem)]', d ? 'border-emerald-200 bg-emerald-50/60' : 'border-dashed border-line')}>
        <p className="font-semibold">{label} · {part}</p>
        {d ? <span className="flex items-center justify-between gap-1">
          <button type="button" className="flex min-w-0 items-center gap-1 text-brand underline" onClick={() => void openPrivate(`/traveller-docs/${d.id}/file`)} title={d.fileName}><FileText className="size-3.5 shrink-0" /><span className="truncate">{d.fileName}</span></button>
          {d.mine && <button type="button" className="text-muted hover:text-red-600" onClick={() => del.mutate(d.id)} aria-label="Remove"><Trash2 className="size-3.5" /></button>}
        </span> : <p className="text-muted">Not uploaded</p>}
        {t.canUpload && !d && (
          <label className={cx('mt-1 inline-flex items-center gap-1 font-semibold', aadhaarBlocked ? 'cursor-not-allowed text-muted opacity-60' : 'cursor-pointer text-brand')} title={aadhaarBlocked ? 'Tick "This is a masked Aadhaar" first' : undefined}><Upload className="size-3.5" />{busy === `${i}|${docType}|${part}` ? 'Uploading…' : 'Upload'}
            <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" disabled={aadhaarBlocked} onChange={(e) => { const f = e.target.files?.[0]; if (f) void up(i, docType, part, f, docType === 'Aadhaar' && !!masked[i]); e.target.value = '' }} /></label>
        )}
      </div>
    )
  }
  const due = t.dueBy && t.missing > 0
  return (
    <div className="space-y-2" data-traveller-docs>
      <h4 className="label mb-0">Travellers' documents <span className="font-normal normal-case text-muted">({rule && !none ? rule.reason : 'optional'} · private to this booking's agencies)</span></h4>
      {due && !t.isSeller && <p data-docs-due className={cx('rounded-lg px-3 py-2 text-xs font-semibold', t.overdue ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}>Documents due by {date(t.dueBy)}{t.overdue ? ' (overdue)' : ''}: {t.missing} traveller{t.missing === 1 ? '' : 's'} still to upload.</p>}
      {t.isSeller && t.missing > 0 && rule?.mode !== 'optional' && <p data-docs-missing className={cx('rounded-lg px-3 py-2 text-xs font-semibold', t.overdue ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}>Documents missing ({t.missing} traveller{t.missing === 1 ? '' : 's'}){t.dueBy ? ` · due by ${date(t.dueBy)}` : ''}</p>}
      {t.travellers.map((p) => {
        const uploaded = [...new Set(p.documents.filter((x) => x.docType !== 'Other').map((x) => x.docType))]
        const chosen = pick[p.index] ?? (uploaded.find((c) => types.some((x) => x.code === c)) as TDocType | undefined) ?? types[0].code
        const chosenType = types.find((x) => x.code === chosen) ?? types[0]
        // Documents of other types already on the booking (e.g. an older PAN card) stay visible.
        const shown: DocIdType[] = [chosenType, ...uploaded.filter((c) => c !== chosenType.code).map((c) => types.find((x) => x.code === c) ?? { code: c, label: LABEL[c] ?? c, back: true, backRequired: false })]
        return (
          <div key={p.index} className="rounded-lg border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">{p.name}{rule && !none && rule.mode !== 'optional' && <span className={cx('ml-2 rounded-full px-2 py-0.5 text-[11px]', p.complete ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>{p.complete ? 'Done' : 'Needed'}</span>}</p>
              {t.canUpload && types.length > 1 && (
                <span className="inline-flex items-center gap-1 text-xs"><IdCard className="size-3.5 text-muted" />
                  <select className="input w-auto py-1 text-xs" aria-label="ID type" value={chosen} onChange={(e) => setPick((x) => ({ ...x, [p.index]: e.target.value as TDocType }))}>
                    {types.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}
                  </select>
                </span>
              )}
            </div>
            {chosen === 'Aadhaar' && t.canUpload && (
              <label className="mb-2 flex items-center gap-1 text-[11px] font-semibold text-amber-900"><input type="checkbox" className="accent-brand" checked={!!masked[p.index]} onChange={(e) => setMasked((m) => ({ ...m, [p.index]: e.target.checked }))} />
                This is a masked Aadhaar (only the last 4 digits visible). Full Aadhaar numbers must not be uploaded.</label>
            )}
            <div className="flex flex-wrap gap-2">
              {shown.flatMap((dt) => (['Front', 'Back'] as const).filter((pt) => pt === 'Front' || dt.back).map((pt) => <Slot key={dt.code + pt} i={p.index} docType={dt.code} part={pt} docs={p.documents} label={dt.code === 'Aadhaar' ? 'Aadhaar' : dt.label} />))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              {p.documents.filter((x) => x.docType === 'Other').map((x) => (
                <span key={x.id} className="inline-flex items-center gap-1 rounded-full bg-paper px-2 py-1">
                  <button type="button" className="text-brand underline" onClick={() => void openPrivate(`/traveller-docs/${x.id}/file`)}>{x.part}</button>
                  <span className="text-muted">· {x.uploadedBy}, {date(x.uploadedAt)}</span>
                  {x.mine && <button type="button" className="text-muted hover:text-red-600" onClick={() => del.mutate(x.id)} aria-label="Remove"><Trash2 className="size-3" /></button>}
                </span>
              ))}
              {t.canUpload && <>
                <input className="input w-48 py-1 text-xs" placeholder="Other document, e.g. visa copy" value={other[p.index] ?? ''} onChange={(e) => setOther((o) => ({ ...o, [p.index]: e.target.value }))} />
                <label className={cx('inline-flex items-center gap-1 font-semibold', other[p.index]?.trim() ? 'cursor-pointer text-brand' : 'cursor-not-allowed text-muted opacity-60')}><Upload className="size-3.5" />{busy === `${p.index}|Other|${other[p.index]}` ? 'Uploading…' : 'Upload'}
                  <input type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" disabled={!other[p.index]?.trim()} onChange={(e) => { const f = e.target.files?.[0]; if (f) void up(p.index, 'Other', other[p.index]!.trim(), f); e.target.value = '' }} /></label>
              </>}
            </div>
          </div>
        )
      })}
      <ErrorNote error={err ?? del.error} />
    </div>
  )
}

/** The seller's setting on a listing (attribute "docRule", JSON text): need default / none / anyId / passport; mode default / required / optional / later; days before travel. */
export interface DocRuleSetting { need: 'default' | 'none' | 'anyId' | 'passport'; mode: 'default' | 'required' | 'optional' | 'later'; daysBefore: number }
export function readDocRule(v?: string | null): DocRuleSetting {
  try { const o = v ? JSON.parse(v) : null; if (o && typeof o === 'object') return { need: o.need ?? 'default', mode: o.mode ?? 'default', daysBefore: Number(o.daysBefore) || 7 } } catch { /* default */ }
  return { need: 'default', mode: 'default', daysBefore: 7 }
}
const NEED_LABEL: Record<string, string> = { none: 'None', anyId: 'Any government ID', passport: 'Passport' }
const MODE_LABEL: Record<string, string> = { required: 'Required at booking', optional: 'Optional', later: 'Upload later' }

/** Listing form: "Documents from travellers" with the product default shown (from the server, POST /doc-rules/preview). Visa listings: always passport required. */
export function DocRuleEditor({ category, origin, destination, packageType, places, value, onChange }: {
  category: string; origin?: string | null; destination?: string | null; packageType?: string | null; places?: string[]; value?: string | null; onChange: (v: string) => void
}) {
  const s = readDocRule(value)
  const body = { category, origin: origin || null, destination: destination || null, packageType: packageType || null, places: places ?? [] }
  const preview = useQuery({ queryKey: ['doc-rule-preview', body], queryFn: () => api.post<DocRule>('/doc-rules/preview', body), staleTime: 60_000 })
  const def = preview.data
  const set = (patch: Partial<DocRuleSetting>) => {
    const n = { ...s, ...patch }
    onChange(n.need === 'default' && n.mode === 'default' ? '' : JSON.stringify(n))
  }
  if (category === 'Visa') return <p className="text-xs text-muted" data-doc-setting="visa">Travellers' documents: <b>passport front and back, required</b> (the visa application needs them).</p>
  const need = s.need === 'default' ? def?.need : s.need
  return (
    <div className="space-y-2" data-doc-setting>
      <p className="label mb-0">Documents from travellers</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm"><span className="label">Ask for</span>
          <select className="input" data-doc-need value={s.need} onChange={(e) => set({ need: e.target.value as DocRuleSetting['need'] })}>
            <option value="default">Product default{def ? ` (${NEED_LABEL[def.need]})` : ''}</option>
            <option value="none">None</option><option value="anyId">Any government ID</option><option value="passport">Passport</option>
          </select></label>
        <label className="block text-sm"><span className="label">When</span>
          <select className="input" data-doc-mode value={s.mode} disabled={need === 'none'} onChange={(e) => set({ mode: e.target.value as DocRuleSetting['mode'] })}>
            <option value="default">Product default{def ? ` (${MODE_LABEL[def.defaultMode]})` : ''}</option>
            <option value="required">Required at booking</option><option value="optional">Optional</option><option value="later">Upload later</option>
          </select></label>
        {s.mode === 'later' && need !== 'none' && (
          <label className="block text-sm"><span className="label">Due before travel (days)</span>
            <input className="input" inputMode="numeric" data-doc-days value={s.daysBefore} onChange={(e) => set({ daysBefore: Math.min(60, Number(e.target.value.replace(/\D/g, '')) || 0) })} /></label>
        )}
      </div>
      <p className="text-xs text-muted">{def ? <>Default for this product: <b>{def.reason}</b>. Buyers choose the ID type of their country (e.g. Aadhaar (masked), PAN, driving licence in India; Emirates ID in the UAE).</> : 'Checking the default…'}
        {s.mode === 'later' && ' Upload later: the booking is placed without documents; the buyer is reminded before the due date and you are told if they are late.'}</p>
    </div>
  )
}
