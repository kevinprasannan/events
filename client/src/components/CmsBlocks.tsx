import { WORLD_MAPS_ON } from '../lib/products'
import { Fragment, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, ChevronDown, Mail, MapPin, MessageCircle, Phone, Search as SearchIcon } from 'lucide-react'
import { api } from '../lib/api'
import { brandName } from '../lib/brand'
import { CATEGORIES, categoryIcon } from '../lib/categories'
import { Reveal, SectionHead } from './Motion'
import { PageHero } from './PageHero'
import { Icon, Rich, SmartLink, safeLink, siteOf, type Block, type SiteContent } from '../lib/cms'
import { useAuth } from '../auth/AuthContext'
import { AdBanner } from './Ads'
import { GarudaWings } from './GarudaWings'
import { SEARCH_TABS } from './SearchTabs'
import { HomeDeals, HomeNetworkMap, HomePackages } from './HomeShowcase'
import { HomeEvents, useHomeEvents } from './HomeEvents'
import { Notice, cx } from './ui'
import { AgentSignupForm } from '../pages/public/BecomeAgent'
import { ContactForm } from '../pages/public/StaticPages'
import { useT } from '../lib/i18n'

/** Header / footer / contact details (published "_site" content, or the original). */
export function useSite() {
  return useQuery({
    queryKey: ['cms', 'site'],
    queryFn: async () => siteOf((await api.get<{ content: unknown }>('/cms/page/_site')).content),
    staleTime: 300_000, placeholderData: siteOf(null),
  })
}

/** Animation delay for the staggered entrance (index.css m4t-*). */
const dl = (ms: string) => ({ '--d': ms.endsWith('ms') ? ms : `${ms}ms` }) as CSSProperties
const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const list = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : [])
/** t / tc plus ts(v): a block field (content, not code) in the visitor's language. */
function useTs() {
  const { t, tc } = useT()
  return { t, tc, ts: (v: unknown) => tc(s(v)) }
}
type Tr = ReturnType<typeof useTs>

/** Section surfaces: page = paper, white and light sky get a hairline edge, dark = deep navy. */
const BG: Record<string, string> = { none: '', white: 'bg-white border-y border-line-soft', tint: 'bg-mist border-y border-line-soft', brand: 'bg-brand text-on-brand', dark: 'bg-deep text-white' }

/** One block, wrapped in its background and section id. */
export function BlockView({ block }: { block: Block }) {
  const tr = useTs()
  if (block.hidden) return null
  const bg = s(block.background) || 'none'
  const inner = render(block, tr)
  if (!inner) return null
  const anchor = s(block.anchor).replace(/[^a-z0-9-]/gi, '')
  // Blocks that paint their own background (hero, live widgets) are not wrapped again.
  if (['fareStrip', 'hero', 'flightSearch', 'ad', 'deals', 'packages', 'events', 'networkMap'].includes(block.type)) return <div id={anchor || undefined} className="scroll-mt-20">{inner}</div>
  return <section id={anchor || undefined} className={cx('scroll-mt-20', BG[bg] ?? '')}>{inner}</section>
}

function render(b: Block, { t, ts }: Tr): ReactNode {
  switch (b.type) {
    case 'hero': return <Hero b={b} />
    case 'flightSearch': return <FlightBlock b={b} />
    case 'fareStrip': return null
    case 'ad': return <div className="mx-auto max-w-7xl px-4 pt-10"><AdBanner placement="Public" /></div>
    case 'deals': return <HomeDeals eyebrow={ts(b.eyebrow)} title={ts(b.title) || t("Today's best deals from our suppliers")} text={ts(b.text)} />
    case 'events': return <HomeEvents eyebrow={ts(b.eyebrow)} title={ts(b.title) || t('On sale now')} text={ts(b.text)} limit={Number(b.limit) || 8} />
    case 'packages': return <HomePackages eyebrow={ts(b.eyebrow)} title={ts(b.title) || t('Upcoming events')} text={ts(b.text)} />
    case 'networkMap': return !WORLD_MAPS_ON ? null : <HomeNetworkMap eyebrow={ts(b.eyebrow)} title={ts(b.title)} text={ts(b.text)} />
    case 'text': return <TextBlock b={b} />
    case 'cards': return <Cards b={b} />
    case 'steps': return <Steps b={b} />
    case 'plans': return <Plans b={b} />
    case 'checklist': return <Checklist b={b} />
    case 'banner': return <Banner b={b} />
    case 'image': return <ImageBlock b={b} />
    case 'imageText': return <ImageText b={b} />
    case 'faq': return <Faq b={b} />
    case 'spacer': return <div className={{ small: 'h-6', large: 'h-24' }[s(b.size)] ?? 'h-12'} />
    case 'contact': return <ContactBlock b={b} />
    case 'agentSignup': return <SignupBlock b={b} />
    default: return null
  }
}

function Intro({ b, center }: { b: Block; center?: boolean }) {
  const { ts } = useTs()
  return <SectionHead eyebrow={ts(b.eyebrow)} title={ts(b.title)} text={ts(b.text)} center={center} />
}

/** A button / link: "#login" opens the login box; logged-in agents going to sign up go to their portal instead. */
function CmsButton({ label, link, className }: { label: string; link: string; className: string }) {
  const { user, openLogin } = useAuth()
  const { tc } = useT()
  if (!label) return null
  if (link === '#login') return user ? null : <button type="button" onClick={openLogin} className={className}>{tc(label)}</button>
  const to = user && link === '/become-an-agent' ? (user.role === 'Admin' ? '/admin' : '/app/inventory/new') : link
  return <SmartLink to={to} className={className}>{tc(label)}</SmartLink>
}

/** Pictures for the hero collage (shown when the products are switched on). */
const COLLAGE = [
  { src: '/demo/event-festival.svg', label: 'Festivals' },
  { src: '/demo/showcase/jazz.svg', label: 'Concerts' },
  { src: '/demo/event-comedy.svg', label: 'Comedy & shows' },
]

/**
 * The hero, TripGaruda design (9 Dec 2026): a light sky band with soft wing arcs, the title in navy with the last words underlined
 * in gold, round buttons, and on the right a collage of three travel pictures with floating figure chips. No orbit, no dark banner.
 */
function Hero({ b }: { b: Block }) {
  const { t, tc, ts } = useTs()
  const image = safeLink(b.image)
  const words = ts(b.title).split(/\s+/).filter(Boolean)
  const glow = words.length >= 6 ? 3 : words.length >= 3 ? 1 : 0
  // Real event posters from the events on sale when there are three with a picture (else the built-in pictures).
  const live = (useHomeEvents().data?.events ?? []).filter((e) => e.image).slice(0, 3).map((e) => ({ src: e.image!, label: e.eventType || e.title }))
  const pics = image && image !== '/hotel.jpg' ? [{ src: image, label: COLLAGE[0].label }, ...COLLAGE.slice(1)] : live.length === 3 ? live : COLLAGE
  /** The Garuda wings need a feather per product; with only a few products on (lib/products.ts) the picture collage is shown. */
  const collage = b.heroLook === 'pictures' || CATEGORIES.length < 4
  return (
    <section className="tg-hero relative isolate overflow-hidden bg-[linear-gradient(180deg,#d7e9f6_0%,#eaf3fa_45%,var(--color-paper)_100%)] text-ink">
      <WingArcs />
      <div className={cx('relative mx-auto grid max-w-7xl gap-12 px-4 pt-12 md:pt-16', b.searchBox ? 'pb-10 md:pb-20' : 'pb-32 md:pb-36', !!b.showCategories && 'lg:grid-cols-[1.08fr_1fr] lg:items-center')}>
        <div>
          {s(b.eyebrow) && (
            <p className="m4t-in inline-flex items-center gap-3 text-xs font-bold tracking-[0.22em] text-accent-ink uppercase">
              <span className="h-px w-8 bg-accent" />{ts(b.eyebrow)}
            </p>
          )}
          <h1 dir={/[֐-ࣿ]/.test(words.join(' ')) ? 'rtl' : 'ltr'} className="mt-5 text-[2.1rem] leading-[1.08] font-extrabold tracking-[-0.02em] text-deep sm:text-5xl lg:text-[3.7rem]">
            {words.map((w, i) => (
              <Fragment key={i}><span className={cx('m4t-word', i >= words.length - glow && 'tg-mark')} style={dl(`${120 + i * 55}ms`)}>{w}</span>{' '}</Fragment>
            ))}
          </h1>
          {s(b.text) && <p className="m4t-in mt-6 max-w-xl text-lg leading-8 text-muted" style={dl(`${200 + words.length * 55}ms`)}>{ts(b.text)}</p>}
          {!!b.searchBox && <HeroSearch delay={`${280 + words.length * 55}ms`} />}
          <div className={cx('m4t-in flex flex-wrap items-center gap-3', b.searchBox ? 'mt-5' : 'mt-9')} style={dl(`${320 + words.length * 55}ms`)}>
            <CmsButton label={s(b.primaryLabel)} link={s(b.primaryLink)} className="group inline-flex items-center gap-2 rounded-full bg-brand px-7 py-3.5 font-semibold text-on-brand shadow-lift transition hover:-translate-y-0.5 hover:bg-brand-dark" />
            <CmsButton label={s(b.secondaryLabel)} link={s(b.secondaryLink)} className="rounded-full bg-white px-7 py-3.5 font-semibold text-brand ring-1 ring-line transition hover:-translate-y-0.5 hover:ring-brand/40" />
          </div>
          {s(b.note) && (
            <p className="m4t-in mt-8 flex flex-wrap items-center gap-2 text-sm text-muted" style={dl(`${440 + words.length * 55}ms`)}>
              {['IN', 'AE', 'US'].map((c) => <span key={c} className="rounded-md bg-white px-2 py-0.5 text-xs font-bold text-brand ring-1 ring-line-soft">{c}</span>)}
              <span className="ml-1">{ts(b.note)}</span>
            </p>
          )}
        </div>
        {!!b.showCategories && !collage && (
          <div className="m4t-in relative w-full max-sm:hidden max-lg:mx-auto max-lg:max-w-md" style={dl('300ms')}><GarudaWings /></div>
        )}
        {!!b.showCategories && collage && (
          <div className="m4t-in relative mx-auto h-[22rem] w-full max-w-[34rem] max-sm:hidden sm:h-[26rem]" style={dl('300ms')} data-hero-collage>
            <figure className="tg-photo absolute top-6 left-0 w-[62%] -rotate-3">
              <img src={pics[0].src} alt="" className="aspect-[4/5] w-full object-cover" /><figcaption>{tc(pics[0].label)}</figcaption>
            </figure>
            <figure className="tg-photo absolute top-0 right-0 w-[46%] rotate-[4deg]">
              <img src={pics[1].src} alt="" className="aspect-square w-full object-cover" /><figcaption>{tc(pics[1].label)}</figcaption>
            </figure>
            <figure className="tg-photo absolute right-[6%] bottom-0 w-[44%] -rotate-1">
              <img src={pics[2].src} alt="" className="aspect-[4/3] w-full object-cover" /><figcaption>{tc(pics[2].label)}</figcaption>
            </figure>
            {CATEGORIES.length >= 4 && (
              <div className="m4t-float absolute bottom-10 -left-2 rounded-2xl bg-deep px-4 py-3 text-white shadow-float sm:-left-6">
                <p className="text-2xl leading-none font-extrabold text-accent">{CATEGORIES.length}</p>
                <p className="mt-1 text-xs font-semibold text-white/75">{t('products')}</p>
              </div>
            )}
            <div className="m4t-float absolute top-[42%] right-[-0.5rem] rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-ink shadow-float ring-1 ring-line-soft [animation-delay:-3s]">
              <Check className="mr-1 inline size-3.5 text-emerald-600" strokeWidth={3} />{t('Verified organisers')}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/** The hero's event search (14 Dec 2026): an event, artist, venue or city → the event search with it filled in. */
function HeroSearch({ delay }: { delay: string }) {
  const { t } = useT()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const go = (e: React.FormEvent) => { e.preventDefault(); nav(q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : '/search') }
  return (
    <form onSubmit={go} className="m4t-in mt-8 flex max-w-xl items-center gap-2 rounded-full bg-white p-1.5 pl-5 shadow-float ring-1 ring-line-soft" style={dl(delay)} role="search" data-hero-search>
      <SearchIcon className="size-5 shrink-0 text-muted" />
      <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} aria-label={t('Search events')}
        placeholder={t('Search an event, artist, venue or city')} className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-muted" />
      <button type="submit" className="tg-accent shrink-0 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-deep transition hover:brightness-95">{t('Find events')}</button>
    </form>
  )
}

/** Two soft gold / white wing arcs behind the hero text (the Garuda wing), still for visitors who ask for less motion. */
function WingArcs() {
  return (
    <svg aria-hidden viewBox="0 0 1440 560" preserveAspectRatio="xMidYMid slice" className="pointer-events-none absolute inset-0 -z-10 h-full w-full">
      <path d="M -60 470 C 300 300, 620 250, 980 330 S 1380 420, 1520 300" fill="none" stroke="#ffffff" strokeWidth="56" strokeOpacity="0.55" />
      <path d="M -60 520 C 320 360, 660 320, 1000 390 S 1400 470, 1520 360" fill="none" stroke="#f29f05" strokeWidth="2" strokeOpacity="0.45" strokeDasharray="2 10" className="m4t-dash" />
      <circle cx="1210" cy="110" r="180" fill="#ffffff" fillOpacity="0.35" />
    </svg>
  )
}

/**
 * Product tiles (TripGaruda design): a white card overlapping the hero with the products as square tiles, each opening its search.
 * (Was the flight search box; flights were removed in the events-only phase 2. The CMS block type stays "flightSearch".)
 */
function FlightBlock({ b }: { b: Block }) {
  const { user } = useAuth()
  const { tc, ts } = useTs()
  const base = user ? '/app/search' : '/search'
  return (
    <section className="relative z-10 mx-auto -mt-24 max-w-7xl px-4">
      <div className="m4t-in overflow-hidden rounded-[1.75rem] bg-white shadow-float ring-1 ring-line-soft" style={dl('450ms')}>
        <div className="bg-paper/60 px-3 pt-3 pb-2 sm:px-5">
          {s(b.chipsTitle) && <p className="mb-2 px-1 text-[11px] font-bold tracking-[0.18em] text-muted uppercase">{ts(b.chipsTitle)}</p>}
          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {SEARCH_TABS.map((t) => {
              const I = categoryIcon(t.key)
              return (
                <Link key={t.key} to={`${base}?cat=${t.key}`} className="group flex w-[5.4rem] shrink-0 flex-col items-center gap-1.5 rounded-2xl px-1 py-2.5 text-center text-[11px] leading-tight font-semibold text-ink transition hover:bg-white hover:shadow-card">
                  <span className="grid size-9 place-items-center rounded-xl bg-brand-light text-brand transition group-hover:bg-accent group-hover:text-deep"><I className="size-[1.1rem]" /></span>{tc(t.label)}
                </Link>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}

function TextBlock({ b }: { b: Block }) {
  const { ts } = useTs()
  const page = s(b.heading) === 'page'
  const center = s(b.align) === 'center'
  const width = s(b.width) === 'wide' ? 'max-w-7xl' : 'max-w-3xl'
  const body = (
    <>
      {s(b.notice) && <div className="mb-6"><Notice tone="amber">{ts(b.notice)}</Notice></div>}
      <Rich text={ts(b.body)} className={cx('space-y-4 leading-7 opacity-80 [&_a]:font-semibold [&_a]:text-brand [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mt-6 [&_h3]:font-bold', center && '[&_ol]:inline-block [&_ul]:inline-block [&_ul]:text-left')} />
      {s(b.buttonLabel) && <div className="mt-6"><CmsButton label={s(b.buttonLabel)} link={s(b.buttonLink)} className="m4t-shine inline-flex items-center gap-2 rounded-xl bg-accent-dark px-5 py-2.5 font-semibold text-white shadow-cta transition hover:-translate-y-0.5 hover:bg-accent-ink" /></div>}
    </>
  )
  if (page) {
    return (
      <>
        <PageHero title={ts(b.title)} eyebrow={brandName()} />
        <div className={cx('mx-auto -mt-6 px-4 pb-16', width, center && 'text-center')}>
          <Reveal className="relative rounded-2xl border border-line bg-white p-6 text-ink shadow-panel sm:p-10">{body}</Reveal>
        </div>
      </>
    )
  }
  return (
    <Reveal className={cx('mx-auto px-4 py-14', width, center && 'text-center')}>
      {s(b.title) && <h2 className="mb-6 text-3xl font-extrabold tracking-tight">{ts(b.title)}</h2>}
      {body}
    </Reveal>
  )
}

/** Cards as open pillars (TripGaruda design): outlined numbers, no boxes, thin dividers between columns. */
function Cards({ b }: { b: Block }) {
  const { ts } = useTs()
  const cols = { '2': 'md:grid-cols-2', '4': 'sm:grid-cols-2 lg:grid-cols-4' }[s(b.columns)] ?? 'md:grid-cols-3'
  return (
    <div className="mx-auto max-w-7xl px-4 py-20">
      <Intro b={b} />
      <div className={cx('grid gap-y-4 md:divide-x md:divide-line', cols)}>
        {list<Record<string, unknown>>(b.items).map((c, i) => (
          <Reveal key={i} delay={i * 120} className="group py-4 md:px-8 md:first:pl-0 md:last:pr-0">
            {s(c.badge) && <span className="tg-outline-num block text-6xl leading-none font-extrabold">{ts(c.badge)}</span>}
            {s(c.icon) && <span className="inline-grid size-12 place-items-center rounded-full bg-accent text-deep"><Icon name={c.icon} className="size-6" /></span>}
            <h3 className="mt-5 flex items-center gap-2 text-xl font-bold text-deep">{ts(c.title)}<span className="h-0.5 w-6 rounded-full bg-accent transition-all duration-300 group-hover:w-12" /></h3>
            {s(c.text) && <p className="mt-3 text-sm leading-7 text-muted">{ts(c.text)}</p>}
            {s(c.linkLabel) && <SmartLink to={s(c.link)} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand">{ts(c.linkLabel)} <ArrowRight className="size-4 transition group-hover:translate-x-1" /></SmartLink>}
          </Reveal>
        ))}
      </div>
    </div>
  )
}

/** How it works as a timeline (TripGaruda design): the flow in a navy card on the left (sticky), the steps on a dashed line on the right. */
function Steps({ b }: { b: Block }) {
  const { t, ts } = useTs()
  const flow = list<Record<string, unknown>>(b.flow)
  const items = list<Record<string, unknown>>(b.items)
  return (
    <div className="mx-auto max-w-7xl px-4 py-20">
      <SectionHead eyebrow={ts(b.eyebrow)} title={ts(b.title)} text={ts(b.text)} />
      <div className={cx('grid gap-12', flow.length > 0 && 'lg:grid-cols-[0.9fr_1.3fr]')}>
        {flow.length > 0 && (
          <Reveal className="self-start rounded-[1.75rem] bg-deep p-7 text-white shadow-panel lg:sticky lg:top-24">
            <p className="text-xs font-bold tracking-[0.18em] text-accent uppercase">{t('How a ticket is sold')}</p>
            <ol className="mt-6 space-y-0">
              {flow.map((f, i) => (
                <li key={i} className="relative flex gap-4 pb-7 last:pb-0">
                  {i < flow.length - 1 && <span aria-hidden className="absolute top-11 bottom-1 left-[1.3rem] w-px bg-gradient-to-b from-accent/70 to-white/10" />}
                  <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-deep"><Icon name={f.icon} className="size-5" /></span>
                  <div>
                    <p className="font-semibold">{ts(f.title)}</p>
                    {s(f.text) && <p className="mt-0.5 text-sm text-white/65">{ts(f.text)}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </Reveal>
        )}
        <ol className="relative grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {items.map((st, i) => (
            <Reveal as="li" key={i} delay={(i % 2) * 90 + Math.floor(i / 2) * 70} className="group relative flex gap-4 rounded-2xl p-4 transition hover:bg-white hover:shadow-card">
              <span className="relative grid size-10 shrink-0 place-items-center rounded-xl bg-brand-light text-brand transition group-hover:bg-brand group-hover:text-on-brand">
                <Icon name={st.icon} className="size-5" />
                <span className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-accent text-[10px] font-extrabold text-deep">{i + 1}</span>
              </span>
              <div>
                <h3 className="font-bold text-deep">{ts(st.title)}</h3>
                {s(st.text) && <p className="mt-1 text-sm leading-6 text-muted">{ts(st.text)}</p>}
              </div>
            </Reveal>
          ))}
        </ol>
      </div>
    </div>
  )
}

/** Plans as a ladder table (TripGaruda design): each level's feature is a row, ticked for that level and every level above it. */
function Plans({ b }: { b: Block }) {
  const { t, ts } = useTs()
  const items = list<Record<string, unknown>>(b.items)
  return (
    <div className="mx-auto max-w-7xl px-4 py-20">
      <SectionHead eyebrow={ts(b.eyebrow)} title={ts(b.title)} text={ts(b.text)} center />
      <Reveal className="overflow-x-auto rounded-[1.75rem] bg-white shadow-card ring-1 ring-line-soft">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr>
              <th className="w-[34%] p-5 text-left text-xs font-bold tracking-[0.16em] text-muted uppercase">{t('What you can do')}</th>
              {items.map((p, i) => (
                <th key={i} className={cx('p-4 text-center align-bottom', i === items.length - 1 && 'bg-deep text-white')}>
                  <span className={cx('block text-[10px] font-bold tracking-wider uppercase', i === items.length - 1 ? 'text-accent' : 'text-accent-ink')}>{t('Level {n}', { n: i + 1 })}</span>
                  <span className="mt-1 block font-extrabold">{ts(p.title)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((row, r) => (
              <tr key={r} className="border-t border-line-soft">
                <td className="p-5 text-ink">{ts(row.text)}</td>
                {items.map((_, c) => (
                  <td key={c} className={cx('p-4 text-center', c === items.length - 1 && 'bg-deep/[0.04]')}>
                    {c >= r
                      ? <span className="inline-grid size-7 place-items-center rounded-full bg-accent text-deep"><Check className="size-4" strokeWidth={3} /></span>
                      : <span className="inline-block h-0.5 w-3 rounded-full bg-line" />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Reveal>
    </div>
  )
}

/** Why choose us as a navy panel (TripGaruda design): ticks on the left, gold icon tiles on the right. */
function Checklist({ b }: { b: Block }) {
  const { ts } = useTs()
  const tiles = list<Record<string, unknown>>(b.tiles)
  return (
    <div className="mx-auto max-w-7xl px-4 py-16">
      <div className={cx('relative isolate grid items-center gap-12 overflow-hidden rounded-[2rem] bg-deep p-8 text-white md:p-14', tiles.length > 0 && 'lg:grid-cols-2')}>
        <svg aria-hidden viewBox="0 0 600 400" className="pointer-events-none absolute -right-24 -bottom-24 -z-10 w-[36rem] opacity-[0.07]"><path d="M300 330 C220 230 120 160 10 110 C70 190 110 240 160 280 C90 270 40 280 0 300 C120 330 220 340 300 360 C380 340 480 330 600 300 C560 280 510 270 440 280 C490 240 530 190 590 110 C480 160 380 230 300 330 Z" fill="#f29f05" /></svg>
        <div>
          <SectionHead eyebrow={ts(b.eyebrow)} title={ts(b.title)} text={ts(b.text)} dark />
          <ul className="-mt-4 space-y-1">
            {list<Record<string, unknown>>(b.items).map((w, i) => (
              <Reveal as="li" key={i} delay={i * 90} className="flex gap-4 rounded-xl p-3 transition hover:bg-white/5">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-deep"><Check className="size-4" strokeWidth={3} /></span>
                <div><p className="font-semibold">{ts(w.title)}</p>{s(w.text) && <p className="text-sm leading-6 text-white/65">{ts(w.text)}</p>}</div>
              </Reveal>
            ))}
          </ul>
        </div>
        {tiles.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tiles.map((x, i) => (
              <Reveal key={i} kind="pop" delay={i * 80} className="group flex flex-col items-start gap-3 rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10 transition hover:bg-white/10">
                <Icon name={x.icon} className="size-6 text-accent transition group-hover:scale-110" />
                <span className="text-sm font-semibold">{ts(x.title)}</span>
              </Reveal>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** The closing call to action as a gold card with navy text and a Garuda wing watermark (TripGaruda design). */
function Banner({ b }: { b: Block }) {
  const { ts } = useTs()
  const points = list<Record<string, unknown>>(b.points)
  return (
    <div className="mx-auto max-w-7xl px-4 py-20">
      <Reveal className="relative isolate grid gap-10 overflow-hidden rounded-[2rem] bg-[linear-gradient(120deg,#ffc94d_0%,#f29f05_55%,#e08a00_100%)] p-8 text-deep shadow-panel md:grid-cols-[1.3fr_1fr] md:p-14">
        <svg aria-hidden viewBox="0 0 600 400" className="pointer-events-none absolute -top-10 -right-20 -z-10 w-[34rem] opacity-20"><path d="M300 330 C220 230 120 160 10 110 C70 190 110 240 160 280 C90 270 40 280 0 300 C120 330 220 340 300 360 C380 340 480 330 600 300 C560 280 510 270 440 280 C490 240 530 190 590 110 C480 160 380 230 300 330 Z" fill="#ffffff" /></svg>
        <div>
          <span className="inline-grid size-14 place-items-center rounded-full bg-deep text-accent"><Icon name={b.icon} className="size-7" /></span>
          <h2 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-4xl">{ts(b.title)}</h2>
          {s(b.text) && <p className="mt-4 max-w-xl leading-7 text-deep/80">{ts(b.text)}</p>}
          {points.length > 0 && (
            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              {points.map((p, i) => (
                <Reveal key={i} delay={200 + i * 120} className="rounded-2xl bg-white/45 p-4 backdrop-blur">
                  <p className="flex items-center gap-2 font-semibold"><Icon name={p.icon} className="size-4" /> {ts(p.title)}</p>
                  {s(p.text) && <p className="mt-1 text-sm text-deep/70">{ts(p.text)}</p>}
                </Reveal>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col items-start justify-center gap-3 md:items-end">
          <CmsButton label={s(b.buttonLabel)} link={s(b.buttonLink)} className="group inline-flex items-center gap-2 rounded-full bg-deep px-8 py-4 text-lg font-bold text-white shadow-float transition hover:-translate-y-0.5 hover:bg-brand-dark" />
          {s(b.note) && <p className="text-sm font-medium text-deep/70">{ts(b.note)}</p>}
        </div>
      </Reveal>
    </div>
  )
}

function ImageBlock({ b }: { b: Block }) {
  const { ts } = useTs()
  const src = safeLink(b.image)
  if (!src) return null
  const width = { narrow: 'max-w-3xl', full: 'max-w-none px-0' }[s(b.width)] ?? 'max-w-7xl'
  const pic = <img src={src} alt={ts(b.alt)} loading="lazy" className="w-full object-cover transition duration-700 group-hover:scale-[1.03]" />
  return (
    <Reveal as="figure" className={cx('mx-auto px-4 py-10', width)}>
      <div className={cx('group overflow-hidden', s(b.width) !== 'full' && 'rounded-2xl shadow-panel')}>{s(b.link) ? <SmartLink to={s(b.link)}>{pic}</SmartLink> : pic}</div>
      {s(b.caption) && <figcaption className="mt-3 text-center text-sm opacity-70">{ts(b.caption)}</figcaption>}
    </Reveal>
  )
}

function ImageText({ b }: { b: Block }) {
  const { ts } = useTs()
  const src = safeLink(b.image)
  const right = s(b.imageSide) === 'right'
  return (
    <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 md:grid-cols-2">
      <Reveal className={cx('group relative', right && 'md:order-2')}>
        <div className={cx('absolute -inset-3 -z-0 rounded-[2rem] bg-gradient-to-br from-accent/30 to-brand/30 blur-2xl transition group-hover:blur-3xl', right ? 'rotate-2' : '-rotate-2')} />
        <div className="relative overflow-hidden rounded-2xl">
          {src ? <img src={src} alt="" loading="lazy" className="w-full object-cover transition duration-700 group-hover:scale-105" /> : <div className="aspect-[4/3] bg-paper" />}
        </div>
      </Reveal>
      <Reveal delay={150}>
        <SectionHead eyebrow={ts(b.eyebrow)} title={ts(b.title)} />
        <Rich text={ts(b.body)} className="-mt-4 space-y-4 leading-7 opacity-80" />
        {s(b.buttonLabel) && <div className="mt-6"><CmsButton label={s(b.buttonLabel)} link={s(b.buttonLink)} className="m4t-shine inline-flex items-center gap-2 rounded-xl bg-accent-dark px-5 py-2.5 font-semibold text-white shadow-cta transition hover:-translate-y-0.5 hover:bg-accent-ink" /></div>}
      </Reveal>
    </div>
  )
}

function Faq({ b }: { b: Block }) {
  const [open, setOpen] = useState<number | null>(0)
  const { ts } = useTs()
  return (
    <div className="mx-auto max-w-3xl px-4 py-20">
      <Intro b={b} center />
      <div className="space-y-3 text-ink">
        {list<Record<string, unknown>>(b.items).map((f, i) => (
          <Reveal key={i} delay={i * 70} className={cx('overflow-hidden rounded-2xl border bg-white transition', open === i ? 'border-brand/40 shadow-lift' : 'border-line hover:border-brand/30')}>
            <button type="button" onClick={() => setOpen(open === i ? null : i)} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left font-semibold" aria-expanded={open === i}>
              {ts(f.q)}
              <span className={cx('grid size-7 shrink-0 place-items-center rounded-full transition duration-300', open === i ? 'rotate-180 bg-brand text-on-brand' : 'bg-brand-light text-brand')}><ChevronDown className="size-4" /></span>
            </button>
            <div className={cx('grid transition-[grid-template-rows] duration-300', open === i ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
              <div className="overflow-hidden"><Rich text={ts(f.a)} className="space-y-3 px-5 pb-5 text-sm leading-6 text-muted" /></div>
            </div>
          </Reveal>
        ))}
      </div>
    </div>
  )
}

export function ContactList({ site, className }: { site: SiteContent; className?: string }) {
  const { t } = useT()
  const row = 'group flex items-center gap-4 rounded-2xl border border-line bg-white p-4 text-ink transition hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-lift'
  const chip = (I: typeof Phone, tone = 'bg-brand-light text-brand group-hover:bg-brand group-hover:text-on-brand') => <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl transition', tone)}><I className="size-5" /></span>
  return (
    <ul className={cx('space-y-3', className)}>
      {site.phone && <Reveal as="li"><a href={`tel:${site.phone}`} className={row}>{chip(Phone)}<span><span className="block text-xs text-muted">{t('Call us')}</span><b>{site.phone}</b></span></a></Reveal>}
      {site.email && <Reveal as="li" delay={80}><a href={`mailto:${site.email}`} className={row}>{chip(Mail)}<span className="min-w-0"><span className="block text-xs text-muted">{t('Email')}</span><b className="break-all">{site.email}</b></span></a></Reveal>}
      {site.whatsapp && <Reveal as="li" delay={160}><a href={`https://wa.me/${site.whatsapp}`} target="_blank" rel="noreferrer" className={row}>{chip(MessageCircle, 'bg-emerald-50 text-emerald-600 group-hover:bg-[#25D366] group-hover:text-white')}<span><span className="block text-xs text-muted">{t('WhatsApp')}</span><b>{t('Chat on WhatsApp')}</b></span></a></Reveal>}
      {site.address && <Reveal as="li" delay={240}><div className={row}>{chip(MapPin)}<span><span className="block text-xs text-muted">{t('Office')}</span><span className="whitespace-pre-line">{site.address}</span></span></div></Reveal>}
    </ul>
  )
}

function ContactBlock({ b }: { b: Block }) {
  const site = useSite().data ?? siteOf(null)
  const { t, ts } = useTs()
  return (
    <>
      <PageHero title={ts(b.title)} text={ts(b.text)} eyebrow={t('We are here to help')} />
      <div className={cx('mx-auto grid max-w-6xl gap-8 px-4 pt-10 pb-16', !!b.showForm && 'lg:grid-cols-[1fr_1.3fr]')}>
        <ContactList site={site} />
        {!!b.showForm && <Reveal delay={120} className="relative z-10 text-ink lg:-mt-24 [&>form]:rounded-2xl [&>form]:shadow-float"><ContactForm button={ts(b.formButton) || t('Send message')} /></Reveal>}
      </div>
    </>
  )
}

function SignupBlock({ b }: { b: Block }) {
  const { openLogin } = useAuth()
  const { t, ts } = useTs()
  return (
    <>
      <PageHero eyebrow={ts(b.eyebrow)} title={ts(b.title)} text={ts(b.text)} />
      <div className="mx-auto grid max-w-6xl gap-10 px-4 pt-10 pb-16 lg:grid-cols-[1fr_1.4fr]">
        <div>
          <ul className="space-y-3 text-sm">
            {list<Record<string, unknown>>(b.points).map((p, i) => (
              <Reveal as="li" key={i} delay={i * 90} className="flex items-center gap-3 rounded-2xl border border-line bg-white p-4 text-ink">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-deep shadow-cta"><Check className="size-4" strokeWidth={3} /></span>
                <span className="font-medium">{ts(p.text)}</span>
              </Reveal>
            ))}
          </ul>
          <Reveal delay={400} className="mt-6"><Notice>{t('Already registered?')} <button onClick={openLogin} className="font-semibold underline">{t('Login here')}</button></Notice></Reveal>
        </div>
        <Reveal delay={120} className="relative z-10 text-ink lg:-mt-28 [&_form]:rounded-2xl [&_form]:shadow-float"><AgentSignupForm title={ts(b.formTitle) || t('Partner sign up')} /></Reveal>
      </div>
    </>
  )
}
