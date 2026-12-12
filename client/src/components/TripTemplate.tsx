// Trip page templates (owner, 27 Nov 2026: "i like this template, leave it as it is, but our manager and staff ask something better, so we need two
// templates ... smart, little animation"). Template 1 = Classic (the page as it was). Template 2 = Showcase, for holidays, sightseeing and activities:
// a full-width photo hero with a slow zoom, a photo viewer, a facts strip, sticky section tabs that follow the scroll, sections that fade up and
// the same booking panel. Admin sets the default for everyone (Appearance, ui.tripTemplate); each person can switch for themselves.
// Agency websites follow the agency's choice for its site (else the admin default). Less motion asked by the device = no animation.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, ChevronLeft, ChevronRight, Images, LayoutTemplate, MapPin, Sparkles, X } from 'lucide-react'
import { api } from '../lib/api'
import { useAppearance } from './MenuLayout'
import { cx } from './ui'

export const TRIP_CATEGORIES = ['Holidays', 'Sightseeing', 'Activity']
export const isTripCategory = (c?: string | null) => !!c && TRIP_CATEGORIES.includes(c)
/** Products whose page has Template 2 · Showcase (owner, 27 Nov 2026: "hotel also view page ... build as per table"). */
export const SHOWCASE_CATEGORIES = [...TRIP_CATEGORIES, 'Hotel', 'Cruise', 'Event', 'Mice', 'Charter', 'Visa', 'Helicopter']
export const isShowcaseCategory = (c?: string | null) => !!c && SHOWCASE_CATEGORIES.includes(c)
/** Products whose search result opens the view page first (Book now stays as a shortcut). Car, transfers, bus, rail, flights and airport services book directly. */
export const VIEW_FIRST = [...SHOWCASE_CATEGORIES, 'Insurance']
export const isViewFirst = (c?: string | null) => !!c && VIEW_FIRST.includes(c)
export const TEMPLATES = [{ key: '1', label: 'Template 1 · Classic' }, { key: '2', label: 'Template 2 · Showcase' }] as const

/** The template this person sees on trip pages in the portal. */
export function useTripTemplate() {
  const { value, set } = useAppearance()
  const tpl = value.tripTemplate === '1' ? '1' : '2'
  return { tpl, choose: (v: '1' | '2') => set({ tripTemplate: v }) }
}

/** Search results look (owner, 27 Nov 2026): '1' Classic, '2' Showcase. Admin default + each person, like trip pages. */
export function useSearchLook() {
  const { value, set } = useAppearance()
  const look = value.searchLook === '1' ? '1' : '2'
  return { look, choose: (v: '1' | '2') => set({ searchLook: v }) }
}

/** Classic / Showcase switch for the search results. */
export function LookSwitch({ value, onChange }: { value: string; onChange: (v: '1' | '2') => void }) {
  return <TemplateSwitch value={value} onChange={onChange} label="Results" />
}

/** Classic / Showcase switch shown on the page itself. */
export function TemplateSwitch({ value, onChange, className, label }: { value: string; onChange: (v: '1' | '2') => void; className?: string; label?: string }) {
  return (
    <div className={cx('inline-flex items-center gap-1 rounded-full border border-line bg-white/90 p-1 text-xs font-semibold shadow-sm backdrop-blur', className)} role="group" aria-label="Page template" data-template-switch>
      <LayoutTemplate className="ml-1.5 size-3.5 text-muted" />
      {label && <span className="text-muted">{label}</span>}
      {(['1', '2'] as const).map((k) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} data-tap
          className={cx('rounded-full px-3 py-1 transition-colors', value === k ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink')}>
          {k === '1' ? 'Classic' : 'Showcase'}
        </button>
      ))}
    </div>
  )
}

export interface TripFact { icon: typeof MapPin; label: string; value?: string | number | null }
export interface TripSection { id: string; title: string; icon?: typeof MapPin; content: ReactNode; wide?: boolean }

/** Template 2 · Showcase. Everything shown comes from the caller; this only lays it out. */
export function TripShowcase({ title, images, label, category, places, dates, badges, price, priceNote, cta, facts, highlights, sections, aside, top, accent }: {
  title: string; images: string[]; label?: string | null; category: string; places?: string | null; dates?: string | null
  badges?: ReactNode; price?: ReactNode; priceNote?: ReactNode; cta?: ReactNode; facts: TripFact[]; highlights?: string[] | null
  sections: TripSection[]; aside: ReactNode; top?: ReactNode; accent?: string
}) {
  const pics = useMemo(() => [...new Set(images.filter(Boolean))], [images])
  const [viewer, setViewer] = useState<number | null>(null)
  const shown = sections.filter((s) => s.content)
  const active = useScrollSpy(shown.map((s) => s.id))
  const shownFacts = facts.filter((f) => f.value != null && f.value !== '')
  return (
    <div className="tt-page" style={accent ? { ['--color-brand' as string]: accent } : undefined} data-trip-template="2">
      {top}
      {/* Hero */}
      <section className="tt-hero relative isolate overflow-hidden rounded-3xl bg-deep text-white shadow-panel">
        {pics[0] ? <img src={pics[0]} alt="" className="tt-kenburns absolute inset-0 -z-10 size-full object-cover" />
          : <div className="absolute inset-0 -z-10 bg-gradient-to-br from-brand to-deep" />}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/80 via-black/35 to-black/5" />
        <div className="flex min-h-[17rem] flex-col justify-end gap-3 p-5 sm:min-h-[22rem] sm:p-8">
          <div className="tt-rise flex flex-wrap items-center gap-2" style={{ ['--d' as string]: '0ms' }}>
            <span className="rounded-full bg-white/20 px-3 py-1 text-xs font-semibold backdrop-blur">{category}</span>
            {label && <span className="rounded-full bg-accent px-3 py-1 text-xs font-bold shadow">{label}</span>}
            {badges}
          </div>
          <h1 className="tt-rise max-w-3xl text-2xl leading-tight font-extrabold drop-shadow sm:text-4xl" style={{ ['--d' as string]: '90ms' }}>{title}</h1>
          <div className="tt-rise flex flex-wrap gap-x-5 gap-y-1 text-sm text-white/90" style={{ ['--d' as string]: '180ms' }}>
            {places && <span className="flex items-center gap-1.5"><MapPin className="size-4" /> {places}</span>}
            {dates && <span className="flex items-center gap-1.5"><CalendarDays className="size-4" /> {dates}</span>}
          </div>
          <div className="tt-rise mt-1 flex flex-wrap items-end justify-between gap-3" style={{ ['--d' as string]: '260ms' }}>
            {price && <div><div className="text-3xl font-extrabold">{price}</div>{priceNote && <div className="text-xs text-white/80">{priceNote}</div>}</div>}
            <div className="flex flex-wrap items-center gap-2">
              {pics.length > 1 && (
                <button type="button" onClick={() => setViewer(0)} className="flex items-center gap-1.5 rounded-full bg-white/20 px-4 py-2 text-sm font-semibold backdrop-blur transition hover:bg-white/30" data-tap data-tt-photos>
                  <Images className="size-4" /> {pics.length} photos
                </button>
              )}
              {cta}
            </div>
          </div>
        </div>
        {pics.length > 1 && (
          <div className="absolute top-4 right-4 hidden gap-2 md:flex">
            {pics.slice(1, 4).map((src, k) => (
              <button key={src} type="button" onClick={() => setViewer(k + 1)} className="tt-thumb overflow-hidden rounded-xl ring-2 ring-white/70 shadow-lg" style={{ ['--d' as string]: `${300 + k * 90}ms` }}>
                <img src={src} alt="" className="h-16 w-24 object-cover transition duration-500 hover:scale-110" />
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Facts strip */}
      {shownFacts.length > 0 && (
        <div className={cx('relative z-10 -mt-6 grid grid-cols-2 gap-2 px-3 sm:grid-cols-3 sm:px-6', shownFacts.length > 6 ? 'lg:grid-cols-5' : 'lg:grid-cols-6')} data-tt-facts>
          {shownFacts.slice(0, 10).map((f, k) => (
            <div key={f.label} className={cx('tt-rise flex items-center gap-2.5 rounded-2xl border border-line-soft bg-white p-3 shadow-card', k >= 4 && 'max-sm:hidden')} style={{ ['--d' as string]: `${320 + k * 70}ms` }}>
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-light text-brand"><f.icon className="size-4.5" /></span>
              <div className="min-w-0"><p className="text-[10px] font-semibold tracking-wide text-muted uppercase">{f.label}</p><p className="truncate text-sm font-bold" title={String(f.value)}>{f.value}</p></div>
            </div>
          ))}
        </div>
      )}

      {/* Section tabs */}
      {shown.length > 1 && (
        <nav className="tt-tabs sticky top-[var(--tt-top,4.25rem)] z-20 -mx-1 mt-5 flex gap-1 overflow-x-auto rounded-2xl border border-line-soft bg-white/90 p-1.5 shadow-card backdrop-blur no-scrollbar" aria-label="Sections">
          {shown.map((s) => (
            <a key={s.id} href={`#tt-${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`tt-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}
              aria-current={active === s.id ? 'true' : undefined}
              className={cx('relative shrink-0 rounded-xl px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors', active === s.id ? 'bg-brand text-on-brand shadow-sm' : 'text-muted hover:bg-paper hover:text-ink')}>
              {s.title}
            </a>
          ))}
        </nav>
      )}

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          {!!highlights?.length && (
            <div className="tt-in grid gap-2 sm:grid-cols-2" data-tt-highlights>
              {highlights.slice(0, 8).map((h, k) => (
                <div key={h} className="tt-rise flex items-start gap-2.5 rounded-2xl bg-gradient-to-br from-brand-light to-white p-3.5 text-sm font-medium" style={{ ['--d' as string]: `${k * 60}ms` }}>
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" /> {h}
                </div>
              ))}
            </div>
          )}
          {shown.map((s) => <Section key={s.id} s={s} />)}
        </div>
        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto lg:overscroll-contain lg:rounded-xl" data-book-aside>{aside}</aside>
      </div>

      {viewer != null && pics.length > 0 && <PhotoViewer pics={pics} start={viewer} onClose={() => setViewer(null)} />}
    </div>
  )
}

function Section({ s }: { s: TripSection }) {
  const ref = useRef<HTMLElement>(null)
  const [inView, setIn] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setIn(true); return }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setIn(true); io.disconnect() } }, { rootMargin: '0px 0px -6% 0px', threshold: 0.04 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  const Icon = s.icon
  return (
    <section ref={ref} id={`tt-${s.id}`} className={cx('tt-section card scroll-mt-24 p-5 sm:p-6', inView && 'is-in')} data-tt-section={s.id}>
      <h2 className="mb-4 flex items-center gap-2.5 text-lg font-bold">
        {Icon && <span className="grid size-8 place-items-center rounded-lg bg-accent-light text-accent"><Icon className="size-4" /></span>}
        {s.title}
      </h2>
      {s.content}
    </section>
  )
}

function useScrollSpy(ids: string[]) {
  const [active, setActive] = useState(ids[0])
  const key = ids.join('|')
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const seen = new Map<string, number>()
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.id.replace(/^tt-/, ''), e.isIntersecting ? e.boundingClientRect.top : Infinity)
      const best = [...seen.entries()].filter(([, t]) => t !== Infinity).sort((a, b) => Math.abs(a[1] - 120) - Math.abs(b[1] - 120))[0]
      if (best) setActive(best[0])
    }, { rootMargin: '-80px 0px -55% 0px', threshold: [0, 0.1] })
    for (const id of key.split('|')) { const el = document.getElementById(`tt-${id}`); if (el) io.observe(el) }
    return () => io.disconnect()
  }, [key])
  return active
}

function PhotoViewer({ pics, start, onClose }: { pics: string[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start)
  const go = (d: number) => setI((x) => (x + d + pics.length) % pics.length)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1) }
    window.addEventListener('keydown', k)
    const o = document.body.style.overflow; document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = o }
  })
  return createPortal( // on top of the screen, not inside the lifting card that opened it
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/90 backdrop-blur" role="dialog" aria-modal="true" aria-label="Photos" onClick={onClose} data-tt-viewer>
      <div className="flex items-center justify-between p-3 text-sm text-white/80">
        <span>{i + 1} / {pics.length}</span>
        <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 place-items-center rounded-full hover:bg-white/10"><X className="size-6 text-white" /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-2" onClick={(e) => e.stopPropagation()}>
        <img key={pics[i]} src={pics[i]} alt="" className="tt-photo max-h-full max-w-full rounded-xl object-contain shadow-2xl" />
        {pics.length > 1 && <>
          <button type="button" aria-label="Previous" onClick={() => go(-1)} className="absolute left-2 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"><ChevronLeft className="size-6" /></button>
          <button type="button" aria-label="Next" onClick={() => go(1)} className="absolute right-2 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"><ChevronRight className="size-6" /></button>
        </>}
      </div>
      <div className="flex justify-center gap-2 overflow-x-auto p-3 no-scrollbar" onClick={(e) => e.stopPropagation()}>
        {pics.map((p, k) => <button key={p} type="button" onClick={() => setI(k)} className={cx('shrink-0 overflow-hidden rounded-lg ring-2 transition', k === i ? 'ring-white' : 'opacity-60 ring-transparent hover:opacity-100')}><img src={p} alt="" className="h-12 w-16 object-cover" /></button>)}
      </div>
    </div>,
    document.body,
  )
}

/** Agency websites: the template the agency chose for its site (else the admin default). */
const siteLook = (slug: string) => ({ queryKey: ['site-tpl', slug], queryFn: () => api.get<{ template: string; model?: string }>(`/ui/trip-template/site/${encodeURIComponent(slug)}`), staleTime: 10 * 60_000, retry: false })
export function useSiteTripTemplate(slug: string) {
  const q = useQuery(siteLook(slug))
  return q.data?.template === '1' ? '1' : '2'
}
/** Agency websites: the design model the agency chose for its site (else the admin default): 'studio' or 'classic'. */
export function useSiteModel(slug: string) {
  const q = useQuery(siteLook(slug))
  return q.data?.model === '2' ? 'studio' : 'classic'
}
