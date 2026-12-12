import { useState } from 'react'
import { Link, Route, Routes, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Printer, Sparkles } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { PageHero } from '../../components/PageHero'
import { ErrorNote, PageHeader, Spinner, Tabs } from '../../components/ui'
import { NewTripForm, RememberedTrips, TripList } from '../../components/planner/PlannerHome'
import { PlannerWorkspace } from '../../components/planner/PlannerWorkspace'
import { PlannerMap } from '../../components/planner/PlannerMap'
import { KIND_LABEL, dayColor, hm, plannerHome, type PlanSummary, type PlanTrip, type PlannerCtx } from '../../components/planner/plannerApi'

/**
 * AI Travel Planner pages (owner, 27 Nov 2026: "like Google travel planner"): agents (/app/planner), the MP4 public website (/planner),
 * agency websites (/p/{slug}/planner) and the print / PDF page (/planner/print/{key}).
 */
const AGENT: PlannerCtx = { channel: 'agent' }
const PUBLIC: PlannerCtx = { channel: 'public' }

export function AgentPlannerPage() {
  const [scope, setScope] = useState<'mine' | 'website'>('mine')
  const q = useQuery({ queryKey: ['planner-trips', scope], queryFn: () => api.get<PlanSummary[]>(`/planner/trips?scope=${scope}`) })
  return (
    <div className="space-y-5">
      <PageHeader title="AI Trip Planner" subtitle="Describe a trip in plain words: the AI plans it day by day with real places, the route on a map and a budget estimate. Then match it with listings, send it as a product request or save it as a package." />
      <NewTripForm ctx={AGENT} />
      <Tabs value={scope} onChange={setScope} tabs={[{ value: 'mine', label: 'My trips' }, { value: 'website', label: 'From my website' }]} />
      <TripList ctx={AGENT} trips={q.data} loading={q.isLoading} empty={scope === 'website' ? 'Trips your website visitors plan and send you appear here (and as CRM leads).' : undefined} />
    </div>
  )
}

export function AgentPlannerTrip() {
  const { key } = useParams()
  return (
    <div className="space-y-3">
      <Link to="/app/planner" className="inline-flex items-center gap-1 text-sm font-semibold text-brand"><ArrowLeft className="size-4" /> All trips</Link>
      <PlannerWorkspace ctx={AGENT} tripKey={key!} />
    </div>
  )
}

export function PublicPlannerPage() {
  return (
    <>
      <PageHero eyebrow="AI Travel Planner" icon={<Sparkles className="size-3.5" />} title="Plan your trip in plain words" size="sm"
        text="Tell us where you want to go: the AI plans each day with real places, the route on a map and a budget estimate. Change anything, then send it to us to book." />
      <div className="relative mx-auto -mt-6 max-w-4xl space-y-6 px-4 pb-16">
        <NewTripForm ctx={PUBLIC} />
        <RememberedTrips ctx={PUBLIC} />
        <p className="text-xs text-muted">The planner suggests; prices and availability are confirmed only when you book with an agency on Marketplace4Travel.</p>
      </div>
    </>
  )
}

export function PublicPlannerTrip() {
  const { key } = useParams()
  return (
    <div className="mx-auto max-w-7xl space-y-3 px-4 py-6">
      <Link to="/planner" className="inline-flex items-center gap-1 text-sm font-semibold text-brand"><ArrowLeft className="size-4" /> Plan another trip</Link>
      <PlannerWorkspace ctx={PUBLIC} tripKey={key!} />
    </div>
  )
}

/** Agency website: /p/{slug}/planner and /p/{slug}/planner/{key}. */
export function SitePlanner({ slug, base }: { slug: string; base: string }) {
  const ctx: PlannerCtx = { channel: 'site', slug, siteBase: base }
  return (
    <Routes>
      <Route index element={
        <div className="mx-auto max-w-3xl space-y-5">
          <div><h1 className="text-2xl font-bold">Plan your trip</h1><p className="text-sm text-muted">Describe your trip: we plan each day with real places, the route and a budget estimate. Send it to us and we will call you back.</p></div>
          <NewTripForm ctx={ctx} />
          <RememberedTrips ctx={ctx} />
        </div>
      } />
      <Route path=":key" element={<SiteTrip ctx={ctx} />} />
      <Route path="print/:key" element={<PlannerPrint />} />
    </Routes>
  )
}
function SiteTrip({ ctx }: { ctx: PlannerCtx }) {
  const { key } = useParams()
  return (
    <div className="space-y-3">
      <Link to={plannerHome(ctx)} className="inline-flex items-center gap-1 text-sm font-semibold underline">Plan another trip</Link>
      <PlannerWorkspace ctx={ctx} tripKey={key!} />
    </div>
  )
}

/** Print / Save as PDF: map, day plan, stays and the budget estimate. */
export function PlannerPrint() {
  const { key } = useParams()
  const q = useQuery({ queryKey: ['planner-print', key], queryFn: () => api.get<PlanTrip>(`/planner/print/${key}`), retry: false })
  if (q.isLoading) return <div className="p-10"><Spinner /></div>
  const t = q.data
  if (!t) return <div className="p-6"><ErrorNote error={q.error ?? new Error('Trip not found.')} /></div>
  const s = t.settings
  return (
    <div className="min-h-screen bg-gray-100 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 px-4 print:hidden">
        <p className="text-sm text-gray-600">Use <b>Print → Save as PDF</b> to download.</p>
        <button onClick={() => window.print()} className="flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white" data-planner-print-btn><Printer className="size-4" /> Print / Save PDF</button>
      </div>
      <article className="mx-auto max-w-[210mm] bg-white p-6 text-[13px] leading-relaxed text-gray-900 shadow sm:p-8 print:max-w-none print:p-0 print:shadow-none" data-planner-print-page>
        <h1 className="text-2xl font-bold">{t.title}</h1>
        <p className="mt-1 text-gray-600">
          {[s.start ? `From ${s.start}` : null, `${t.days.length} days`, `${s.adults} adults${s.children ? `, ${s.children} children` : ''}`, s.startDate ? date(s.startDate) : null,
            `${t.totalKm.toLocaleString()} km, about ${hm(t.totalDriveMin)} driving`].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-4 break-inside-avoid"><PlannerMap trip={t} height={320} /></div>
        {t.days.map((d) => (
          <section key={d.day} className="mt-5 break-inside-avoid">
            <h2 className="border-b-2 pb-1 text-base font-bold" style={{ borderColor: dayColor(d.day) }}>Day {d.day}{d.date ? ` · ${date(d.date)}` : ''}{d.title ? `: ${d.title}` : ''}</h2>
            {d.notes && <p className="mt-1 text-gray-600">{d.notes}</p>}
            <ol className="mt-2 space-y-1">
              {d.from && <li className="text-gray-500">Leave {d.from.name}</li>}
              {d.stops.map((x, i) => (
                <li key={x.id}><b>{i + 1}. {x.place.name}</b> <span className="text-gray-500">({KIND_LABEL[x.kind] ?? x.kind}, about {hm(x.minutes)}{x.legKm != null ? `; ${Math.round(x.legKm)} km / ${hm(x.legMin)} to get there` : ''})</span>{x.place.address ? <span className="block text-xs text-gray-500">{x.place.address}</span> : null}</li>
              ))}
              {d.to && <li className="text-gray-500">{d.hotel && d.to.id === d.hotel.id ? 'Stay' : 'End'}: {d.to.name}{d.endKm != null ? ` (${Math.round(d.endKm)} km)` : ''}</li>}
            </ol>
            <p className="mt-1 text-xs text-gray-500">Driving {Math.round(d.km)} km, about {hm(d.driveMin)}.</p>
          </section>
        ))}
        <section className="mt-6 break-inside-avoid">
          <h2 className="border-b pb-1 text-base font-bold">Budget estimate</h2>
          <table className="mt-2 w-full"><tbody>
            {t.budget.lines.map((l) => <tr key={l.key}><td className="py-0.5">{l.label}</td><td className="py-0.5 text-right">{money(l.amount, t.budget.currency)}</td></tr>)}
            <tr className="font-bold"><td className="border-t pt-1">Estimated total</td><td className="border-t pt-1 text-right">{money(t.budget.total, t.budget.currency)}</td></tr>
          </tbody></table>
          <p className="mt-2 text-xs text-gray-500">{t.budget.note} Drive times and distances are estimates. Planned with the network4Travel AI Travel Planner.</p>
        </section>
      </article>
    </div>
  )
}
