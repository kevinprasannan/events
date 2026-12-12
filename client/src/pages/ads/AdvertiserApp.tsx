import { PhoneInput } from '../../components/PhoneInput'
import { useState, type FormEvent } from 'react'
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, CreditCard, LogOut, Megaphone, Pause, Pencil, Play, Plus } from 'lucide-react'
import { useAuth } from '../../auth/AuthContext'
import { api, setToken } from '../../lib/api'
import { money } from '../../lib/format'
import type { User } from '../../lib/types'
import { useCheckout } from '../../components/Checkout'
import { Button, Card, Empty, ErrorNote, Input, Notice, PageHeader, Spinner } from '../../components/ui'
import { CampaignForm, CampaignRow, ReportView, draftBody, draftFrom, newDraft, type AdCampaign, type AdReport, type CampaignDraft } from '../../components/Ads'
import { Logo } from '../../layouts/PublicLayout'

/** Advertisers' own area (/ads): sign up, create campaigns, pay by Razorpay, wait for approval, see views and clicks. */
export default function AdvertiserApp() {
  const { user, loading, signOut } = useAuth()
  if (loading) return <Spinner />
  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <Link to="/"><Logo className="h-8" /></Link>
          <span className="flex items-center gap-1 rounded-full bg-accent-light px-2.5 py-1 text-xs font-bold text-accent"><Megaphone className="size-3.5" /> Advertise</span>
          {user?.role === 'Advertiser' && <div className="ml-auto flex items-center gap-3 text-sm"><span className="font-semibold">{user.agencyName}</span><button type="button" onClick={() => signOut('user')} className="flex items-center gap-1 text-muted hover:text-ink"><LogOut className="size-4" /> Log out</button></div>}
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Routes>
          <Route path="register" element={<Register />} />
          <Route path="*" element={!user ? <Navigate to="/ads/register" replace /> : user.role !== 'Advertiser' ? <Empty title="This area is for advertisers">Log in with an advertiser account, or sign up as an advertiser.</Empty> : (
            <Routes>
              <Route index element={<Campaigns />} />
              <Route path="new" element={<Editor />} />
              <Route path=":id" element={<Editor />} />
              <Route path=":id/report" element={<Report />} />
            </Routes>
          )} />
        </Routes>
      </main>
    </div>
  )
}

function Register() {
  const { user, signIn, openLogin } = useAuth()
  const nav = useNavigate()
  const s = useQuery({ queryKey: ['ads-public'], queryFn: () => api.get<{ enabled: boolean; selfService: boolean; cpm: number; cpc: number; flatCityWeek: number; flatStateWeek: number; flatCountryWeek: number; minBudget: number }>('/ads/settings/public') })
  const [f, setF] = useState({ company: '', name: '', email: '', phone: '', password: '', city: '' })
  const m = useMutation({
    mutationFn: async () => { const r = await api.post<{ token: string }>('/ads/register', f); setToken(r.token); return r },
    onSuccess: async (r) => { const me = await api.get<User>('/auth/me'); signIn(r.token, me); nav('/ads/new') },
  })
  if (user?.role === 'Advertiser') return <Navigate to="/ads" replace />
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <div>
        <h1 className="text-3xl font-bold">Advertise to travellers at the right place</h1>
        <p className="mt-3 text-muted">Put your hotel, restaurant, tour, SIM card or forex offer on the e-tickets, vouchers, booking messages and agency websites of travellers heading to your city.</p>
        <ul className="mt-5 space-y-2 text-sm">
          <li>• Choose countries, states or cities: travellers to Goa see Goa offers.</li>
          <li>• Pay per 1,000 views, per click, or a flat weekly price.</li>
          <li>• Pay online, we check your ad, it goes live. Watch views and clicks.</li>
        </ul>
        {s.data && <Card className="mt-5"><p className="text-sm font-semibold">Rates</p><p className="text-sm text-muted">{money(s.data.cpm)} per 1,000 views · {money(s.data.cpc)} per click · flat from {money(s.data.flatCityWeek)} per city per week · minimum budget {money(s.data.minBudget)}</p></Card>}
      </div>
      {s.data && !s.data.selfService ? <Notice tone="amber">Online sign-up is closed right now. Contact us to advertise.</Notice> : (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate() }} className="space-y-3 rounded-2xl border border-line bg-white p-6">
          <h2 className="text-lg font-bold">Create an advertiser account</h2>
          <Input label="Company" value={f.company} onChange={set('company')} required />
          <div className="grid gap-3 sm:grid-cols-2"><Input label="Your name" value={f.name} onChange={set('name')} required /><PhoneInput label="Phone" value={f.phone} onChange={(v) => set('phone')({ target: { value: v } })} required /></div>
          <Input label="Email" type="email" value={f.email} onChange={set('email')} required />
          <div className="grid gap-3 sm:grid-cols-2"><Input label="Password (8+ characters)" type="password" value={f.password} onChange={set('password')} required /><Input label="City" value={f.city} onChange={set('city')} /></div>
          <ErrorNote error={m.error} />
          <Button type="submit" className="w-full" loading={m.isPending}>Sign up and create an ad</Button>
          <p className="text-center text-sm text-muted">Already advertising? <button type="button" onClick={openLogin} className="font-semibold text-brand underline">Log in</button></p>
        </form>
      )}
    </div>
  )
}

function Campaigns() {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['ads-mine'], queryFn: () => api.get<AdCampaign[]>('/ads/mine') })
  const act = useMutation({ mutationFn: ({ id, a }: { id: number; a: 'pause' | 'resume' }) => api.post(`/ads/mine/${id}/${a}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['ads-mine'] }) })
  const checkout = useCheckout(() => void qc.invalidateQueries({ queryKey: ['ads-mine'] }))
  return (
    <>
      <PageHeader title="My campaigns" subtitle="Create an ad, pay, and it goes live once we approve it." action={<Link to="/ads/new"><Button><Plus className="size-4" /> New campaign</Button></Link>} />
      <ErrorNote error={list.error || act.error} />
      {list.isLoading ? <Spinner /> : !list.data?.length ? <Empty title="No campaigns yet" action={<Link to="/ads/new"><Button><Plus className="size-4" /> Create your first ad</Button></Link>}>Your ads, their views and clicks appear here.</Empty> : (
        <div className="space-y-2">{list.data.map((c) => (
          <CampaignRow key={c.id} c={c}>
            <div className="flex gap-1">
              {(['Draft', 'PendingPayment', 'Rejected'] as const).includes(c.status as 'Draft') && <Link to={`/ads/${c.id}`}><Button size="sm" variant="outline"><Pencil className="size-3.5" /></Button></Link>}
              {(c.status === 'Draft' || c.status === 'PendingPayment' || (c.status === 'Rejected' && c.paid < c.budget)) && <Button size="sm" variant="accent" loading={checkout.busy} onClick={() => void checkout.start('/payments/ad-checkout', { campaignId: c.id })}><CreditCard className="size-3.5" /> Pay {money(c.budget - c.paid)}</Button>}
              {c.status === 'Active' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: c.id, a: 'pause' })}><Pause className="size-3.5" /></Button>}
              {c.status === 'Paused' && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: c.id, a: 'resume' })}><Play className="size-3.5" /></Button>}
              <Link to={`/ads/${c.id}/report`}><Button size="sm" variant="ghost"><BarChart3 className="size-4" /></Button></Link>
            </div>
          </CampaignRow>
        ))}</div>
      )}
      {checkout.element}
    </>
  )
}

function Editor() {
  const { id } = useParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['ads-mine'], queryFn: () => api.get<AdCampaign[]>('/ads/mine'), enabled: !!id })
  const [d, setD] = useState<CampaignDraft | null>(id ? null : newDraft())
  const existing = list.data?.find((c) => c.id === Number(id))
  if (id && existing && !d) setD(draftFrom(existing))
  const save = useMutation({
    mutationFn: () => (id ? api.put<AdCampaign>(`/ads/mine/${id}`, draftBody(d!, false)) : api.post<AdCampaign>('/ads/mine', draftBody(d!, false))),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ads-mine'] }); nav('/ads') },
  })
  if (!d) return <Spinner />
  return (
    <>
      <PageHeader title={id ? 'Edit campaign' : 'New campaign'} subtitle="Save it, then pay to send it for approval." />
      <CampaignForm value={d} onChange={setD} onSubmit={() => save.mutate()} busy={save.isPending} error={save.error} submitLabel="Save campaign" />
    </>
  )
}

function Report() {
  const { id } = useParams()
  const r = useQuery({ queryKey: ['ads-report', id], queryFn: () => api.get<AdReport>(`/ads/mine/report?campaign=${id}&days=90`) })
  return (
    <>
      <PageHeader title="Campaign report" subtitle="Last 90 days" action={<Link to="/ads" className="text-sm font-semibold text-brand underline">All campaigns</Link>} />
      {r.data ? <ReportView r={r.data} /> : r.isLoading ? <Spinner /> : <ErrorNote error={r.error} />}
    </>
  )
}
