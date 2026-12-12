import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, KeyRound, ShieldAlert, XCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { GoogleMapsCard } from '../../components/GoogleMapsAdmin'
import { Badge, Button, Card, ErrorNote, Input, Notice, PageHeader, Select, Spinner } from '../../components/ui'
import { brandName } from '../../lib/brand'

interface KeyField { value?: string | null; set: boolean; last4?: string | null; source: 'screen' | 'server' | 'none' }
interface KeysView {
  paymentProvider: KeyField; razorpayKeyId: KeyField; razorpayKeySecret: KeyField; razorpayWebhookSecret: KeyField; paytmMid: KeyField; paytmMerchantKey: KeyField
  paytmWebsite: KeyField; paytmLive: boolean; ocrProvider: KeyField; geminiApiKey: KeyField; geminiModel: KeyField; effectivePayments: string; effectiveOcr: string; webhookUrl: string
}
type Draft = Record<string, string | boolean | undefined>

const SOURCE: Record<string, string> = { screen: 'saved here', server: 'from server settings', none: 'not set' }

/** Admin → Keys & Gateways (Super admin): MP4's own payment gateway and the document scanner key. Secrets are never shown again. */
export default function AdminKeys() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'keys'], queryFn: () => api.get<KeysView>('/admin/keys'), retry: false })
  const [d, setD] = useState<Draft>({})
  const [test, setTest] = useState<Record<string, { ok: boolean; message: string }>>({})
  const save = useMutation({ mutationFn: () => api.put<KeysView>('/admin/keys', d), onSuccess: (r) => { qc.setQueryData(['admin', 'keys'], r); setD({}); void qc.invalidateQueries({ queryKey: ['payments', 'config'] }) } })
  const run = useMutation({
    mutationFn: ({ kind, body }: { kind: string; body: object }) => api.post<{ ok: boolean; message: string }>(`/admin/keys/test/${kind}`, body).then((r) => ({ kind, r })),
    onSuccess: ({ kind, r }) => setTest((t) => ({ ...t, [kind]: r })),
  })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <><PageHeader title="Keys & Gateways" /><ErrorNote error={q.error} /></>
  const k = q.data
  const set = (key: string, v: string | boolean) => setD((x) => ({ ...x, [key]: v }))
  const str = (key: string) => (typeof d[key] === 'string' ? (d[key] as string) : undefined)
  const provider = str('paymentProvider') ?? (k.paymentProvider.value || 'Off')
  const ocrProv = str('ocrProvider') ?? (k.ocrProvider.value || 'Off')
  const Src = ({ f }: { f: KeyField }) => <span className="text-[11px] text-muted">{f.set ? `${f.last4 ? `ends ${f.last4} · ` : ''}${SOURCE[f.source]}` : 'not set'}</span>
  const Secret = ({ name, label, f, hint }: { name: string; label: string; f: KeyField; hint?: string }) => (
    <div>
      <Input label={label} type="password" autoComplete="new-password" placeholder={f.set ? '•••••••• (leave empty to keep)' : 'Paste the key'} value={str(name) ?? ''} onChange={(e) => set(name, e.target.value)} hint={hint} />
      <div className="mt-0.5 flex items-center gap-2"><Src f={f} />{f.source === 'screen' && <button type="button" className="text-[11px] font-semibold text-red-700 underline" onClick={() => set(name, '')}>Remove from screen</button>}</div>
    </div>
  )
  const Result = ({ kind }: { kind: string }) => test[kind] ? <p className={`flex items-center gap-1 text-sm ${test[kind].ok ? 'text-emerald-700' : 'text-red-700'}`}>{test[kind].ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}{test[kind].message}</p> : null
  const dirty = Object.keys(d).length > 0
  return (
    <>
      <PageHeader title="Keys & Gateways" subtitle={`${brandName()}'s own payment gateway and the document scanner. Keys saved here are encrypted and win over the server settings; remove one to fall back to the server.`} />
      <div className="mb-4"><Notice tone="amber"><ShieldAlert className="mr-1 inline size-4" />Only Super admins see this page. Secrets are never shown again after saving, only their last 4 characters. Never send keys by chat or email.</Notice></div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><KeyRound className="size-4" /> Payment gateway ({brandName()})</span>} action={<Badge tone={k.effectivePayments ? 'green' : 'gray'}>{k.effectivePayments || 'Off'}</Badge>}>
          <div className="space-y-3">
            <Select label="Gateway" value={provider} onChange={(e) => set('paymentProvider', e.target.value)}>
              <option value="Off">Off (offline payments only)</option><option value="Razorpay">Razorpay</option><option value="Paytm">Paytm</option>{k.paymentProvider.value === 'Simulated' && <option value="Simulated">Simulated (testing)</option>}
            </Select>
            <p className="-mt-2 text-[11px] text-muted">{SOURCE[k.paymentProvider.source]}</p>
            {provider === 'Razorpay' && <>
              <div><Input label="Key ID" placeholder="rzp_live_..." value={str('razorpayKeyId') ?? k.razorpayKeyId.value ?? ''} onChange={(e) => set('razorpayKeyId', e.target.value)} /><Src f={k.razorpayKeyId} /></div>
              <Secret name="razorpayKeySecret" label="Key Secret" f={k.razorpayKeySecret} />
              <Secret name="razorpayWebhookSecret" label="Webhook secret" f={k.razorpayWebhookSecret} hint={`Razorpay webhook URL: ${k.webhookUrl}`} />
              <div className="flex flex-wrap items-center gap-3"><Button type="button" size="sm" variant="outline" loading={run.isPending} onClick={() => run.mutate({ kind: 'razorpay', body: { keyId: str('razorpayKeyId') ?? null, secret: str('razorpayKeySecret') ?? null } })}>Test keys</Button><Result kind="razorpay" /></div>
            </>}
            {provider === 'Paytm' && <>
              <div><Input label="MID" value={str('paytmMid') ?? k.paytmMid.value ?? ''} onChange={(e) => set('paytmMid', e.target.value)} /><Src f={k.paytmMid} /></div>
              <Secret name="paytmMerchantKey" label="Merchant key" f={k.paytmMerchantKey} />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Website" value={str('paytmWebsite') ?? k.paytmWebsite.value ?? 'DEFAULT'} onChange={(e) => set('paytmWebsite', e.target.value)} />
                <Select label="Mode" value={String(d.paytmLive ?? k.paytmLive)} onChange={(e) => set('paytmLive', e.target.value === 'true')}><option value="true">Live</option><option value="false">Staging (test)</option></Select>
              </div>
            </>}
            <p className="text-xs text-muted">Agencies' own gateways (their Razorpay / Paytm for their sales) are added by each agency under Receive payments.</p>
          </div>
        </Card>

        <Card title={<span className="flex items-center gap-2"><KeyRound className="size-4" /> Document scanner (OCR)</span>} action={<Badge tone={k.effectiveOcr ? 'green' : 'gray'}>{k.effectiveOcr || 'Off'}</Badge>}>
          <div className="space-y-3">
            <Select label="Engine" value={ocrProv} onChange={(e) => set('ocrProvider', e.target.value)}>
              <option value="Off">Off</option><option value="Gemini">Google Gemini</option>{k.ocrProvider.value === 'Simulated' && <option value="Simulated">Simulated (testing)</option>}
            </Select>
            {ocrProv === 'Gemini' && <>
              <p className="text-sm">Gemini API key: {k.geminiApiKey.set ? 'saved' : 'not set'}. AI keys (Gemini and Claude) are kept together in <Link to="/admin/ai" className="font-semibold text-brand">Admin → System → AI</Link>.</p>
              <div><Input label="Model" placeholder="gemini-2.5-flash" value={str('geminiModel') ?? k.geminiModel.value ?? ''} onChange={(e) => set('geminiModel', e.target.value)} /><Src f={k.geminiModel} /></div>
              <div className="flex flex-wrap items-center gap-3"><Button type="button" size="sm" variant="outline" loading={run.isPending} onClick={() => run.mutate({ kind: 'gemini', body: { secret: str('geminiApiKey') ?? null } })}>Test key</Button><Result kind="gemini" /></div>
            </>}
            <p className="text-xs text-muted">Price, free scans, limits and whether agencies may use their own key: Admin → Payments & payouts → Document scanner.</p>
          </div>
        </Card>
      </div>
      <ErrorNote error={save.error} />
      <div className="mt-5 flex items-center gap-3">
        <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>Save keys</Button>
        {dirty && <Button variant="outline" onClick={() => setD({})}>Discard changes</Button>}
      </div>
      <GoogleMapsCard />
    </>
  )
}
