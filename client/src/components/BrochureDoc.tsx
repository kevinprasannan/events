// Brochures (owner, 27 Nov 2026): the designed pages of a full brochure, a one-page flyer and a catalogue, drawn from the server's BrochureView
// (Infrastructure/Brochures.cs). The same component shows the editor preview, the public page (/b/{token}) and the print / PDF (A4 pages) and
// the social-media image (square / story). Agency branding only: the supplier is never named.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import QRCode from 'qrcode'
import { Bed, Check, Clock, MapPin, Phone, Mail, Globe, Utensils, X, Sparkles, CalendarDays } from 'lucide-react'
import { money } from '../lib/format'

export interface BrochureFact { label: string; value: string }
export interface BrochureDay { day: number; title: string; description: string | null; location: string | null; image: string | null; meals: string | null; hotel: string | null; activities: string[] }
export interface BrochureItem {
  id: number; category: string; title: string; overview: string | null; images: string[]; places: string | null; duration: string | null; dates: string | null
  highlights: string[]; facts: BrochureFact[]; days: BrochureDay[]; hotels: { name: string; stars: number | null; location: string | null; nights: number | null; room: string | null }[]
  stops: { name: string; duration: string | null; description: string | null; image: string | null }[]
  inclusions: string | null; exclusions: string | null; goodToKnow: string[]; cancellation: string | null; price: number | null; currency: string; priceLabel: string | null; fromPrice: boolean; available: boolean
}
export interface BrochureView {
  id: number | null; kind: 'Full' | 'Flyer' | 'Catalogue'; title: string; subtitle: string | null; intro: string | null; theme: string; cover: string | null; footer: string | null; priceMode: string
  brand: { name: string; logo: string | null; tagline: string | null; phone: string | null; email: string | null; city: string | null; address: string | null; website: string | null; color: string }
  items: BrochureItem[]; token: string | null; link: string | null
}
export type FlyerFormat = 'a4' | 'square' | 'story'

const CAT: Record<string, string> = { Holidays: 'Holiday package', Sightseeing: 'Sightseeing tour', Activity: 'Activity' }
const lines = (s: string | null) => (s ?? '').split(/\r?\n|;\s*/).map((x) => x.replace(/^[-•*]\s*/, '').trim()).filter(Boolean)

function Qr({ value, size = 96 }: { value: string; size?: number }) {
  const [src, setSrc] = useState('')
  useEffect(() => { void QRCode.toDataURL(value, { margin: 1, width: size * 2, color: { dark: '#06192a', light: '#ffffff' } }).then(setSrc) }, [value, size])
  return src ? <img src={src} alt="" style={{ width: size, height: size }} className="rounded-lg bg-white p-1" /> : null
}

function Price({ it, big, light }: { it: BrochureItem; big?: boolean; light?: boolean }) {
  if (it.price == null) return null
  return (
    <div className={light ? 'text-white' : ''} data-bro-price>
      {it.fromPrice && <span className={`block text-[11px] font-semibold uppercase tracking-wider ${light ? 'opacity-80' : 'text-[color:var(--b)]'}`}>From</span>}
      <span className={`font-extrabold leading-none ${big ? 'text-4xl' : 'text-2xl'}`}>{money(it.price, it.currency)}</span>
      {it.priceLabel && <span className={`block text-xs ${light ? 'opacity-80' : 'text-muted'}`}>{it.priceLabel}</span>}
    </div>
  )
}

function Img({ src, className, style }: { src: string | null | undefined; className?: string; style?: CSSProperties }) {
  if (!src) return <div className={`bg-gradient-to-br from-[color:var(--b)] to-[color:var(--b2)] ${className ?? ''}`} style={style} />
  return <img src={src} alt="" crossOrigin="anonymous" className={`object-cover ${className ?? ''}`} style={style} />
}

function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={`bro-page relative mx-auto mb-6 w-full bg-white shadow-panel print:mb-0 ${className ?? ''}`}>{children}</section>
}

function Contact({ v, dark }: { v: BrochureView; dark?: boolean }) {
  const b = v.brand
  const c = dark ? 'text-white' : ''
  return (
    <div className={`flex flex-wrap items-center gap-x-5 gap-y-1 text-sm ${c}`} data-bro-contact>
      {b.phone && <span className="flex items-center gap-1.5"><Phone className="size-4" />{b.phone}</span>}
      {b.email && <span className="flex items-center gap-1.5"><Mail className="size-4" />{b.email}</span>}
      {b.website && <span className="flex items-center gap-1.5"><Globe className="size-4" />{b.website.replace(/^https?:\/\//, '')}</span>}
    </div>
  )
}

function BrandMark({ v, light }: { v: BrochureView; light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5" data-bro-brand>
      {v.brand.logo ? <img src={v.brand.logo} alt={v.brand.name} crossOrigin="anonymous" className="h-10 max-w-40 rounded-lg bg-white object-contain p-1" />
        : <span className="grid size-10 place-items-center rounded-xl bg-white text-lg font-black text-[color:var(--b)]">{v.brand.name.slice(0, 1)}</span>}
      <div className={light ? 'text-white' : ''}><p className="font-bold leading-tight">{v.brand.name}</p>{v.brand.tagline && <p className="text-xs opacity-80">{v.brand.tagline}</p>}</div>
    </div>
  )
}

function Chips({ it, light }: { it: BrochureItem; light?: boolean }) {
  const cls = light ? 'bg-white/15 text-white backdrop-blur' : 'bg-[color:var(--b-soft)] text-[color:var(--b)]'
  return (
    <div className="flex flex-wrap gap-2 text-xs font-semibold">
      <span className={`rounded-full px-3 py-1 ${cls}`}>{CAT[it.category] ?? it.category}</span>
      {it.duration && <span className={`flex items-center gap-1 rounded-full px-3 py-1 ${cls}`}><Clock className="size-3.5" />{it.duration}</span>}
      {it.places && <span className={`flex items-center gap-1 rounded-full px-3 py-1 ${cls}`}><MapPin className="size-3.5" />{it.places}</span>}
      {it.dates && <span className={`flex items-center gap-1 rounded-full px-3 py-1 ${cls}`}><CalendarDays className="size-3.5" />{it.dates}</span>}
    </div>
  )
}

function vars(v: BrochureView): CSSProperties {
  return { ['--b' as string]: v.theme, ['--b2' as string]: `color-mix(in srgb, ${v.theme} 55%, #000)`, ['--b-soft' as string]: `color-mix(in srgb, ${v.theme} 12%, #fff)` }
}

/** The whole document for its kind. */
export function BrochureDoc({ v, format = 'a4' }: { v: BrochureView; format?: FlyerFormat }) {
  if (v.items.length === 0) return <p className="rounded-xl bg-paper p-6 text-center text-sm text-muted">Pick a trip to see the brochure.</p>
  return (
    <div className="bro-doc text-ink" style={vars(v)} data-bro-doc={v.kind}>
      {v.kind === 'Flyer' ? <Flyer v={v} it={v.items[0]} format={format} /> : v.kind === 'Catalogue' ? <Catalogue v={v} /> : <Full v={v} it={v.items[0]} />}
    </div>
  )
}

function Cover({ v, it, title, subtitle }: { v: BrochureView; it?: BrochureItem; title: string; subtitle?: string | null }) {
  return (
    <Page className="bro-cover overflow-hidden">
      <Img src={v.cover} className="absolute inset-0 h-full w-full" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-black/10 to-[color:var(--b2)]/95" />
      <div className="relative flex h-full min-h-[inherit] flex-col justify-between p-8 sm:p-10">
        <BrandMark v={v} light />
        <div className="text-white">
          {it && <Chips it={it} light />}
          <h1 className="mt-4 text-4xl font-black leading-[1.05] tracking-tight drop-shadow sm:text-5xl" data-bro-title>{title}</h1>
          {subtitle && <p className="mt-3 max-w-xl text-lg opacity-95">{subtitle}</p>}
          <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
            {it ? <Price it={it} big light /> : <span />}
            <Contact v={v} dark />
          </div>
        </div>
      </div>
    </Page>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="break-inside-avoid">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold text-[color:var(--b)]"><span className="h-5 w-1.5 rounded-full bg-[color:var(--b)]" />{title}</h2>
      {children}
    </div>
  )
}

function Overview({ it, intro }: { it: BrochureItem; intro?: string | null }) {
  const pics = it.images.slice(1, 4)
  return (
    <Page className="p-8 sm:p-10">
      <div className="space-y-6">
        {intro && <p className="text-lg leading-relaxed font-medium text-[color:var(--b2)]">{intro}</p>}
        {it.overview && <Section title="About this trip"><p className="text-[15px] leading-relaxed whitespace-pre-line text-ink/85">{it.overview}</p></Section>}
        {pics.length > 0 && (
          <div className={`grid gap-3 ${pics.length === 1 ? 'grid-cols-1' : pics.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
            {pics.map((p) => <Img key={p} src={p} className="h-40 w-full rounded-2xl" />)}
          </div>
        )}
        {it.highlights.length > 0 && (
          <Section title="Highlights">
            <ul className="grid gap-2 sm:grid-cols-2">{it.highlights.map((h) => (
              <li key={h} className="flex items-start gap-2 rounded-xl bg-[color:var(--b-soft)] px-3 py-2 text-sm"><Sparkles className="mt-0.5 size-4 shrink-0 text-[color:var(--b)]" />{h}</li>
            ))}</ul>
          </Section>
        )}
        {it.facts.length > 0 && (
          <Section title="At a glance">
            <div className="grid gap-2 sm:grid-cols-3">{it.facts.map((f) => (
              <div key={f.label} className="rounded-xl border border-line p-3"><p className="text-[11px] font-semibold tracking-wide text-muted uppercase">{f.label}</p><p className="mt-0.5 text-sm font-semibold">{f.value}</p></div>
            ))}</div>
          </Section>
        )}
      </div>
    </Page>
  )
}

function Itinerary({ it }: { it: BrochureItem }) {
  if (it.days.length === 0 && it.stops.length === 0) return null
  return (
    <Page className="p-8 sm:p-10">
      {it.days.length > 0 && (
        <Section title="Day by day">
          <ol className="relative space-y-5 border-l-2 border-dashed border-[color:var(--b)]/40 pl-6">
            {it.days.map((d) => (
              <li key={d.day} className="relative break-inside-avoid" data-bro-day>
                <span className="absolute -left-[38px] grid size-7 place-items-center rounded-full bg-[color:var(--b)] text-xs font-bold text-white">{d.day}</span>
                <div className="flex gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold tracking-wider text-[color:var(--b)] uppercase">Day {d.day}{d.location ? ` · ${d.location}` : ''}</p>
                    <h3 className="text-base font-bold">{d.title}</h3>
                    {d.description && <p className="mt-1 text-sm leading-relaxed whitespace-pre-line text-ink/80">{d.description}</p>}
                    {d.activities.length > 0 && <ul className="mt-1.5 space-y-0.5 text-sm">{d.activities.map((a) => <li key={a} className="flex gap-1.5"><Check className="mt-0.5 size-3.5 shrink-0 text-[color:var(--b)]" />{a}</li>)}</ul>}
                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      {d.hotel && <span className="flex items-center gap-1 rounded-full bg-paper px-2.5 py-1"><Bed className="size-3.5" />{d.hotel}</span>}
                      {d.meals && <span className="flex items-center gap-1 rounded-full bg-paper px-2.5 py-1"><Utensils className="size-3.5" />{d.meals}</span>}
                    </div>
                  </div>
                  {d.image && <Img src={d.image} className="hidden h-28 w-40 shrink-0 rounded-xl sm:block print:block" />}
                </div>
              </li>
            ))}
          </ol>
        </Section>
      )}
      {it.stops.length > 0 && (
        <div className={it.days.length > 0 ? 'mt-8' : ''}>
          <Section title="Where you'll go">
            <div className="grid gap-3 sm:grid-cols-2">{it.stops.map((s) => (
              <div key={s.name} className="flex gap-3 rounded-xl border border-line p-3 break-inside-avoid">
                {s.image && <Img src={s.image} className="size-20 shrink-0 rounded-lg" />}
                <div className="min-w-0"><p className="font-bold">{s.name}</p>{s.duration && <p className="text-xs text-muted">{s.duration}</p>}{s.description && <p className="mt-1 text-sm text-ink/80">{s.description}</p>}</div>
              </div>
            ))}</div>
          </Section>
        </div>
      )}
    </Page>
  )
}

function Details({ v, it }: { v: BrochureView; it: BrochureItem }) {
  const inc = lines(it.inclusions), exc = lines(it.exclusions)
  return (
    <Page className="flex flex-col p-8 sm:p-10">
      <div className="flex-1 space-y-6">
        {it.hotels.length > 0 && (
          <Section title="Your hotels">
            <div className="grid gap-2 sm:grid-cols-2">{it.hotels.map((h) => (
              <div key={h.name} className="rounded-xl border border-line p-3"><p className="font-bold">{h.name} {h.stars ? <span className="text-amber-500">{'★'.repeat(Math.min(5, h.stars))}</span> : null}</p>
                <p className="text-xs text-muted">{[h.location, h.nights ? `${h.nights} night${h.nights === 1 ? '' : 's'}` : null, h.room].filter(Boolean).join(' · ')}</p></div>
            ))}</div>
          </Section>
        )}
        {(inc.length > 0 || exc.length > 0) && (
          <div className="grid gap-6 sm:grid-cols-2">
            {inc.length > 0 && <Section title="Included"><ul className="space-y-1 text-sm">{inc.map((x) => <li key={x} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />{x}</li>)}</ul></Section>}
            {exc.length > 0 && <Section title="Not included"><ul className="space-y-1 text-sm">{exc.map((x) => <li key={x} className="flex gap-2"><X className="mt-0.5 size-4 shrink-0 text-red-500" />{x}</li>)}</ul></Section>}
          </div>
        )}
        {it.goodToKnow.length > 0 && <Section title="Good to know"><ul className="list-disc space-y-1 pl-5 text-sm">{it.goodToKnow.map((g) => <li key={g}>{g}</li>)}</ul></Section>}
        {it.cancellation && <Section title="Cancellation"><p className="text-sm text-ink/80">{it.cancellation}</p></Section>}
      </div>
      <BackPanel v={v} it={it} />
    </Page>
  )
}

function BackPanel({ v, it }: { v: BrochureView; it?: BrochureItem }) {
  return (
    <div className="mt-8 rounded-3xl bg-gradient-to-br from-[color:var(--b)] to-[color:var(--b2)] p-6 text-white break-inside-avoid" data-bro-back>
      <div className="flex flex-wrap items-center justify-between gap-5">
        <div className="space-y-3">
          {it?.price != null && <Price it={it} big light />}
          <p className="text-lg font-bold">Book with {v.brand.name}</p>
          <Contact v={v} dark />
          {v.brand.address && <p className="text-xs opacity-80">{v.brand.address}{v.brand.city ? `, ${v.brand.city}` : ''}</p>}
        </div>
        {v.link && <div className="text-center"><Qr value={v.link} size={96} /><p className="mt-1 text-[11px] opacity-80">Scan to see it online</p></div>}
      </div>
      <p className="mt-4 text-[11px] opacity-75">{v.footer ?? 'Prices and availability are subject to confirmation at the time of booking.'}</p>
    </div>
  )
}

function Full({ v, it }: { v: BrochureView; it: BrochureItem }) {
  return (
    <>
      <Cover v={v} it={it} title={v.title} subtitle={v.subtitle} />
      <Overview it={it} intro={v.intro} />
      <Itinerary it={it} />
      <Details v={v} it={it} />
    </>
  )
}

function Catalogue({ v }: { v: BrochureView }) {
  return (
    <>
      <Cover v={v} title={v.title} subtitle={v.subtitle} />
      <Page className="p-8 sm:p-10">
        {v.intro && <p className="mb-6 text-lg leading-relaxed font-medium text-[color:var(--b2)]">{v.intro}</p>}
        <Section title="In this collection">
          <ol className="divide-y divide-line">{v.items.map((it, k) => (
            <li key={it.id} className="flex items-center gap-4 py-3" data-bro-contents>
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[color:var(--b)] font-bold text-white">{k + 1}</span>
              <Img src={it.images[0]} className="size-16 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1"><p className="font-bold">{it.title}</p><p className="text-xs text-muted">{[CAT[it.category], it.duration, it.places].filter(Boolean).join(' · ')}</p></div>
              {it.price != null && <span className="shrink-0 text-right text-sm font-bold">{it.fromPrice ? 'from ' : ''}{money(it.price, it.currency)}</span>}
            </li>
          ))}</ol>
        </Section>
      </Page>
      {v.items.map((it, k) => (
        <Page key={it.id} className="flex flex-col">
          <div className="relative h-72">
            <Img src={it.images[0]} className="absolute inset-0 h-full w-full" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6 text-white">
              <p className="text-xs font-bold tracking-widest uppercase opacity-80">{k + 1} / {v.items.length}</p>
              <h2 className="text-3xl font-black leading-tight">{it.title}</h2>
              <div className="mt-2"><Chips it={it} light /></div>
            </div>
          </div>
          <div className="flex flex-1 flex-col gap-5 p-8">
            {it.overview && <p className="line-clamp-5 text-[15px] leading-relaxed text-ink/85">{it.overview}</p>}
            <div className="grid gap-5 sm:grid-cols-2">
              {it.highlights.length > 0 && <Section title="Highlights"><ul className="space-y-1 text-sm">{it.highlights.slice(0, 6).map((h) => <li key={h} className="flex gap-2"><Sparkles className="mt-0.5 size-4 shrink-0 text-[color:var(--b)]" />{h}</li>)}</ul></Section>}
              {it.days.length > 0 ? <Section title="The plan"><ol className="space-y-1 text-sm">{it.days.slice(0, 8).map((d) => <li key={d.day}><b className="text-[color:var(--b)]">Day {d.day}</b> · {d.title}</li>)}{it.days.length > 8 && <li className="text-muted">… and {it.days.length - 8} more days</li>}</ol></Section>
                : it.stops.length > 0 ? <Section title="Stops"><ul className="space-y-1 text-sm">{it.stops.slice(0, 8).map((s) => <li key={s.name}>{s.name}{s.duration ? ` · ${s.duration}` : ''}</li>)}</ul></Section> : null}
            </div>
            <div className="mt-auto flex flex-wrap items-end justify-between gap-4 rounded-2xl bg-[color:var(--b-soft)] p-4">
              <Price it={it} />
              <p className="text-sm font-semibold text-[color:var(--b)]">Ask {v.brand.name}{v.brand.phone ? ` · ${v.brand.phone}` : ''}</p>
            </div>
          </div>
        </Page>
      ))}
      <Page className="flex items-center p-8 sm:p-10"><div className="w-full"><BrandMark v={v} /><BackPanel v={v} /></div></Page>
    </>
  )
}

function Flyer({ v, it, format }: { v: BrochureView; it: BrochureItem; format: FlyerFormat }) {
  const square = format === 'square', story = format === 'story'
  const box = square ? 'bro-flyer-square' : story ? 'bro-flyer-story' : 'bro-page'
  return (
    <section className={`${box} relative mx-auto flex w-full flex-col overflow-hidden bg-white shadow-panel print:shadow-none`} data-bro-flyer={format}>
      <div className={`relative ${square ? 'h-[52%]' : story ? 'h-[48%]' : 'h-[58%]'}`}>
        <Img src={v.cover ?? it.images[0]} className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 bg-gradient-to-t from-[color:var(--b2)] via-transparent to-black/30" />
        <div className="absolute top-0 left-0 p-5"><BrandMark v={v} light /></div>
        <div className="absolute right-0 bottom-0 left-0 p-6 text-white">
          <h1 className={`font-black leading-[1.05] drop-shadow ${square ? 'text-3xl' : 'text-4xl'}`} data-bro-title>{v.title}</h1>
          {v.subtitle && <p className="mt-1 text-base opacity-95">{v.subtitle}</p>}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-4 bg-gradient-to-b from-[color:var(--b2)] to-[color:var(--b)] p-6 text-white">
        <Chips it={it} light />
        {it.highlights.length > 0 && (
          <ul className={`grid gap-1.5 text-sm ${story ? '' : 'sm:grid-cols-2'}`}>{it.highlights.slice(0, square ? 4 : 6).map((h) => <li key={h} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0" />{h}</li>)}</ul>
        )}
        <div className="mt-auto flex items-end justify-between gap-4">
          <div className="space-y-2"><Price it={it} big light /><Contact v={v} dark /></div>
          {v.link && !square && <Qr value={v.link} size={84} />}
        </div>
      </div>
    </section>
  )
}
