import { Plus, Trash2 } from 'lucide-react'
import { money } from '../lib/format'
import { Button, Input, cx } from './ui'

// ---------------- Types (match Infrastructure/Hotels.cs) ----------------
/** Seller side: own prices per room per night. Double occupancy is the listing price (or the date-wise rate). */
export interface HotelRooms { single?: number | null; extraAdult?: number | null; childWithBed?: number | null; childNoBed?: number | null; maxAdults: number; maxChildren: number; childMaxAge: number }
/** Buyer side: single as a room price, extras as the amount they add, at the buyer's level (null = hidden). */
export interface HotelRoomsView {
  single?: number | null; extraAdult?: number | null; childWithBed?: number | null; childNoBed?: number | null
  hasSingle: boolean; hasExtraAdult: boolean; hasChildBed: boolean; hasChildNoBed: boolean; maxAdults: number; maxChildren: number; childMaxAge: number
}
export interface HotelRoomPick { adults: number; childBed: number; childNoBed: number }
export const newHotelRooms = (): HotelRooms => ({ single: null, extraAdult: null, childWithBed: null, childNoBed: null, maxAdults: 3, maxChildren: 2, childMaxAge: 11 })

/** Listing form: room prices by occupancy, per room per night. */
export function HotelRoomsEditor({ value, onChange, currency }: { value: HotelRooms; onChange: (v: HotelRooms) => void; currency: string }) {
  const set = (p: Partial<HotelRooms>) => onChange({ ...value, ...p })
  const num = (v: string) => (v === '' ? null : Math.max(0, Number(v) || 0))
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <Input label={`Single occupancy room (${currency})`} type="number" min={0} value={value.single ?? ''} onChange={(e) => set({ single: num(e.target.value) })} hint="1 adult; empty = same as double" />
        <Input label={`Extra adult (${currency})`} type="number" min={0} value={value.extraAdult ?? ''} onChange={(e) => set({ extraAdult: num(e.target.value) })} hint="3rd / 4th adult, extra bed" required={value.maxAdults > 2} />
        <Input label={`Child with extra bed (${currency})`} type="number" min={0} value={value.childWithBed ?? ''} onChange={(e) => set({ childWithBed: num(e.target.value) })} />
        <Input label={`Child without bed (${currency})`} type="number" min={0} value={value.childNoBed ?? ''} onChange={(e) => set({ childNoBed: num(e.target.value) })} />
        <Input label="Most adults per room" type="number" min={1} max={8} value={value.maxAdults} onChange={(e) => set({ maxAdults: Math.min(8, Math.max(1, Number(e.target.value) || 1)) })} />
        <Input label="Most children per room" type="number" min={0} max={6} value={value.maxChildren} onChange={(e) => set({ maxChildren: Math.min(6, Math.max(0, Number(e.target.value) || 0)) })} />
        <Input label="Child age up to" type="number" min={1} max={17} value={value.childMaxAge} onChange={(e) => set({ childMaxAge: Math.min(17, Math.max(1, Number(e.target.value) || 11)) })} />
      </div>
      <p className="text-xs text-muted">Per room per night. Double occupancy (2 adults) is the price below (or the date-wise rate). Extra adults and children are added on top; leave a type empty if you don't offer it.</p>
    </div>
  )
}

/** Booking: rooms with adults and children each; shows each room's price per night when prices are visible. */
export function HotelRoomsPicker({ h, rooms, onChange, base, currency }: { h: HotelRoomsView; rooms: HotelRoomPick[]; onChange: (r: HotelRoomPick[]) => void; base?: number | null; currency: string }) {
  const set = (k: number, p: Partial<HotelRoomPick>) => onChange(rooms.map((r, j) => (j === k ? { ...r, ...p } : r)))
  const roomPrice = (r: HotelRoomPick) => {
    if (base == null) return null
    const a = r.adults === 1 ? (h.single ?? base) : base + Math.max(0, r.adults - 2) * (h.extraAdult ?? 0)
    return a + r.childBed * (h.childWithBed ?? 0) + r.childNoBed * (h.childNoBed ?? 0)
  }
  const Step = ({ value, min, max, onSet, label }: { value: number; min: number; max: number; onSet: (n: number) => void; label: string }) => (
    <span className="flex items-center gap-1.5">
      <button type="button" className="size-7 rounded-full border border-line text-sm font-bold disabled:opacity-40" disabled={value <= min} onClick={() => onSet(value - 1)} aria-label={`Fewer ${label}`}>−</button>
      <span className="w-5 text-center text-sm font-semibold tabular-nums">{value}</span>
      <button type="button" className="size-7 rounded-full border border-line text-sm font-bold disabled:opacity-40" disabled={value >= max} onClick={() => onSet(value + 1)} aria-label={`More ${label}`}>+</button>
    </span>
  )
  return (
    <div className="rounded-lg border border-line p-3">
      <p className="label">Rooms and guests</p>
      <div className="space-y-2">
        {rooms.map((r, k) => {
          const kids = r.childBed + r.childNoBed
          const p = roomPrice(r)
          return (
            <div key={k} className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-paper px-3 py-2 text-sm">
              <b className="w-16">Room {k + 1}</b>
              <span className="flex items-center gap-2">Adults <Step value={r.adults} min={1} max={h.maxAdults} onSet={(n) => set(k, { adults: n })} label="adults" /></span>
              {h.hasChildBed && <span className={cx('flex items-center gap-2', h.maxChildren === 0 && 'hidden')}>Child, extra bed <Step value={r.childBed} min={0} max={h.maxChildren - r.childNoBed} onSet={(n) => set(k, { childBed: n })} label="children with bed" /></span>}
              {h.hasChildNoBed && <span className={cx('flex items-center gap-2', h.maxChildren === 0 && 'hidden')}>Child, no bed <Step value={r.childNoBed} min={0} max={h.maxChildren - r.childBed} onSet={(n) => set(k, { childNoBed: n })} label="children without bed" /></span>}
              <span className="ml-auto text-right text-xs text-muted">{r.adults === 1 ? 'Single' : r.adults === 2 ? 'Double' : `${r.adults} adults`}{kids ? ` + ${kids} child` : ''}{p != null && <b className="ml-2 text-sm text-ink">{money(p, currency)}<span className="font-normal text-muted"> / night</span></b>}</span>
              {rooms.length > 1 && <button type="button" className="text-muted hover:text-red-600" onClick={() => onChange(rooms.filter((_, j) => j !== k))} aria-label={`Remove room ${k + 1}`}><Trash2 className="size-4" /></button>}
            </div>
          )
        })}
      </div>
      <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => onChange([...rooms, { adults: 2, childBed: 0, childNoBed: 0 }])}><Plus className="size-4" /> Add room</Button>
      <p className="mt-1 text-xs text-muted">Children up to {h.childMaxAge} years. Up to {h.maxAdults} adults{h.maxChildren ? ` and ${h.maxChildren} children` : ''} per room.</p>
    </div>
  )
}
