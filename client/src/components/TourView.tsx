import { useQuery } from '@tanstack/react-query'
import { Accessibility, BadgeCheck, Car, Check, Clock, Globe2, MapPin, Minus, Plus, Smartphone, Sparkles, Ticket, Timer, Users, Zap } from 'lucide-react'
import { money } from '../lib/format'
import { cx } from './ui'
import type { PackageInfo } from './PackageView'

// ---------------- Types (match Infrastructure/Packages.cs) ----------------
export interface TourStop { name: string; duration?: string | null; description?: string | null; image?: string | null; admission: boolean }
export interface TourTicket { id: string; name: string; ageRange?: string | null; price?: number | null }
export interface TourSlot { id: string; time: string; capacity: number; label?: string | null }
export interface TourSlotLeft { id: string; time: string; label?: string | null; capacity: number; left: number }
export interface TourPick { slotId?: string | null; tickets: Record<string, number> }
export interface TourFields {
  tourCategory?: string | null; durationText?: string | null; languages?: string[] | null; meetingPoint?: string | null; pickup?: boolean; pickupArea?: string | null
  stops?: TourStop[] | null; tickets?: TourTicket[] | null; slots?: TourSlot[] | null; skipLine?: boolean; mobileTicket?: boolean; wheelchair?: boolean; freeCancelHours?: number | null
}
export const isTour = (p?: (PackageInfo & TourFields) | null) => !!p && (!!p.tickets?.length || !!p.slots?.length)
export const tourPeople = (pick: TourPick) => Object.values(pick.tickets).reduce((a, b) => a + (b || 0), 0)

export function TourBadges({ p, instant, className }: { p: TourFields & { guide?: boolean }; instant?: boolean; className?: string }) {
  const items: [boolean, React.ReactNode, string][] = [
    [!!p.freeCancelHours, <BadgeCheck className="size-3.5" />, `Free cancellation (${p.freeCancelHours} h)`],
    [!!instant, <Zap className="size-3.5" />, 'Instant confirmation'],
    [!!p.skipLine, <Sparkles className="size-3.5" />, 'Skip the line'],
    [!!p.pickup, <Car className="size-3.5" />, 'Hotel pickup'],
    [!!p.mobileTicket, <Smartphone className="size-3.5" />, 'Mobile ticket'],
    [!!p.wheelchair, <Accessibility className="size-3.5" />, 'Wheelchair accessible'],
  ]
  return <div className={cx('flex flex-wrap gap-1.5', className)}>{items.filter(([on]) => on).map(([, icon, label]) => <span key={label} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">{icon}{label}</span>)}</div>
}

/** A sightseeing / activity page: badges, quick facts, highlights, the stops, tickets and times, good to know, add-ons. */
export function TourView({ p, currency, instant, selected = [], onToggle, showcase }: { p: PackageInfo & TourFields; currency: string; instant?: boolean; selected?: string[]; onToggle?: (id: string) => void; showcase?: boolean }) {
  const facts: [React.ReactNode, string, string | null | undefined][] = [
    [<Timer className="size-5" />, 'Duration', p.durationText],
    [<Globe2 className="size-5" />, 'Languages', p.languages?.join(', ')],
    [<Users className="size-5" />, 'Group size', p.groupSize],
    [p.pickup ? <Car className="size-5" /> : <MapPin className="size-5" />, p.pickup ? 'Pickup' : 'Meeting point', p.pickup ? p.pickupArea ?? 'Hotel pickup' : p.meetingPoint],
  ]
  return (
    <div className="space-y-6">
      <TourBadges p={p} instant={instant} />
      {!showcase && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {facts.filter(([, , v]) => v).map(([icon, label, v]) => (
          <div key={label} className="flex items-start gap-3 rounded-xl bg-paper p-3"><span className="text-brand">{icon}</span><span><span className="block text-xs text-muted">{label}</span><b className="text-sm">{v}</b></span></div>
        ))}
      </div>}
      {!showcase && p.overview && <p className="text-[15px] leading-relaxed">{p.overview}</p>}
      {!showcase && !!p.highlights?.length && (
        <div><p className="mb-2 text-lg font-bold">Highlights</p>
          <ul className="grid gap-2 sm:grid-cols-2">{p.highlights.map((h) => <li key={h} className="flex items-start gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />{h}</li>)}</ul></div>
      )}
      {!!p.stops?.length && (
        <div><p className="mb-3 text-lg font-bold">What you'll see</p>
          <ol className="relative space-y-4 border-l-2 border-dashed border-brand/30 pl-6">
            {p.stops.map((s, k) => (
              <li key={k} className="relative">
                <span className="absolute -left-[37px] flex size-7 items-center justify-center rounded-full bg-brand text-xs font-bold text-on-brand">{k + 1}</span>
                <div className="flex gap-3">
                  {s.image && <img src={s.image} alt="" className="h-20 w-28 shrink-0 rounded-lg object-cover" loading="lazy" />}
                  <div className="min-w-0">
                    <p className="font-semibold">{s.name}</p>
                    <p className="flex flex-wrap gap-x-3 text-xs text-muted">{s.duration && <span className="inline-flex items-center gap-1"><Clock className="size-3" />{s.duration}</span>}<span className={s.admission ? 'text-emerald-700' : ''}>{s.admission ? 'Admission included' : 'Admission not included'}</span></p>
                    {s.description && <p className="mt-1 text-sm text-muted">{s.description}</p>}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      {(!!p.tickets?.length || !!p.slots?.length) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {!!p.tickets?.length && (
            <div className="rounded-xl border border-line p-4"><p className="mb-2 flex items-center gap-2 font-semibold"><Ticket className="size-4 text-brand" /> Tickets</p>
              {p.tickets.map((t) => <p key={t.id} className="flex justify-between text-sm"><span>{t.name}{t.ageRange ? <span className="text-muted"> ({t.ageRange})</span> : null}</span><b>{t.price != null ? money(t.price, currency) : '—'}</b></p>)}</div>
          )}
          {!!p.slots?.length && (
            <div className="rounded-xl border border-line p-4"><p className="mb-2 flex items-center gap-2 font-semibold"><Clock className="size-4 text-brand" /> Departure times</p>
              <div className="flex flex-wrap gap-2">{p.slots.map((s) => <span key={s.id} className="rounded-full bg-paper px-3 py-1 text-sm font-semibold">{s.time}{s.label ? <span className="font-normal text-muted"> · {s.label}</span> : null}</span>)}</div></div>
          )}
        </div>
      )}
      {!!p.addons?.length && (
        <div><p className="mb-2 text-lg font-bold">Make it better</p>
          <div className="grid gap-2 sm:grid-cols-2">{p.addons.map((a) => {
            const on = selected.includes(a.id)
            return (
              <label key={a.id} className={cx('flex items-start gap-2 rounded-xl border p-3 text-sm', onToggle && 'cursor-pointer', on ? 'border-brand bg-brand-light' : 'border-line')}>
                {onToggle && <input type="checkbox" className="mt-0.5 accent-brand" checked={on} onChange={() => onToggle(a.id)} />}
                <span className="flex-1"><b>{a.name}</b>{a.description && <span className="block text-xs text-muted">{a.description}</span>}</span>
                {a.price != null && <b>+{money(a.price, currency)}</b>}
              </label>
            )
          })}</div></div>
      )}
      {!!p.goodToKnow?.length && <div><p className="mb-2 text-lg font-bold">Good to know</p><ul className="list-disc space-y-1 pl-5 text-sm">{p.goodToKnow.map((g) => <li key={g}>{g}</li>)}</ul></div>}
      {!!p.faqs?.length && <div><p className="mb-2 text-lg font-bold">Questions</p>{p.faqs.map((f) => <details key={f.question} className="border-b border-line py-2 text-sm"><summary className="cursor-pointer font-semibold">{f.question}</summary><p className="mt-1 text-muted">{f.answer}</p></details>)}</div>}
    </div>
  )
}

/** Booking: the time (places left per date) and how many of each ticket. */
export function TourBooker({ p, date, loadSlots, value, onChange, currency }: {
  p: PackageInfo & TourFields; date?: string; loadSlots: (d: string) => Promise<TourSlotLeft[]>; value: TourPick; onChange: (v: TourPick) => void; currency: string
}) {
  const q = useQuery({ queryKey: ['tour-slots', date, loadSlots.toString()], queryFn: () => loadSlots(date!), enabled: !!date && !!p.slots?.length, refetchInterval: 30_000 })
  const people = tourPeople(value)
  const set = (id: string, n: number) => onChange({ ...value, tickets: { ...value.tickets, [id]: Math.max(0, Math.min(50, n)) } })
  return (
    <div className="space-y-3">
      {!!p.slots?.length && (
        <div><p className="label">Time</p>
          {!date ? <p className="text-sm text-muted">Choose the date first.</p> : (
            <div className="flex flex-wrap gap-2">{(q.data ?? p.slots.map((s) => ({ ...s, left: s.capacity }))).map((s) => {
              const full = s.left < Math.max(1, people)
              return (
                <button key={s.id} type="button" disabled={full} onClick={() => onChange({ ...value, slotId: s.id })}
                  className={cx('rounded-xl border px-3 py-2 text-left text-sm disabled:opacity-40', value.slotId === s.id ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>
                  <b className="block">{s.time}</b><span className="text-xs">{s.left === 0 ? 'Full' : `${s.left} left`}{s.label ? ` · ${s.label}` : ''}</span>
                </button>
              )
            })}</div>
          )}
        </div>
      )}
      {!!p.tickets?.length && (
        <div><p className="label">Tickets</p>
          <div className="divide-y divide-line rounded-xl border border-line">{p.tickets.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="text-sm"><b>{t.name}</b>{t.ageRange ? <span className="text-muted"> {t.ageRange}</span> : null}{t.price != null && <span className="block text-xs text-muted">{money(t.price, currency)}</span>}</span>
              <span className="flex items-center gap-2">
                <button type="button" className="rounded-full border border-line p-1 disabled:opacity-30" disabled={!value.tickets[t.id]} onClick={() => set(t.id, (value.tickets[t.id] ?? 0) - 1)} aria-label={`Fewer ${t.name}`}><Minus className="size-4" /></button>
                <b className="w-5 text-center tabular-nums">{value.tickets[t.id] ?? 0}</b>
                <button type="button" className="rounded-full border border-line p-1" onClick={() => set(t.id, (value.tickets[t.id] ?? 0) + 1)} aria-label={`More ${t.name}`}><Plus className="size-4" /></button>
              </span>
            </div>
          ))}</div>
        </div>
      )}
    </div>
  )
}
