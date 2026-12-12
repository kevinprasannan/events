// Settings → All settings → Trip & payment tracker (owner, 29 Nov 2026): a tool being built separately for holidays: payment collection after
// booking, traveller details before the trip, vouchers, live tracking, guidance and support for the whole trip. Here: what it does + the
// agency's on / off switch (only when MP4 has it on for the agency's plan); "Open the tracker" once MP4 adds its address.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarCheck, ExternalLink, FileText, Headset, MapPinned, Wallet } from 'lucide-react'
import { api } from '../../lib/api'
import { Card, ErrorNote, Notice, PageHeader, Spinner } from '../../components/ui'
import { CATEGORY_MAP } from '../../lib/categories'
import type { InventoryCategory } from '../../lib/types'
import { brandName } from '../../lib/brand'

interface View { available: boolean; whyNot?: string | null; on: boolean; appUrl?: string | null; note?: string | null; ready: boolean; products?: string[] | null; priceText?: string | null }

export const TRIP_TRACKER_FEATURES = [
  { icon: Wallet, title: 'Payment collection after booking', text: 'Instalments and balance due, reminders, what is paid and what is still due for each holiday booking.' },
  { icon: CalendarCheck, title: 'Traveller details before the trip', text: 'Passports, rooming, meal and other preferences collected from travellers before departure.' },
  { icon: FileText, title: 'Vouchers and trip documents', text: 'Hotel, transfer and activity vouchers and the day-by-day plan, in one place for the traveller.' },
  { icon: MapPinned, title: 'Live trip tracking and guidance', text: 'Where the trip is today, what comes next, pick-up times and guidance on the way.' },
  { icon: Headset, title: 'Support during the whole trip', text: 'The traveller reaches your team quickly while travelling; you see who needs help.' },
]

export default function TripTrackerPage() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['trip-tracker'], queryFn: () => api.get<View>('/trip-tracker') })
  const save = useMutation({ mutationFn: (on: boolean) => api.put('/trip-tracker', { on }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['trip-tracker'] }) })
  const v = q.data
  return (
    <div data-trip-tracker>
      <PageHeader title="Trip & payment tracker" subtitle="For holidays after booking: collect payments, get traveller details before the trip, share vouchers, and guide and support travellers through the whole trip." />
      {!v ? <Spinner /> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card title="What it does">
            <ul className="space-y-3">
              {TRIP_TRACKER_FEATURES.map((f) => (
                <li key={f.title} className="flex gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><f.icon className="h-4.5 w-4.5" /></span>
                  <div><p className="font-semibold">{f.title}</p><p className="text-sm text-muted">{f.text}</p></div>
                </li>
              ))}
            </ul>
          </Card>
          <div className="space-y-4">
            <Card title="For your agency">
              {!v.available ? <Notice tone="amber">{v.whyNot}</Notice> : (
                <div className="space-y-3">
                  <label className="flex items-center justify-between gap-3 rounded-xl border border-line p-3">
                    <span><b>Trip & payment tracker</b><br /><span className="text-xs text-muted">{v.on ? 'On for your agency' : 'Off'}</span></span>
                    <button type="button" role="switch" aria-checked={v.on} data-trip-tracker-switch disabled={save.isPending} onClick={() => save.mutate(!v.on)}
                      className={`relative h-7 w-12 shrink-0 rounded-full transition ${v.on ? 'bg-brand' : 'bg-line'}`}>
                      <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${v.on ? 'left-[1.375rem]' : 'left-0.5'}`} />
                    </button>
                  </label>
                  <ErrorNote error={save.error} />
                  {v.on && (v.appUrl
                    ? <a href={v.appUrl} target="_blank" rel="noopener noreferrer" className="hx-btn inline-flex items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-on-brand" data-trip-tracker-open>Open the tracker <ExternalLink className="h-4 w-4" /></a>
                    : <p className="text-sm text-muted" data-trip-tracker-soon>The tracker is being built. An “Open the tracker” button appears here as soon as it is ready for your holiday bookings.</p>)}
                </div>
              )}
            </Card>
            {v.available && <Card title="Products & price"><div className="space-y-2 text-sm" data-trip-tracker-price><p><span className="text-muted">Works for:</span> {(v.products ?? []).map((k) => CATEGORY_MAP[k as InventoryCategory]?.label ?? k).join(", ")}</p><p><span className="text-muted">Price:</span> <b>{v.priceText ?? "Free"}</b></p><p className="text-xs text-muted">Charged from Wallet & Services only once the tracker is live.</p></div></Card>}
            {v.note && <Card title={`Note from ${brandName()}`}><p className="text-sm whitespace-pre-line">{v.note}</p></Card>}
          </div>
        </div>
      )}
    </div>
  )
}
