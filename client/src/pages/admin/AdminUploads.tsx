// File uploads (owner, 26 Nov 2026: "file upload will validate the file, someone uploads a malicious file it will be very critical? & file
// size?"; chose: risky PDFs blocked, upload limits, clean photos + admin sizes): the largest file per upload area, uploads per hour / day per
// agency, the storage cap per agency, PDF checking and photo cleaning on / off (Super admin saves); the agencies using the most storage /
// uploading most today, and the last 100 refused uploads.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileWarning, HardDrive, Upload } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import { Badge, Button, Card, ErrorNote, Input, PageHeader, Spinner, Stat } from '../../components/ui'

type Settings = {
  picturesMb: number; travellersMb: number; visaMb: number; paymentsMb: number; kycMb: number; ticketsMb: number; importMb: number; ocrMb: number; knowledgeMb: number
  perHour: number; perDay: number; storageMb: number; checkPdf: boolean; cleanPhotos: boolean
}
type Top = { userId: number; agency: string; email: string | null; storedBytes: number; files: number; today: number; refusedToday: number }
type Refused = { id: number; userId: number; agency: string | null; staffId: number | null; area: string; bytes: number; reason: string | null; at: string }
type View = { settings: Settings; areas: { key: string; label: string }[]; minMb: number; maxMb: number; top: Top[]; refused: Refused[]; uploadsToday: number; refusedToday: number; storedBytes: number }

const mbKey = (area: string) => `${area}Mb` as keyof Settings
const size = (b: number) => b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(0, Math.round(b / 1e3))} KB`

export default function AdminUploads() {
  const { user } = useAuth()
  const isSuper = !!user && user.role === 'Admin' && (!user.adminRole || user.adminRole === 'SuperAdmin')
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'uploads'], queryFn: () => api.get<View>('/admin/uploads'), refetchInterval: 60_000 })
  const [f, setF] = useState<Settings | null>(null)
  useEffect(() => { if (q.data) setF(q.data.settings) }, [q.data])
  const save = useMutation({
    mutationFn: () => api.put<{ settings: Settings }>('/admin/uploads/settings', f),
    onSuccess: (r) => { setF(r.settings); void qc.invalidateQueries({ queryKey: ['admin', 'uploads'] }); void qc.invalidateQueries({ queryKey: ['upload-limits'] }) },
  })
  const v = q.data
  if (!v || !f) return q.error ? <ErrorNote error={q.error} /> : <Spinner />
  const areaLabel = (k: string) => v.areas.find((a) => a.key === k)?.label ?? k
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) })
  return (
    <div className="space-y-4" data-admin-uploads>
      <PageHeader title="File uploads" subtitle="Every upload is checked: type and content, PDFs with scripts or attachments refused, photos cleaned (location and hidden data removed), size, uploads per hour / day and storage per agency." />
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Uploads today" value={v.uploadsToday.toLocaleString()} icon={<Upload className="size-5" />} />
        <Stat label="Refused today" value={v.refusedToday.toLocaleString()} icon={<FileWarning className="size-5" />} />
        <Stat label="Files kept (all agencies)" value={size(v.storedBytes)} icon={<HardDrive className="size-5" />} />
      </div>

      <Card title="Settings">
        <fieldset disabled={!isSuper} className="space-y-4" data-uploads-settings>
          {!isSuper && <p className="text-xs text-muted">Only a Super admin can change these.</p>}
          <div>
            <h3 className="mb-2 text-sm font-semibold">Largest file per upload ({v.minMb}–{v.maxMb} MB)</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {v.areas.map((a) => (
                <Input key={a.key} label={a.label} type="number" min={v.minMb} max={v.maxMb} value={Number(f[mbKey(a.key)])} onChange={num(mbKey(a.key))} hint="MB" data-upload-mb={a.key} />
              ))}
            </div>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Limits per agency (staff logins count for their agency; 0 = no limit)</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Uploads an hour" type="number" min={0} value={f.perHour} onChange={num('perHour')} data-upload-perhour />
              <Input label="Uploads a day" type="number" min={0} value={f.perDay} onChange={num('perDay')} data-upload-perday />
              <Input label="Storage per agency (MB)" type="number" min={0} value={f.storageMb} onChange={num('storageMb')} hint={f.storageMb ? `≈ ${(f.storageMb / 1000).toFixed(f.storageMb < 1000 ? 2 : 1)} GB; admins have no cap` : 'No cap'} data-upload-storage />
            </div>
            <p className="mt-1 text-xs text-muted">Over a limit the upload is refused politely and the admins are alerted (bell + email, once an hour per agency).</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 accent-brand" checked={f.checkPdf} onChange={(e) => setF({ ...f, checkPdf: e.target.checked })} data-upload-checkpdf />
              <span>Refuse PDFs with scripts, attachments or automatic actions <span className="block text-xs text-muted">JavaScript, launch actions, embedded files, rich media, XFA forms, form submission. Normal scans, tickets and bank statements (also password-protected ones) pass.</span></span></label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 accent-brand" checked={f.cleanPhotos} onChange={(e) => setF({ ...f, cleanPhotos: e.target.checked })} data-upload-clean />
              <span>Clean photos (JPG / PNG / WEBP) <span className="block text-xs text-muted">Saved again on the server: camera / GPS details and anything hidden in the file are removed, the photo is turned upright, at most 4000 px on the long side. A picture that can't be read is refused.</span></span></label>
          </div>
          <ErrorNote error={save.error} />
          {isSuper && <Button loading={save.isPending} onClick={() => save.mutate()} data-uploads-save>Save</Button>}
        </fieldset>
      </Card>

      <Card title="Agencies by storage and uploads today">
        {!v.top.length ? <p className="text-sm text-muted">No uploads yet.</p> : (
          <div className="overflow-x-auto" data-uploads-top>
            <table className="table w-full text-sm">
              <thead><tr><th className="px-3 py-2 text-left">Agency</th><th className="px-3 text-right">Storage</th><th className="px-3 text-right">Files</th><th className="px-3 text-right">Today</th><th className="px-3 text-right">Refused today</th></tr></thead>
              <tbody>{v.top.map((t) => (
                <tr key={t.userId}>
                  <td className="px-3 py-2"><b>{t.agency}</b><span className="block text-xs text-muted">ID {t.userId}{t.email ? ` · ${t.email}` : ''}</span></td>
                  <td className="px-3 text-right">{size(t.storedBytes)}{f.storageMb > 0 && <span className="block text-xs text-muted">{Math.round(t.storedBytes / (f.storageMb * 1e4))}% of cap</span>}</td>
                  <td className="px-3 text-right">{t.files}</td>
                  <td className="px-3 text-right">{t.today}</td>
                  <td className="px-3 text-right">{t.refusedToday ? <Badge tone="amber">{t.refusedToday}</Badge> : 0}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Last 100 refused uploads">
        {!v.refused.length ? <p className="text-sm text-muted">Nothing refused.</p> : (
          <div className="overflow-x-auto" data-uploads-refused>
            <table className="table w-full text-xs">
              <thead><tr><th className="px-2 py-2 text-left">When</th><th className="px-2 text-left">Who</th><th className="px-2 text-left">Area</th><th className="px-2 text-left">Reason</th><th className="px-2 text-right">Size</th></tr></thead>
              <tbody>{v.refused.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-2 py-1.5">{dateTime(r.at)}</td>
                  <td className="px-2">{r.agency ?? `User ${r.userId}`}{r.staffId ? <span className="text-muted"> · staff {r.staffId}</span> : null}</td>
                  <td className="px-2">{areaLabel(r.area)}</td>
                  <td className="px-2"><Badge tone={/Risky/.test(r.reason ?? '') ? 'red' : /uploads|Storage/.test(r.reason ?? '') ? 'amber' : 'gray'}>{r.reason}</Badge></td>
                  <td className="px-2 text-right">{size(r.bytes)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
