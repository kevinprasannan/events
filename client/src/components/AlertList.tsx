// The alert list (owner, 28 Nov 2026: "Alerts by email only, not able to find what template, which template ... and alert interval, it will go
// and come multiple places"): every alert in plain words, who gets it, when / how often, where it goes (bell, email, admin digest or at once,
// WhatsApp template), how many in 7 days, email on / off per alert, and a preview of the real email. Admin → Email & alerts → Alert list.
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, ChevronDown, Clock, Eye, Mail, MessageCircle, Pencil, Search, Users } from 'lucide-react'
import { AlertTemplateEditor } from './AlertTemplateEditor'
import { api } from '../lib/api'
import { dateTime, plural } from '../lib/format'
import { Badge, Button, Card, Modal, Spinner } from './ui'
import { brandName } from '../lib/brand'

interface Row {
  type: string; label: string; group: string; groupLabel: string; who: string; when: string; toAdmins: boolean; emailOn: boolean; emailOverride?: string | null
  groupOff: boolean; alwaysEmail: boolean; atOnce: boolean; whatsApp: string; waTemplate?: string | null; sent7: number; lastAt?: string | null; edited?: boolean
}
interface View { items: Row[]; digestOn: boolean; digestHours: number; waReady: boolean; waAlertTemplate: string; groups: { key: string; label: string }[]; offGroups: string[] }

export function AlertList() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'mail', 'alerts'], queryFn: () => api.get<View>('/admin/mail/alerts') })
  const [text, setText] = useState('')
  const [who, setWho] = useState<'all' | 'agencies' | 'admins'>('all')
  const [busy, setBusy] = useState<'all' | 'busy'>('all')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [preview, setPreview] = useState<Row | null>(null)
  const [editing, setEditing] = useState<Row | null>(null)
  const save = useMutation({
    mutationFn: ({ type, body }: { type: string; body: { email?: string; atOnce?: boolean } }) => api.put(`/admin/mail/alerts/${encodeURIComponent(type)}`, body),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'mail'] }) },
  })
  const rows = useMemo(() => {
    const t = text.trim().toLowerCase()
    return (q.data?.items ?? []).filter((r) => (!t || `${r.label} ${r.type} ${r.who} ${r.groupLabel}`.toLowerCase().includes(t))
      && (who === 'all' || (who === 'admins') === r.toAdmins) && (busy === 'all' || r.sent7 > 0))
  }, [q.data, text, who, busy])
  if (q.isLoading || !q.data) return <Spinner />
  const v = q.data
  const groups = v.groups.map((g) => ({ ...g, rows: rows.filter((r) => r.group === g.key) })).filter((g) => g.rows.length)
  const shown = (k: string) => open[k] ?? (!!text || busy === 'busy' || groups.length <= 3)
  return (
    <div data-alert-list>
    <Card title="Alert list">
      <p className="mb-3 text-sm text-muted">
        Every alert the platform sends, in words. <b>Bell</b> always gets it; <b>email</b> follows its group switch above unless you set this one alert;
        {brandName()} admins' emails come in one <b>digest every {v.digestHours} h</b>{v.digestOn ? '' : ' (digest switched off: at once)'} unless the alert is set to <b>at once</b>;
        <b> WhatsApp</b> goes to agencies that picked the group on their WhatsApp alerts page{v.waReady ? '' : ' (WhatsApp is not switched on yet)'}.
        Press <b>Preview</b> to see the email exactly as it goes out, and <b>Edit</b> to write your own subject, text, button and WhatsApp message for that alert.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-2.5 left-3 size-4 text-muted" />
          <input type="search" className="input pl-9" placeholder="Find an alert: booking confirmed, payment, plan…" value={text} onChange={(e) => setText(e.target.value)} data-alert-search />
        </div>
        <select className="input w-auto" value={who} onChange={(e) => setWho(e.target.value as typeof who)} aria-label="Who gets it" data-alert-who>
          <option value="all">Everyone</option><option value="agencies">To agencies</option><option value="admins">To {brandName()} admins</option>
        </select>
        <select className="input w-auto" value={busy} onChange={(e) => setBusy(e.target.value as typeof busy)} aria-label="Sent" data-alert-busy>
          <option value="all">All alerts</option><option value="busy">Sent in the last 7 days</option>
        </select>
      </div>
      <div className="space-y-3">
        {groups.map((g) => (
          <div key={g.key} className="rounded-xl border border-line" data-alert-group={g.key}>
            <button type="button" className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left" onClick={() => setOpen({ ...open, [g.key]: !shown(g.key) })}>
              <span className="font-semibold">{g.label.split(':')[0]}
                <span className="ml-2 text-xs font-normal text-muted">{plural(g.rows.length, 'alert')} · {g.rows.reduce((a, r) => a + r.sent7, 0)} sent in 7 days</span>
                {v.offGroups.includes(g.key) && <Badge tone="gray" className="ml-2">Email off for the group</Badge>}
              </span>
              <ChevronDown className={`size-4 shrink-0 transition ${shown(g.key) ? 'rotate-180' : ''}`} />
            </button>
            {shown(g.key) && (
              <div className="divide-y divide-line border-t border-line">
                {g.rows.map((r) => (
                  <div key={r.type} className="grid gap-2 px-4 py-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto]" data-alert-row={r.type}>
                    <div className="min-w-0">
                      <p className="font-medium">{r.label}{r.edited && <Badge tone="brand" className="ml-2">Own template</Badge>}</p>
                      <p className="font-mono text-[11px] text-muted">{r.type}</p>
                      <p className="mt-1 flex items-center gap-1 text-xs text-muted"><Users className="size-3.5 shrink-0" />{r.who || '—'}</p>
                    </div>
                    <div className="text-xs">
                      <p className="flex items-start gap-1"><Clock className="mt-0.5 size-3.5 shrink-0 text-muted" /><span>{r.when || '—'}</span></p>
                      <p className="mt-1 text-muted" data-alert-sent={r.sent7}>{r.sent7} in 7 days{r.lastAt ? ` · last ${dateTime(r.lastAt)}` : ''}</p>
                    </div>
                    <div className="space-y-1 text-xs">
                      <p className="flex items-center gap-1"><Bell className="size-3.5 text-muted" />Bell: always</p>
                      <div className="flex flex-wrap items-center gap-1.5"><Mail className="size-3.5 text-muted" />Email:
                        {r.alwaysEmail ? <Badge tone="green">Always</Badge> : (
                          <select className="input w-auto py-0.5 text-xs" value={r.emailOverride ?? 'default'} data-alert-email={r.type}
                            onChange={(e) => save.mutate({ type: r.type, body: { email: e.target.value } })}>
                            <option value="default">As its group ({r.groupOff ? 'off' : 'on'})</option><option value="on">On</option><option value="off">Off</option>
                          </select>
                        )}
                        {r.emailOn ? <Badge tone="green">sent</Badge> : <Badge tone="gray">not emailed</Badge>}
                      </div>
                      {r.toAdmins && r.emailOn && (
                        <label className="flex items-center gap-1.5"><input type="checkbox" className="size-3.5 accent-brand" checked={r.atOnce} data-alert-atonce={r.type}
                          onChange={(e) => save.mutate({ type: r.type, body: { atOnce: e.target.checked } })} />
                          {r.atOnce || !v.digestOn ? 'At once' : `In the admin digest (every ${v.digestHours} h)`}{!r.atOnce && v.digestOn ? '; tick for at once' : ''}</label>
                      )}
                      <p className="flex items-start gap-1"><MessageCircle className="mt-0.5 size-3.5 shrink-0 text-muted" /><span>{r.whatsApp}{r.waTemplate ? <> · template <span className="font-mono">{r.waTemplate}</span></> : ''}</span></p>
                    </div>
                    <div className="flex flex-wrap items-start gap-2 lg:flex-col"><Button size="sm" variant="outline" onClick={() => setPreview(r)} data-alert-preview={r.type}><Eye className="size-3.5" /> Preview</Button>
                      <Button size="sm" variant="outline" onClick={() => setEditing(r)} data-alert-edit={r.type}><Pencil className="size-3.5" /> Edit</Button></div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {!groups.length && <p className="py-6 text-center text-sm text-muted">No alert matches.</p>}
      </div>
      {preview && <AlertPreview row={preview} onClose={() => setPreview(null)} />}
      {editing && <AlertTemplateEditor type={editing.type} label={editing.label} onClose={() => setEditing(null)} />}
    </Card>
    </div>
  )
}

function AlertPreview({ row, onClose }: { row: Row; onClose: () => void }) {
  const q = useQuery({ queryKey: ['admin', 'mail', 'alert-preview', row.type], queryFn: () => api.get<{ subject: string; html: string; real: boolean; at?: string | null }>(`/admin/mail/alerts/${encodeURIComponent(row.type)}/preview`) })
  return (
    <Modal open onClose={onClose} title={`Email: ${row.label}`} size="lg">
      {!q.data ? <Spinner /> : (<>
        <p className="mb-2 text-sm"><span className="text-muted">Subject:</span> <b>{q.data.subject}</b></p>
        <p className="mb-3 text-xs text-muted" data-preview-real={q.data.real ? '1' : '0'}>{q.data.real ? `The latest real one${q.data.at ? ` (${dateTime(q.data.at)})` : ''}.` : 'None sent yet: a sample with the same design.'}</p>
        <iframe title="Email preview" srcDoc={q.data.html} sandbox="" className="h-[560px] w-full rounded-xl border border-line bg-white" data-alert-preview-frame />
      </>)}
    </Modal>
  )
}
