// Holiday package choices (owner, 26 Nov 2026: "multiple options: flight pairs, different hotels, car for two or SUV or sharing, extra bed";
// chose hotel category, flights, transport and meal plan, each priced as a difference on the base package). The seller adds choices per
// group (the first one is included in the base price); buyers pick one per group and see "+₹X" at their own level. Extra beds for a family
// are the occupancy prices (triple share = extra adult bed, child with / without bed).
import { Plus, Trash2 } from 'lucide-react'
import { money } from '../lib/format'
import { Button, cx } from './ui'

export type PkgChoice = { id: string; name: string; detail?: string | null; adult: number; child?: number | null; infant?: number | null; seats?: number | null; kind?: 'Sharing' | 'Private' | null }
export type PkgOptionGroups = { hotels?: PkgChoice[] | null; flights?: PkgChoice[] | null; transport?: PkgChoice[] | null; meals?: PkgChoice[] | null }
export type ChoiceView = { id: string; name: string; detail?: string | null; kind?: string | null; seats?: number | null; adult: number | null; child?: number | null; infant?: number | null }
export type GroupView = { key: 'hotel' | 'flight' | 'transport' | 'meal'; label: string; choices: ChoiceView[] }

const GROUPS: { key: keyof PkgOptionGroups; label: string; hint: string; placeholder: string; detail: string }[] = [
  { key: 'hotels', label: 'Hotel category', hint: 'Difference per adult / child (with bed) for the whole stay.', placeholder: 'Deluxe 4★', detail: 'Goa: Taj Holiday Village (2N) · Munnar: Fragrant Nature (2N)' },
  { key: 'flights', label: 'Flights', hint: 'Difference per adult / child / infant. First choice can be "Without flights".', placeholder: 'IndiGo, morning flights', detail: 'BLR 06:10 → GOI 07:20 · GOI 21:40 → BLR 22:45' },
  { key: 'transport', label: 'Transport', hint: 'Sharing = per person. Private = per vehicle for the whole trip, with the persons per vehicle; the number of vehicles follows the group size.', placeholder: 'SUV (Innova)', detail: 'Private, AC, driver allowance included' },
  { key: 'meals', label: 'Meal plan', hint: 'Difference per person per night.', placeholder: 'MAP (breakfast + dinner)', detail: '' },
]

/** Seller: the choice groups of a holiday package. */
export function ChoiceEditor({ value, onChange, currency }: { value: PkgOptionGroups | null | undefined; onChange: (v: PkgOptionGroups) => void; currency: string }) {
  const v = value ?? {}
  const set = (k: keyof PkgOptionGroups, list: PkgChoice[]) => onChange({ ...v, [k]: list })
  return (
    <div className="space-y-4" data-pkg-choices-editor>
      {GROUPS.map((g) => {
        const list = v[g.key] ?? []
        const upd = (i: number, p: Partial<PkgChoice>) => set(g.key, list.map((c, j) => (j === i ? { ...c, ...p } : c)))
        const num = (s: string) => (s === '' ? null : Number(s))
        return (
          <div key={g.key} className="rounded-xl border border-line p-3" data-pkg-group={g.key}>
            <p className="text-sm font-semibold">{g.label} <span className="font-normal text-muted">· {g.hint} Prices in {currency}; 0 = same price.</span></p>
            <div className="mt-2 space-y-2">
              {list.map((c, i) => (
                <div key={i} className="grid gap-2 rounded-lg bg-paper p-2 sm:grid-cols-[1.2fr_1.6fr_repeat(3,90px)_auto]">
                  <div><input className="input" placeholder={g.placeholder} value={c.name} onChange={(e) => upd(i, { name: e.target.value })} aria-label="Choice" />
                    {i === 0 && <p className="mt-0.5 text-[11px] font-semibold text-emerald-700">Included in the base price</p>}</div>
                  <input className="input" placeholder={g.detail || 'Details (optional)'} value={c.detail ?? ''} onChange={(e) => upd(i, { detail: e.target.value })} aria-label="Details" />
                  {g.key === 'transport' ? (<>
                    <select className="input" value={c.kind ?? 'Sharing'} onChange={(e) => upd(i, { kind: e.target.value as PkgChoice['kind'] })} aria-label="Kind"><option value="Sharing">Sharing</option><option value="Private">Private</option></select>
                    <input className="input" type="number" step="0.01" placeholder={c.kind === 'Private' ? 'Per vehicle' : 'Per person'} value={c.adult} onChange={(e) => upd(i, { adult: Number(e.target.value) })} aria-label="Price" />
                    {c.kind === 'Private' ? <input className="input" type="number" min={1} placeholder="Persons" value={c.seats ?? ''} onChange={(e) => upd(i, { seats: num(e.target.value) })} aria-label="Persons per vehicle" /> : <input className="input" type="number" step="0.01" placeholder="Child" value={c.child ?? ''} onChange={(e) => upd(i, { child: num(e.target.value) })} aria-label="Child" />}
                  </>) : (<>
                    <input className="input" type="number" step="0.01" placeholder="Adult" value={c.adult} onChange={(e) => upd(i, { adult: Number(e.target.value) })} aria-label="Adult" />
                    <input className="input" type="number" step="0.01" placeholder="Child" value={c.child ?? ''} onChange={(e) => upd(i, { child: num(e.target.value) })} aria-label="Child" />
                    {g.key === 'flights' || g.key === 'hotels' ? <input className="input" type="number" step="0.01" placeholder="Infant" value={c.infant ?? ''} onChange={(e) => upd(i, { infant: num(e.target.value) })} aria-label="Infant" /> : <span />}
                  </>)}
                  <button type="button" className="text-muted hover:text-red-600" onClick={() => set(g.key, list.filter((_, j) => j !== i))} aria-label="Remove choice"><Trash2 className="size-4" /></button>
                </div>
              ))}
              {list.length < 10 && <Button type="button" size="sm" variant="outline" onClick={() => set(g.key, [...list, { id: '', name: '', detail: '', adult: 0, kind: g.key === 'transport' ? 'Sharing' : null }])}><Plus className="size-4" /> Add {list.length === 0 ? 'the included choice' : 'a choice'}</Button>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

const diffText = (n: number | null | undefined, currency: string) => n == null ? '' : n === 0 ? 'included' : `${n > 0 ? '+' : '−'} ${money(Math.abs(n), currency)}`
const unitOf = (g: GroupView, c: ChoiceView) => g.key === 'meal' ? 'per person / night' : g.key === 'transport' && c.kind === 'Private' ? `per vehicle (up to ${c.seats ?? '?'})` : 'per person'

/** Buyer: the choices on the listing page (read only). */
export function ChoicesView({ groups, currency }: { groups: GroupView[]; currency: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-pkg-choices-view>
      {groups.map((g) => (
        <div key={g.key} className="rounded-xl border border-line p-3">
          <p className="label">{g.label}</p>
          <ul className="space-y-1.5 text-sm">{g.choices.map((c, i) => (
            <li key={c.id}><div className="flex justify-between gap-2"><b>{c.name}</b><span className={cx('text-xs', i === 0 ? 'text-emerald-700' : 'text-muted')}>{i === 0 ? 'included' : `${diffText(c.adult, currency)} ${unitOf(g, c)}`}</span></div>{c.detail && <p className="text-xs text-muted">{c.detail}</p>}</li>
          ))}</ul>
        </div>
      ))}
    </div>
  )
}

/** Buyer: pick one choice per group in the booking window. */
export function ChoicePicker({ groups, value, onChange, currency }: { groups: GroupView[]; value: Record<string, string>; onChange: (v: Record<string, string>) => void; currency: string }) {
  return (
    <div className="space-y-3" data-pkg-choices>
      {groups.map((g) => (
        <div key={g.key}><p className="label">{g.label}</p>
          <div className="grid gap-2 sm:grid-cols-2">{g.choices.map((c, i) => {
            const on = (value[g.key] ?? g.choices[0].id) === c.id
            return (
              <button type="button" key={c.id} onClick={() => onChange({ ...value, [g.key]: c.id })} data-choice={`${g.key}:${c.id}`}
                className={cx('rounded-lg border p-2.5 text-left text-sm', on ? 'border-brand bg-brand-light' : 'border-line hover:border-brand')}>
                <span className="flex justify-between gap-2"><b>{c.name}</b><span className={cx('text-xs', i === 0 ? 'text-emerald-700' : 'text-muted')}>{i === 0 ? 'included' : diffText(c.adult, currency)}</span></span>
                <span className="block text-xs text-muted">{c.detail || unitOf(g, c)}{i > 0 && c.detail ? ` · ${unitOf(g, c)}` : ''}</span>
              </button>
            )
          })}</div>
        </div>
      ))}
    </div>
  )
}
