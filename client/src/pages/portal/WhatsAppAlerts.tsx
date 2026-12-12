// Settings → WhatsApp alerts (owner, 25 Nov 2026): the agency picks which alerts it wants on WhatsApp, and whether they come from
// Marketplace4Travel's number (free messages per plan each month, then a small price per message from the Wallet & Services wallet) or
// from its own WhatsApp account (its own NEXA key, no charge from MP4).
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { MessageCircle, Send } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Notice, PageHeader, Select, Spinner, cx } from '../../components/ui'
import { PhoneInput } from '../../components/PhoneInput'
import { brandName } from '../../lib/brand'

type Group = { key: string; label: string }
type Row = { id: number; at: string; purpose: string; via: string; to: string; template: string; status: string; errorCode: string | null; error: string | null; charged: number; free: boolean }
type View = {
  allowed: boolean; whyNot: string | null; on: boolean; mode: 'Mp4' | 'Own'; groups: string[]; allGroups: Group[]; phone: string | null; provider: string; providers: string[]
  baseUrl: string; ownKeySet: boolean; alertTemplate: string; alertVars: number; freePerMonth: number; usedThisMonth: number; pricePerMessage: number; chargedThisMonth: number; walletBalance: number | null; recent: Row[]
  customerTicket: boolean; customerReminder: boolean; ticketTemplateReady: boolean; reminderTemplateReady: boolean; customerSentThisMonth: number
}

export default function WhatsAppAlerts() {
  const q = useQuery({ queryKey: ['whatsapp'], queryFn: () => api.get<View>('/account/whatsapp') })
  const [f, setF] = useState<View | null>(null)
  const [key, setKey] = useState('')
  useEffect(() => { if (q.data) setF(q.data) }, [q.data])
  const save = useMutation({ mutationFn: () => api.put<View>('/account/whatsapp', { on: f!.on, mode: f!.mode, groups: f!.groups, phone: f!.phone, provider: f!.provider, baseUrl: f!.baseUrl, apiKey: key || null, alertTemplate: f!.alertTemplate, alertVars: f!.alertVars, customerTicket: f!.customerTicket, customerReminder: f!.customerReminder }), onSuccess: (v) => { setF(v); setKey(''); void q.refetch() } })
  const test = useMutation({ mutationFn: () => api.post<{ ok: boolean; message: string }>('/account/whatsapp/test', { to: f!.phone ?? '', kind: 'alert' }), onSuccess: () => void q.refetch() })
  if (!f) return <Spinner />
  const set = (p: Partial<View>) => setF({ ...f, ...p })
  const left = Math.max(0, f.freePerMonth - f.usedThisMonth)
  return (
    <div className="space-y-4">
      <PageHeader title="WhatsApp alerts" subtitle="Get the alerts you choose on WhatsApp too (the bell and email stay as they are)." />
      {!f.allowed ? <Notice tone="amber">{f.whyNot}</Notice> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-wa-agency>
          <Card title={<span className="flex items-center gap-2"><MessageCircle className="size-4 text-emerald-600" /> WhatsApp alerts</span>}>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.on} onChange={(e) => set({ on: e.target.checked })} data-wa-on />
              <span><b>Send me alerts on WhatsApp</b><span className="block text-xs text-muted">Only the kinds you tick below.</span></span></label>
            <PhoneInput label="WhatsApp number" value={f.phone ?? ''} onChange={(v) => set({ phone: v })} className="mt-3 max-w-72" hint="With the country code." />
            <p className="label mt-4">Which alerts</p>
            <div className="grid gap-1.5 sm:grid-cols-2">{f.allGroups.map((g) => (
              <label key={g.key} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.groups.includes(g.key)} onChange={(e) => set({ groups: e.target.checked ? [...f.groups, g.key] : f.groups.filter((x) => x !== g.key) })} />{g.label}</label>
            ))}</div>
          </Card>
          <Card title="WhatsApp to your customers">
            <p className="mb-2 text-sm text-muted">Your traveller gets a WhatsApp on the <b>customer mobile</b> of the booking, with a secure link to their ticket / voucher (no prices) and your agency's name and phone. Sent on {brandName()}'s number; counted with your alerts ({f.customerSentThisMonth} this month).</p>
            <div className="space-y-2" data-wa-customers>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.customerTicket} onChange={(e) => set({ customerTicket: e.target.checked })} data-wa-cust-ticket />
                <span><b>Ticket / voucher copy</b> when a booking you bought is confirmed (again when the ticket or PNR is added later)
                  {!f.ticketTemplateReady && <span className="block text-xs text-amber-800">{brandName()} is still setting up this message: it starts once ready.</span>}</span></label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-brand" checked={f.customerReminder} onChange={(e) => set({ customerReminder: e.target.checked })} data-wa-cust-reminder />
                <span><b>Travel reminder</b> the day before travel (from 09:00 your time)
                  {!f.reminderTemplateReady && <span className="block text-xs text-amber-800">{brandName()} is still setting up this message: it starts once ready.</span>}</span></label>
              <p className="text-xs text-muted">Starts with bookings confirmed from now on. Needs "Send me alerts on WhatsApp" on.</p>
            </div>
          </Card>
          <Card title="Which WhatsApp number sends them">
            <div className="grid gap-2 sm:grid-cols-2">
              {([['Mp4', `${brandName()}'s number`, `${f.freePerMonth} free alerts a month on your plan, then ₹${f.pricePerMessage.toFixed(2)} each from your Wallet & Services wallet.`], ['Own', 'My own WhatsApp account', `Your own NEXA account and number: alerts come from your number, no charge from ${brandName()}.`]] as const).map(([m, t, h]) => (
                <label key={m} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm', f.mode === m ? 'border-brand bg-brand-light' : 'border-line')}>
                  <input type="radio" name="wa-mode" className="mt-1 accent-brand" checked={f.mode === m} onChange={() => set({ mode: m })} /><span><b>{t}</b><span className="block text-xs text-muted">{h}</span></span>
                </label>
              ))}
            </div>
            {f.mode === 'Mp4' ? (
              <p className="mt-3 text-sm" data-wa-usage>This month: <b>{f.usedThisMonth}</b> sent, {left} free left{f.chargedThisMonth ? `, ₹${f.chargedThisMonth.toFixed(2)} charged` : ''}. Wallet: {f.walletBalance != null ? `₹${f.walletBalance.toFixed(2)}` : '₹0'} · <Link to="/app/price-service" className="text-brand underline">top up</Link></p>
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Select label="Supplier" value={f.provider} onChange={(e) => set({ provider: e.target.value })}>{f.providers.map((p) => <option key={p}>{p}</option>)}</Select>
                <Input label="Your NEXA address" placeholder="https://…" value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} />
                <Input label={f.ownKeySet ? 'Your API key (saved; type to change)' : 'Your API key (nxs_live_…)'} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} hint={`Stored encrypted. Make a separate key for ${brandName()} in NEXA.`} />
                <Input label="Your approved alert template" value={f.alertTemplate} onChange={(e) => set({ alertTemplate: e.target.value })} />
                <Select label="Its variables" value={f.alertVars} onChange={(e) => set({ alertVars: Number(e.target.value) })}>
                  <option value={3}>3: name, title, message</option><option value={2}>2: title, message</option><option value={1}>1: title: message</option>
                </Select>
              </div>
            )}
          </Card>
          <ErrorNote error={save.error || test.error} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" loading={save.isPending}>Save</Button>
            <Button type="button" variant="outline" loading={test.isPending} disabled={!f.phone} onClick={() => test.mutate()} data-wa-test><Send className="size-4" /> Send me a test</Button>
            {test.data && <span className={cx('text-sm', test.data.ok ? 'text-emerald-700' : 'text-amber-800')}>{test.data.message}</span>}
          </div>
          {!!f.recent.length && (
            <Card title="Recent WhatsApp messages">
              <div className="divide-y divide-line-soft text-sm">{f.recent.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 py-1.5"><span className="text-xs text-muted">{date(r.at)}</span><span>{r.purpose}</span><span className="font-mono text-xs">{r.to}</span>
                  <Badge tone={r.status === 'Sent' ? 'green' : r.status === 'Skipped' ? 'gray' : 'red'}>{r.status}</Badge>
                  <span className="text-xs text-muted">{r.charged ? `₹${r.charged.toFixed(2)}` : r.free ? 'free' : ''}{r.errorCode ? ` ${r.errorCode}` : ''}</span></div>
              ))}</div>
            </Card>
          )}
        </form>
      )}
    </div>
  )
}
