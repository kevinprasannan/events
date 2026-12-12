import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Armchair, BedDouble, Check, Flag, Plus, Trash2 } from 'lucide-react'
import { money, plural } from '../lib/format'
import { cx } from './ui'

// ---------------- Types (match Infrastructure/Buses.cs) ----------------
export interface BusSeat { id: string; deck: number; row: number; col: number; kind: 'Seater' | 'Sleeper'; ladies: boolean; blocked: boolean }
export interface BusStop { id: string; name: string; time: string; dayOffset: number; landmark?: string | null; phone?: string | null }
export interface BusCancelSlab { hoursBefore: number; refundPercent: number }
export interface BusInfo {
  layout: string; decks: number; rows: number; cols: number; seats: BusSeat[]; seaterPrice?: number | null; lowerSleeperPrice?: number | null; upperSleeperPrice?: number | null
  boarding: BusStop[]; dropping: BusStop[]; amenities?: string[] | null; cancellation?: BusCancelSlab[] | null; duration?: string | null
}
export interface BusView {
  layout: string; decks: number; rows: number; cols: number; seats: (BusSeat & { price?: number | null })[]; boarding: BusStop[]; dropping: BusStop[]
  amenities: string[]; cancellation: BusCancelSlab[]; duration?: string | null; fromPrice?: number | null
}
export interface BusTaken { date: string; taken: string[]; female: string[]; free: number }
export interface BusPick { seats: string[]; boardingId?: string | null; droppingId?: string | null }

export const BUS_AMENITIES = ['Water bottle', 'Blanket', 'Charging point', 'Reading light', 'CCTV', 'Emergency exit', 'GPS live tracking', 'Wi-Fi', 'Movie / TV', 'Snacks', 'Toilet', 'Pillow', 'Track my bus', 'Fire extinguisher']
export const seatType = (s: { kind: string; deck: number }) => (s.kind === 'Sleeper' ? (s.deck === 0 ? 'Lower sleeper' : 'Upper sleeper') : s.deck === 1 ? 'Upper seater' : 'Seater')
export const stopLabel = (p: BusStop) => `${p.time}${p.dayOffset ? ` (+${p.dayOffset})` : ''} · ${p.name}`

// ---------------- Layout templates (seller) ----------------
type Template = { key: string; label: string; decks: number; cols: number; make: (rows: number) => BusSeat[] }
const row21 = (r: number, deck: number, kind: BusSeat['kind'], p: string, n: number): BusSeat[] =>
  [[0, 1], [2, 2], [3, 3]].map(([col, k]) => ({ id: `${p}${n + k}`, deck, row: r, col, kind, ladies: false, blocked: false }))
export const TEMPLATES: Template[] = [
  { key: '2+2 Seater', label: '2+2 seater (1 deck)', decks: 1, cols: 5, make: (rows) => Array.from({ length: rows }, (_, r) => [0, 1, 3, 4].map((col, k) => ({ id: `${r * 4 + k + 1}`, deck: 0, row: r, col, kind: 'Seater' as const, ladies: false, blocked: false }))).flat() },
  { key: '2+1 Seater', label: '2+1 seater (1 deck)', decks: 1, cols: 4, make: (rows) => Array.from({ length: rows }, (_, r) => row21(r, 0, 'Seater', '', r * 3)).flat() },
  { key: '2+1 Sleeper', label: '2+1 sleeper (lower + upper)', decks: 2, cols: 4, make: (rows) => Array.from({ length: rows }, (_, r) => [...row21(r, 0, 'Sleeper', 'L', r * 3), ...row21(r, 1, 'Sleeper', 'U', r * 3)]).flat() },
  { key: 'Seater + Sleeper', label: 'Seater below, sleeper above (2+1)', decks: 2, cols: 4, make: (rows) => [...Array.from({ length: rows }, (_, r) => row21(r, 0, 'Seater', '', r * 3)).flat(), ...Array.from({ length: Math.ceil(rows * 0.6) }, (_, r) => row21(r, 1, 'Sleeper', 'U', r * 3)).flat()] },
  { key: '1+1 Sleeper', label: '1+1 sleeper (lower + upper)', decks: 2, cols: 3, make: (rows) => Array.from({ length: rows }, (_, r) => [0, 2].flatMap((col, k) => [{ id: `L${r * 2 + k + 1}`, deck: 0, row: r, col, kind: 'Sleeper' as const, ladies: false, blocked: false }, { id: `U${r * 2 + k + 1}`, deck: 1, row: r, col, kind: 'Sleeper' as const, ladies: false, blocked: false }])).flat() },
]
export function newBus(key = '2+1 Sleeper', rows = 6): BusInfo {
  const t = TEMPLATES.find((x) => x.key === key) ?? TEMPLATES[2]
  return {
    layout: t.key, decks: t.decks, rows, cols: t.cols, seats: t.make(rows), seaterPrice: null, lowerSleeperPrice: null, upperSleeperPrice: null,
    boarding: [{ id: '', name: '', time: '21:00', dayOffset: 0, landmark: '' }], dropping: [{ id: '', name: '', time: '07:00', dayOffset: 1, landmark: '' }],
    amenities: ['Water bottle', 'Charging point'], cancellation: [{ hoursBefore: 48, refundPercent: 90 }, { hoursBefore: 24, refundPercent: 75 }, { hoursBefore: 12, refundPercent: 50 }, { hoursBefore: 0, refundPercent: 0 }], duration: '',
  }
}

// ---------------- Seat map ----------------
type SeatState = 'free' | 'selected' | 'taken' | 'takenFemale' | 'blocked'

/** The driver's wheel at the front of the lower deck. */
function Wheel() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 text-muted" aria-label="Front of the bus (driver)" role="img">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
      <path d="M12 14.5V21M9.6 11.2 3.6 9.5M14.4 11.2l6-1.7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

const shortMoney = (n: number, currency?: string) => {
  const sym = currency === 'INR' ? '₹' : currency === 'AED' ? 'AED ' : currency === 'USD' ? '$' : ''
  return `${sym}${n >= 1000 ? Math.round(n).toLocaleString('en-IN') : Math.round(n)}`
}

function SeatBox({ s, state, price, currency, onClick, editMode }: { s: BusSeat; state: SeatState; price?: number | null; currency?: string; onClick?: () => void; editMode?: boolean }) {
  const sleeper = s.kind === 'Sleeper'
  const body = state === 'selected' ? 'border-brand bg-brand text-on-brand shadow-md'
    : state === 'taken' ? 'border-gray-200 bg-gray-100 text-gray-400'
    : state === 'takenFemale' ? 'border-pink-200 bg-pink-50 text-pink-300'
    : state === 'blocked' ? 'border-dashed border-gray-300 bg-white text-gray-300'
    : s.ladies ? 'border-pink-400 bg-white text-pink-700 hover:-translate-y-0.5 hover:bg-pink-50 hover:shadow'
    : 'border-emerald-500 bg-white text-emerald-800 hover:-translate-y-0.5 hover:bg-emerald-50 hover:shadow'
  const rest = state === 'selected' ? 'bg-on-brand/40' : state === 'taken' ? 'bg-gray-300' : state === 'takenFemale' ? 'bg-pink-200' : state === 'blocked' ? 'bg-gray-200' : s.ladies ? 'bg-pink-300' : 'bg-emerald-400'
  const disabled = !editMode && state !== 'free' && state !== 'selected'
  const label = state === 'taken' ? 'Booked' : state === 'takenFemale' ? 'Booked (woman)' : state === 'blocked' ? 'Not for sale' : null
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={state === 'selected'}
      title={`${s.id} · ${seatType(s)}${s.ladies ? ' · ladies only' : ''}${price != null ? ` · ${money(price, currency)}` : ''}${label ? ` · ${label}` : ''}`}
      className={cx('relative flex w-12 flex-col items-center rounded-lg border-2 px-0.5 pb-1 text-[10px] leading-tight font-semibold transition-all disabled:cursor-not-allowed', sleeper ? 'h-24 justify-between pt-1.5' : 'h-12 justify-end pt-2', body)}>
      {/* backrest (seater) or pillow (sleeper) */}
      <span className={cx('absolute rounded-full', sleeper ? 'top-1.5 h-1.5 w-7' : 'top-1 h-1 w-8', rest)} />
      {sleeper && <span className="mt-3" />}
      {state === 'selected' ? <Check className="size-3.5" /> : null}
      <span className="font-bold">{s.id}</span>
      {!editMode && price != null && (state === 'free' || state === 'selected') && <span className={cx('text-[9px] font-medium', state === 'selected' ? 'text-on-brand/90' : 'text-muted')}>{shortMoney(price, currency)}</span>}
    </button>
  )
}

/** The decks side by side, each drawn as a bus (front at the top). Buyers click free seats; sellers (editMode) click to cycle normal → ladies → blocked. */
export function SeatMap({ bus, taken = [], female = [], selected = [], onSeat, currency, editMode }: {
  bus: Pick<BusView, 'decks' | 'rows' | 'cols' | 'seats'>; taken?: string[]; female?: string[]; selected?: string[]; onSeat?: (s: BusSeat) => void; currency?: string; editMode?: boolean
}) {
  const decks = Array.from({ length: bus.decks }, (_, d) => d)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-4">
        {decks.map((d) => {
          const seats = bus.seats.filter((s) => s.deck === d)
          if (!seats.length) return null
          const rows = Math.max(...seats.map((s) => s.row)) + 1
          // A column with no seats on this deck is the aisle: narrower.
          const widths = Array.from({ length: bus.cols }, (_, c) => (seats.some((x) => x.col === c) ? '3rem' : '1.25rem')).join(' ')
          return (
            <div key={d} className="rounded-[1.75rem] border-2 border-gray-300 bg-white p-3 pt-2 shadow-sm">
              <div className="mb-2 flex items-center justify-between border-b border-dashed border-gray-200 pb-2 text-[11px] font-bold tracking-wide text-muted uppercase">
                <span>{bus.decks > 1 ? (d === 0 ? 'Lower deck' : 'Upper deck') : 'Seats'}</span>
                {d === 0 ? <Wheel /> : <span className="h-6" />}
              </div>
              <div className="grid gap-x-1.5 gap-y-2" style={{ gridTemplateColumns: widths }}>
                {Array.from({ length: rows }).flatMap((_, r) => Array.from({ length: bus.cols }, (_, c) => {
                  const s = seats.find((x) => x.row === r && x.col === c)
                  if (!s) return <div key={`${r}-${c}`} />
                  const state: SeatState = editMode ? (s.blocked ? 'blocked' : 'free') : s.blocked ? 'blocked' : selected.includes(s.id) ? 'selected' : female.includes(s.id) ? 'takenFemale' : taken.includes(s.id) ? 'taken' : 'free'
                  return <SeatBox key={s.id} s={s} state={state} price={'price' in s ? (s as { price?: number | null }).price : undefined} currency={currency} editMode={editMode} onClick={() => onSeat?.(s)} />
                }))}
              </div>
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded border-2 border-emerald-500 bg-white" />Available</span>
        <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded border-2 border-pink-400 bg-white" />Ladies only</span>
        {!editMode && <><span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded bg-brand" />Selected</span>
          <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded border border-gray-200 bg-gray-100" />Booked</span>
          <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded border border-pink-200 bg-pink-50" />Booked by a woman</span></>}
        <span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded border-2 border-dashed border-gray-300" />Not for sale</span>
        <span className="flex items-center gap-1.5"><Armchair className="size-3.5" />Seat <BedDouble className="ml-1 size-3.5" />Sleeper berth</span>
      </div>
    </div>
  )
}

/** Buyer: pick seats on a date, boarding and dropping point. The summary beside the map shows each seat and the total. */
export function BusSeatPicker({ bus, date, loadTaken, value, onChange, currency, max = 10 }: {
  bus: BusView; date: string; loadTaken: (date: string) => Promise<BusTaken>; value: BusPick; onChange: (p: BusPick) => void; currency: string; max?: number
}) {
  const q = useQuery({ queryKey: ['bus-taken', date, loadTaken.toString()], queryFn: () => loadTaken(date), enabled: !!date, refetchInterval: 30_000 })
  const taken = q.data?.taken ?? []
  const toggle = (s: BusSeat) => {
    const on = value.seats.includes(s.id)
    if (!on && value.seats.length >= max) return
    onChange({ ...value, seats: on ? value.seats.filter((x) => x !== s.id) : [...value.seats, s.id] })
  }
  const byId = useMemo(() => Object.fromEntries(bus.seats.map((s) => [s.id, s])), [bus])
  const total = value.seats.reduce((t, id) => t + (byId[id]?.price ?? 0), 0)
  const types = useMemo(() => {
    const m = new Map<string, number | null | undefined>()
    bus.seats.filter((s) => !s.blocked).forEach((s) => { if (!m.has(seatType(s))) m.set(seatType(s), s.price) })
    return [...m.entries()]
  }, [bus])
  if (!date) return <p className="text-sm text-muted">Choose the travel date to see the seats.</p>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {types.map(([t, p]) => <span key={t} className="rounded-full border border-line bg-white px-2.5 py-0.5"><b>{t}</b>{p != null ? ` ${money(p, currency)}` : ''}</span>)}
        {q.data && <span className="font-semibold text-emerald-700">{plural(q.data.free, 'seat')} free on this date</span>}
      </div>
      <div className="grid gap-4 md:grid-cols-[auto_minmax(14rem,1fr)]">
        <div className="min-w-0 overflow-x-auto"><SeatMap bus={bus} taken={taken} female={q.data?.female ?? []} selected={value.seats} onSeat={toggle} currency={currency} /></div>
        <div className="space-y-3 rounded-xl border border-line bg-paper/60 p-3 text-sm">
          <p className="text-xs font-bold tracking-wide text-muted uppercase">Your seats</p>
          {!value.seats.length ? <p className="text-muted">Tap a free seat on the map (up to {max}).</p> : (
            <ul className="space-y-1">
              {value.seats.map((id) => (
                <li key={id} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">{byId[id]?.kind === 'Sleeper' ? <BedDouble className="size-3.5 text-brand" /> : <Armchair className="size-3.5 text-brand" />}<b>{id}</b><span className="text-xs text-muted">{byId[id] ? seatType(byId[id]) : ''}</span></span>
                  <span className="flex items-center gap-2">{byId[id]?.price != null && money(byId[id].price!, currency)}<button type="button" className="text-xs text-muted hover:text-red-600" onClick={() => toggle(byId[id])} aria-label={`Remove seat ${id}`}>✕</button></span>
                </li>
              ))}
              {total > 0 && <li className="flex justify-between border-t border-line pt-1 font-bold"><span>{value.seats.length} seat{value.seats.length === 1 ? '' : 's'}</span><span>{money(total, currency)}</span></li>}
            </ul>
          )}
          <label className="block"><span className="label">Boarding point</span>
            <select className="input" required value={value.boardingId ?? ''} onChange={(e) => onChange({ ...value, boardingId: e.target.value || null })}>
              <option value="">Choose</option>{bus.boarding.map((p) => <option key={p.id} value={p.id}>{stopLabel(p)}{p.landmark ? ` (${p.landmark})` : ''}</option>)}
            </select></label>
          <label className="block"><span className="label">Dropping point</span>
            <select className="input" required value={value.droppingId ?? ''} onChange={(e) => onChange({ ...value, droppingId: e.target.value || null })}>
              <option value="">Choose</option>{bus.dropping.map((p) => <option key={p.id} value={p.id}>{stopLabel(p)}{p.landmark ? ` (${p.landmark})` : ''}</option>)}
            </select></label>
        </div>
      </div>
      {q.error && <p className="text-xs text-red-700">Could not load the booked seats.</p>}
    </div>
  )
}

/** Amenities, cancellation slabs and points: shown on the listing. */
export function BusFacts({ bus }: { bus: BusView }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1 text-sm"><p className="label">Boarding points</p>{bus.boarding.map((p) => <p key={p.id}><b>{p.time}</b> {p.name}{p.landmark ? <span className="text-muted"> · {p.landmark}</span> : null}</p>)}</div>
      <div className="space-y-1 text-sm"><p className="label">Dropping points</p>{bus.dropping.map((p) => <p key={p.id}><b>{p.time}</b>{p.dayOffset ? <sup className="text-muted"> +{p.dayOffset}</sup> : null} {p.name}{p.landmark ? <span className="text-muted"> · {p.landmark}</span> : null}</p>)}</div>
      {bus.amenities.length > 0 && <div className="sm:col-span-2"><p className="label">Amenities</p><div className="flex flex-wrap gap-1.5">{bus.amenities.map((a) => <span key={a} className="rounded-full bg-paper px-2 py-0.5 text-xs">{a}</span>)}</div></div>}
      {bus.cancellation.length > 0 && (
        <div className="sm:col-span-2"><p className="label">Cancellation</p>
          <div className="flex flex-wrap gap-2 text-xs">{bus.cancellation.map((c) => <span key={c.hoursBefore} className="rounded-lg border border-line px-2 py-1">{c.hoursBefore > 0 ? `${c.hoursBefore}+ h before` : 'Less than that'}: <b>{c.refundPercent}% refund</b></span>)}</div></div>
      )}
    </div>
  )
}

// ---------------- Editor (seller) ----------------
export function BusLayoutEditor({ value, onChange, currency }: { value: BusInfo; onChange: (b: BusInfo) => void; currency: string }) {
  const set = (p: Partial<BusInfo>) => onChange({ ...value, ...p })
  const num = (v: string) => (v === '' ? null : Number(v))
  const cycle = (s: BusSeat) => set({ seats: value.seats.map((x) => (x.id !== s.id ? x : !x.ladies && !x.blocked ? { ...x, ladies: true } : x.ladies ? { ...x, ladies: false, blocked: true } : { ...x, blocked: false })) })
  const kinds = new Set(value.seats.map((s) => seatType(s)))
  const forSale = value.seats.filter((s) => !s.blocked).length
  const stops = (key: 'boarding' | 'dropping') => (
    <div className="space-y-2">
      <div className="flex items-center justify-between"><p className="text-sm font-semibold">{key === 'boarding' ? 'Boarding points' : 'Dropping points'}</p>
        <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ [key]: [...value[key], { id: '', name: '', time: key === 'boarding' ? '21:00' : '07:00', dayOffset: key === 'boarding' ? 0 : 1, landmark: '' }] })}><Plus className="size-3.5" /> Add</button></div>
      {value[key].map((p, k) => {
        const up = (q: Partial<BusStop>) => set({ [key]: value[key].map((x, j) => (j === k ? { ...x, ...q } : x)) })
        return (
          <div key={k} className="grid grid-cols-[1fr_90px_90px_auto] gap-2 sm:grid-cols-[1fr_1fr_90px_90px_auto]">
            <input className="input" placeholder="Place, e.g. Majestic" value={p.name} onChange={(e) => up({ name: e.target.value })} />
            <input className="input max-sm:col-span-4 max-sm:order-last" placeholder="Landmark (optional)" value={p.landmark ?? ''} onChange={(e) => up({ landmark: e.target.value })} />
            <input className="input" type="time" value={p.time} onChange={(e) => up({ time: e.target.value })} aria-label="Time" />
            <select className="input" value={p.dayOffset} onChange={(e) => up({ dayOffset: Number(e.target.value) })} aria-label="Day"><option value={0}>Same day</option><option value={1}>Next day</option><option value={2}>+2 days</option></select>
            <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ [key]: value[key].filter((_, j) => j !== k) })} aria-label="Remove"><Trash2 className="size-4" /></button>
          </div>
        )
      })}
    </div>
  )
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-[1fr_120px_140px]">
        <label className="text-sm"><span className="label">Layout</span>
          <select className="input" value={value.layout} onChange={(e) => { const t = TEMPLATES.find((x) => x.key === e.target.value); if (t) onChange({ ...value, ...newBus(t.key, value.rows), boarding: value.boarding, dropping: value.dropping, amenities: value.amenities, cancellation: value.cancellation, seaterPrice: value.seaterPrice, lowerSleeperPrice: value.lowerSleeperPrice, upperSleeperPrice: value.upperSleeperPrice, duration: value.duration }) }}>
            {!TEMPLATES.some((t) => t.key === value.layout) && <option value={value.layout}>{value.layout}</option>}
            {TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select></label>
        <label className="text-sm"><span className="label">Rows</span>
          <input className="input" type="number" min={1} max={25} value={value.rows} onChange={(e) => { const rows = Math.min(25, Math.max(1, Number(e.target.value) || 1)); const t = TEMPLATES.find((x) => x.key === value.layout); onChange(t ? { ...value, rows, seats: t.make(rows) } : { ...value, rows }) }} /></label>
        <label className="text-sm"><span className="label">Journey time</span><input className="input" placeholder="11h 00m" value={value.duration ?? ''} onChange={(e) => set({ duration: e.target.value })} /></label>
      </div>
      <div>
        <p className="mb-1 text-xs text-muted">Click a seat to mark it <b className="text-pink-700">ladies only</b>, click again for <b>not for sale</b>, again to reset. <b>{forSale}</b> seats for sale: that is the stock per date.</p>
        <SeatMap bus={value} editMode onSeat={cycle} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {(kinds.has('Seater') || kinds.has('Upper seater')) && <label className="text-sm"><span className="label">Seater price ({currency})</span><input className="input" type="number" min={0} value={value.seaterPrice ?? ''} onChange={(e) => set({ seaterPrice: num(e.target.value) })} /></label>}
        {kinds.has('Lower sleeper') && <label className="text-sm"><span className="label">Lower sleeper ({currency})</span><input className="input" type="number" min={0} value={value.lowerSleeperPrice ?? ''} onChange={(e) => set({ lowerSleeperPrice: num(e.target.value) })} /></label>}
        {kinds.has('Upper sleeper') && <label className="text-sm"><span className="label">Upper sleeper ({currency})</span><input className="input" type="number" min={0} value={value.upperSleeperPrice ?? ''} onChange={(e) => set({ upperSleeperPrice: num(e.target.value) })} /></label>}
        <p className="text-xs text-muted sm:col-span-3">Your own (net) price per seat. Empty uses the listing price. Buyers see their own price level on top.</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">{stops('boarding')}{stops('dropping')}</div>
      <div>
        <p className="mb-1 text-sm font-semibold">Amenities</p>
        <div className="flex flex-wrap gap-2">{BUS_AMENITIES.map((a) => {
          const on = (value.amenities ?? []).includes(a)
          return <button key={a} type="button" onClick={() => set({ amenities: on ? (value.amenities ?? []).filter((x) => x !== a) : [...(value.amenities ?? []), a] })} className={cx('rounded-full border px-3 py-1 text-xs', on ? 'border-brand bg-brand-light font-semibold text-brand' : 'border-line')}>{a}</button>
        })}</div>
      </div>
      <div>
        <p className="mb-1 flex items-center gap-1 text-sm font-semibold"><Flag className="size-4" /> Cancellation slabs</p>
        <div className="space-y-2">{(value.cancellation ?? []).map((c, k) => (
          <div key={k} className="flex flex-wrap items-center gap-2 text-sm">
            <input className="input w-24" type="number" min={0} value={c.hoursBefore} onChange={(e) => set({ cancellation: (value.cancellation ?? []).map((x, j) => (j === k ? { ...x, hoursBefore: Number(e.target.value) || 0 } : x)) })} aria-label="Hours before" />
            <span>h or more before departure:</span>
            <input className="input w-20" type="number" min={0} max={100} value={c.refundPercent} onChange={(e) => set({ cancellation: (value.cancellation ?? []).map((x, j) => (j === k ? { ...x, refundPercent: Number(e.target.value) || 0 } : x)) })} aria-label="Refund %" />
            <span>% refund</span>
            <button type="button" className="p-1 text-muted hover:text-red-600" onClick={() => set({ cancellation: (value.cancellation ?? []).filter((_, j) => j !== k) })} aria-label="Remove"><Trash2 className="size-4" /></button>
          </div>
        ))}
          <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ cancellation: [...(value.cancellation ?? []), { hoursBefore: 6, refundPercent: 25 }] })}><Plus className="size-3.5" /> Add slab</button>
        </div>
      </div>
    </div>
  )
}
