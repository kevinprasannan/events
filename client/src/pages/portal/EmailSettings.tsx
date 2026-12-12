import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Mail, Send, Trash2, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import { Badge, Button, Card, Empty, ErrorNote, Input, Notice, PageHeader, Select, Spinner } from '../../components/ui'
import { PRESETS } from '../admin/AdminMail'
import { confirmBox } from '../../components/Dialogs'
import { brandName } from '../../lib/brand'

/**
 * Account → Email settings (owner, 24 Nov 2026: "if any of the business deals, agency need to contact their own email credentials"):
 * the agency connects its own email; emails to its customers and sub-agents go out from it (owner only; admin decides the plans).
 */
interface View {
  allowed: boolean; whyNot?: string | null; set: boolean; enabled: boolean; host: string; port: number; useSsl: boolean; username: string; passwordSet: boolean
  fromAddress: string; fromName?: string | null; lastSentAt?: string | null; lastErrorAt?: string | null; lastError?: string | null; usedFor: string[]
}
interface LogRow { at: string; action: string; title: string; error?: string | null }

export default function EmailSettings() {
  const qc = useQueryClient()
  const { user } = useAuth()
  const q = useQuery({ queryKey: ['account', 'email'], queryFn: () => api.get<View>('/account/email') })
  const log = useQuery({ queryKey: ['account', 'email', 'log'], queryFn: () => api.get<LogRow[]>('/account/email/log') })
  const blank = { enabled: true, host: '', port: 587, useSsl: true, username: '', password: '', fromAddress: '', fromName: '' }
  const [f, setF] = useState(blank)
  useEffect(() => { const v = q.data; if (v?.set) setF({ enabled: v.enabled, host: v.host, port: v.port, useSsl: v.useSsl, username: v.username, password: '', fromAddress: v.fromAddress, fromName: v.fromName ?? '' }) }, [q.data])
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['account', 'email'] }) }
  const [msg, setMsg] = useState<string | null>(null)
  const save = useMutation({ mutationFn: () => api.put<View>('/account/email', { ...f, password: f.password || null, fromName: f.fromName || null }), onSuccess: () => { setMsg('Saved. Send a test to check it.'); refresh() } })
  const del = useMutation({ mutationFn: () => api.del('/account/email'), onSuccess: () => { setF(blank); setMsg(`Removed. Emails go from ${brandName()} again.`); refresh() } })
  const [to, setTo] = useState('')
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null)
  const t = useMutation({ mutationFn: () => api.post<{ ok: boolean; message: string }>('/account/email/test', { to: to || null }), onSuccess: (r) => { setTest(r); refresh() } })
  if (q.isLoading || !q.data) return <Spinner />
  const v = q.data
  const preset = Object.entries(PRESETS).find(([, p]) => p.host === f.host)?.[1]
  const staff = !!user?.staff
  return (
    <>
      <PageHeader title="Email settings" subtitle="Send emails to your customers and sub-agents from your own email address, so they see your name and can reply to you." />
      {!v.allowed && <div className="mb-4"><Notice tone="amber">{v.whyNot}</Notice></div>}
      {staff && <div className="mb-4"><Notice tone="amber">Only the agency owner can change the email settings.</Notice></div>}
      <div className="grid max-w-5xl gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card title="Your email account">
          <form className="grid gap-3 sm:grid-cols-2" data-own-smtp onSubmit={(e) => { e.preventDefault(); setMsg(null); save.mutate() }}>
            <fieldset disabled={!v.allowed || staff} className="contents">
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4 accent-brand" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Use my email for emails to my customers and sub-agents</label>
              <Select label="Your provider" value="" onChange={(e) => { const p = PRESETS[e.target.value]; if (p) setF({ ...f, host: p.host, port: p.port, useSsl: p.ssl }) }}>
                <option value="">Choose to fill the server…</option>{Object.keys(PRESETS).map((k) => <option key={k}>{k}</option>)}
              </Select>
              <Input label="Mail server (SMTP host)" value={f.host} onChange={(e) => setF({ ...f, host: e.target.value })} placeholder="smtp.gmail.com" required />
              <Input label="Port" type="number" value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} hint="587 (TLS) or 465 (SSL)" />
              <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={f.useSsl} onChange={(e) => setF({ ...f, useSsl: e.target.checked })} /> Secure connection (TLS / SSL)</label>
              <Input label="Login (usually your email)" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required autoComplete="off" />
              <Input label="Password" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder={v.passwordSet ? '•••••••• (saved; type to change)' : 'App password'} autoComplete="new-password" required={!v.passwordSet} />
              <Input label="Send from (address)" type="email" value={f.fromAddress} onChange={(e) => setF({ ...f, fromAddress: e.target.value })} placeholder="bookings@youragency.com" required />
              <Input label="Sender name" value={f.fromName} onChange={(e) => setF({ ...f, fromName: e.target.value })} placeholder={user?.agencyName ?? 'Your agency'} />
              {preset && <p className="text-xs text-amber-800 sm:col-span-2">{preset.note}</p>}
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                <Button type="submit" loading={save.isPending}>Save</Button>
                {v.set && <Button type="button" variant="ghost" onClick={async () => (await confirmBox(`Remove your email settings? Emails go from ${brandName()} again.`)) && del.mutate()} loading={del.isPending}><Trash2 className="size-4" /> Remove</Button>}
                {msg && <span className="text-sm font-semibold text-emerald-700">{msg}</span>}
              </div>
            </fieldset>
            <div className="sm:col-span-2"><ErrorNote error={save.error || del.error} /></div>
          </form>
        </Card>
        <div className="space-y-5">
          <Card title="Status">
            {!v.set ? <p className="text-sm text-muted">Not set up: emails to your customers go from {brandName()}, with your name and your email to reply to.</p> : (
              <div className="space-y-1 text-sm" data-own-status>
                <p>{!v.enabled ? <Badge tone="gray">Switched off</Badge> : v.lastError ? <Badge tone="red">Last email failed</Badge> : <Badge tone="green">On</Badge>}</p>
                {v.lastSentAt && <p className="text-xs text-muted">Last sent {dateTime(v.lastSentAt)}</p>}
                {v.lastError && <p className="text-xs text-red-700">{v.lastError}{v.lastErrorAt ? ` (${dateTime(v.lastErrorAt)})` : ''}</p>}
              </div>
            )}
            <Input className="mt-3" label="Send a test to" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder={user?.email ?? 'your email'} />
            <Button className="mt-3 w-full" variant="outline" onClick={() => { setTest(null); t.mutate() }} loading={t.isPending} disabled={!v.set || staff}><Send className="size-4" /> Send test</Button>
            {test && <p className={`mt-3 flex items-start gap-2 text-sm ${test.ok ? 'text-emerald-700' : 'text-red-700'}`} data-own-test>{test.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}{test.message}</p>}
            <ErrorNote error={t.error} />
          </Card>
          <Card title="What goes from your email">
            <ul className="space-y-1.5 text-sm">{v.usedFor.map((u) => <li key={u} className="flex items-start gap-2"><Mail className="mt-0.5 size-4 shrink-0 text-brand" /> {u}</li>)}</ul>
            <p className="mt-2 text-xs text-muted">Alerts to you from {brandName()} (bookings, payments, plans) still come from {brandName()}.</p>
          </Card>
        </div>
      </div>
      <Card title="Recent emails for your agency" className="mt-5 max-w-5xl">
        {!log.data?.length ? <Empty title="No emails yet" /> : (
          <div className="-mx-5 -mb-5 overflow-x-auto">
            <table className="table">
              <thead><tr><th>When</th><th>Result</th><th>Email</th></tr></thead>
              <tbody>{log.data.slice(0, 50).map((r, i) => (
                <tr key={i}><td className="text-xs whitespace-nowrap">{dateTime(r.at)}</td><td>{r.action === 'email.sent' ? <Badge tone="green">Sent</Badge> : <Badge tone="red">Failed</Badge>}</td><td className="text-sm">{r.title}{r.error && <span className="block text-xs text-red-700">{r.error}</span>}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}
