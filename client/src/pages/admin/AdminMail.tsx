import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Mail, Send, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Notice, PageHeader, Select, Spinner, Tabs, Textarea } from '../../components/ui'
import { MailGuardPanel } from '../../components/MailGuardAdmin'
import { AlertList } from '../../components/AlertList'
import { brandName } from '../../lib/brand'

/**
 * Admin → System → Email & alerts (owner, 24 Nov 2026: "i have mail credential, need to set up a screen for admin for alerts"):
 * the platform's email account (SMTP, password encrypted, wins over the server settings file) with a test, email on / off per alert type,
 * extra addresses for admin alerts, the delivery log, and the rules for agencies' own email.
 */
interface Group { key: string; label: string; prefixes: string[] }
interface View {
  enabled: boolean; host: string; port: number; useSsl: boolean; username?: string | null; passwordSet: boolean; from: string; fromName: string; source: string
  offGroups: string[]; adminRecipients: string[]; ownEnabled: boolean; ownPlans: string[]; ownBlocked: number[]; groups: Group[]
}
interface LogRow { at: string; action: string; title: string; error?: string | null; ownerUserId?: number | null }
interface AgencyRow { userId: number; agency: string; plan: string; fromAddress: string; enabled: boolean; lastSentAt?: string | null; lastError?: string | null }
type Tab = 'account' | 'guard' | 'alerts' | 'log' | 'agencies'
const PLANS = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']] as const
export const PRESETS: Record<string, { host: string; port: number; ssl: boolean; note: string }> = {
  Gmail: { host: 'smtp.gmail.com', port: 587, ssl: true, note: 'Use an app password (Google account → Security → App passwords), not the normal password.' },
  'Outlook / Microsoft 365': { host: 'smtp.office365.com', port: 587, ssl: true, note: 'SMTP sending must be allowed for the mailbox; with two-step login use an app password.' },
  'Zoho Mail': { host: 'smtp.zoho.in', port: 587, ssl: true, note: 'smtp.zoho.com outside India.' },
  'GoDaddy / cPanel / Hostinger': { host: 'mail.yourdomain.com', port: 465, ssl: true, note: 'Use the server name your hosting gives (often mail.yourdomain.com).' },
}

export default function AdminMail() {
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(location.search).get('tab') as Tab) || 'account')
  const q = useQuery({ queryKey: ['admin', 'mail'], queryFn: () => api.get<View>('/admin/mail') })
  return (
    <>
      <PageHeader title="Email & alerts" subtitle={`The email account ${brandName()} sends from, which alerts go by email, who else gets admin alerts, and whether emails are going out.`} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'account', label: 'Email account' }, { value: 'guard', label: 'Protection & mailboxes' }, { value: 'alerts', label: 'Alert list' }, { value: 'log', label: 'Delivery log' }, { value: 'agencies', label: "Agencies' own email" }]} />
      <div className="mt-5">
        {q.isLoading || !q.data ? <Spinner /> : tab === 'account' ? <Account v={q.data} /> : tab === 'guard' ? <MailGuardPanel /> : tab === 'alerts' ? <Alerts v={q.data} /> : tab === 'log' ? <Log /> : <Agencies v={q.data} />}
      </div>
    </>
  )
}

function useSave(v: View) {
  const qc = useQueryClient()
  const [msg, setMsg] = useState<string | null>(null)
  const m = useMutation({
    mutationFn: (patch: Partial<View> & { password?: string }) => api.put<View>('/admin/mail', { ...v, ...patch }),
    onSuccess: () => { setMsg('Saved.'); void qc.invalidateQueries({ queryKey: ['admin', 'mail'] }) },
  })
  return { save: (p: Partial<View> & { password?: string }) => { setMsg(null); m.mutate(p) }, busy: m.isPending, error: m.error, msg }
}

function Account({ v }: { v: View }) {
  const [f, setF] = useState({ enabled: v.enabled, host: v.host, port: v.port, useSsl: v.useSsl, username: v.username ?? '', password: '', from: v.from, fromName: v.fromName })
  useEffect(() => setF({ enabled: v.enabled, host: v.host, port: v.port, useSsl: v.useSsl, username: v.username ?? '', password: '', from: v.from, fromName: v.fromName }), [v])
  const s = useSave(v)
  const [to, setTo] = useState('')
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null)
  const t = useMutation({ mutationFn: () => api.post<{ ok: boolean; message: string }>('/admin/mail/test', { to }), onSuccess: setTest })
  const preset = Object.entries(PRESETS).find(([, p]) => p.host === f.host)?.[1]
  return (
    <div className="grid max-w-5xl gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card title="Email account (SMTP)">
        <form className="grid gap-3 sm:grid-cols-2" data-admin-smtp onSubmit={(e) => { e.preventDefault(); s.save({ ...f, password: f.password || undefined }) }}>
          <p className="text-xs text-muted sm:col-span-2">Now: <b>{v.source}</b>{v.passwordSet ? ' · password saved' : ''}. Saved here, it wins over the server settings file; the password is stored encrypted.</p>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-brand" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Send emails</label>
          <Select label="Quick fill" value="" onChange={(e) => { const p = PRESETS[e.target.value]; if (p) setF({ ...f, host: p.host, port: p.port, useSsl: p.ssl }) }}>
            <option value="">Choose your provider…</option>{Object.keys(PRESETS).map((k) => <option key={k}>{k}</option>)}
          </Select>
          <Input label="Mail server (SMTP host)" value={f.host} onChange={(e) => setF({ ...f, host: e.target.value })} placeholder="smtp.gmail.com" />
          <Input label="Port" type="number" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} hint="587 (TLS) or 465 (SSL)" />
          <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={f.useSsl} onChange={(e) => setF({ ...f, useSsl: e.target.checked })} /> Secure connection (TLS / SSL)</label>
          <Input label="Login (user name)" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} placeholder="alerts@marketplace4travel.com" autoComplete="off" />
          <Input label="Password" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder={v.passwordSet ? '•••••••• (saved; type to change)' : 'App password'} autoComplete="new-password" />
          <Input label="Send from (address)" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} placeholder="alerts@marketplace4travel.com" />
          <Input label="Sender name" value={f.fromName} onChange={(e) => setF({ ...f, fromName: e.target.value })} />
          {preset && <p className="text-xs text-amber-800 sm:col-span-2">{preset.note}</p>}
          <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" loading={s.busy}>Save</Button>{s.msg && <span className="text-sm font-semibold text-emerald-700">{s.msg}</span>}</div>
          <div className="sm:col-span-2"><ErrorNote error={s.error} /></div>
        </form>
      </Card>
      <EmailPreviews />
      <Card title="Send a test email">
        <p className="text-sm text-muted">Save first, then send a test to your own address. It goes out at once (not through the queue), so you see the error if any.</p>
        <Input className="mt-3" label="Send to" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="you@example.com" />
        <Button className="mt-3 w-full" variant="outline" onClick={() => { setTest(null); t.mutate() }} loading={t.isPending} disabled={!to}><Send className="size-4" /> Send test</Button>
        {test && <p className={`mt-3 flex items-start gap-2 text-sm ${test.ok ? 'text-emerald-700' : 'text-red-700'}`} data-mail-test>{test.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}{test.message}</p>}
        <ErrorNote error={t.error} />
      </Card>
    </div>
  )
}

function Alerts({ v }: { v: View }) {
  const [off, setOff] = useState<string[]>(v.offGroups)
  const [extra, setExtra] = useState(v.adminRecipients.join('\n'))
  const s = useSave(v)
  return (
    <div className="grid gap-5">
    <AlertList />
    <div className="grid max-w-5xl gap-5 lg:grid-cols-2">
      <Card title="Which alert groups go by email">
        <p className="mb-3 text-sm text-muted">The bell in the portal always gets every alert. Switch off email for whole groups here, or for one alert in the list below. Account emails (activated, suspended, listing taken off sale) and one-time codes always go.</p>
        <ul className="space-y-2" data-mail-groups>
          {v.groups.map((g) => (
            <li key={g.key}>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={!off.includes(g.key)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== g.key) : [...off, g.key])} /> {g.label}</label>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Admin alert recipients">
        <p className="mb-3 text-sm text-muted">Admin alerts go to every active admin login. Add other addresses that should get them too (e.g. operations@), one per line, up to 10.</p>
        <Textarea label="Extra addresses" rows={5} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={'operations@marketplace4travel.com'} />
        <div className="mt-4 flex items-center gap-3">
          <Button loading={s.busy} onClick={() => s.save({ offGroups: off, adminRecipients: extra.split(/[\n,;]/).map((x) => x.trim()).filter(Boolean) })}>Save</Button>
          {s.msg && <span className="text-sm font-semibold text-emerald-700">{s.msg}</span>}
        </div>
        <ErrorNote error={s.error} />
      </Card>
    </div>
    </div>
  )
}

function Log() {
  const [failed, setFailed] = useState(false)
  const q = useQuery({ queryKey: ['admin', 'mail', 'log', failed], queryFn: () => api.get<LogRow[]>(`/admin/mail/log?failed=${failed}`), refetchInterval: 30_000 })
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted">The last 200 emails: sent, failed (with the error), kept for the admin digest or not sent (repeat / daily cap). Refreshes every 30 seconds.</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> Failed only</label>
      </div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title={failed ? 'No failed emails' : 'No emails yet'} /> : (
        <div className="-mx-5 -mb-5 overflow-x-auto">
          <table className="table" data-mail-log>
            <thead><tr><th>When</th><th>Result</th><th>Email</th></tr></thead>
            <tbody>{q.data.map((r, i) => (
              <tr key={i}>
                <td className="text-xs whitespace-nowrap">{dateTime(r.at)}</td>
                <td>{r.action === 'email.sent' ? <Badge tone="green">Sent</Badge> : r.action === 'email.digest' ? <Badge tone="blue">In digest</Badge> : r.action === 'email.skipped' ? <Badge tone="gray">Not sent</Badge> : <Badge tone="red">Failed</Badge>}</td>
                <td className="text-sm">{r.title}{r.error && <span className={`block text-xs ${r.action === 'email.failed' ? 'text-red-700' : 'text-muted'}`}>{r.error}</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function Agencies({ v }: { v: View }) {
  const [on, setOn] = useState(v.ownEnabled)
  const [plans, setPlans] = useState<string[]>(v.ownPlans)
  const [blocked, setBlocked] = useState(v.ownBlocked.join(', '))
  const s = useSave(v)
  const q = useQuery({ queryKey: ['admin', 'mail', 'agencies'], queryFn: () => api.get<AgencyRow[]>('/admin/mail/agencies') })
  return (
    <div className="grid max-w-5xl gap-5">
      <Card title="Agencies' own email">
        <Notice><span className="flex items-start gap-2"><Mail className="mt-0.5 size-4 shrink-0" />An agency can connect its own email on Account → Email settings. Emails to its customers and sub-agents (booking change notices, review links, website order emails, CRM alerts to its staff) then go out from its own address. If it fails, {brandName()}'s email sends them "from the agency via {brandName()}" and the agency sees the error.</span></Notice>
        <div className="mt-4 space-y-3 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={on} onChange={(e) => setOn(e.target.checked)} /> Agencies may use their own email</label>
          <div><p className="label">Plans that may use it</p><div className="flex flex-wrap gap-4">{PLANS.map(([k, l]) => <label key={k} className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand" checked={plans.includes(k)} onChange={(e) => setPlans(e.target.checked ? [...plans, k] : plans.filter((x) => x !== k))} /> {l}</label>)}</div></div>
          <Input label="Blocked agency IDs (comma separated)" value={blocked} onChange={(e) => setBlocked(e.target.value)} placeholder="e.g. 12, 40" className="max-w-sm" />
          <div className="flex items-center gap-3"><Button loading={s.busy} onClick={() => s.save({ ownEnabled: on, ownPlans: plans, ownBlocked: blocked.split(/[\s,]+/).map(Number).filter((x) => x > 0) })}>Save</Button>{s.msg && <span className="font-semibold text-emerald-700">{s.msg}</span>}</div>
          <ErrorNote error={s.error} />
        </div>
      </Card>
      <Card title="Agencies with their own email">
        {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="No agency has connected its own email yet" /> : (
          <div className="-mx-5 -mb-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>Agency</th><th>Sends from</th><th>Status</th><th>Last sent</th></tr></thead>
              <tbody>{q.data.map((r) => (
                <tr key={r.userId}>
                  <td className="text-sm"><b>{r.agency}</b><span className="block text-xs text-muted">#{r.userId} · {r.plan}</span></td>
                  <td className="text-sm">{r.fromAddress}</td>
                  <td>{!r.enabled ? <Badge tone="gray">Off</Badge> : r.lastError ? <Badge tone="red">Failing</Badge> : <Badge tone="green">On</Badge>}{r.lastError && <p className="max-w-72 text-[11px] text-red-700">{r.lastError}</p>}</td>
                  <td className="text-xs">{r.lastSentAt ? dateTime(r.lastSentAt) : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

/** The email designs with sample content (27 Nov 2026): every email is branded HTML with its plain text kept inside. */
const PREVIEWS: [string, string][] = [['otp', 'Login code'], ['booking', 'Booking confirmed'], ['payment', 'Payment reminder'], ['report', 'Daily sales report'], ['alert', 'Any other alert'], ['agency', "Agency's own email to its customer"]]
function EmailPreviews() {
  const [kind, setKind] = useState('otp')
  const q = useQuery({ queryKey: ['mail-preview', kind], queryFn: () => api.get<string>(`/admin/mail/preview?kind=${kind}`) })
  return (
    <Card title="Preview the email designs">
      <p className="text-sm text-muted">Every email goes out in this branded layout (logo, coloured header, details card, button), with the plain text kept inside for mail apps that show text only.</p>
      <div className="mt-3 flex flex-wrap gap-1.5" data-mail-previews>
        {PREVIEWS.map(([k, l]) => <Button key={k} size="sm" variant={kind === k ? 'primary' : 'outline'} onClick={() => setKind(k)}>{l}</Button>)}
      </div>
      {q.data ? <iframe title="Email preview" srcDoc={q.data} sandbox="" className="mt-3 h-[560px] w-full rounded-xl border border-line bg-white" data-mail-preview-frame /> : <Spinner />}
    </Card>
  )
}
