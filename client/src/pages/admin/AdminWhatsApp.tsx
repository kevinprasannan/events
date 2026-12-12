// Admin → Settings & system → WhatsApp (owner, 25 Nov 2026: a WhatsApp supplier "like an add-on, for login OTP and alert notifications, not
// anything more"; NEXA first, others later): the supplier and its key, the OTP and alert templates approved in the NEXA panel, the agency
// add-on (plans, free messages per plan per month, price per message from the wallet), a test send and the log.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { MessageCircle, Send } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Notice, PageHeader, Select, Spinner, cx } from '../../components/ui'
import { PhoneInput } from '../../components/PhoneInput'
import { brandName } from '../../lib/brand'

type View = {
  enabled: boolean; provider: string; providers: string[]; baseUrl: string; keySet: boolean; language: string; otpOn: boolean; otpTemplate: string; otpSms: boolean
  alertTemplate: string; alertVars: number; agenciesOn: boolean; plans: string[]; freePerPlan: Record<string, number>; pricePerMessage: number; agenciesUsing: number; sentThisMonth: number
  purposes?: Purpose[]
}
type Purpose = { key: string; label: string; name: string; on: boolean; audience: string; body: string; example: string[]; sentThisMonth: number }
type Row = { id: number; at: string; agency: string | null; purpose: string; via: string; provider: string; to: string; template: string; status: string; errorCode: string | null; error: string | null; charged: number; free: boolean }
const PLANS: [string, string][] = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]

export default function AdminWhatsApp() {
  const q = useQuery({ queryKey: ['admin', 'whatsapp'], queryFn: () => api.get<View>('/admin/whatsapp') })
  const log = useQuery({ queryKey: ['admin', 'whatsapp', 'log'], queryFn: () => api.get<Row[]>('/admin/whatsapp/log') })
  const [f, setF] = useState<View | null>(null)
  const [key, setKey] = useState('')
  useEffect(() => { if (q.data && !f) setF(q.data) }, [q.data, f])
  const save = useMutation({ mutationFn: () => api.put<View>('/admin/whatsapp', { ...f, apiKey: key || null, templates: Object.fromEntries((f?.purposes ?? []).map((p) => [p.key, { name: p.name, on: p.on }])) }), onSuccess: (v) => { setF(v); setKey(''); void q.refetch() } })
  const [to, setTo] = useState('')
  const test = useMutation({ mutationFn: (kind: string) => api.post<{ ok: boolean; message: string }>('/admin/whatsapp/test', { to, kind }), onSuccess: () => void log.refetch() })
  if (!f) return <Spinner />
  const set = (p: Partial<View>) => setF({ ...f, ...p })
  return (
    <div className="space-y-4">
      <PageHeader title="WhatsApp" subtitle="Login codes and alert notifications by WhatsApp, through a WhatsApp supplier (NEXA). Nothing else is sent." />
      <Card title={<span className="flex items-center gap-2"><MessageCircle className="size-4 text-emerald-600" /> Supplier</span>}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-admin-wa>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
            <span><b>WhatsApp on</b><span className="block text-xs text-muted">{f.sentThisMonth} sent this month · {f.agenciesUsing} agencies use WhatsApp alerts.</span></span></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Supplier" value={f.provider} onChange={(e) => set({ provider: e.target.value })}>{f.providers.map((p) => <option key={p} value={p}>{p === 'Simulated' ? 'Simulated (test servers: sends nothing)' : p}</option>)}</Select>
            <Input label="NEXA address" placeholder="https://…" value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} hint="The <BASE_URL> NEXA gave you." />
            <Input label={f.keySet ? 'API key (saved; type to change)' : 'API key (nxs_live_…)'} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} hint="Stored encrypted, never shown again." />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Login code (OTP) template" value={f.otpTemplate} onChange={(e) => set({ otpTemplate: e.target.value })} hint={`An AUTHENTICATION template approved in NEXA; ${brandName()} sends only the code.`} />
            <Input label="Alert template" value={f.alertTemplate} onChange={(e) => set({ alertTemplate: e.target.value })} hint="A UTILITY template approved in NEXA." />
            <Select label="Alert template variables" value={f.alertVars} onChange={(e) => set({ alertVars: Number(e.target.value) })} hint={`What ${brandName()} fills in.`}>
              <option value={3}>3: {'{{1}}'} name, {'{{2}}'} title, {'{{3}}'} message</option><option value={2}>2: {'{{1}}'} title, {'{{2}}'} message</option><option value={1}>1: {'{{1}}'} title: message</option>
            </Select>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={f.otpOn} onChange={(e) => set({ otpOn: e.target.checked })} /> Login codes by WhatsApp (and email)</label>

          </div>
          <div className="rounded-xl bg-paper p-3">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={f.agenciesOn} onChange={(e) => set({ agenciesOn: e.target.checked })} /> WhatsApp alerts add-on for agencies</label>
            <p className="mt-1 text-xs text-muted">Agencies pick which alerts they want on WhatsApp. On {brandName()}'s number: free messages per month by plan, then a price per message from their Wallet & Services wallet. Or they use their own NEXA account at no charge from {brandName()}.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-5">{PLANS.map(([k, l]) => (
              <div key={k} className="rounded-lg border border-line bg-white p-2 text-sm">
                <label className="flex items-center gap-1.5 font-semibold"><input type="checkbox" className="accent-brand" checked={f.plans.includes(k)} onChange={(e) => set({ plans: e.target.checked ? [...f.plans, k] : f.plans.filter((x) => x !== k) })} />{l}</label>
                <Input label="Free / month" type="number" min={0} value={f.freePerPlan[k] ?? 0} onChange={(e) => set({ freePerPlan: { ...f.freePerPlan, [k]: Number(e.target.value) || 0 } })} />
              </div>
            ))}</div>
            <Input className="mt-2 max-w-48" label="Price per message after that (₹)" type="number" min={0} step="0.01" value={f.pricePerMessage} onChange={(e) => set({ pricePerMessage: Number(e.target.value) || 0 })} />
          </div>
          <ErrorNote error={save.error} />
          <Button type="submit" loading={save.isPending}>Save</Button>
        </form>
      </Card>
      <Card title="Message templates by purpose">
        <div className="space-y-3" data-admin-wa-purposes>
          <p className="text-sm text-muted">Each message can use its own template, so it reads right and Meta approves it easily. Create each one in the NEXA panel (category <b>UTILITY</b>, language as above) with the text shown, wait for approval, press <b>Test</b>, then switch it on and Save. While a template is off, that message goes with the general alert template. Every template has the same 3 variables: {'{{1}}'} name, {'{{2}}'} the message, {'{{3}}'} a link.</p>
          {(f.purposes ?? []).map((p, i) => {
            const setP = (patch: Partial<Purpose>) => set({ purposes: (f.purposes ?? []).map((x, k) => (k === i ? { ...x, ...patch } : x)) })
            return (
              <div key={p.key} className="rounded-xl border border-line p-3" data-wa-purpose={p.key}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0"><p className="font-semibold">{p.label}</p>
                    <p className="text-xs text-muted">{p.audience === 'Customer' ? 'To the end customer (agencies switch it on for their customers)' : `To the agency / its staff / ${brandName()} admins`} · {p.sentThisMonth} sent this month</p></div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input aria-label="Template name" className="w-56" value={p.name} onChange={(e) => setP({ name: e.target.value })} />
                    <Button size="sm" variant="outline" loading={test.isPending && test.variables === p.key} disabled={!to} onClick={() => test.mutate(p.key)} title={to ? 'Send this template with the example values' : 'Enter a number under "Send a test" first'}><Send className="size-4" /> Test</Button>
                    <label className="flex items-center gap-1.5 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={p.on} onChange={(e) => setP({ on: e.target.checked })} data-wa-purpose-on /> In use</label>
                  </div>
                </div>
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-xs font-semibold text-brand">Text to create in NEXA</summary>
                  <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-paper p-2 text-xs">{p.body}</pre>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard?.writeText(p.body)}>Copy text</Button>
                    <span className="text-xs text-muted">Example: {'{{1}}'} {p.example[0]} · {'{{2}}'} {p.example[1]} · {'{{3}}'} {p.example[2]}</span>
                  </div>
                </details>
              </div>
            )
          })}
          <ErrorNote error={save.error} />
          <Button loading={save.isPending} onClick={() => save.mutate()}>Save templates</Button>
        </div>
      </Card>
      <Card title="Send a test">
        <div className="flex flex-wrap items-end gap-2" data-admin-wa-test>
          <PhoneInput label="WhatsApp number" value={to} onChange={setTo} className="max-w-60" />
          <Button variant="outline" loading={test.isPending} disabled={!to} onClick={() => test.mutate('otp')}><Send className="size-4" /> Login code</Button>
          <Button variant="outline" loading={test.isPending} disabled={!to} onClick={() => test.mutate('alert')}><Send className="size-4" /> Alert</Button>
        </div>
        {test.data && <div className="mt-2"><Notice tone={test.data.ok ? 'green' : 'amber'}>{test.data.message}</Notice></div>}
        <ErrorNote error={test.error} />
      </Card>
      <Card title="Messages (last 100)">
        {!log.data?.length ? <p className="text-sm text-muted">Nothing yet.</p> : (
          <div className="table-wrap"><table className="table" data-admin-wa-log>
            <thead><tr><th>When</th><th>Agency</th><th>What</th><th>To</th><th>Template</th><th>Status</th><th className="text-right">Charged</th></tr></thead>
            <tbody>{log.data.map((r) => (
              <tr key={r.id}><td className="text-xs whitespace-nowrap">{date(r.at)}</td><td className="text-sm">{r.agency ?? `${brandName()}`}<span className="block text-xs text-muted">{r.via === 'Own' ? 'own account' : `${brandName()} number`} · {r.provider}</span></td>
                <td className="text-sm">{r.purpose}</td><td className="font-mono text-xs">{r.to}</td><td className="text-xs">{r.template}</td>
                <td><Badge tone={r.status === 'Sent' ? 'green' : r.status === 'Skipped' ? 'gray' : 'red'}>{r.status}</Badge>{r.errorCode && <span className={cx('block text-[11px] text-muted')}>{r.errorCode}{r.error ? `: ${r.error}` : ''}</span>}</td>
                <td className="text-right text-sm">{r.charged ? `₹${r.charged.toFixed(2)}` : r.free ? 'free' : '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  )
}
