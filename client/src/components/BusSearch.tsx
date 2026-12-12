import { SupplierTag } from './Handshake'
import { useMemo, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, ArrowRight, Bus, ChevronDown, Lock, Snowflake, Zap } from 'lucide-react'
import { money } from '../lib/format'
import { Fx } from '../lib/fx'
import { Button, Empty, ErrorNote, Spinner, cx } from './ui'
import type { SearchOptions } from './ProductSearch'
import type { BusCancelSlab, BusStop } from './Bus'
import { SlaLine, type TrustBadges } from './TrustBadges'
import { useT } from '../lib/i18n'

// ---------------- Types (match ProductSearch.cs) ----------------
export interface BusQuery { from: string; to: string; date: string; seats: number }
export interface BusOffer {
  inventoryId: number; title: string; operator?: string | null; busType: string; ac: boolean; sleeper: boolean; seater: boolean; departureTime?: string | null; arrivalTime?: string | null
  duration?: string | null; boarding: BusStop[]; dropping: BusStop[]; amenities: string[]; cancellation: BusCancelSlab[]; seatsLeft: number; totalSeats?: number | null
  fromPrice?: number | null; seatTypes: { type: string; seats: number; price: number }[]; currency: string; how: string; instant: boolean; label: string
  sellerName?: string | null; tier?: string | null; sellerId?: number | null; creditAvailable?: number | null; trust?: TrustBadges | null; hasSeatMap: boolean; image?: string | null
}
export interface BusResults { buses: BusOffer[]; pricesHidden: boolean; canBook: boolean; message?: string | null }

const SLOTS = [{ key: 'night', label: 'Before 6 am', from: 0, to: 6 }, { key: 'morning', label: '6 am – 12 pm', from: 6, to: 12 }, { key: 'afternoon', label: '12 pm – 6 pm', from: 12, to: 18 }, { key: 'evening', label: 'After 6 pm', from: 18, to: 24 }]
const hour = (t?: string | null) => (t ? Number(t.split(':')[0]) : -1)
const tomorrow = () => { const t = new Date(); t.setDate(t.getDate() + 1); return t.toISOString().slice(0, 10) }

interface Props { cacheKey: string; loadOptions: () => Promise<SearchOptions>; search: (q: BusQuery) => Promise<BusResults>; onBook: (o: BusOffer, q: BusQuery) => void; bookLabel?: string; hiddenPriceText?: string }

/** Bus search: route, date, seats; then filters (AC, sleeper / seater, departure time, boarding / dropping point, operator, price) and sort. */
export default function BusSearch({ cacheKey, loadOptions, search, onBook, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn }: Props) {
  const { t } = useT()
  const bookLabel = bookLabelIn ?? t('Select seats')
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const opts = useQuery({ queryKey: ['bus-options', cacheKey], queryFn: loadOptions, staleTime: 60_000 })
  const [q, setQ] = useState<BusQuery | null>(null)
  const res = useQuery({ queryKey: ['buses', cacheKey, q], queryFn: () => search(q!), enabled: !!q, retry: false })
  return (
    <div className="space-y-4">
      <BusForm options={opts.data} loading={res.isFetching} onSubmit={setQ} />
      {res.error && <ErrorNote error={res.error} />}
      {res.isFetching && !res.data ? <Spinner label={t('Finding buses…')} /> : res.data && q && <BusList data={res.data} query={q} onBook={onBook} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />}
    </div>
  )
}

function BusForm({ options, loading, onSubmit }: { options?: SearchOptions; loading: boolean; onSubmit: (q: BusQuery) => void }) {
  const { t } = useT()
  const routes = options?.routes ?? []
  const froms = [...new Set(routes.map((r) => r.from))].sort()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [date, setDate] = useState(tomorrow())
  const [seats, setSeats] = useState(1)
  const tos = routes.filter((r) => r.from === from).map((r) => r.to)
  const route = routes.find((r) => r.from === from && r.to === to)
  const submit = (e: FormEvent) => { e.preventDefault(); onSubmit({ from, to, date, seats }) }
  if (options && routes.length === 0) return <Empty title={t('No buses on sale yet')}>{t('Bus operators and agents add their routes as Bus listings.')}</Empty>
  return (
    <form onSubmit={submit} className="rounded-2xl border border-line bg-white p-4 sm:p-5">
      <div className="grid gap-3 lg:grid-cols-[1fr_auto_1fr_170px_110px_auto]">
        <label className="text-sm"><span className="label">{t('From')}</span>
          <select className="input" required value={from} onChange={(e) => { setFrom(e.target.value); setTo('') }}><option value="">{t('Leaving from')}</option>{froms.map((f) => <option key={f}>{f}</option>)}</select></label>
        <button type="button" className="self-end rounded-full border border-line p-2.5 text-muted hover:text-brand max-lg:hidden" aria-label={t('Swap')} onClick={() => { if (routes.some((r) => r.from === to && r.to === from)) { setFrom(to); setTo(from) } }}><ArrowLeftRight className="size-4" /></button>
        <label className="text-sm"><span className="label">{t('To')}</span>
          <select className="input" required value={to} disabled={!from} onChange={(e) => setTo(e.target.value)}><option value="">{from ? t('Going to') : t('Choose from first')}</option>{tos.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="text-sm"><span className="label">{t('Date')}</span>
          {route?.dates?.length ? (
            <select className="input" required value={date} onChange={(e) => setDate(e.target.value)}>{!route.dates.some((d) => d.slice(0, 10) === date) && <option value="">{t('Choose')}</option>}{route.dates.map((d) => <option key={d} value={d.slice(0, 10)}>{new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}</option>)}</select>
          ) : <input className="input" type="date" required min={new Date().toISOString().slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} />}</label>
        <label className="text-sm"><span className="label">{t('Seats')}</span><input className="input" type="number" min={1} max={10} value={seats} onChange={(e) => setSeats(Math.min(10, Math.max(1, Number(e.target.value) || 1)))} /></label>
        <div className="flex items-end"><Button type="submit" className="w-full" loading={loading}>{t('Search buses')}</Button></div>
      </div>
    </form>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', on ? 'border-brand bg-brand-light text-brand' : 'border-line bg-white')}>{children}</button>
}

function BusList({ data, query, onBook, bookLabel, hiddenPriceText }: { data: BusResults; query: BusQuery; onBook: Props['onBook']; bookLabel: string; hiddenPriceText: string }) {
  const { t } = useT()
  const slotLabel: Record<string, string> = { night: t('Before 6 am'), morning: t('6 am – 12 pm'), afternoon: t('12 pm – 6 pm'), evening: t('After 6 pm') }
  const [ac, setAc] = useState<'' | 'ac' | 'nonac'>('')
  const [kind, setKind] = useState<'' | 'sleeper' | 'seater'>('')
  const [slots, setSlots] = useState<string[]>([])
  const [board, setBoard] = useState('')
  const [drop, setDrop] = useState('')
  const [op, setOp] = useState('')
  const [sort, setSort] = useState<'departure' | 'price' | 'seats'>('departure')
  const [open, setOpen] = useState<number | null>(null)
  const boards = useMemo(() => [...new Set(data.buses.flatMap((b) => b.boarding.map((p) => p.name)))].sort(), [data])
  const drops = useMemo(() => [...new Set(data.buses.flatMap((b) => b.dropping.map((p) => p.name)))].sort(), [data])
  const ops = useMemo(() => [...new Set(data.buses.map((b) => b.operator).filter(Boolean))] as string[], [data])
  const shown = data.buses.filter((b) => (!ac || (ac === 'ac') === b.ac) && (!kind || (kind === 'sleeper' ? b.sleeper : b.seater))
    && (!slots.length || SLOTS.some((s) => slots.includes(s.key) && hour(b.departureTime) >= s.from && hour(b.departureTime) < s.to))
    && (!board || b.boarding.some((p) => p.name === board)) && (!drop || b.dropping.some((p) => p.name === drop)) && (!op || b.operator === op))
    .sort((a, b) => sort === 'price' ? (a.fromPrice ?? 1e12) - (b.fromPrice ?? 1e12) : sort === 'seats' ? b.seatsLeft - a.seatsLeft : (a.departureTime ?? '99').localeCompare(b.departureTime ?? '99'))
  if (!data.buses.length) return <Empty title={t('No buses found')}>{data.message}</Empty>
  return (
    <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
      <aside className="space-y-4 rounded-2xl border border-line bg-white p-4 text-sm lg:self-start">
        <div><p className="label">{t('Bus type')}</p><div className="flex flex-wrap gap-1.5">
          <Chip on={ac === 'ac'} onClick={() => setAc(ac === 'ac' ? '' : 'ac')}>{t('AC')}</Chip><Chip on={ac === 'nonac'} onClick={() => setAc(ac === 'nonac' ? '' : 'nonac')}>{t('Non-AC')}</Chip>
          <Chip on={kind === 'sleeper'} onClick={() => setKind(kind === 'sleeper' ? '' : 'sleeper')}>{t('Sleeper')}</Chip><Chip on={kind === 'seater'} onClick={() => setKind(kind === 'seater' ? '' : 'seater')}>{t('Seater')}</Chip></div></div>
        <div><p className="label">{t('Departure')}</p><div className="grid grid-cols-2 gap-1.5">{SLOTS.map((s) => <Chip key={s.key} on={slots.includes(s.key)} onClick={() => setSlots((x) => x.includes(s.key) ? x.filter((y) => y !== s.key) : [...x, s.key])}>{slotLabel[s.key] ?? s.label}</Chip>)}</div></div>
        <label className="block"><span className="label">{t('Boarding point')}</span><select className="input" value={board} onChange={(e) => setBoard(e.target.value)}><option value="">Any</option>{boards.map((b) => <option key={b}>{b}</option>)}</select></label>
        <label className="block"><span className="label">{t('Dropping point')}</span><select className="input" value={drop} onChange={(e) => setDrop(e.target.value)}><option value="">Any</option>{drops.map((b) => <option key={b}>{b}</option>)}</select></label>
        {ops.length > 1 && <label className="block"><span className="label">{t('Operator')}</span><select className="input" value={op} onChange={(e) => setOp(e.target.value)}><option value="">Any</option>{ops.map((b) => <option key={b}>{b}</option>)}</select></label>}
      </aside>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">{shown.length === 1 ? t('{n} bus', { n: shown.length }) : t('{n} buses', { n: shown.length })} · {query.from} → {query.to} · {new Date(query.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}</p>
          <select className="input w-auto py-1.5 text-sm" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t('Sort')}><option value="departure">{t('Departure')}</option><option value="price">{t('Cheapest')}</option><option value="seats">{t('Most seats')}</option></select>
        </div>
        {!shown.length && <Empty title={t('No buses match the filters')} />}
        {shown.map((b) => {
          const hidden = data.pricesHidden || b.fromPrice == null
          const isOpen = open === b.inventoryId
          return (
            <div key={b.inventoryId} className="overflow-hidden rounded-2xl border border-line bg-white">
              <div className="grid gap-4 p-4 sm:grid-cols-[1fr_auto] sm:p-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><p className="text-lg font-bold">{b.operator ?? b.title}</p>{b.ac && <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 text-[11px] font-semibold text-sky-700"><Snowflake className="size-3" />{t('AC')}</span>}</div>
                  <p className="text-sm text-muted">{b.busType}</p>
                  <div className="mt-2 flex items-center gap-3">
                    <span className="text-center"><b className="block text-xl">{b.departureTime ?? '—'}</b><span className="text-xs text-muted">{b.boarding[0]?.name ?? query.from}</span></span>
                    <span className="flex flex-1 flex-col items-center text-xs text-muted">{b.duration ?? ''}<span className="my-0.5 h-px w-full max-w-32 bg-line" /><ArrowRight className="size-3" /></span>
                    <span className="text-center"><b className="block text-xl">{b.arrivalTime ?? '—'}{b.dropping.at(-1)?.dayOffset ? <sup className="text-xs font-normal text-muted"> +{b.dropping.at(-1)!.dayOffset}</sup> : null}</b><span className="text-xs text-muted">{b.dropping.at(-1)?.name ?? query.to}</span></span>
                  </div>
                  {b.amenities.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{b.amenities.slice(0, 6).map((a) => <span key={a} className="rounded-full bg-paper px-2 py-0.5 text-[11px]">{a}</span>)}{b.amenities.length > 6 && <span className="text-[11px] text-muted">+{b.amenities.length - 6}</span>}</div>}
                </div>
                <div className="flex flex-col items-end justify-center gap-1 text-right">
                  <span className="flex items-center gap-1 text-xs text-muted">{b.instant && <Zap className="size-3 text-emerald-600" />}{b.label}</span>
                  {hidden ? <span className="flex items-center gap-1 text-sm text-muted"><Lock className="size-3.5" /> {hiddenPriceText}</span> : <>
                    <span className="text-xs text-muted">{t('from')}</span><b className="text-2xl">{money(b.fromPrice, b.currency)}</b>
                    <Fx amount={b.fromPrice} currency={b.currency} className="text-[11px] text-muted" />
                  </>}
                  {b.seatsLeft >= 0 && <span className={cx('text-xs font-semibold', b.seatsLeft <= 5 ? 'text-red-700' : 'text-emerald-700')}>{b.seatsLeft === 1 ? t('{n} seat left', { n: b.seatsLeft }) : t('{n} seats left', { n: b.seatsLeft })}</span>}
                  <Button size="sm" className="mt-1 rounded-full px-5" onClick={() => onBook(b, query)}>{b.hasSeatMap ? bookLabel : t('Book')}</Button>
                </div>
              </div>
              {b.seatTypes.length > 0 && !hidden && <div className="flex flex-wrap gap-2 border-t border-line/70 px-5 py-2 text-xs">{b.seatTypes.map((st) => <span key={st.type}><b>{st.type}</b> {money(st.price, b.currency)} <span className="text-muted">{t('({n} free)', { n: st.seats })}</span></span>)}</div>}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 px-5 py-2 text-sm text-muted">
                <span className="flex flex-wrap items-center gap-2"><Bus className="size-4" />{b.sellerName ? <SupplierTag sellerId={b.sellerId} tier={b.tier} name={b.sellerName} credit={b.creditAvailable} currency={b.currency} price={b.fromPrice} instant={b.instant} label={b.label} /> : t('Bus')}{!b.instant && <SlaLine trust={b.trust} />}</span>
                <button type="button" className="inline-flex items-center gap-1 font-semibold text-brand" onClick={() => setOpen(isOpen ? null : b.inventoryId)}>{t('Points & policy')} <ChevronDown className={cx('size-4', isOpen && 'rotate-180')} /></button>
              </div>
              {isOpen && (
                <div className="grid gap-4 border-t border-line bg-paper/50 p-5 text-sm sm:grid-cols-3">
                  <div><p className="label">{t('Boarding')}</p>{b.boarding.map((p) => <p key={p.id}><b>{p.time}</b> {p.name}{p.landmark ? <span className="text-muted"> · {p.landmark}</span> : null}</p>)}</div>
                  <div><p className="label">{t('Dropping')}</p>{b.dropping.map((p) => <p key={p.id}><b>{p.time}</b>{p.dayOffset ? <sup> +{p.dayOffset}</sup> : null} {p.name}{p.landmark ? <span className="text-muted"> · {p.landmark}</span> : null}</p>)}</div>
                  <div><p className="label">{t('Cancellation')}</p>{b.cancellation.length ? b.cancellation.map((c) => <p key={c.hoursBefore}>{c.hoursBefore > 0 ? t('{n}+ h before', { n: c.hoursBefore }) : t('After that')}: <b>{c.refundPercent}%</b> {t('refund')}</p>) : <p className="text-muted">{t('See the listing.')}</p>}</div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
