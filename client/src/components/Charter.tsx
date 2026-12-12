// Charter (owner, 25 Nov 2026: "Charter & MICE, two products"; chose aircraft / private jet, helicopter, yacht / boat, coach / bus / car and
// "all options"): the seller prices a charter per trip, per hour (minimum hours) or per day, with the most guests one charter takes and
// extras (per booking, per guest, per hour / day). The listing price is the rate; buyers see the terms and extras at their own level.
import { Plus, Trash2 } from 'lucide-react'
import { money } from '../lib/format'
import { Input, Select } from './ui'

export type CharterBasis = 'trip' | 'hour' | 'day'
export type CharterExtra = { id: string; name: string; price: number; per: 'booking' | 'guest' | 'unit' }
export type CharterTerms = { basis: CharterBasis; minUnits: number; maxUnits: number; maxGuests: number; extras: CharterExtra[] }
export type CharterTermsView = { basis: CharterBasis; minUnits: number; maxUnits: number; maxGuests: number; extras: { id: string; name: string; per: CharterExtra['per']; price: number | null }[] }
export type CharterPick = { units: number; guests: number; time?: string | null; route?: string | null; extras: string[] }

const parse = <T,>(v: unknown): T | null => { try { return v == null || v === '' ? null : typeof v === 'string' ? JSON.parse(v) as T : v as T } catch { return null } }
export const readCharterTerms = (v: unknown) => parse<CharterTerms>(v)
export const readCharterView = (v: unknown) => parse<CharterTermsView>(v)
export const DEFAULT_CHARTER: CharterTerms = { basis: 'hour', minUnits: 2, maxUnits: 12, maxGuests: 8, extras: [] }
export const unitWord = (b: CharterBasis, n = 1) => b === 'hour' ? (n === 1 ? 'hour' : 'hours') : b === 'day' ? (n === 1 ? 'day' : 'days') : (n === 1 ? 'trip' : 'trips')
const perLabel = (p: CharterExtra['per'], b: CharterBasis) => p === 'guest' ? 'per guest' : p === 'unit' ? `per ${unitWord(b)}` : 'per booking'

/** Seller: how the charter is priced (the listing price is the rate per trip / hour / day). */
export function CharterTermsEditor({ value, onChange, currency }: { value: CharterTerms | null; onChange: (v: CharterTerms) => void; currency: string }) {
  const t = { ...DEFAULT_CHARTER, ...(value ?? {}) }
  const set = (p: Partial<CharterTerms>) => onChange({ ...t, ...p })
  const n = (s: string, min = 0) => Math.max(min, Math.round(Number(s) || 0))
  return (
    <div className="space-y-3 rounded-xl border border-line p-3" data-charter-editor>
      <p className="text-sm font-semibold">Charter pricing <span className="font-normal text-muted">· the listing price below is the rate {t.basis === 'trip' ? 'per trip' : `per ${unitWord(t.basis)}`}</span></p>
      <div className="grid gap-3 sm:grid-cols-4">
        <Select label="Price" value={t.basis} onChange={(e) => { const b = e.target.value as CharterBasis; set({ basis: b, minUnits: b === 'trip' ? 1 : t.minUnits, maxUnits: b === 'trip' ? 1 : Math.max(t.maxUnits, t.minUnits) }) }} data-charter-basis>
          <option value="trip">Per trip</option><option value="hour">Per hour</option><option value="day">Per day</option>
        </Select>
        {t.basis !== 'trip' && <Input label={`Minimum ${unitWord(t.basis, 2)}`} type="number" min={1} value={t.minUnits} onChange={(e) => set({ minUnits: n(e.target.value, 1) })} />}
        {t.basis !== 'trip' && <Input label={`Maximum ${unitWord(t.basis, 2)}`} type="number" min={t.minUnits} value={t.maxUnits} onChange={(e) => set({ maxUnits: n(e.target.value, 1) })} />}
        <Input label="Most guests per charter" type="number" min={1} value={t.maxGuests} onChange={(e) => set({ maxGuests: n(e.target.value, 1) })} data-charter-guests />
      </div>
      <div>
        <p className="label">Extras (optional)</p>
        <div className="space-y-2">
          {t.extras.map((x, k) => (
            <div key={k} className="grid grid-cols-[2fr_1fr_1fr_auto] gap-2">
              <input className="input" placeholder="e.g. Catering, fuel surcharge" value={x.name} aria-label="Extra" onChange={(e) => set({ extras: t.extras.map((y, j) => (j === k ? { ...y, name: e.target.value } : y)) })} />
              <input className="input" type="number" min={0} placeholder={currency} value={x.price} aria-label="Price" onChange={(e) => set({ extras: t.extras.map((y, j) => (j === k ? { ...y, price: Math.max(0, Number(e.target.value) || 0) } : y)) })} />
              <select className="input" value={x.per} aria-label="Charged" onChange={(e) => set({ extras: t.extras.map((y, j) => (j === k ? { ...y, per: e.target.value as CharterExtra['per'] } : y)) })}>
                <option value="booking">per booking</option><option value="guest">per guest</option>{t.basis !== 'trip' && <option value="unit">per {unitWord(t.basis)}</option>}
              </select>
              <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ extras: t.extras.filter((_, j) => j !== k) })} aria-label="Remove extra"><Trash2 className="size-4" /></button>
            </div>
          ))}
          {t.extras.length < 20 && <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ extras: [...t.extras, { id: '', name: '', price: 0, per: 'booking' }] })}><Plus className="size-3.5" /> Add an extra</button>}
        </div>
      </div>
    </div>
  )
}

/** Buyer: the charter terms at the buyer's level, on the listing page. */
export function CharterTermsCard({ v, rate, currency }: { v: CharterTermsView; rate: number | null; currency: string }) {
  return (
    <div className="space-y-2 text-sm" data-charter-view>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <p><span className="text-muted">Rate:</span> <b>{rate != null ? money(rate, currency) : '—'}</b> {v.basis === 'trip' ? 'per trip' : `per ${unitWord(v.basis)}`}</p>
        {v.basis !== 'trip' && <p><span className="text-muted">{v.minUnits === v.maxUnits ? 'Length:' : 'Book:'}</span> {v.minUnits === v.maxUnits ? `${v.minUnits} ${unitWord(v.basis, v.minUnits)}` : `${v.minUnits} to ${v.maxUnits} ${unitWord(v.basis, 2)}`}</p>}
        <p><span className="text-muted">Guests:</span> up to {v.maxGuests} per charter</p>
      </div>
      {!!v.extras.length && (
        <div><p className="label">Extras</p><ul className="grid gap-1 sm:grid-cols-2">{v.extras.map((x) => <li key={x.id} className="flex justify-between gap-2 rounded-lg bg-paper px-2.5 py-1.5"><span>{x.name}</span><span className="text-muted">{x.price === 0 ? 'free' : x.price != null ? `${money(x.price, currency)} ${perLabel(x.per, v.basis)}` : '—'}</span></li>)}</ul></div>
      )}
    </div>
  )
}

/** Buyer: the booking choices (hours / days, guests, start time, route / plan, extras). */
export function CharterPicker({ v, value, onChange, count, currency }: { v: CharterTermsView; value: CharterPick; onChange: (p: CharterPick) => void; count: number; currency: string }) {
  const set = (p: Partial<CharterPick>) => onChange({ ...value, ...p })
  const cap = v.maxGuests * Math.max(1, count)
  return (
    <div className="space-y-3 rounded-xl border border-line p-3" data-charter-picker>
      <div className="grid gap-3 sm:grid-cols-3">
        {v.basis !== 'trip' && (
          <Input label={unitWord(v.basis, 2)[0].toUpperCase() + unitWord(v.basis, 2).slice(1)} type="number" min={v.minUnits} max={v.maxUnits} value={value.units}
            onChange={(e) => set({ units: Math.min(v.maxUnits, Math.max(v.minUnits, Math.round(Number(e.target.value) || v.minUnits))) })} hint={`${v.minUnits}–${v.maxUnits}`} data-charter-units />
        )}
        <Input label="Guests" type="number" min={1} max={cap} value={value.guests} onChange={(e) => set({ guests: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
          hint={`Up to ${cap}${count > 1 ? ` on ${count} charters` : ''}`} data-charter-pax />
        <Input label="Start time" type="time" value={value.time ?? ''} onChange={(e) => set({ time: e.target.value || null })} />
      </div>
      <Input label="Route / plan (optional)" maxLength={200} placeholder="e.g. Mumbai → Goa → Mumbai, or Marina → Palm → Atlantis" value={value.route ?? ''} onChange={(e) => set({ route: e.target.value || null })} />
      {!!v.extras.length && (
        <div className="space-y-1">
          <p className="label">Extras</p>
          {v.extras.map((x) => (
            <label key={x.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={value.extras.includes(x.id)}
              onChange={() => set({ extras: value.extras.includes(x.id) ? value.extras.filter((y) => y !== x.id) : [...value.extras, x.id] })} />
              {x.name} <span className="text-xs text-muted">{x.price === 0 ? 'free' : x.price != null ? `${money(x.price, currency)} ${perLabel(x.per, v.basis)}` : ''}</span></label>
          ))}
        </div>
      )}
    </div>
  )
}
