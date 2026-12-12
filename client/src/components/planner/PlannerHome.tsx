import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CalendarDays, MapPinned, Sparkles, Users } from 'lucide-react'
import { date, money } from '../../lib/format'
import { Badge, Button, Empty, ErrorNote, Input, Notice, Spinner, Textarea, cx } from '../ui'
import { plannerApi, plannerHome, rememberTrip, rememberedTrips, type PlannerCtx, type PlanSummary } from './plannerApi'

const EXAMPLES = [
  'Plan a 5-day family trip from Chennai to Kerala. Budget ₹35,000. Include waterfalls, sightseeing and affordable hotels.',
  '3-day weekend from Mumbai to Goa with beaches for 2 adults',
  '4 days in Dubai for a couple, sightseeing and shopping, budget AED 6000',
]

/** Describe the trip → the AI asks a few questions when needed (quick replies) → the trip opens. */
export function NewTripForm({ ctx, compact }: { ctx: PlannerCtx; compact?: boolean }) {
  const nav = useNavigate()
  const cfg = useQuery({ queryKey: ['planner-config', ctx.channel, ctx.slug ?? ''], queryFn: () => plannerApi.config(ctx), staleTime: 60_000 })
  const [text, setText] = useState('')
  const [more, setMore] = useState(false)
  const [f, setF] = useState({ startDate: '', adults: '', children: '', budget: '' })
  const [questions, setQuestions] = useState<string[] | null>(null)
  const [answers, setAnswers] = useState<string[]>([])
  const create = useMutation({
    mutationFn: () => plannerApi.create(ctx, {
      text, answers: questions ? answers : null, startDate: f.startDate || null, adults: f.adults ? Number(f.adults) : null,
      children: f.children ? Number(f.children) : null, budget: f.budget ? Number(f.budget) : null,
    }),
    onSuccess: (r) => {
      if (r.trip) { if (ctx.channel !== 'agent') rememberTrip(ctx, r.trip.key, r.trip.title); nav(`${plannerHome(ctx)}/${r.trip.key}`) }
      else if (r.questions?.length) {
        // Answers so far become part of the description; new questions get empty answers.
        if (questions) setText((x) => [x, ...answers.filter(Boolean)].join('\n'))
        setQuestions(r.questions); setAnswers(r.questions.map(() => ''))
      }
    },
  })
  const c = cfg.data
  if (c && !c.enabled) return <Notice tone="amber">{c.why ?? 'The AI Travel Planner is not available right now.'}</Notice>
  return (
    <form className={cx('space-y-3', !compact && 'rounded-2xl border border-line-soft bg-white p-4 shadow-card sm:p-5')} onSubmit={(e) => { e.preventDefault(); create.mutate() }} data-planner-new>
      <Textarea label="Describe your trip" rows={compact ? 3 : 4} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000}
        placeholder="Where from, where to, how many days, who is travelling, budget, what you like (waterfalls, beaches, temples…), how much driving a day" data-planner-text />
      {!text && <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((x) => <button type="button" key={x} onClick={() => setText(x)} className="rounded-full border border-line bg-white px-3 py-1 text-left text-xs text-ink hover:border-brand hover:text-brand">{x.length > 70 ? x.slice(0, 68) + '…' : x}</button>)}</div>}
      {questions && (
        <div className="space-y-2 rounded-xl bg-mist p-3" data-planner-questions>
          <p className="text-sm font-semibold text-ink">A few questions first:</p>
          {questions.map((qq, i) => (
            <Input key={i} label={qq} value={answers[i] ?? ''} onChange={(e) => setAnswers(answers.map((a, k) => (k === i ? e.target.value : a)))} data-planner-answer={i} />
          ))}
        </div>
      )}
      <button type="button" className="text-xs font-semibold text-brand" onClick={() => setMore((x) => !x)}>{more ? 'Fewer details' : 'Add dates, travellers, budget'}</button>
      {more && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Input label="Start date" type="date" min={new Date().toISOString().slice(0, 10)} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
          <Input label="Adults" type="number" min={1} value={f.adults} onChange={(e) => setF({ ...f, adults: e.target.value })} />
          <Input label="Children" type="number" min={0} value={f.children} onChange={(e) => setF({ ...f, children: e.target.value })} />
          <Input label="Budget" inputMode="decimal" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} />
        </div>
      )}
      <ErrorNote error={create.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={create.isPending} disabled={text.trim().length < 5} data-planner-create><Sparkles className="size-4" /> {questions ? 'Plan my trip' : 'Plan with AI'}</Button>
        {c && <span className="text-xs text-muted">
          {c.dailyLimit > 0 ? `${Math.max(0, c.dailyLimit - c.usedToday)} of ${c.dailyLimit} AI plans left today` : ''}
          {ctx.channel === 'agent' && c.pricing === 'paid' && !c.freeForYou ? ` · ${money(c.price, 'INR')} per ${c.priceUnit === 'month' ? 'month' : 'new trip'} from Wallet & Services` : ''}
          {c.mapsSource === 'list' ? ' · map search limited (own place list)' : ''}
        </span>}
      </div>
    </form>
  )
}

/** A list of trips (agency: from the server; public / agency website: the ones remembered in this browser). */
export function TripList({ ctx, trips, loading, empty }: { ctx: PlannerCtx; trips?: PlanSummary[]; loading?: boolean; empty?: string }) {
  if (loading) return <Spinner />
  if (!trips?.length) return <Empty title="No trips yet">{empty ?? 'Describe a trip above and the AI plans it day by day.'}</Empty>
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-planner-list>
      {trips.map((t) => (
        <Link key={t.key} to={`${plannerHome(ctx)}/${t.key}`} className="card hx-lift block p-4" data-planner-card={t.key}>
          <p className="line-clamp-2 font-semibold text-ink">{t.title}</p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1"><MapPinned className="size-3.5" /> {[t.start, ...t.destinations].filter(Boolean).slice(0, 4).join(' → ') || '—'}</span>
            <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" /> {t.days} days{t.startDate ? ` · ${date(t.startDate)}` : ''}</span>
            {t.contactName && <span className="inline-flex items-center gap-1"><Users className="size-3.5" /> {t.contactName}{t.contactPhone ? ` · ${t.contactPhone}` : ''}</span>}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone="gray">{t.stops} places</Badge>
            {t.status === 'sent' && <Badge tone="green">Sent</Badge>}
            {t.createdBy && <Badge tone="gray">by {t.createdBy}</Badge>}
            <span className="ml-auto text-[11px] text-muted">{date(t.updatedAt)}</span>
          </div>
        </Link>
      ))}
    </div>
  )
}

/** Trips this browser remembers (public / agency website). */
export function RememberedTrips({ ctx }: { ctx: PlannerCtx }) {
  const list = rememberedTrips(ctx)
  if (!list.length) return null
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-bold text-ink">Your trips on this device</h2>
      <div className="flex flex-wrap gap-2">{list.map((t) => <Link key={t.key} to={`${plannerHome(ctx)}/${t.key}`} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink hover:border-brand hover:text-brand">{t.title}</Link>)}</div>
    </div>
  )
}
