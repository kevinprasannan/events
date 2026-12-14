import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CalendarDays, Clapperboard, Drama, Flame, MapPin, Mic2, Music, PartyPopper, Presentation, Search, Sparkles, Ticket, Trophy, type LucideIcon } from 'lucide-react'
import { api } from '../lib/api'
import { money } from '../lib/format'
import { useT } from '../lib/i18n'
import { Reveal, SectionHead } from './Motion'
import { cx } from './ui'
import type { EventOffer, EventResults } from './EventSearch'

/**
 * The home page's events (owner, 14 Dec 2026: "home network website, need here more good"; new concept: every organiser sells its own
 * tickets on {brand}). Live from the public event search: type chips, city chips, cards with the date, venue, price and Buy tickets
 * (straight to the organiser's checkout on the main site, /events/eg-{organiser}/item/{id}).
 */
const norm = (v?: string | null) => (v ?? '').trim().toLowerCase()

/** An icon per event type (free text typed by organisers, matched by its words). */
export function typeIcon(type?: string | null): LucideIcon {
  const t = norm(type)
  if (/concert|music|gig|dj|live/.test(t)) return Music
  if (/comedy|stand/.test(t)) return Mic2
  if (/sport|cricket|football|match|race/.test(t)) return Trophy
  if (/festival|party|new year|nye/.test(t)) return PartyPopper
  if (/conference|summit|expo|workshop|talk|seminar/.test(t)) return Presentation
  if (/theatre|theater|play|drama|dance/.test(t)) return Drama
  if (/film|movie|screening/.test(t)) return Clapperboard
  return Ticket
}

const dayOf = (iso: string) => new Date(iso.slice(0, 19))

export function useHomeEvents() {
  return useQuery({ queryKey: ['home-events'], queryFn: () => api.post<EventResults>('/public/search/events', {}), staleTime: 120_000 })
}

/** Where "Buy tickets" goes: the organiser's checkout on the main site (or the search when the organiser isn't known). */
export function buyLink(e: EventOffer) {
  const s = e.shows.find((x) => x.left > 0) ?? e.shows[0]
  if (e.sellerId == null || !s) return `/search?q=${encodeURIComponent(e.title)}`
  return `/events/eg-${e.sellerId}/item/${e.inventoryId}?show=${s.showId}&date=${s.start.slice(0, 10)}`
}

export function HomeEvents({ eyebrow, title, text, limit = 8 }: { eyebrow?: string; title?: string; text?: string; limit?: number }) {
  const { t, tc } = useT()
  const { data, isLoading } = useHomeEvents()
  const [type, setType] = useState('')
  const [city, setCity] = useState('')
  const events = useMemo(() => (data?.events ?? []).filter((e) => e.shows.length > 0)
    .sort((a, b) => a.shows[0].start.localeCompare(b.shows[0].start)), [data])
  const count = (f: (e: EventOffer) => string | null | undefined) => {
    const m = new Map<string, { name: string; n: number }>()
    for (const e of events) { const v = f(e)?.trim(); if (!v) continue; const k = norm(v); m.set(k, { name: m.get(k)?.name ?? v, n: (m.get(k)?.n ?? 0) + 1 }) }
    return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
  }
  const types = count((e) => e.eventType)
  const cities = count((e) => e.city)
  const shown = events.filter((e) => (!type || norm(e.eventType) === norm(type)) && (!city || norm(e.city) === norm(city)))
  const more = `/search?${new URLSearchParams({ ...(type ? { type } : {}), ...(city ? { city } : {}) })}`
  if (!isLoading && events.length === 0) return null

  const chip = (on: boolean) => cx('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors',
    on ? 'border-brand bg-brand text-on-brand shadow-card' : 'border-line bg-white text-ink hover:border-brand/50 hover:text-brand')
  return (
    <section className="relative" data-home-events>
      <div className="mx-auto max-w-7xl px-4 py-14 md:py-20">
        <SectionHead eyebrow={eyebrow} title={title} text={text}
          action={<Link to={more} className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline">{t('See all events')} <ArrowRight className="size-4" /></Link>} />

        {types.length > 1 && (
          <div className="no-scrollbar mt-6 flex gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label={t('Event type')} data-home-types>
            <button type="button" role="radio" aria-checked={!type} className={chip(!type)} onClick={() => setType('')}><Sparkles className="size-4" /> {t('All')} <span className="opacity-70">{events.length}</span></button>
            {types.map((x) => { const Icon = typeIcon(x.name); return (
              <button key={x.name} type="button" role="radio" aria-checked={norm(type) === norm(x.name)} className={chip(norm(type) === norm(x.name))} onClick={() => setType(norm(type) === norm(x.name) ? '' : x.name)}>
                <Icon className="size-4" /> {tc(x.name)} <span className="opacity-70">{x.n}</span>
              </button>) })}
          </div>
        )}
        {cities.length > 1 && (
          <div className="no-scrollbar mt-3 flex items-center gap-2 overflow-x-auto pb-1" data-home-cities>
            <span className="shrink-0 text-xs font-semibold tracking-wide text-muted uppercase">{t('City')}</span>
            {cities.map((x) => (
              <button key={x.name} type="button" onClick={() => setCity(norm(city) === norm(x.name) ? '' : x.name)}
                className={cx('inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-sm transition-colors', norm(city) === norm(x.name) ? 'bg-accent text-deep font-semibold' : 'bg-mist text-ink hover:bg-brand-light')}>
                <MapPin className="size-3.5" /> {tc(x.name)} <span className="text-xs opacity-60">{x.n}</span>
              </button>
            ))}
          </div>
        )}

        {isLoading ? (
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-80 animate-pulse rounded-2xl bg-mist" />)}</div>
        ) : shown.length === 0 ? (
          <p className="mt-8 rounded-2xl border border-dashed border-line p-8 text-center text-muted">{t('No events match. Try another type or city.')}</p>
        ) : (
          <div className="no-scrollbar mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4 max-sm:-mx-4 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-2" data-home-grid>
            {shown.slice(0, limit).map((e, i) => <EventCard key={e.inventoryId} e={e} hidePrice={!!data?.pricesHidden} delay={(i % 4) * 90} />)}
          </div>
        )}
        {shown.length > limit && (
          <div className="mt-8 text-center">
            <Link to={more} className="inline-flex items-center gap-2 rounded-full border border-brand px-5 py-2.5 text-sm font-semibold text-brand transition hover:bg-brand hover:text-on-brand">
              <Search className="size-4" /> {t('See all {n} events', { n: shown.length })}
            </Link>
          </div>
        )}
      </div>
    </section>
  )
}

function EventCard({ e, hidePrice, delay }: { e: EventOffer; hidePrice: boolean; delay: number }) {
  const { t, tc } = useT()
  const first = e.shows[0]
  const d = dayOf(first.start)
  const Icon = typeIcon(e.eventType)
  const soldOut = e.left === 0
  const few = !soldOut && e.left > 0 && e.left <= 25
  return (
    <Reveal delay={delay} className="group m4t-lift card flex flex-col overflow-hidden rounded-2xl max-sm:w-[80%] max-sm:shrink-0 max-sm:snap-start" data-home-event={e.inventoryId}>
      <Link to={buyLink(e)} className="relative block aspect-[4/3] overflow-hidden bg-gradient-to-br from-brand to-brand-dark" aria-label={tc(e.title)}>
        {e.image ? <img src={e.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-110" />
          : <Icon className="absolute inset-0 m-auto size-16 text-white/30" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/0 to-transparent" />
        <span className="absolute top-3 left-3 flex flex-col items-center rounded-xl bg-white px-2.5 py-1.5 leading-none shadow-card" data-event-date>
          <span className="text-[11px] font-bold tracking-wide text-accent-ink uppercase">{d.toLocaleDateString('en-IN', { month: 'short' }).replace('.', '')}</span>
          <span className="text-xl font-extrabold text-deep">{d.getDate()}</span>
        </span>
        {soldOut ? <span className="absolute top-3 right-3 rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-bold text-white">{t('Sold out')}</span>
          : few ? <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-deep"><Flame className="size-3" /> {t('Few left')}</span>
          : e.earlyBird ? <span className="absolute top-3 right-3 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-bold text-white">{t('Early bird')}</span> : null}
        {e.eventType && <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/45 px-2.5 py-0.5 text-xs font-semibold text-white backdrop-blur-sm"><Icon className="size-3.5" /> {tc(e.eventType)}</span>}
      </Link>
      <div className="flex flex-1 flex-col p-4">
        <Link to={buyLink(e)} className="line-clamp-2 font-bold text-deep hover:text-brand">{tc(e.title)}</Link>
        <p className="mt-1 flex items-center gap-1 text-sm text-muted"><MapPin className="size-3.5 shrink-0" /> <span className="truncate">{[e.venue, e.city].filter(Boolean).map((x) => tc(x!)).join(', ')}</span></p>
        <p className="mt-0.5 flex items-center gap-1 text-sm text-muted"><CalendarDays className="size-3.5 shrink-0" />
          {d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}, {first.start.slice(11, 16)}
          {e.shows.length > 1 && <span className="ml-1 rounded-full bg-mist px-1.5 text-xs font-semibold text-brand">+{e.shows.length - 1} {t('more')}</span>}
        </p>
        {e.organiser && <p className="mt-0.5 truncate text-xs text-muted">{t('by {name}', { name: tc(e.organiser) })}</p>}
        <div className="mt-auto flex items-end justify-between gap-2 pt-4">
          {hidePrice || e.from == null ? <span /> : <p className="leading-tight"><span className="block text-xs text-muted">{t('From')}</span><span className="text-lg font-extrabold text-brand">{money(e.from, e.currency)}</span></p>}
          <Link to={buyLink(e)} data-home-buy
            className={cx('inline-flex items-center gap-1 rounded-full px-4 py-2 text-sm font-bold transition', soldOut ? 'pointer-events-none bg-line text-muted' : 'tg-accent bg-accent text-deep hover:brightness-95')}>
            <Ticket className="size-4" /> {soldOut ? t('Sold out') : t('Buy tickets')}
          </Link>
        </div>
      </div>
    </Reveal>
  )
}
