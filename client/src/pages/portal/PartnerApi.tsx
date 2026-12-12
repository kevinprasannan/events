import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, Plus, Receipt, RotateCw, Wallet, Webhook } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money, planName } from '../../lib/format'
import type { ApiPartner, Entitlement, MarkupType } from '../../lib/types'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, Select, Spinner } from '../../components/ui'
import { CallbackCard } from './ApiHub'
import { confirmBox } from '../../components/Dialogs'

interface Resp { partners: ApiPartner[]; entitlement: Entitlement; maxPartners: number; addon: { apiAddonEnabled: boolean; apiAddonPrepaid: number; apiAddonPayLater: number }; products: number }
interface Form { id?: number; name: string; contactEmail: string; markupType: MarkupType; markupValue: string; canBook: boolean; creditLimit: string; isActive: boolean; dailyLooks: string; maxRatio: string }

/** Give your content to partners through the API: each partner gets its own key, markup, credit and callback. Tab "Partner keys" of API & partners. */
export function PartnerApiPanel() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['api-partners'], queryFn: () => api.get<Resp>('/my-api-partners') })
  const [form, setForm] = useState<Form | null>(null)
  const [newKey, setNewKey] = useState<string | null>(null)
  const [hook, setHook] = useState<{ id: number; name: string } | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['api-partners'] })
  const buy = useMutation({ mutationFn: (payWith: 'Prepaid' | 'PayLater') => api.post('/my-portal/addon/api', { payWith }), onSuccess: refresh })
  const rotate = useMutation({ mutationFn: (id: number) => api.post<{ apiKey: string }>(`/my-api-partners/${id}/rotate`, {}), onSuccess: (r) => { setNewKey(r.apiKey); refresh() } })
  if (isLoading || !data) return <Spinner />
  const e = data.entitlement
  const base = `${window.location.origin}/api/v2/partner`

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-sm text-muted">Give your content to other portals, sub-agents' systems or apps. Each partner gets its own key, price markup, credit and callback. Their bookings come to you as orders.</p>
        {e.api && <Button onClick={() => setForm({ name: '', contactEmail: '', markupType: 'Percent', markupValue: '5', canBook: true, creditLimit: '0', isActive: true, dailyLooks: '', maxRatio: '' })}><Plus className="size-4" /> Add partner</Button>}
      </div>
      {e.apiAddonAllowed === false && !e.api ? <Notice tone="amber"><span data-channel-floor>The partner API needs the <b>{e.apiMinPlan ?? planName('PremiumPlus')}</b> plan or above. <Link to="/app/plans" className="font-semibold underline">See plans</Link></span></Notice>
        : e.apiAddonAllowed === false && e.api && !e.apiByPlan ? <Notice tone="green">Partner API add-on active until <b>{date(e.apiAddonUntil)}</b>. After that, the partner API needs the <b>{e.apiMinPlan ?? planName('PremiumPlus')}</b> plan or above.</Notice>
        : e.apiByPlan ? <Notice tone="green">Your plan includes the partner API (up to {data.maxPartners} partners). {data.products} products available to share.</Notice>
        : e.api ? <Notice tone="green">Partner API add-on active until <b>{date(e.apiAddonUntil)}</b>.</Notice>
        : <Notice tone="amber">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>The partner API isn't included in your plan.{data.addon.apiAddonEnabled && <> Add it for ₹{data.addon.apiAddonPrepaid}/30 days from your wallet (or ₹{data.addon.apiAddonPayLater} on your bill).</>}</span>
              {data.addon.apiAddonEnabled && <span className="flex gap-2">
                <Button size="sm" variant="accent" onClick={() => buy.mutate('Prepaid')} loading={buy.isPending}><Wallet className="size-3.5" /> Pay ₹{data.addon.apiAddonPrepaid}</Button>
                <Button size="sm" variant="outline" onClick={() => buy.mutate('PayLater')} loading={buy.isPending}><Receipt className="size-3.5" /> Add to bill</Button>
              </span>}
            </div>
            <ErrorNote error={buy.error} />
            {buy.error ? <Link to="/app/price-service" className="text-sm font-semibold underline">Top up your wallet</Link> : null}
          </Notice>}

      <div className="mt-5">
        {!data.partners.length ? <Empty title="No partners yet">Add a partner to create their API key.</Empty> : (
          <Card className="overflow-hidden">
            <div className="-mx-5 -my-5 overflow-x-auto">
              <table className="table">
                <thead><tr><th>Partner</th><th>Key</th><th>Markup</th><th>Booking</th><th className="text-right">Credit</th><th>Last used</th><th></th></tr></thead>
                <tbody>{data.partners.map((p) => (
                  <tr key={p.id}>
                    <td><b>{p.name}</b>{!p.isActive && <Badge tone="gray" className="ml-1">Off</Badge>}<br /><span className="text-xs text-muted">{p.contactEmail}</span></td>
                    <td className="font-mono text-xs">{p.keyPrefix}…</td>
                    <td className="text-sm">{p.markupType === 'Percent' ? `${p.markupValue}%` : money(p.markupValue)}</td>
                    <td>{p.canBook ? <Badge tone="green">Can book</Badge> : <Badge tone="gray">Read only</Badge>}</td>
                    <td className="text-right text-sm tabular-nums">{p.creditLimit > 0 ? `${money(p.creditUsed)} / ${money(p.creditLimit)}` : 'Pay offline'}</td>
                    <td className="text-xs text-muted">{p.lastUsedAt ? date(p.lastUsedAt) : 'Never'}</td>
                    <td className="whitespace-nowrap text-right">
                      <Button size="sm" variant="ghost" onClick={() => setForm({ id: p.id, name: p.name, contactEmail: p.contactEmail ?? '', markupType: p.markupType, markupValue: String(p.markupValue), canBook: p.canBook, creditLimit: String(p.creditLimit), isActive: p.isActive, dailyLooks: p.dailyLooks?.toString() ?? '', maxRatio: p.maxRatio?.toString() ?? '' })}>Edit</Button>
                      <Button size="sm" variant="ghost" title="Callback" data-partner-callback onClick={() => setHook({ id: p.id, name: p.name })}><Webhook className="size-4" /></Button>
                      <Button size="sm" variant="ghost" title="New key" onClick={async () => { if (await confirmBox('Create a new key? The old one stops working.')) rotate.mutate(p.id) }}><RotateCw className="size-4" /></Button>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Card>
        )}
      </div>

      <Card className="mt-6" title="For your partner's developer">
        <div className="space-y-2 text-sm">
          <p>Send every request with the header <code>X-Api-Key: m4tp_…</code>. Prices already include the partner's markup; your supplier's name is never shown.</p>
          <pre className="overflow-x-auto rounded-lg bg-paper p-3 text-xs">{`GET  ${base}/catalog                 products and prices
GET  ${base}/catalog/{id}            one product
GET  ${base}/catalog/{id}/rates      prices by date (date-wise products)
POST ${base}/quote                   { inventoryId, quantity, travelDate, nights }
POST ${base}/bookings                { inventoryId, quantity, travelDate, nights, customerName,
                                       customerPhone, travellers:[{name,age,gender}], externalReference }
GET  ${base}/bookings                their bookings (status, PNR when confirmed)
GET  ${base}/bookings/{reference}
POST ${base}/bookings/{reference}/cancel   { reason }`}</pre>
          <p className="text-xs text-muted">The same calls work with your own key on /api/v1/distribution. Set a callback per partner (the hook button) to send booking changes to their system.</p>
          <p className="text-xs text-muted">Limit: 120 requests per minute per key. Bookings use the partner's credit with you (or are paid to you offline when credit is 0).</p>
        </div>
      </Card>

      {hook && <Modal open onClose={() => setHook(null)} title={`Callback · ${hook.name}`}><CallbackCard partnerId={hook.id} title="Callbacks for this partner" /></Modal>}
      {form && <PartnerModal form={form} onClose={() => setForm(null)} onKey={setNewKey} />}
      <Modal open={!!newKey} onClose={() => setNewKey(null)} title="API key" size="sm">
        <Notice tone="amber">Copy this key now and send it to your partner securely. It won't be shown again.</Notice>
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-paper p-2 font-mono text-xs break-all"><KeyRound className="size-4 shrink-0" /> {newKey}</div>
        <Button className="mt-3 w-full" onClick={() => void navigator.clipboard?.writeText(newKey ?? '')}><Copy className="size-4" /> Copy key</Button>
      </Modal>
    </>
  )
}

function PartnerModal({ form, onClose, onKey }: { form: Form; onClose: () => void; onKey: (k: string) => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState(form)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((s) => ({ ...s, [k]: v }))
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, contactEmail: f.contactEmail || null, markupValue: Number(f.markupValue || 0), creditLimit: Number(f.creditLimit || 0), dailyLooks: f.dailyLooks === '' ? null : Number(f.dailyLooks), maxRatio: f.maxRatio === '' ? null : Number(f.maxRatio) }
      return f.id ? api.put(`/my-api-partners/${f.id}`, body) : api.post<{ apiKey: string }>('/my-api-partners', body)
    },
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['api-partners'] }); onClose(); if (r && typeof r === 'object' && 'apiKey' in r) onKey((r as { apiKey: string }).apiKey) },
  })
  return (
    <Modal open onClose={onClose} title={f.id ? 'Edit partner' : 'Add partner'} size="sm">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Input label="Partner name" value={f.name} onChange={(e) => set('name', e.target.value)} required />
        <Input label="Contact email" type="email" value={f.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} />
        <div className="grid grid-cols-[minmax(0,1fr)_110px] items-end gap-2">
          <Input label="Your markup for this partner" type="number" min={0} step="0.01" value={f.markupValue} onChange={(e) => set('markupValue', e.target.value)} />
          <Select value={f.markupType} onChange={(e) => set('markupType', e.target.value as MarkupType)} aria-label="Markup type"><option value="Percent">%</option><option value="Fixed">Fixed</option></Select>
        </div>
        <Input label="Credit limit" type="number" min={0} value={f.creditLimit} onChange={(e) => set('creditLimit', e.target.value)} hint="0 = bookings are paid to you offline" />
        <div className="grid grid-cols-2 gap-2">
          <Input label="API calls a day" type="number" min={0} value={f.dailyLooks} onChange={(e) => set('dailyLooks', e.target.value)} placeholder="Default" hint="Searches, items, quotes" />
          <Input label="Calls per booking" type="number" min={0} value={f.maxRatio} onChange={(e) => set('maxRatio', e.target.value)} placeholder="Default" hint="Look-to-book" />
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.canBook} onChange={(e) => set('canBook', e.target.checked)} /> Can make bookings (otherwise read only)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Active</label>
        <ErrorNote error={save.error} />
        <Button type="submit" className="w-full" loading={save.isPending}>{f.id ? 'Save' : 'Create key'}</Button>
      </form>
    </Modal>
  )
}
