import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ScanLine } from 'lucide-react'
import { api } from '../lib/api'
import { money } from '../lib/format'
import { Badge, Button, Card, ErrorNote, Input, cx } from './ui'
import { confirmBox } from './Dialogs'
import { brandName } from '../lib/brand'

// ---------------- Types (match Infrastructure/Ocr.cs) ----------------
export interface OcrStatus { available: boolean; reason?: string | null; pricePerScan: number; freeLeft: number; usedToday: number; dailyLimit: number; walletBalance: number; ownKey: boolean; allowOwnKey: boolean; ownKeyLast4?: string | null }
export interface OcrResult {
  documentType: string; fullName?: string | null; surname?: string | null; givenNames?: string | null; documentNumber?: string | null; nationality?: string | null
  dateOfBirth?: string | null; sex?: string | null; expiryDate?: string | null; issueDate?: string | null; placeOfBirth?: string | null; fatherName?: string | null
  warnings: string[]; charged: boolean; amount: number; coveredBy: string
}

export const ageFrom = (dob?: string | null) => {
  if (!dob) return null
  const d = new Date(dob); if (Number.isNaN(d.getTime())) return null
  const n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--
  return a >= 0 && a < 120 ? a : null
}

export function useOcrStatus() {
  return useQuery({ queryKey: ['ocr-status'], queryFn: () => api.get<OcrStatus>('/ocr/status'), staleTime: 30_000, retry: false })
}

/**
 * "Scan passport / PAN card": reads the document with the MP4 scanner (paid add-on). Only shown when the scanner is on for the agency;
 * the price or free scans left are shown on the button. Nothing is stored except the scan record.
 */
/** One line per form saying why the document scanner isn't offered (shown only when it is off for a reason). */
export function ScanOffNote({ className }: { className?: string }) {
  const s = useOcrStatus().data
  if (!s || s.available || !s.reason) return null
  return <p className={cx('text-[11px] text-muted', className)} data-scan-off><ScanLine className="mr-1 inline size-3" />Document scanner: {s.reason}</p>
}

export function ScanButton({ docType = 'Passport', context, applicationId, onResult, label, className }: {
  docType?: 'Passport' | 'PanCard'; context: 'visa' | 'booking'; applicationId?: number; onResult: (r: OcrResult, file: File) => void; label?: string; className?: string
}) {
  const qc = useQueryClient()
  const status = useOcrStatus()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const s = status.data
  // Scanner off / not allowed: no greyed button per traveller; the form shows one <ScanOffNote /> instead (27 Nov 2026).
  if (!s || !s.available) return null
  const scan = async (file: File) => {
    setBusy(true); setErr(null)
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('docType', docType); fd.append('context', context)
      if (applicationId) fd.append('applicationId', String(applicationId))
      onResult(await api.post<OcrResult>('/ocr/scan', fd), file)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Scan failed') } finally { setBusy(false); void qc.invalidateQueries({ queryKey: ['ocr-status'] }) }
  }
  const cost = s.ownKey ? 'your own key' : s.freeLeft > 0 ? `${s.freeLeft} free left` : s.pricePerScan > 0 ? `${money(s.pricePerScan)} / scan` : 'free'
  return (
    <span className={cx('inline-flex flex-col', className)}>
      <button type="button" disabled={!s.available || busy} title={s.available ? `Read the ${docType === 'PanCard' ? 'PAN card' : 'passport'} automatically (${cost})` : s.reason ?? ''}
        onClick={() => input.current?.click()} className="inline-flex items-center gap-1 rounded-lg border border-brand/40 px-2.5 py-1.5 text-xs font-semibold text-brand hover:bg-brand-light disabled:cursor-not-allowed disabled:opacity-40">
        <ScanLine className="size-3.5" />{busy ? 'Reading…' : label ?? `Scan ${docType === 'PanCard' ? 'PAN card' : 'passport'}`}<span className="font-normal text-muted">· {cost}</span>
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void scan(f); e.target.value = '' }} />
      {err && <span className="mt-0.5 text-[11px] text-red-700">{err}</span>}
      {!s.available && s.reason && <span className="mt-0.5 text-[11px] text-muted">{s.reason}</span>}
    </span>
  )
}

/** What the scanner read, with warnings (e.g. passport expiring within 6 months). */
export function OcrResultCard({ r, onUse, useLabel }: { r: OcrResult; onUse?: () => void; useLabel?: string }) {
  const rows: [string, string | null | undefined][] = [['Name', r.fullName], ['Document no.', r.documentNumber], ['Nationality', r.nationality], ['Date of birth', r.dateOfBirth], ['Sex', r.sex],
    ['Expiry', r.expiryDate], ['Issued', r.issueDate], ['Place of birth', r.placeOfBirth], ["Father's name", r.fatherName]]
  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3 text-xs">
      <p className="mb-1 font-semibold">Scanned {r.documentType === 'PanCard' ? 'PAN card' : r.documentType.toLowerCase()} · {r.charged ? `charged ${money(r.amount)}` : r.coveredBy === 'free' ? 'free scan' : 'not charged'}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-3">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
      {r.warnings.map((w) => <p key={w} className="mt-1 font-semibold text-amber-800">{w}</p>)}
      {onUse && <button type="button" className="mt-2 font-semibold text-brand underline" onClick={onUse}>{useLabel ?? 'Use these details'}</button>}
    </div>
  )
}

/** Wallet & Services: the scanner for this agency (price, free scans, today's use) and, when admin allows, the agency's own Gemini key. */
export function ScannerCard() {
  const qc = useQueryClient()
  const status = useOcrStatus()
  const [key, setKey] = useState('')
  const save = useMutation({ mutationFn: (k: string) => api.put<{ message: string }>('/ocr/own-key', { key: k }), onSuccess: () => { setKey(''); void qc.invalidateQueries({ queryKey: ['ocr-status'] }) } })
  const s = status.data
  if (!s || (!s.available && s.reason?.includes('not switched on') && !s.ownKey)) return null
  return (
    <Card title="Document scanner" className="my-4" action={<Badge tone={s.available ? 'green' : 'gray'}>{s.available ? 'Ready' : 'Unavailable'}</Badge>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1 text-sm">
          <p>Scan passports and PAN cards on booking travellers and visa applications: the details fill themselves in.</p>
          <p className="text-muted">{s.ownKey ? `Scans run on your own Gemini key: ${brandName()} does not charge them.` : `${s.freeLeft} free scan(s) left this month, then ${money(s.pricePerScan)} per scan from your wallet (${money(s.walletBalance)}).`}</p>
          <p className="text-muted">Today: {s.usedToday} of {s.dailyLimit} scans.</p>
          {!s.available && s.reason && <p className="font-semibold text-amber-800">{s.reason}</p>}
        </div>
        {s.allowOwnKey && (
          <div className="space-y-2 rounded-lg bg-paper p-3">
            <p className="text-sm font-semibold">Use your own Gemini key (optional)</p>
            {s.ownKey ? (
              <div className="flex flex-wrap items-center gap-2 text-sm"><span>Key ending <b>{s.ownKeyLast4 ?? '••••'}</b> is in use.</span>
                <Button size="sm" variant="outline" loading={save.isPending} onClick={async () => { if (await confirmBox(`Remove your own key? Scans will be charged by ${brandName()} again.`)) save.mutate('') }}>Remove</Button></div>
            ) : (
              <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (key.trim()) save.mutate(key.trim()) }}>
                <Input label="Gemini API key" type="password" autoComplete="new-password" className="min-w-56 flex-1" value={key} onChange={(e) => setKey(e.target.value)} placeholder="From Google AI Studio" />
                <Button type="submit" size="sm" loading={save.isPending} disabled={!key.trim()}>Check and save</Button>
              </form>
            )}
            <p className="text-[11px] text-muted">Stored encrypted; nobody can read it back. Scans then go to Google on your key and your account.</p>
            <ErrorNote error={save.error} />
          </div>
        )}
      </div>
    </Card>
  )
}
