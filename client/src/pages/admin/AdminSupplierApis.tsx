import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Cable, Play, Save } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Textarea } from '../../components/ui'
import { statusTone, type SupplierApiType, type SupplierConnection } from '../portal/SupplierApis'
import { AirportAdmin } from '../../components/AirportServices'
import { AirportzoAdmin } from '../../components/Airportzo'
import { Sports365Admin } from '../../components/Sports365'
import { useSearchParams } from 'react-router-dom'

interface Settings {
  enabled: boolean; minPlan: string; types: SupplierApiType[]; blockedAgencyIds: number[]; openDailySearches: number; handshakeDailySearches: number
  cacheMinutes: number; priceRiseTolerancePercent: number
}
interface AgentRow { id: number; agencyName: string; email: string }

const PLANS = [['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]

/** Admin → Supplier APIs: switch API types on one by one, plans, blocked agencies, search limits; every connection with suspend. */
export default function AdminSupplierApis() {
  const qc = useQueryClient()
  const settings = useQuery({ queryKey: ['admin', 'supplier-apis', 'settings'], queryFn: () => api.get<Settings>('/admin/supplier-apis/settings') })
  const conns = useQuery({ queryKey: ['admin', 'supplier-apis', 'connections'], queryFn: () => api.get<SupplierConnection[]>('/admin/supplier-apis/connections') })
  const agents = useQuery({ queryKey: ['admin', 'supplier-apis', 'agencies'], queryFn: async () => (await api.get<{ items: AgentRow[] }>('/admin/users?pageSize=200')).items })
  const [s, setS] = useState<Settings | null>(null)
  const [block, setBlock] = useState('')
  const [suspending, setSuspending] = useState<SupplierConnection | null>(null)
  useEffect(() => { if (settings.data) setS(settings.data) }, [settings.data])
  // ?tab=airport (alerts, to-do, All settings): open on MP4's Airssist account.
  const [params] = useSearchParams()
  const toAirport = params.get('tab') === 'airport'
  useEffect(() => { if (toAirport && s) setTimeout(() => document.getElementById('airport')?.scrollIntoView({ behavior: 'smooth' }), 200) }, [toAirport, !!s]) // eslint-disable-line react-hooks/exhaustive-deps
  // ?tab=airportzo: open on MP4's Airportzo account.
  const toAirportzo = params.get('tab') === 'airportzo'
  useEffect(() => { if (toAirportzo && s) setTimeout(() => document.getElementById('airportzo')?.scrollIntoView({ behavior: 'smooth' }), 400) }, [toAirportzo, !!s]) // eslint-disable-line react-hooks/exhaustive-deps
  // ?tab=sports365 (alerts, to-do, All settings): open on MP4's Sports Events 365 account.
  const toSports = params.get('tab') === 'sports365'
  useEffect(() => { if (toSports && s) setTimeout(() => document.getElementById('sports365')?.scrollIntoView({ behavior: 'smooth' }), 400) }, [toSports, !!s]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: (v: Settings) => api.put<Settings>('/admin/supplier-apis/settings', v),
    onSuccess: (v) => { setS(v); qc.invalidateQueries({ queryKey: ['admin', 'supplier-apis'] }) },
  })
  const resume = useMutation({
    mutationFn: (id: number) => api.post(`/admin/supplier-apis/connections/${id}/suspend`, { suspend: false, note: null }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'supplier-apis', 'connections'] }),
  })
  if (!s) return <Spinner />
  const name = (id: number) => agents.data?.find((a) => a.id === id)?.agencyName ?? `Agency #${id}`
  const setType = (code: string, patch: Partial<SupplierApiType>) => setS({ ...s, types: s.types.map((t) => (t.code === code ? { ...t, ...patch } : t)) })

  return (
    <>
      <PageHeader title="Supplier APIs" subtitle="Sellers connect their own account on the supplier APIs you switch on here. Their live fares (and Airssist airport services) show to their handshake buyers, and to every agent when the seller opens them. MP4's own Airssist and Sports Events 365 accounts are at the bottom. Separate from Price APIs." />
      <ErrorNote error={settings.error || conns.error || save.error} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Settings" action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate(s)}><Save className="size-4" /> Save</Button>}>
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Supplier APIs on</label>
            <Select label="Lowest plan that may connect an API" value={s.minPlan} onChange={(e) => setS({ ...s, minPlan: e.target.value })} hint="Opening fares to all agents always needs Premium Plus.">
              {PLANS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Daily searches: agents without handshake" type="number" min={0} value={s.openDailySearches} onChange={(e) => setS({ ...s, openDailySearches: Number(e.target.value) })} hint="Look-to-book guard. 0 = no limit." />
              <Input label="Daily searches: handshake buyers" type="number" min={0} value={s.handshakeDailySearches} onChange={(e) => setS({ ...s, handshakeDailySearches: Number(e.target.value) })} hint="0 = no limit." />
              <Input label="Keep results (minutes)" type="number" min={0} max={60} value={s.cacheMinutes} onChange={(e) => setS({ ...s, cacheMinutes: Number(e.target.value) })} hint="Same search within this time = no new call to the supplier." />
              <Input label="Allowed rise at booking (%)" type="number" min={0} max={10} step="0.1" value={s.priceRiseTolerancePercent} onChange={(e) => setS({ ...s, priceRiseTolerancePercent: Number(e.target.value) })} hint="Above this, the buyer searches again." />
            </div>
          </div>
        </Card>

        <Card title="Blocked agencies">
          <p className="mb-3 text-sm text-muted">A blocked seller's connections stop at once; a blocked buyer sees no supplier-API fares.</p>
          <div className="mb-3 flex gap-2">
            <select className="input min-w-0 flex-1" value={block} onChange={(e) => setBlock(e.target.value)} aria-label="Agency to block">
              <option value="">Choose an agency…</option>
              {(agents.data ?? []).filter((a) => !s.blockedAgencyIds.includes(a.id)).map((a) => <option key={a.id} value={a.id}>{a.agencyName} · {a.email}</option>)}
            </select>
            <Button type="button" variant="outline" disabled={!block} onClick={() => { setS({ ...s, blockedAgencyIds: [...s.blockedAgencyIds, Number(block)] }); setBlock('') }}><Ban className="size-4" /> Block</Button>
          </div>
          {s.blockedAgencyIds.length === 0 ? <p className="text-sm text-muted">None blocked.</p> : (
            <ul className="divide-y divide-line text-sm">
              {s.blockedAgencyIds.map((id) => (
                <li key={id} className="flex items-center justify-between py-2">{name(id)}
                  <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => setS({ ...s, blockedAgencyIds: s.blockedAgencyIds.filter((x) => x !== id) })}>Unblock</button></li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">Press Save on Settings to apply.</p>
        </Card>
      </div>

      <h2 className="mt-6 mb-3 text-sm font-semibold tracking-wide text-muted uppercase">API types (switch on one by one)</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        {s.types.map((t) => (
          <Card key={t.code} title={<span className="flex items-center gap-2"><Cable className="size-4" /> {t.name} <Badge tone={t.enabled ? 'green' : 'gray'}>{t.enabled ? 'On' : 'Off'}</Badge></span>}>
            {t.note && <p className="mb-3 text-sm text-muted">{t.note}</p>}
            <label className="mb-3 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={t.enabled} onChange={(e) => setType(t.code, { enabled: e.target.checked })} /> Sellers may connect {t.code}</label>
            {t.code !== 'SIMULATED' && (
              <div className="space-y-3">
                {t.code === 'SPORTS365' && <p className="text-xs text-muted">Sports Events 365 API v2: Test = the sandbox (https://api-v2.sandbox365.com), Live = production (https://api-v2.sportsevents365.com). A test server without a username / password / API key uses the simulated Sports Events 365. Also used by MP4's own account below.</p>}
                {t.code === 'AIRPORTZO' && <p className="text-xs text-muted" data-airportzo-type>Airportzo's base address ending in /ext-services. The address in their documents (https://airportzo.net.in/ext-services) is not yet confirmed as their test or live server: confirm with Airportzo. A test server without a login uses the simulated Airportzo. Airportzo may need this server's IP whitelisted. Also used by MP4's own Airportzo account below.</p>}
                {t.code === 'AIRSSIST' && <p className="text-xs text-muted">Airssist's base address ending in /public-interface/v1/. Empty on a test server = the simulated Airssist. Also used by MP4's own Airssist account below.</p>}
                <Input label="Test (UAT) address" value={t.testUrl ?? ''} onChange={(e) => setType(t.code, { testUrl: e.target.value })} />
                <Input label="Live address" value={t.liveUrl ?? ''} onChange={(e) => setType(t.code, { liveUrl: e.target.value })} hint="Empty = sellers can use test accounts only." />
              </div>
            )}
          </Card>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">Press Save on Settings to apply changes to the API types.</p>

      <h2 className="mt-6 mb-3 text-sm font-semibold tracking-wide text-muted uppercase">Connections ({conns.data?.length ?? 0})</h2>
      {conns.isLoading ? <Spinner /> : (conns.data ?? []).length === 0 ? <Notice>No seller has connected an API yet.</Notice> : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-paper text-left text-xs font-semibold tracking-wide text-muted uppercase">
              <tr><th className="px-3 py-2">Seller</th><th className="px-3 py-2">Connection</th><th className="px-3 py-2">Booking / who</th><th className="px-3 py-2">Use</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {conns.data!.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2"><p className="font-semibold">{c.seller}</p><p className="text-xs text-muted">{c.sellerPlan}</p></td>
                  <td className="px-3 py-2"><p>{c.name}</p><p className="text-xs text-muted">{c.type} · {c.environment} · {c.login}</p></td>
                  <td className="px-3 py-2 text-xs">{c.mode} · {c.audience === 'Open' ? 'all agents' : 'handshake'}</td>
                  <td className="px-3 py-2 text-xs">{c.searches} searches · {c.bookings} bookings{c.lastSearchAt && <><br />last {dateTime(c.lastSearchAt)}</>}{c.lastError && <><br /><span className="text-red-700">{c.lastError}</span></>}</td>
                  <td className="px-3 py-2"><Badge tone={statusTone(c.status)}>{c.status}</Badge>{c.adminNote && <p className="mt-1 text-xs text-muted">{c.adminNote}</p>}</td>
                  <td className="px-3 py-2 text-right">
                    {c.adminSuspended
                      ? <Button size="sm" variant="outline" loading={resume.isPending} onClick={() => resume.mutate(c.id)}><Play className="size-4" /> Resume</Button>
                      : <Button size="sm" variant="outline" onClick={() => setSuspending(c)}><Ban className="size-4" /> Suspend</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AirportAdmin />
      <AirportzoAdmin />
      <Sports365Admin />
      {suspending && <SuspendBox conn={suspending} onClose={() => { setSuspending(null); qc.invalidateQueries({ queryKey: ['admin', 'supplier-apis', 'connections'] }) }} />}
    </>
  )
}

function SuspendBox({ conn, onClose }: { conn: SupplierConnection; onClose: () => void }) {
  const [note, setNote] = useState('')
  const go = useMutation({ mutationFn: () => api.post(`/admin/supplier-apis/connections/${conn.id}/suspend`, { suspend: true, note }), onSuccess: onClose })
  return (
    <Modal open onClose={onClose} title={`Suspend ${conn.name} (${conn.seller})`}>
      <div className="space-y-3">
        <p className="text-sm text-muted">Its fares stop showing at once. The agency is told the reason.</p>
        <Textarea label="Reason" required rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorNote error={go.error} />
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" loading={go.isPending} disabled={!note.trim()} onClick={() => go.mutate()}>Suspend</Button></div>
      </div>
    </Modal>
  )
}
