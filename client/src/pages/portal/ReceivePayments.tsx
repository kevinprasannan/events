import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CreditCard, Link2, Plus, Trash2, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Notice, PageHeader, Select, Spinner } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'

type Status = 'Active' | 'Failed' | 'DisabledByAdmin'
interface Gateway { id: number; provider: string; keyId: string; hasWebhookSecret: boolean; website?: string | null; live: boolean; isDefault: boolean; status: Status; lastError?: string | null; verifiedAt?: string | null; webhookUrl: string }
interface Data { allowed: boolean; paymentLink?: string | null; gateways: Gateway[]; devSimulated: boolean }
const blank = { provider: 'Razorpay', keyId: '', secret: '', webhookSecret: '', website: '', live: true, isDefault: true }

export default function ReceivePayments() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['receive-payments'], queryFn: () => api.get<Data>('/account/payments') })
  const [link, setLink] = useState('')
  const [form, setForm] = useState<typeof blank | null>(null)
  const [editId, setEditId] = useState<number | null>(null)
  useEffect(() => { if (q.data) setLink(q.data.paymentLink ?? '') }, [q.data])
  const refresh = () => void qc.invalidateQueries({ queryKey: ['receive-payments'] })
  const saveLink = useMutation({ mutationFn: () => api.put<Data>('/account/payments/link', { link: link || null }), onSuccess: refresh })
  const save = useMutation({
    mutationFn: () => editId ? api.put<Gateway>(`/account/payments/gateways/${editId}`, { ...form, secret: form!.secret || null, webhookSecret: form!.webhookSecret || null })
      : api.post<Gateway>('/account/payments/gateways', form),
    onSuccess: (g) => { refresh(); if (g.status === 'Active') { setForm(null); setEditId(null) } },
  })
  const del = useMutation({ mutationFn: (id: number) => api.del(`/account/payments/gateways/${id}`), onSuccess: refresh })

  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const d = q.data
  const paytm = form?.provider === 'Paytm'
  return (
    <>
      <PageHeader title="Receive payments" subtitle="Get paid straight into your own account. When buyers book your Online listings, they pay you directly, and the booking is confirmed as soon as it's paid." />
      {!d.allowed && <div className="mb-4"><Notice tone="amber">Connecting your own payment gateway is switched off by the platform right now.</Notice></div>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <Card title={<span className="flex items-center gap-2"><CreditCard className="size-4" /> Your payment gateways</span>}
            action={d.allowed && !form && <Button size="sm" onClick={() => { setForm(blank); setEditId(null); save.reset() }}><Plus className="size-4" /> Connect</Button>}>
            {d.gateways.length === 0 && !form && <Empty title="No gateway connected">Connect your Razorpay or Paytm account. You're live as soon as the keys pass the check.</Empty>}
            <div className="space-y-3">
              {d.gateways.map((g) => (
                <div key={g.id} className="rounded-lg border border-line p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">{g.provider} <span className="font-mono text-xs text-muted">{g.keyId}</span> {g.isDefault && <Badge tone="brand">Default</Badge>} <Badge tone="gray">{g.live ? 'Live keys' : 'Test keys'}</Badge></p>
                    {g.status === 'Active' ? <Badge tone="green"><CheckCircle2 className="size-3" /> Live: buyers can pay you</Badge>
                      : g.status === 'DisabledByAdmin' ? <Badge tone="red">Switched off by the platform</Badge> : <Badge tone="red"><XCircle className="size-3" /> Keys failed the check</Badge>}
                  </div>
                  {g.lastError && g.status !== 'Active' && <p className="mt-1 text-xs text-red-700">{g.lastError}</p>}
                  {g.verifiedAt && <p className="mt-1 text-xs text-muted">Last checked {date(g.verifiedAt, true)}</p>}
                  {g.provider === 'Razorpay' && <p className="mt-1 text-xs text-muted">Optional webhook (Razorpay Dashboard → Webhooks, events payment.captured and order.paid): <span className="font-mono break-all">{g.webhookUrl}</span> {g.hasWebhookSecret ? '· secret saved' : ''}</p>}
                  {g.status !== 'DisabledByAdmin' && (
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => { setEditId(g.id); setForm({ provider: g.provider, keyId: g.keyId, secret: '', webhookSecret: '', website: g.website ?? '', live: g.live, isDefault: g.isDefault }); save.reset() }}>Edit / re-check</Button>
                      <Button size="sm" variant="outline" onClick={async () => await confirmBox('Remove this gateway? Buyers will no longer pay you here.') && del.mutate(g.id)}><Trash2 className="size-3.5" /> Remove</Button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {form && (
              <div className="mt-4 space-y-3 rounded-lg bg-paper p-4">
                <p className="text-sm font-semibold">{editId ? 'Update keys' : 'Connect a gateway'}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select label="Gateway" value={form.provider} disabled={!!editId} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                    <option value="Razorpay">Razorpay</option>
                    <option value="Paytm">Paytm</option>
                    {d.devSimulated && <option value="Simulated">Simulated (development only)</option>}
                  </Select>
                  <Select label="Keys" value={form.live ? 'live' : 'test'} onChange={(e) => setForm({ ...form, live: e.target.value === 'live' })}>
                    <option value="live">Live (real money)</option>
                    <option value="test">Test / staging</option>
                  </Select>
                  <Input label={paytm ? 'Merchant ID (MID)' : 'Key ID'} value={form.keyId} onChange={(e) => setForm({ ...form, keyId: e.target.value })} placeholder={paytm ? 'YOURMI12345678901234' : 'rzp_live_…'} />
                  <Input label={paytm ? 'Merchant Key' : 'Key Secret'} type="password" autoComplete="new-password" value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} placeholder={editId ? 'Saved (type to replace)' : ''} hint="Stored encrypted. Never shown again." />
                  {paytm ? <Input label="Website name" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder={form.live ? 'DEFAULT' : 'WEBSTAGING'} />
                    : <Input label="Webhook secret (optional)" type="password" autoComplete="new-password" value={form.webhookSecret} onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })} placeholder={editId ? 'Saved / not set' : ''} />}
                  <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} /> Use for my bookings (default)</label>
                </div>
                {save.data && save.data.status !== 'Active' && <Notice tone="amber">The keys didn't pass the check: {save.data.lastError}</Notice>}
                <ErrorNote error={save.error} />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => { setForm(null); setEditId(null) }}>Cancel</Button>
                  <Button size="sm" onClick={() => save.mutate()} loading={save.isPending}>Save & check keys</Button>
                </div>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card title={<span className="flex items-center gap-2"><Link2 className="size-4" /> Payment link</span>}>
            <p className="mb-3 text-sm text-muted">No gateway keys? Add your payment link (razorpay.me, a Paytm link or UPI). Online bookings then go live at once, and the buyer sees this link to pay you.</p>
            <Input label="Your payment link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://razorpay.me/@youragency" />
            <ErrorNote error={saveLink.error} />
            <Button className="mt-3" size="sm" onClick={() => saveLink.mutate()} loading={saveLink.isPending} disabled={link === (d.paymentLink ?? '')}>Save link</Button>
          </Card>
          <Card title="How buyers pay you">
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li><b className="text-ink">Online listings:</b> handshake buyers book on credit. Others pay your gateway now and are confirmed instantly, or (link only) the booking goes live and they pay on your link.</li>
              <li><b className="text-ink">Request only:</b> no money is taken. You accept, counter with a new price, or decline.</li>
              <li><b className="text-ink">Offline:</b> you confirm and send your payment link from the booking.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  )
}
