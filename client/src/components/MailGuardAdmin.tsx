// Email guard (owner, 28 Nov 2026: "Alert by Email need a good set up, too many mail and alert came so unusual activity blocked ... add multiple
// email so we can control"): Admin → Email & alerts → Protection & mailboxes. Mailboxes with jobs and limits, sending speed limit, no repeats,
// daily cap per person, digest for MP4 admins, and what sent the most emails in the last 24 hours.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Inbox, Mail, PauseCircle, Pencil, Plus, Send, ShieldCheck, Trash2, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, Select, Spinner, Textarea } from './ui'
import { confirmBox } from './Dialogs'
import { PRESETS } from '../pages/admin/AdminMail'
import { brandName } from '../lib/brand'

interface Settings {
  speedOn: boolean; perMinute: number; perHour: number; perDay: number
  noRepeatOn: boolean; repeatMinutes: number
  capOn: boolean; perPersonDay: number; capSkipGroups: string[]
  digestOn: boolean; digestHours: number; atOnce: string[]
  mainPurposes: string[]; mainPerMinute: number; mainPerHour: number; mainPerDay: number
}
interface Box {
  id: string; name: string; main: boolean; enabled: boolean; host: string; port: number; useSsl: boolean; user?: string | null; passwordSet: boolean; from: string; fromName: string
  purposes: string[]; perMinute: number; perHour: number; perDay: number; sentMinute: number; sentHour: number; sentToday: number
  limitMinute: number; limitHour: number; limitDay: number; pausedUntil?: string | null; lastError?: string | null; lastErrorAt?: string | null
}
interface Flood { kind: string; group: string; total: number; sent: number; digest: number; repeat: number; cap: number; held: number; failed: number }
interface Guard {
  settings: Settings; boxes: Box[]; flood: Flood[]; waiting: number; digestPending: number; purposes: { key: string; label: string }[]
  groups: { key: string; label: string }[]; since: string; canEdit: boolean
}

const num = (v: string) => Math.max(0, Number(v) || 0)

export function MailGuardPanel() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'mail', 'guard'], queryFn: () => api.get<Guard>('/admin/mail/guard'), refetchInterval: 30_000 })
  const [editing, setEditing] = useState<Box | 'new' | null>(null)
  if (q.isLoading || !q.data) return <Spinner />
  const g = q.data
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'mail', 'guard'] })
  return (
    <div className="grid max-w-6xl gap-5" data-mail-guard>
      <Notice tone="brand">
        Too many emails from one mailbox in a short time makes the provider block it ("unusual activity"). These settings keep {brandName()}'s emails slow, few and
        spread over several mailboxes. The bell in the portal still gets every alert.
      </Notice>
      <Mailboxes g={g} onEdit={setEditing} onChanged={refresh} />
      <Protection g={g} onSaved={refresh} />
      <FloodReport g={g} onChanged={refresh} />
      {editing && <BoxEditor box={editing === 'new' ? null : editing} g={g} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh() }} />}
    </div>
  )
}

function Usage({ n, of }: { n: number; of: number }) {
  if (!of) return <span className="tabular-nums">{n}</span>
  const pct = Math.min(100, Math.round((n / of) * 100))
  return (
    <span className="inline-flex min-w-24 flex-col gap-0.5">
      <span className="tabular-nums">{n} / {of}</span>
      <span className="h-1.5 w-full overflow-hidden rounded-full bg-line"><span className={`block h-full ${pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} /></span>
    </span>
  )
}

function Mailboxes({ g, onEdit, onChanged }: { g: Guard; onEdit: (b: Box | 'new') => void; onChanged: () => void }) {
  const label = (k: string) => g.purposes.find((p) => p.key === k)?.label ?? k
  const resume = useMutation({ mutationFn: (id: string) => api.post(`/admin/mail/guard/boxes/${id}/resume`, {}), onSuccess: onChanged })
  const del = useMutation({ mutationFn: (id: string) => api.del(`/admin/mail/guard/boxes/${id}`), onSuccess: onChanged })
  return (
    <Card title="Mailboxes" action={g.canEdit && g.boxes.filter((b) => !b.main).length < 6 ? <Button size="sm" variant="outline" onClick={() => onEdit('new')} data-box-add><Plus className="size-4" /> Add a mailbox</Button> : undefined}>
      <p className="mb-3 text-sm text-muted">
        Each email goes from the first mailbox that does its job and is under its limits. A mailbox the provider refuses is paused for 30 minutes and the
        email moves to the next one. Tip: send login codes and account emails from one mailbox and alerts from another, so a blocked alerts mailbox never stops logins.
      </p>
      {g.boxes.length === 0 ? <Notice tone="amber">No mailbox yet: set up the main one on the "Email account" tab.</Notice> : (
        <div className="grid gap-3 md:grid-cols-2" data-boxes>
          {g.boxes.map((b) => (
            <div key={b.id} className="rounded-xl border border-line p-4" data-box={b.name}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold"><Mail className="size-4 text-brand" />{b.name}{b.main && <Badge tone="brand">Main</Badge>}{!b.enabled && <Badge tone="gray">Off</Badge>}</p>
                  <p className="truncate text-xs text-muted">{b.from} · {b.host}:{b.port}</p>
                </div>
                {b.pausedUntil ? <Badge tone="red"><PauseCircle className="size-3" />Paused</Badge> : b.enabled ? <Badge tone="green">Sending</Badge> : null}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">{b.purposes.map((p) => <Badge key={p} tone="blue">{label(p)}</Badge>)}</div>
              {b.enabled && (
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                  <div><p className="text-muted">Last minute</p><Usage n={b.sentMinute} of={b.limitMinute} /></div>
                  <div><p className="text-muted">Last hour</p><Usage n={b.sentHour} of={b.limitHour} /></div>
                  <div><p className="text-muted">Last 24 h</p><Usage n={b.sentToday} of={b.limitDay} /></div>
                </div>
              )}
              {b.pausedUntil && <p className="mt-2 text-xs text-red-700">Paused until {dateTime(b.pausedUntil)}.</p>}
              {b.lastError && <p className="mt-1 text-xs break-words text-red-700" data-box-error>Last error{b.lastErrorAt ? ` (${dateTime(b.lastErrorAt)})` : ''}: {b.lastError}</p>}
              {g.canEdit && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => onEdit(b)} data-box-edit={b.name}><Pencil className="size-3.5" /> {b.main ? 'Jobs & limits' : 'Edit'}</Button>
                  {b.pausedUntil && <Button size="sm" variant="outline" onClick={() => resume.mutate(b.id)}>Send again now</Button>}
                  {!b.main && <Button size="sm" variant="outline" onClick={async () => { if (await confirmBox(`Remove the mailbox "${b.name}"?`, { danger: true })) del.mutate(b.id) }}><Trash2 className="size-3.5" /> Remove</Button>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function BoxEditor({ box, g, onClose, onSaved }: { box: Box | null; g: Guard; onClose: () => void; onSaved: () => void }) {
  const main = !!box?.main
  const [f, setF] = useState({
    name: box?.name ?? '', enabled: box?.enabled ?? true, host: box?.host ?? '', port: box?.port ?? 587, useSsl: box?.useSsl ?? true, user: box?.user ?? '', password: '',
    from: box?.from ?? '', fromName: box?.fromName ?? `${brandName()}`, purposes: box?.purposes ?? ['alerts'], perMinute: box?.perMinute ?? 0, perHour: box?.perHour ?? 0, perDay: box?.perDay ?? 0,
  })
  const [to, setTo] = useState('')
  const save = useMutation({
    mutationFn: () => main
      ? api.put('/admin/mail/guard', { ...g.settings, mainPurposes: f.purposes, mainPerMinute: f.perMinute, mainPerHour: f.perHour, mainPerDay: f.perDay })
      : api.put('/admin/mail/guard/boxes', { id: box?.id ?? null, ...f, password: f.password || null }),
    onSuccess: onSaved,
  })
  const test = useMutation({ mutationFn: () => api.post<{ ok: boolean; message: string }>(`/admin/mail/guard/boxes/${box!.id}/test`, { to }) })
  const toggle = (k: string) => {
    if (k === 'all') { setF({ ...f, purposes: ['all'] }); return }
    const next = f.purposes.filter((x) => x !== 'all')
    setF({ ...f, purposes: next.includes(k) ? next.filter((x) => x !== k) : [...next, k] })
  }
  const formId = 'mail-box-form'
  return (
    <Modal open onClose={onClose} title={main ? 'Main mailbox: jobs & limits' : box ? `Edit ${box.name}` : 'Add a mailbox'} size="lg"
      footer={<div className="flex items-center justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form={formId} loading={save.isPending} data-box-save>Save</Button></div>}>
      <form id={formId} className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-box-form>
        {main ? <p className="text-sm text-muted sm:col-span-2">The main mailbox's server, login and address are on the "Email account" tab. Here: which emails it sends and its own limits.</p> : (<>
          <Input label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Alerts mailbox" required />
          <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Use this mailbox</label>
          <Select label="Quick fill" value="" onChange={(e) => { const p = PRESETS[e.target.value]; if (p) setF({ ...f, host: p.host, port: p.port, useSsl: p.ssl }) }}>
            <option value="">Choose your provider…</option>{Object.keys(PRESETS).map((k) => <option key={k}>{k}</option>)}
          </Select>
          <Input label="Mail server (SMTP host)" value={f.host} onChange={(e) => setF({ ...f, host: e.target.value })} placeholder="smtp.zoho.in" required />
          <Input label="Port" type="number" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} hint="587 (TLS) or 465 (SSL)" />
          <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={f.useSsl} onChange={(e) => setF({ ...f, useSsl: e.target.checked })} /> Secure connection (TLS / SSL)</label>
          <Input label="Login (user name)" value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} autoComplete="off" />
          <Input label="Password" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder={box?.passwordSet ? '•••••••• (saved; type to change)' : 'App password'} autoComplete="new-password" />
          <Input label="Send from (address)" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} placeholder="alerts2@marketplace4travel.com" required />
          <Input label="Sender name" value={f.fromName} onChange={(e) => setF({ ...f, fromName: e.target.value })} />
        </>)}
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-semibold">Which emails it sends</legend>
          <div className="grid gap-1.5 sm:grid-cols-2" data-box-purposes>
            {g.purposes.map((p) => (
              <label key={p.key} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={f.purposes.includes(p.key)} onChange={() => toggle(p.key)} /> {p.label}</label>
            ))}
          </div>
        </fieldset>
        <p className="text-sm font-semibold sm:col-span-2">Its own limits <span className="font-normal text-muted">(0 = the platform default below: {g.settings.perMinute} a minute, {g.settings.perHour} an hour, {g.settings.perDay} a day)</span></p>
        <div className="grid grid-cols-3 gap-3 sm:col-span-2">
          <Input label="A minute" type="number" min={0} value={f.perMinute} onChange={(e) => setF({ ...f, perMinute: num(e.target.value) })} />
          <Input label="An hour" type="number" min={0} value={f.perHour} onChange={(e) => setF({ ...f, perHour: num(e.target.value) })} />
          <Input label="A day" type="number" min={0} value={f.perDay} onChange={(e) => setF({ ...f, perDay: num(e.target.value) })} hint="Your provider's daily limit, a little under it" />
        </div>
        <div className="sm:col-span-2"><ErrorNote error={save.error} /></div>
      </form>
      {box && !main && (
        <div className="mt-4 rounded-xl border border-line p-3">
          <p className="text-sm font-semibold">Send a test from this mailbox</p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Input className="min-w-56 flex-1" label="Send to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />
            <Button variant="outline" onClick={() => test.mutate()} loading={test.isPending} disabled={!to}><Send className="size-4" /> Send test</Button>
          </div>
          {test.data && <p className={`mt-2 flex items-start gap-2 text-sm ${test.data.ok ? 'text-emerald-700' : 'text-red-700'}`}>{test.data.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}{test.data.message}</p>}
        </div>
      )}
    </Modal>
  )
}

function Protection({ g, onSaved }: { g: Guard; onSaved: () => void }) {
  const [s, setS] = useState<Settings>(g.settings)
  const [atOnce, setAtOnce] = useState(g.settings.atOnce.join('\n'))
  useEffect(() => { setS(g.settings); setAtOnce(g.settings.atOnce.join('\n')) }, [g.settings])
  const [msg, setMsg] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => api.put('/admin/mail/guard', { ...s, atOnce: atOnce.split(/[\n,]/).map((x) => x.trim()).filter(Boolean) }),
    onSuccess: () => { setMsg('Saved.'); onSaved() },
  })
  const ro = !g.canEdit
  const Row = ({ on, set, title, children }: { on: boolean; set: (v: boolean) => void; title: string; children: React.ReactNode }) => (
    <div className="rounded-xl border border-line p-4">
      <label className="flex items-center gap-2 font-semibold"><input type="checkbox" className="size-4 accent-brand" checked={on} disabled={ro} onChange={(e) => set(e.target.checked)} /> {title}</label>
      <div className={`mt-2 space-y-3 text-sm ${on ? '' : 'opacity-50'}`}>{children}</div>
    </div>
  )
  return (
    <Card title="Protection" action={<ShieldCheck className="size-5 text-brand" />}>
      <div className="grid gap-3 lg:grid-cols-2" data-guard-settings>
        <Row on={s.speedOn} set={(v) => setS({ ...s, speedOn: v })} title="Sending speed limit (per mailbox)">
          <p className="text-muted">Over the limit, emails wait and go out a little later instead of all at once. Login codes and account emails never wait.</p>
          <div className="grid grid-cols-3 gap-2">
            <Input label="A minute" type="number" min={0} value={s.perMinute} disabled={ro} onChange={(e) => setS({ ...s, perMinute: num(e.target.value) })} data-guard-minute />
            <Input label="An hour" type="number" min={0} value={s.perHour} disabled={ro} onChange={(e) => setS({ ...s, perHour: num(e.target.value) })} />
            <Input label="A day" type="number" min={0} value={s.perDay} disabled={ro} onChange={(e) => setS({ ...s, perDay: num(e.target.value) })} />
          </div>
        </Row>
        <Row on={s.digestOn} set={(v) => setS({ ...s, digestOn: v })} title={`Digest for ${brandName()} admins`}>
          <p className="text-muted">Admin alerts (to admin logins and the extra admin addresses) come as one summary email instead of one each.</p>
          <Input label="One summary every (hours)" type="number" min={1} max={24} value={s.digestHours} disabled={ro} onChange={(e) => setS({ ...s, digestHours: Math.max(1, num(e.target.value)) })} data-guard-digest-hours />
          <Textarea label="Still send at once (alert types starting with)" rows={3} value={atOnce} disabled={ro} onChange={(e) => setAtOnce(e.target.value)} hint="One per line, e.g. security. or system.health. These also skip the daily cap." />
        </Row>
        <Row on={s.noRepeatOn} set={(v) => setS({ ...s, noRepeatOn: v })} title="No repeats">
          <p className="text-muted">The same alert to the same address is emailed only once in this time.</p>
          <Input label="Minutes" type="number" min={1} value={s.repeatMinutes} disabled={ro} onChange={(e) => setS({ ...s, repeatMinutes: Math.max(1, num(e.target.value)) })} />
        </Row>
        <Row on={s.capOn} set={(v) => setS({ ...s, capOn: v })} title="Daily cap per person">
          <p className="text-muted">At most this many alert emails a day to one address. {brandName()} admins' extra alerts go into the digest; agencies' stay in the bell.</p>
          <Input label="Alert emails a day" type="number" min={1} value={s.perPersonDay} disabled={ro} onChange={(e) => setS({ ...s, perPersonDay: Math.max(1, num(e.target.value)) })} />
          <div>
            <p className="mb-1 text-xs font-semibold text-muted">Never capped</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {g.groups.filter((x) => x.key !== 'other').map((x) => (
                <label key={x.key} className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-3.5 accent-brand" disabled={ro} checked={s.capSkipGroups.includes(x.key)}
                  onChange={(e) => setS({ ...s, capSkipGroups: e.target.checked ? [...s.capSkipGroups, x.key] : s.capSkipGroups.filter((k) => k !== x.key) })} /> {x.label.split(':')[0]}</label>
              ))}
            </div>
          </div>
        </Row>
      </div>
      {!ro && (
        <div className="mt-4 flex items-center gap-3">
          <Button onClick={() => { setMsg(null); save.mutate() }} loading={save.isPending} data-guard-save>Save protection</Button>
          {msg && <span className="text-sm font-semibold text-emerald-700">{msg}</span>}
        </div>
      )}
      {ro && <p className="mt-3 text-xs text-muted">Only a Super admin can change these.</p>}
      <ErrorNote error={save.error} />
    </Card>
  )
}

function FloodReport({ g, onChanged }: { g: Guard; onChanged: () => void }) {
  const run = useMutation({ mutationFn: () => api.post<{ message: string }>('/admin/mail/guard/digest/run', {}), onSuccess: onChanged })
  const total = g.flood.reduce((a, r) => a + r.total, 0)
  return (
    <Card title="What sent the most emails (last 24 hours)" action={<Inbox className="size-5 text-brand" />}>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="gray">{total} emails{Date.now() - new Date(g.since).getTime() < 86_400_000 ? ` since the server started (${dateTime(g.since)})` : ''}</Badge>
        <Badge tone={g.waiting ? 'amber' : 'gray'} data-guard-waiting={g.waiting}>{g.waiting} waiting to go out</Badge>
        <Badge tone="blue" data-guard-digest={g.digestPending}>{g.digestPending} in the next admin digest</Badge>
        {g.digestPending > 0 && <Button size="sm" variant="outline" onClick={() => run.mutate()} loading={run.isPending} data-guard-digest-now>Send the digest now</Button>}
      </div>
      <p className="mb-3 text-sm text-muted">The noisiest alert types first. Switch a noisy group off on "Alerts by email", or lower the daily cap.</p>
      {g.flood.length === 0 ? <p className="text-sm text-muted">No alert emails yet.</p> : (
        <div className="-mx-5 -mb-5 overflow-x-auto">
          <table className="table" data-guard-flood>
            <thead><tr><th>Alert type</th><th className="text-right">All</th><th className="text-right">Sent</th><th className="text-right">In digest</th><th className="text-right">Repeats skipped</th><th className="text-right">Over cap</th><th className="text-right">Waited</th><th className="text-right">Failed</th></tr></thead>
            <tbody>{g.flood.map((r) => (
              <tr key={r.kind}>
                <td className="text-sm"><span className="font-mono text-xs">{r.kind}</span><span className="block text-xs text-muted">{g.groups.find((x) => x.key === r.group)?.label.split(':')[0] ?? r.group}</span></td>
                <td className="text-right font-semibold tabular-nums">{r.total}</td>
                <td className="text-right tabular-nums">{r.sent}</td><td className="text-right tabular-nums">{r.digest}</td><td className="text-right tabular-nums">{r.repeat}</td>
                <td className="text-right tabular-nums">{r.cap}</td><td className="text-right tabular-nums">{r.held}</td><td className={`text-right tabular-nums ${r.failed ? 'text-red-700' : ''}`}>{r.failed}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
