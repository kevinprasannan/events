import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SupplierTag } from './Handshake'
import { CalendarDays, Eye, MapPin, Mic2, PartyPopper, Tag, Ticket, Trophy } from 'lucide-react'
import { money, todayIso } from '../lib/format'
import { Fx } from '../lib/fx'
import { SPORTS } from '../lib/categories'
import { Button, Empty, ErrorNote, Input, Select, Spinner, cx } from './ui'
import { useT } from '../lib/i18n'

// ---------------- Types (match ProductSearch.EventsAsync) ----------------
export interface EventShowOffer { showId: string; start: string; gatesOpen?: string | null; left: number; from: number | null }
export interface EventOffer {
  inventoryId: number; title: string; eventType?: string | null; organiser?: string | null; venue: string; city?: string | null; venueKind: string; image?: string | null
  highlights: string[]; lineUp: string[]; shows: EventShowOffer[]; from: number | null; left: number; earlyBird: boolean; currency: string; how: string; instant: boolean
  label: string; sellerName?: string | null; tier?: string | null; sellerId?: number | null; creditAvailable?: number | null
  /** Sports events (26 Nov 2026): sport, tournament and teams for the Sports filters. */
  sport?: string | null; tournament?: string | null; homeTeam?: string | null; awayTeam?: string | null; country?: string | null
}
export interface EventResults { events: EventOffer[]; pricesHidden: boolean; canBook: boolean; message?: string | null }

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()
const same = (v: string | null | undefined, q: string) => !q || norm(v) === norm(q)
const has = (v: string | null | undefined, q: string) => !q || norm(v).includes(norm(q))
const isSports = (e: EventOffer) => e.eventType === 'Sports' || !!e.sport
type Item = { e: EventOffer; date: string; price: number | null }

/** A drop-down of the names found in the organisers' own sports events (plus the usual sports). */
function NameSelect({ label, value, onChange, names, any, ...rest }: {
  label: string; value: string; onChange: (v: string) => void; names: string[]; any: string; 'data-filter'?: string
}) {
  return (
    <Select label={label} value={value} data-filter={rest['data-filter']} onChange={(e) => onChange(e.target.value)}>
      <option value="">{any}</option>
      {names.map((n) => <option key={n} value={n}>{n}</option>)}
    </Select>
  )
}

/**
 * Event search: everything on sale is loaded once and the filters narrow it down. "All events / Sports" (owner, 26 Nov 2026): Sports shows
 * the organisers' sports events only, with sport, tournament, team / player, country, city and date filters. (The live Sports Events 365
 * broker was removed in the events-only phase 2: only the organisers' own listings.)
 */
export default function EventSearch({ cacheKey, search, onBook, onView, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn, initial }: {
  cacheKey: string; search: () => Promise<EventResults>; onBook: (o: EventOffer, s: EventShowOffer) => void; onView?: (o: EventOffer, s: EventShowOffer) => void; bookLabel?: string; hiddenPriceText?: string
  /** Filters to start with (the home page's search box, city and type links: /search?q=&city=&type=). */
  initial?: { q?: string; city?: string; type?: string }
}) {
  const { t } = useT()
  const bookLabel = bookLabelIn ?? t('Choose seats')
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const all = useQuery({ queryKey: ['event-search', cacheKey], queryFn: search })
  const [mode, setMode] = useState<'all' | 'sports'>('all')
  const [q, setQ] = useState(initial?.q ?? '')
  const [city, setCity] = useState(initial?.city ?? ''); const [type, setType] = useState(initial?.type ?? ''); const [month, setMonth] = useState(''); const [sort, setSort] = useState<'date' | 'price'>('date')
  const [sport, setSport] = useState(''); const [tournament, setTournament] = useState(''); const [team, setTeam] = useState('')
  const [sCountry, setSCountry] = useState(''); const [sCity, setSCity] = useState('')
  const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const [supplier, setSupplier] = useState('')   // '' = all, 'hs' = handshake suppliers only, else a seller id
  const sportsOn = mode === 'sports'
  const events = useMemo(() => all.data?.events ?? [], [all.data])
  const ownSports = useMemo(() => events.filter(isSports), [events])
  const names = (f: (e: EventOffer) => (string | null | undefined)[]) => [...new Set(ownSports.flatMap(f).filter((x): x is string => !!x))].sort()
  const opts = useMemo(() => ({
    city: [...new Set(events.map((e) => e.city).filter((x): x is string => !!x))].sort(),
    type: [...new Set(events.map((e) => e.eventType).filter((x): x is string => !!x))].sort(),
    month: [...new Set(events.flatMap((e) => e.shows.map((s) => s.start.slice(0, 7))))].sort(),
  }), [events])
  // Supplier filter (owner, 24 Nov 2026: "need a filter supplier and hints of indicator of handshake agents"): agents only, where the
  // supplier is named (agency websites never name it); handshake suppliers (with a credit account) first, marked 🤝.
  const suppliers = useMemo(() => {
    const m = new Map<number, { id: number; name: string; hs: boolean }>()
    for (const e of events) if (e.sellerId != null && e.sellerName) m.set(e.sellerId, { id: e.sellerId, name: e.sellerName, hs: (m.get(e.sellerId)?.hs ?? false) || e.creditAvailable != null })
    return [...m.values()].sort((a, b) => Number(b.hs) - Number(a.hs) || a.name.localeCompare(b.name))
  }, [events])
  const bySupplier = (e: EventOffer) => !supplier || (supplier === 'hs' ? e.creditAvailable != null : String(e.sellerId) === supplier)
  const supplierSelect = suppliers.length > 1 ? (
    <Select label={t('Supplier')} value={supplier} onChange={(e) => setSupplier(e.target.value)} data-supplier-filter>
      <option value="">{t('All suppliers')}</option>
      {suppliers.some((x) => x.hs) && <option value="hs">🤝 {t('Handshake suppliers only')}</option>}
      {suppliers.map((x) => <option key={x.id} value={String(x.id)}>{x.hs ? '🤝 ' : ''}{x.name}</option>)}
    </Select>
  ) : null

  const inDates = (d: string) => (!from || d.slice(0, 10) >= from) && (!to || d.slice(0, 10) <= to)
  const shown: Item[] = events
    .filter(bySupplier)
    .filter((e) => sportsOn
      ? isSports(e) && same(e.sport, sport) && same(e.tournament, tournament) && (has(e.homeTeam, team) || has(e.awayTeam, team) || has(e.title, team))
        && same(e.country, sCountry) && same(e.city, sCity)
      : (!city || same(e.city, city)) && (!type || same(e.eventType, type)) && matchesText(e, q))
    .map((e) => ({ ...e, shows: e.shows.filter((s) => (sportsOn ? inDates(s.start) : !month || s.start.startsWith(month))) }))
    .filter((e) => e.shows.length > 0)
    .map((e) => ({ e, date: e.shows[0].start, price: e.from }))
    .sort((a, b) => sort === 'price' ? (a.price ?? Infinity) - (b.price ?? Infinity) : a.date.localeCompare(b.date))
  const hidden = !!all.data?.pricesHidden
  return (
    <div className="space-y-5" data-event-search>
      <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label={t('Events or sports')} data-sports-switch>
          {([['all', t('All events'), PartyPopper], ['sports', t('Sports'), Trophy]] as const).map(([k, label, Icon]) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)} data-mode={k}
              className={cx('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors', mode === k ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white hover:border-brand/50')}>
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
        {sportsOn ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-sports-filters>
            <NameSelect label={t('Sport')} any={t('All sports')} value={sport} data-filter="sport"
              onChange={(v) => { setSport(v); setTournament(''); setTeam('') }} names={[...new Set([...SPORTS, ...names((e) => [e.sport])])]} />
            <NameSelect label={t('Tournament / competition')} any={t('Any')} value={tournament} data-filter="tournament"
              onChange={setTournament} names={names((e) => (!sport || same(e.sport, sport) ? [e.tournament] : []))} />
            <Input label={t('Team / player')} value={team} onChange={(e) => setTeam(e.target.value)} placeholder={t('Liverpool, India…')} maxLength={60} />
            <NameSelect label={t('Country')} any={t('Any country')} value={sCountry} data-filter="country" onChange={(v) => { setSCountry(v); setSCity('') }} names={names((e) => [e.country])} />
            <NameSelect label={t('City')} any={t('Any city')} value={sCity} data-filter="city" onChange={setSCity} names={names((e) => (same(e.country, sCountry) ? [e.city] : []))} />
            <Input label={t('From')} type="date" min={todayIso()} value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input label={t('To')} type="date" min={from || todayIso()} value={to} onChange={(e) => setTo(e.target.value)} />
            <Select label={t('Sort')} value={sort} onChange={(e) => setSort(e.target.value as 'date' | 'price')}><option value="date">{t('Soonest')}</option><option value="price">{t('Lowest price')}</option></Select>
            {supplierSelect}
          </div>
        ) : (
          <div className={cx('grid gap-3 sm:grid-cols-2', supplierSelect ? 'lg:grid-cols-6' : 'lg:grid-cols-5')}>
            <Input label={t('Event, artist or venue')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search events')} maxLength={60} data-filter="q" />
            <Select label={t('City')} value={opts.city.find((x) => same(x, city)) ?? city} onChange={(e) => setCity(e.target.value)}><option value="">{t('Any city')}</option>{opts.city.map((x) => <option key={x}>{x}</option>)}</Select>
            <Select label={t('Type')} value={opts.type.find((x) => same(x, type)) ?? type} onChange={(e) => setType(e.target.value)}><option value="">{t('All events')}</option>{opts.type.map((x) => <option key={x}>{x}</option>)}</Select>
            <Select label={t('Month')} value={month} onChange={(e) => setMonth(e.target.value)}><option value="">{t('Any month')}</option>{opts.month.map((x) => <option key={x} value={x}>{monthLabel(x)}</option>)}</Select>
            <Select label={t('Sort')} value={sort} onChange={(e) => setSort(e.target.value as 'date' | 'price')}><option value="date">{t('Soonest')}</option><option value="price">{t('Lowest price')}</option></Select>
            {supplierSelect}
          </div>
        )}
      </div>
      {all.isLoading ? <Spinner /> : all.error ? <ErrorNote error={all.error} /> : shown.length === 0 ? <Empty title={sportsOn ? t('No sports events match') : t('No events match')}>{sportsOn ? t('Try another sport, team or dates.') : all.data?.message ?? t('Try another city or month.')}</Empty> : (
        <div className="grid gap-4 md:grid-cols-2" data-event-results>
          {shown.map((x) => <EventCard key={`own-${x.e.inventoryId}`} e={x.e} hidden={hidden} onBook={onBook} onView={onView} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />)}
        </div>
      )}
    </div>
  )
}

function EventCard({ e, hidden, onBook, onView, bookLabel, hiddenPriceText }: { e: EventOffer; hidden: boolean; onBook: (o: EventOffer, s: EventShowOffer) => void; onView?: (o: EventOffer, s: EventShowOffer) => void; bookLabel: string; hiddenPriceText: string }) {
  const [pick, setPick] = useState(Math.max(0, e.shows.findIndex((s) => s.left > 0)))
  const { t, tc } = useT()
  const s = e.shows[Math.min(pick, e.shows.length - 1)]
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-sm" data-event-own>
      <div className="relative">
        {e.image ? <img src={e.image} alt="" className="h-32 w-full object-cover" /> : <div className="flex h-32 items-center justify-center bg-brand-light"><PartyPopper className="size-10 text-brand" /></div>}
        <div className="absolute top-3 left-3 flex gap-1.5">{(e.sport ?? e.eventType) && <span className="rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold text-brand shadow">{e.sport ?? e.eventType}</span>}{e.earlyBird && <span className="flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white shadow"><Tag className="size-3" /> {t('Early bird')}</span>}</div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-lg leading-snug font-bold">{tc(e.title)}</h3>
        {e.tournament && <p className="mt-0.5 flex items-center gap-1 text-sm text-ink/80"><Trophy className="size-4 text-accent" /> {e.tournament}</p>}
        <p className="mt-1 flex items-center gap-1 text-sm text-muted"><MapPin className="size-4" /> {[e.venue, e.city].filter(Boolean).join(', ')}</p>
        {e.lineUp.length > 0 && <p className="mt-1 flex items-center gap-1 text-sm text-ink/80"><Mic2 className="size-4 text-accent" /> {e.lineUp.join(' · ')}</p>}
        <p className="mt-3 mb-1 flex items-center gap-1 text-xs font-semibold text-muted"><CalendarDays className="size-3.5" /> {t('Shows')}</p>
        <div className="flex flex-wrap gap-1.5">
          {e.shows.map((x, k) => (
            <button key={x.showId} type="button" disabled={x.left === 0} onClick={() => setPick(k)} className={cx('rounded-lg border px-2.5 py-1 text-xs disabled:opacity-40', k === pick ? 'border-brand bg-brand-light font-semibold text-brand' : 'border-line hover:border-brand/50')}>
              {new Date(x.start).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}{x.left < 0 ? null : x.left === 0 ? ` · ${t('sold out')}` : x.left <= 20 ? <span className="ml-1 text-accent">· {t('{n} left', { n: x.left })}</span> : null}
            </button>
          ))}
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-4">
          <div>
            {hidden || s.from == null ? <p className="text-sm font-semibold text-muted">{hiddenPriceText}</p> : <>
              <p className="text-xs text-muted">{t('from')}</p><p className="text-2xl font-bold text-brand">{money(s.from, e.currency)}</p><Fx amount={s.from} currency={e.currency} className="block text-xs text-muted" />
            </>}
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <span className="flex items-center gap-1.5"><SupplierTag sellerId={e.sellerId} tier={e.tier} name={e.sellerName} credit={e.creditAvailable} currency={e.currency} price={s.from} instant={e.instant} label={e.label} compact /></span>
            {onView ? <>
              <Button size="sm" variant="accent" onClick={() => onView(e, s)} data-view-trip><Eye className="size-4" /> {t('View details')}</Button>
              {s.left !== 0 && <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => onBook(e, s)} data-book-shortcut>{bookLabel}</button>}
            </> : <Button size="sm" variant="accent" disabled={s.left === 0} onClick={() => onBook(e, s)}><Ticket className="size-4" /> {bookLabel}</Button>}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Free-text filter: every word must be in the title, line-up, venue, city, organiser or type. */
function matchesText(e: EventOffer, q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = [e.title, e.organiser, e.venue, e.city, e.eventType, ...(e.lineUp ?? [])].filter(Boolean).join(' ').toLowerCase()
  return words.every((w) => hay.includes(w))
}
