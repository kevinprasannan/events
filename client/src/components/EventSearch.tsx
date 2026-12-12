import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SupplierTag } from './Handshake'
import { CalendarDays, Eye, MapPin, Mic2, PartyPopper, Tag, Ticket, Trophy } from 'lucide-react'
import { money, todayIso } from '../lib/format'
import { Fx } from '../lib/fx'
import { SPORTS } from '../lib/categories'
import { Button, Empty, ErrorNote, Input, Notice, Select, Spinner, cx } from './ui'
import { useT } from '../lib/i18n'
import { BROKER, LiveSportsCard, Sports365BookModal, useSportsLookup, type SportsLiveEvent, type SportsLiveResults, type SportsQuery, type SportsRef } from './Sports365'

// ---------------- Types (match ProductSearch.EventsAsync) ----------------
export interface EventShowOffer { showId: string; start: string; gatesOpen?: string | null; left: number; from: number | null }
export interface EventOffer {
  inventoryId: number; title: string; eventType?: string | null; organiser?: string | null; venue: string; city?: string | null; venueKind: string; image?: string | null
  highlights: string[]; lineUp: string[]; shows: EventShowOffer[]; from: number | null; left: number; earlyBird: boolean; currency: string; how: string; instant: boolean
  label: string; sellerName?: string | null; tier?: string | null; sellerId?: number | null; creditAvailable?: number | null
  /** Sports events (26 Nov 2026): the same filters as live Sports Events 365 events. */
  sport?: string | null; tournament?: string | null; homeTeam?: string | null; awayTeam?: string | null; country?: string | null
}
export interface EventResults { events: EventOffer[]; pricesHidden: boolean; canBook: boolean; message?: string | null }

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()
const same = (v: string | null | undefined, q: string) => !q || norm(v) === norm(q)
const has = (v: string | null | undefined, q: string) => !q || norm(v).includes(norm(q))
const isSports = (e: EventOffer) => e.eventType === 'Sports' || !!e.sport
type Item = { kind: 'own'; e: EventOffer; date: string; price: number | null } | { kind: 'live'; l: SportsLiveEvent; date: string; price: number | null }

/**
 * A sports filter choice: id = a Sports Events 365 id (live events are filtered by it on the server), name = what the agencies' own events are
 * matched on. A name without an id comes from the agencies' own events only (then live events are matched by name here).
 */
type Pick = { id?: string; name: string }
const NONE: Pick = { name: '' }
const val = (p: Pick) => (p.id ? `id:${p.id}` : p.name ? `n:${p.name}` : '')

/** A drop-down of Sports Events 365 choices (ids) plus names found only in the agencies' own events. */
function PickSelect({ label, value, onChange, refs, names, any, disabled, hint, ...rest }: {
  label: string; value: Pick; onChange: (p: Pick) => void; refs: SportsRef[]; names: string[]; any: string; disabled?: boolean; hint?: string; 'data-filter'?: string
}) {
  const extra = names.filter((n) => !refs.some((r) => norm(r.name) === norm(n)))
  return (
    <Select label={label} value={val(value)} disabled={disabled} hint={hint} data-filter={rest['data-filter']}
      onChange={(e) => {
        const v = e.target.value
        if (v.startsWith('id:')) { const r = refs.find((x) => x.id === v.slice(3)); onChange(r ? { id: r.id, name: r.name } : NONE) }
        else onChange(v.startsWith('n:') ? { name: v.slice(2) } : NONE)
      }}>
      <option value="">{any}</option>
      {refs.map((r) => <option key={`id:${r.id}`} value={`id:${r.id}`}>{r.name}</option>)}
      {extra.map((n) => <option key={`n:${n}`} value={`n:${n}`}>{n}</option>)}
    </Select>
  )
}

/**
 * Event search: everything on sale is loaded once and the filters narrow it down. "All events / Sports" (owner, 26 Nov 2026): Sports shows
 * sports events only, with sport, tournament, team / player, country, city and date filters; for agents (live given) the live Sports Events 365
 * events are mixed in with the agencies' own events, and the drop-downs come from Sports Events 365's own lists (ids under the hood).
 */
export default function EventSearch({ cacheKey, search, onBook, onView, bookLabel: bookLabelIn, hiddenPriceText: hiddenIn, live }: {
  cacheKey: string; search: () => Promise<EventResults>; onBook: (o: EventOffer, s: EventShowOffer) => void; onView?: (o: EventOffer, s: EventShowOffer) => void; bookLabel?: string; hiddenPriceText?: string
  live?: (q: SportsQuery) => Promise<SportsLiveResults>
}) {
  const { t } = useT()
  const bookLabel = bookLabelIn ?? t('Choose seats')
  const hiddenPriceText = hiddenIn ?? t('Log in to see price')
  const all = useQuery({ queryKey: ['event-search', cacheKey], queryFn: search })
  const [mode, setMode] = useState<'all' | 'sports'>('all')
  const [city, setCity] = useState(''); const [type, setType] = useState(''); const [month, setMonth] = useState(''); const [sort, setSort] = useState<'date' | 'price'>('date')
  const [sport, setSport] = useState<Pick>(NONE); const [tournament, setTournament] = useState<Pick>(NONE); const [team, setTeam] = useState<Pick>(NONE)
  const [sCountry, setSCountry] = useState<Pick>(NONE); const [sCity, setSCity] = useState<Pick>(NONE)
  const [teamText, setTeamText] = useState('')
  const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const sportsOn = mode === 'sports'
  const lk = !!live && sportsOn
  // Sports Events 365's lists (agents only; cached on the server for 12 hours).
  const sports = useSportsLookup('sports', {}, lk)
  const tournaments = useSportsLookup('tournaments', { sportId: sport.id }, lk && !!sport.id)
  const teams = useSportsLookup('teams', { tournamentId: tournament.id, sportId: sport.id }, lk && (!!tournament.id || !!sport.id))
  const countries = useSportsLookup('countries', {}, lk)
  const cities = useSportsLookup('cities', { countryId: sCountry.id }, lk && !!sCountry.id)
  const q: SportsQuery = sportsOn
    ? { sportId: sport.id ?? null, tournamentId: tournament.id ?? null, teamId: team.id ?? null, countryId: sCountry.id ?? null, cityId: sCity.id ?? null, from: from || null, to: to || null }
    : {}
  // Live events: the server filters by the Sports Events 365 ids; names without an id are matched here.
  const liveQ = useQuery({ queryKey: ['sports365-search', cacheKey, q], enabled: !!live, queryFn: () => live!(q) })
  const events = useMemo(() => all.data?.events ?? [], [all.data])
  const liveEvents = useMemo(() => liveQ.data?.events ?? [], [liveQ.data])
  const ownSports = useMemo(() => events.filter(isSports), [events])
  const names = (f: (e: EventOffer) => (string | null | undefined)[]) => [...new Set(ownSports.flatMap(f).filter((x): x is string => !!x))].sort()
  const opts = useMemo(() => ({
    city: [...new Set([...events.map((e) => e.city), ...liveEvents.map((l) => l.city)].filter((x): x is string => !!x))].sort(),
    type: [...new Set(events.map((e) => e.eventType).filter((x): x is string => !!x))].sort(),
    month: [...new Set([...events.flatMap((e) => e.shows.map((s) => s.start.slice(0, 7))), ...liveEvents.map((l) => l.start.slice(0, 7))])].sort(),
  }), [events, liveEvents])
  const reset = (...fns: ((p: Pick) => void)[]) => fns.forEach((f) => f(NONE))

  const inDates = (d: string) => (!from || d.slice(0, 10) >= from) && (!to || d.slice(0, 10) <= to)
  const teamName = live ? team.name : teamText
  const own: Item[] = events
    .filter((e) => sportsOn
      ? isSports(e) && same(e.sport, sport.name) && same(e.tournament, tournament.name) && (has(e.homeTeam, teamName) || has(e.awayTeam, teamName) || has(e.title, teamName))
        && same(e.country, sCountry.name) && same(e.city, sCity.name)
      : (!city || e.city === city) && (!type || e.eventType === type))
    .map((e) => ({ ...e, shows: e.shows.filter((s) => (sportsOn ? inDates(s.start) : !month || s.start.startsWith(month))) }))
    .filter((e) => e.shows.length > 0)
    .map((e) => ({ kind: 'own' as const, e, date: e.shows[0].start, price: e.from }))
  const byName = (p: Pick, v: string | null | undefined) => !!p.id || same(v, p.name)
  const liveItems: Item[] = (!sportsOn && type && type !== 'Sports') ? [] : liveEvents
    .filter((l) => sportsOn
      ? inDates(l.start) && byName(sport, l.sport) && byName(tournament, l.tournament) && byName(sCountry, l.country) && byName(sCity, l.city)
        && (!!team.id || has(l.homeTeam, teamName) || has(l.awayTeam, teamName) || has(l.name, teamName))
      : (!city || l.city === city) && (!month || l.start.startsWith(month)))
    .map((l) => ({ kind: 'live' as const, l, date: l.start, price: l.from ?? null }))
  const shown = [...own, ...liveItems].sort((a, b) => sort === 'price' ? (a.price ?? Infinity) - (b.price ?? Infinity) : a.date.localeCompare(b.date))
  const hidden = !!all.data?.pricesHidden
  const [booking, setBooking] = useState<SportsLiveEvent | null>(null)
  const loading = all.isLoading || (sportsOn && !!live && liveQ.isLoading)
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
            <PickSelect label={t('Sport')} any={t('All sports')} value={sport} data-filter="sport"
              onChange={(p) => { setSport(p); reset(setTournament, setTeam) }}
              refs={live ? sports.data ?? [] : []} names={live ? names((e) => [e.sport]) : [...new Set([...SPORTS, ...names((e) => [e.sport])])]} />
            <PickSelect label={t('Tournament / competition')} any={t('Any')} value={tournament} data-filter="tournament" disabled={!!live && !sport.name}
              hint={live && !sport.name ? t('Choose a sport first.') : undefined}
              onChange={(p) => { setTournament(p); setTeam(NONE) }}
              refs={tournaments.data ?? []} names={names((e) => (!sport.name || same(e.sport, sport.name) ? [e.tournament] : []))} />
            {live ? (
              <PickSelect label={t('Team / player')} any={t('Any')} value={team} data-filter="team" disabled={!sport.name && !tournament.name}
                hint={!sport.name && !tournament.name ? t('Choose a sport or tournament first.') : undefined} onChange={setTeam}
                refs={teams.data ?? []} names={names((e) => (same(e.sport, sport.name) && same(e.tournament, tournament.name) ? [e.homeTeam, e.awayTeam] : []))} />
            ) : (
              <Input label={t('Team / player')} value={teamText} onChange={(e) => setTeamText(e.target.value)} placeholder={t('Liverpool, India…')} maxLength={60} />
            )}
            <PickSelect label={t('Country')} any={t('Any country')} value={sCountry} data-filter="country" onChange={(p) => { setSCountry(p); setSCity(NONE) }}
              refs={countries.data ?? []} names={names((e) => [e.country])} />
            <PickSelect label={t('City')} any={t('Any city')} value={sCity} data-filter="city" onChange={setSCity}
              refs={cities.data ?? []} names={names((e) => (same(e.country, sCountry.name) ? [e.city] : []))} hint={live && !sCountry.id ? t('Choose a country for every city.') : undefined} />
            <Input label={t('From')} type="date" min={todayIso()} value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input label={t('To')} type="date" min={from || todayIso()} value={to} onChange={(e) => setTo(e.target.value)} />
            <Select label={t('Sort')} value={sort} onChange={(e) => setSort(e.target.value as 'date' | 'price')}><option value="date">{t('Soonest')}</option><option value="price">{t('Lowest price')}</option></Select>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-4">
            <Select label={t('City')} value={city} onChange={(e) => setCity(e.target.value)}><option value="">{t('Any city')}</option>{opts.city.map((x) => <option key={x}>{x}</option>)}</Select>
            <Select label={t('Type')} value={type} onChange={(e) => setType(e.target.value)}><option value="">{t('All events')}</option>{[...new Set([...opts.type, ...(liveEvents.length > 0 ? ['Sports'] : [])])].sort().map((x) => <option key={x}>{x}</option>)}</Select>
            <Select label={t('Month')} value={month} onChange={(e) => setMonth(e.target.value)}><option value="">{t('Any month')}</option>{opts.month.map((x) => <option key={x} value={x}>{monthLabel(x)}</option>)}</Select>
            <Select label={t('Sort')} value={sort} onChange={(e) => setSort(e.target.value as 'date' | 'price')}><option value="date">{t('Soonest')}</option><option value="price">{t('Lowest price')}</option></Select>
          </div>
        )}
        {live && liveEvents.length > 0 && <p className="mt-3 text-xs text-muted">{t('Live sports events come from {broker}, an official ticket broker: its prices may be above face value.', { broker: BROKER })}</p>}
      </div>
      {(liveQ.data?.notes ?? []).map((n) => <Notice key={n} tone="amber">{n}</Notice>)}
      <ErrorNote error={liveQ.error} />
      {loading ? <Spinner /> : all.error ? <ErrorNote error={all.error} /> : shown.length === 0 ? <Empty title={sportsOn ? t('No sports events match') : t('No events match')}>{sportsOn ? t('Try another sport, team or dates.') : all.data?.message ?? t('Try another city or month.')}</Empty> : (
        <div className="grid gap-4 md:grid-cols-2" data-event-results>
          {shown.map((x) => x.kind === 'own'
            ? <EventCard key={`own-${x.e.inventoryId}`} e={x.e} hidden={hidden} onBook={onBook} onView={onView} bookLabel={bookLabel} hiddenPriceText={hiddenPriceText} />
            : <LiveSportsCard key={`live-${x.l.connectionId}-${x.l.eventId}`} e={x.l} onBook={() => setBooking(x.l)} />)}
        </div>
      )}
      {booking && <Sports365BookModal event={booking} onClose={() => setBooking(null)} />}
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
