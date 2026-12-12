import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { money } from '../../lib/format'
import { Button, Card, ErrorNote, Input, Notice, PageHeader, Select, Spinner, Stat } from '../../components/ui'

interface Rates { currency: string; fuelPerLitre: number; kmPerLitre: number; foodPerPersonDay: number; hotelBudget: number; hotelMid: number; hotelPremium: number; activityPerPerson: number; otherPercent: number }
interface Settings {
  enabled: boolean; agents: boolean; public: boolean; sites: boolean; google: boolean; googleDailyLimit: number; agencyDaily: number; publicIpDaily: number; siteIpDaily: number; platformDaily: number
  pricing: string; freePlans: string[]; price: number; priceUnit: string; matchListings: boolean; productRequest: boolean; package: boolean; maxDays: number; maxStopsPerDay: number; rates: Record<string, Rates>
}
interface Stats { tripsAgent: number; tripsPublic: number; tripsSite: number; createdToday: number; aiToday: number; googleToday: number; googleSharedToday: number; googleSharedLimit: number; chargedThisMonth: number; mapsSource: string; aiSimulated: boolean; aiWhy?: string | null }
const PLANS = [['Basic', 'Basic'], ['BasicPlus', 'Basic Plus'], ['Premium', 'Premium'], ['PremiumPlus', 'Premium Plus'], ['PremiumPlusApi', 'Premium Plus API']]
const MAPS: Record<string, string> = { google: 'Google Maps (server key)', simulated: 'Simulated (test)', list: 'Own place list (no key / off)' }

/** Admin → Settings → All settings → AI Travel Planner (27 Nov 2026): every switch, limit, price and default rate. Super admin saves. */
export default function AdminPlanner() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-planner'], queryFn: () => api.get<Settings>('/admin/planner/settings') })
  const st = useQuery({ queryKey: ['admin-planner-stats'], queryFn: () => api.get<Stats>('/admin/planner/stats') })
  const [f, setF] = useState<Settings | null>(null)
  useEffect(() => { if (q.data) setF(q.data) }, [q.data])
  const save = useMutation({ mutationFn: () => api.put<Settings>('/admin/planner/settings', f), onSuccess: (s) => { qc.setQueryData(['admin-planner'], s); setF(s) } })
  if (!f) return <Spinner />
  const s = st.data
  const chk = (k: keyof Settings, label: string, hint?: string) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 accent-brand" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} data-planner-setting={k} />
      <span><b className="font-semibold">{label}</b>{hint && <span className="block text-xs text-muted">{hint}</span>}</span></label>
  )
  const num = (k: keyof Settings, label: string, hint?: string) => <Input label={label} hint={hint} type="number" min={0} value={f[k] as number} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} />
  const rate = (m: string, k: keyof Rates, label: string) => (
    <Input label={label} type="number" min={0} step="any" value={f.rates[m]?.[k] as number ?? 0} onChange={(e) => setF({ ...f, rates: { ...f.rates, [m]: { ...f.rates[m], [k]: Number(e.target.value) } } })} />
  )
  return (
    <div className="space-y-5">
      <PageHeader title="AI Travel Planner" subtitle="Trips planned from plain words for agents, the public website and agency websites: switches, daily limits, pricing, budget rates and listing links." />
      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Trips (agents / public / websites)" value={`${s.tripsAgent} / ${s.tripsPublic} / ${s.tripsSite}`} />
          <Stat label="Today: plans / assistant" value={`${s.createdToday} / ${s.aiToday}`} />
          <Stat label="Google calls today (planner)" value={s.googleToday} hint={`All Google calls: ${s.googleSharedToday} of ${s.googleSharedLimit || 'no limit'}`} />
          <Stat label="Charged this month" value={money(s.chargedThisMonth, 'INR')} />
        </div>
      )}
      {s && <Notice tone={s.mapsSource === 'list' ? 'amber' : 'brand'}>Places and routes now: <b>{MAPS[s.mapsSource] ?? s.mapsSource}</b>. AI: {s.aiSimulated ? 'simulated (rules)' : s.aiWhy ?? 'on'} (provider, model and caps of the "AI Travel Planner" feature are on <Link to="/admin/ai" className="font-semibold underline">Admin → AI</Link>; Google keys on <Link to="/admin/keys" className="font-semibold underline">Keys & Gateways</Link>; the key needs Maps JavaScript API, Places API (New) and Routes API).</Notice>}
      <Card title="Who can use it">
        <div className="grid gap-3 sm:grid-cols-2">
          {chk('enabled', 'AI Travel Planner on')}
          {chk('agents', 'Agents (portal and staff logins)')}
          {chk('public', 'Public website visitors', 'Plan freely; saving needs a name and mobile; "Send as an enquiry" goes to MP4 support.')}
          {chk('sites', 'Agency websites', 'Travellers plan on /p/{slug}/planner; saving sends the trip to that agency\'s CRM.')}
        </div>
      </Card>
      <Card title="Limits a day">
        <div className="grid gap-3 sm:grid-cols-3">
          {num('agencyDaily', 'AI plans + answers per agency', '0 = no limit')}
          {num('publicIpDaily', 'Per public visitor (IP)')}
          {num('siteIpDaily', 'Per agency-website visitor (IP)')}
          {num('platformDaily', 'Whole platform')}
          {num('googleDailyLimit', 'Planner Google calls', 'On top of the shared Google daily limit.')}
          {num('maxDays', 'Longest trip (days)')}
          {num('maxStopsPerDay', 'Most stops a day')}
        </div>
        <div className="mt-3">{chk('google', 'Use Google Maps when a key is set', 'Off = our own place list and estimated distances only (no Google cost).')}</div>
      </Card>
      <Card title="Pricing for agencies">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Mode" value={f.pricing} onChange={(e) => setF({ ...f, pricing: e.target.value })} data-planner-setting="pricing">
            <option value="free">Free within the limits</option><option value="paid">Paid (plans below pay from the wallet)</option>
          </Select>
          <Input label="Price (INR)" type="number" min={0} value={f.price} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} />
          <Select label="Per" value={f.priceUnit} onChange={(e) => setF({ ...f, priceUnit: e.target.value })}><option value="trip">New trip</option><option value="month">Month (first use)</option></Select>
        </div>
        <p className="mt-3 mb-1 text-sm font-semibold">Plans that include it free</p>
        <div className="flex flex-wrap gap-3">{PLANS.map(([k, l]) => (
          <label key={k} className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-brand" checked={f.freePlans.includes(k)} onChange={(e) => setF({ ...f, freePlans: e.target.checked ? [...f.freePlans, k] : f.freePlans.filter((x) => x !== k) })} /> {l}</label>
        ))}</div>
        <p className="mt-2 text-xs text-muted">Charged from Wallet & Services ("AI Travel Planner" on the statement). AI requests also follow Admin → AI → free quota and booking credits when that is on.</p>
      </Card>
      <Card title="Listing links">
        <div className="grid gap-3 sm:grid-cols-3">
          {chk('matchListings', 'Matching listings', 'Hotels, sightseeing, activities, cars and packages near each day, at the viewer\'s own price and visibility.')}
          {chk('productRequest', 'Send as a product request', 'Agents: fills the normal request form (its fee rules apply).')}
          {chk('package', 'Save as a holiday package', 'Selling agencies: a Paused, private draft in the package builder.')}
        </div>
      </Card>
      <Card title="Budget estimate: default rates">
        <div className="space-y-4">
          {(['IN', 'AE', 'US'] as const).map((m) => (
            <div key={m}>
              <p className="mb-1 text-sm font-semibold">{m === 'IN' ? 'India (INR)' : m === 'AE' ? 'UAE (AED)' : 'USA (USD)'}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {rate(m, 'fuelPerLitre', 'Fuel per litre')}{rate(m, 'kmPerLitre', 'Km per litre')}{rate(m, 'foodPerPersonDay', 'Food per person a day')}{rate(m, 'activityPerPerson', 'Entry per person per stop')}
                {rate(m, 'hotelBudget', 'Hotel a night: budget')}{rate(m, 'hotelMid', 'Hotel a night: standard')}{rate(m, 'hotelPremium', 'Hotel a night: premium')}{rate(m, 'otherPercent', 'Other %')}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <ErrorNote error={save.error} />
      <Button onClick={() => save.mutate()} loading={save.isPending} data-planner-admin-save>Save settings</Button>
    </div>
  )
}
