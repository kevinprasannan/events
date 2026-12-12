import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SupplierTag } from './Handshake'
import { Anchor, CalendarDays, Eye, Ship, Users, Waves } from 'lucide-react'
import { money } from '../lib/format'
import { Fx } from '../lib/fx'
import { Badge, Button, Empty, ErrorNote, Select, Spinner, cx } from './ui'
import { useT } from '../lib/i18n'

// ---------------- Types (match ProductSearch.CruisesAsync) ----------------
export interface CruiseSearchQuery { destination?: string | null; port?: string | null; month?: string | null; nightsMin?: number | null; nightsMax?: number | null; line?: string | null; guests: number }
export interface CruiseKindPrice { kind: string; perPerson: number | null; cabinsLeft: number }
export interface CruiseDate { sailingId: string; date: string; from: number | null; cabinsLeft: number; kinds: CruiseKindPrice[] }
export interface CruiseOffer {
  inventoryId: number; title: string; line?: string | null; ship: string; nights: number; region?: string | null; embarkPort?: string | null; ports: string[]; seaDays: number
  image?: string | null; highlights: string[]; dates: CruiseDate[]; from: number | null; charges: number; currency: string; how: string; instant: boolean; label: string
  sellerName?: string | null; tier?: string | null; sellerId?: number | null; creditAvailable?: number | null; trust?: { score: number; verified: boolean } | null; rich: boolean
}
export interface CruiseResults { cruises: CruiseOffer[]; pricesHidden: boolean; canBook: boolean; message?: string | null }

interface Props {
  cacheKey: string
  search: (q: CruiseSearchQuery) => Promise<CruiseResults>
  onBook: (o: CruiseOffer, d: CruiseDate, guests: number) => void
  /** View page first (27 Nov 2026); Book now stays as a shortcut. */
  onView?: (o: CruiseOffer, d: CruiseDate, guests: number) => void
  bookLabel?: string
  hiddenPriceText?: string
}

const NIGHTS: [string, number | null, number | null][] = [['Any length', null, null], ['2-4 nights', 2, 4], ['5-7 nights', 5, 7], ['8+ nights', 8, null]]
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })

/** Cruise search: everything on sale is loaded once and the filters (built from the results) narrow it down. */
export default function CruiseSearch({ cacheKey, search, onBook, onView, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn }: Props) {
  const { t } = useT()
  const bookLabel = bookLabelIn ?? t('View & book')
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const nightsLabel: Record<string, string> = { 'Any length': t('Any length'), '2-4 nights': t('2-4 nights'), '5-7 nights': t('5-7 nights'), '8+ nights': t('8+ nights') }
  const [guests, setGuests] = useState(2)
  const all = useQuery({ queryKey: ['cruise-search', cacheKey, guests], queryFn: () => search({ guests }) })
  const [dest, setDest] = useState(''); const [port, setPort] = useState(''); const [month, setMonth] = useState(''); const [line, setLine] = useState(''); const [len, setLen] = useState(0); const [sort, setSort] = useState<'date' | 'price'>('date')
  const cruises = all.data?.cruises ?? []
  const opts = useMemo(() => ({
    dest: [...new Set(cruises.flatMap((c) => [c.region, ...c.ports]).filter((x): x is string => !!x))].sort(),
    port: [...new Set(cruises.map((c) => c.embarkPort).filter((x): x is string => !!x))].sort(),
    line: [...new Set(cruises.map((c) => c.line).filter((x): x is string => !!x))].sort(),
    month: [...new Set(cruises.flatMap((c) => c.dates.map((d) => d.date.slice(0, 7))))].sort(),
  }), [cruises])
  const [, lo, hi] = NIGHTS[len]
  const shown = cruises
    .filter((c) => (!dest || c.region === dest || c.ports.includes(dest)) && (!port || c.embarkPort === port) && (!line || c.line === line) && (lo == null || c.nights >= lo) && (hi == null || c.nights <= hi))
    .map((c) => ({ ...c, dates: month ? c.dates.filter((d) => d.date.startsWith(month)) : c.dates }))
    .filter((c) => c.dates.length > 0)
    .sort((a, b) => sort === 'price' ? (a.from ?? Infinity) - (b.from ?? Infinity) : a.dates[0].date.localeCompare(b.dates[0].date))
  const hidden = all.data?.pricesHidden

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Select label={t('Destination')} value={dest} onChange={(e) => setDest(e.target.value)}><option value="">{t('Anywhere')}</option>{opts.dest.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select label={t('Departure port')} value={port} onChange={(e) => setPort(e.target.value)}><option value="">{t('Any port')}</option>{opts.port.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select label={t('Month')} value={month} onChange={(e) => setMonth(e.target.value)}><option value="">{t('Any month')}</option>{opts.month.map((x) => <option key={x} value={x}>{monthLabel(x)}</option>)}</Select>
          <Select label={t('Length')} value={len} onChange={(e) => setLen(Number(e.target.value))}>{NIGHTS.map(([l], k) => <option key={l} value={k}>{nightsLabel[l] ?? l}</option>)}</Select>
          <Select label={t('Cruise line')} value={line} onChange={(e) => setLine(e.target.value)}><option value="">{t('Any line')}</option>{opts.line.map((x) => <option key={x}>{x}</option>)}</Select>
          <Select label={t('Guests per cabin')} value={guests} onChange={(e) => setGuests(Number(e.target.value))}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
        </div>
      </div>

      {all.isLoading ? <Spinner /> : all.error ? <ErrorNote error={all.error} /> : shown.length === 0 ? (
        <Empty title={t('No cruises match')}>{all.data?.message ?? t('Try another month, port or length.')}</Empty>
      ) : (
        <>
          <div className="flex items-center justify-between text-sm text-muted">
            <span>{shown.length > 1 ? t('{n} cruises', { n: shown.length }) : t('{n} cruise', { n: shown.length })} · {t('fares per person, 2 sharing')}</span>
            <label className="flex items-center gap-2">{t('Sort')} <select className="input w-auto py-1" value={sort} onChange={(e) => setSort(e.target.value as 'date' | 'price')}><option value="date">{t('Soonest')}</option><option value="price">{t('Lowest fare')}</option></select></label>
          </div>
          {shown.map((c) => <CruiseCard key={c.inventoryId} c={c} hidden={!!hidden} guests={guests} onBook={onBook} onView={onView} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />)}
        </>
      )}
    </div>
  )
}

function CruiseCard({ c, hidden, guests, onBook, onView, bookLabel, hiddenPriceText }: { c: CruiseOffer; hidden: boolean; guests: number; onBook: Props['onBook']; onView?: Props['onView']; bookLabel: string; hiddenPriceText: string }) {
  const { t, tc } = useT()
  const [pick, setPick] = useState(0)
  const d = c.dates[Math.min(pick, c.dates.length - 1)]
  const route = [c.embarkPort, ...c.ports.slice(1)].filter(Boolean) as string[]
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
      <div className="grid md:grid-cols-[260px_minmax(0,1fr)]">
        <div className="relative">
          {c.image ? <img src={c.image} alt="" className="h-44 w-full object-cover md:h-full" /> : <div className="flex h-44 items-center justify-center bg-paper md:h-full"><Ship className="size-10 text-muted" /></div>}
          <span className="absolute top-3 left-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold text-brand shadow">{t('{n} nights', { n: c.nights })}</span>
        </div>
        <div className="min-w-0 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-muted">{[c.line, c.ship].filter(Boolean).join(' · ')}</p>
              <h3 className="text-lg font-bold">{tc(c.title)}</h3>
              <p className="mt-1 flex flex-wrap items-center gap-1 text-sm text-ink/80">
                {route.map((p, k) => <span key={k} className="flex items-center gap-1">{k > 0 && <span className="text-muted">→</span>}<Anchor className="size-3.5 text-brand" />{p}</span>)}
                {c.seaDays > 0 && <span className="ml-1 flex items-center gap-1 text-xs text-sky-700"><Waves className="size-3.5" /> {c.seaDays > 1 ? t('{n} sea days', { n: c.seaDays }) : t('{n} sea day', { n: c.seaDays })}</span>}
              </p>
            </div>
            <div className="text-right">
              {hidden || d.from == null ? <p className="text-sm font-semibold text-muted">{hiddenPriceText}</p> : <>
                <p className="text-xs text-muted">{t('from')}</p>
                <p className="text-2xl font-bold text-brand">{money(d.from, c.currency)}</p>
                <Fx amount={d.from} currency={c.currency} className="block text-xs text-muted" />
                <p className="text-[11px] text-muted">{t('per person')}{c.charges > 0 ? ` + ${t('{amount} charges', { amount: money(c.charges, c.currency) })}` : ''}</p>
              </>}
            </div>
          </div>

          <div className="mt-3">
            <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-muted"><CalendarDays className="size-3.5" /> {t('Sail dates')}</p>
            <div className="flex flex-wrap gap-1.5">
              {c.dates.map((x, k) => (
                <button key={x.date} type="button" onClick={() => setPick(k)} className={cx('rounded-lg border px-2.5 py-1 text-xs', k === pick ? 'border-brand bg-brand-light font-semibold text-brand' : 'border-line hover:border-brand/50')}>
                  {new Date(x.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}{x.cabinsLeft >= 0 && x.cabinsLeft <= 5 ? <span className="ml-1 text-accent">· {t('{n} left', { n: x.cabinsLeft })}</span> : null}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {d.kinds.map((k) => (
              <div key={k.kind} className="rounded-lg bg-paper px-2.5 py-2">
                <p className="text-[11px] font-semibold text-muted">{k.kind}</p>
                <p className="text-sm font-bold tabular-nums">{hidden || k.perPerson == null ? '—' : money(k.perPerson, c.currency)}</p>
                {k.cabinsLeft <= 5 && <p className="text-[10px] text-accent">{t('{n} left', { n: k.cabinsLeft })}</p>}
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {c.highlights.slice(0, 3).map((h) => <Badge key={h} tone="brand">{tc(h)}</Badge>)}
            <span className="ml-auto flex items-center gap-2">
              <SupplierTag sellerId={c.sellerId} tier={c.tier} name={c.sellerName} credit={c.creditAvailable} currency={c.currency} price={c.from} instant={c.instant} label={c.label} compact />
              {onView ? <>
                <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => onBook(c, d, guests)} data-book-shortcut>{t('Book now')}</button>
                <Button size="sm" variant="accent" onClick={() => onView(c, d, guests)} data-view-trip><Eye className="size-4" /> {t('View details')}</Button>
              </> : <Button size="sm" variant="accent" onClick={() => onBook(c, d, guests)}><Users className="size-4" /> {bookLabel}</Button>}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
