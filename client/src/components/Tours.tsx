// Guided tours runtime (24 Nov 2026): Driver.js spotlight + Next / Back, the welcome tour on first login, the "Guide" button in the header,
// the "Getting started" checklist on the dashboard and the Guided tours page (agents: Help → Guided tours; admin: System → Guided tours,
// with the switches and how many finished each tour). Tour definitions: lib/tours.ts. Progress per person: /api/tours.
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { driver, type DriveStep } from 'driver.js'
import 'driver.js/dist/driver.css'
import { CheckCircle2, Circle, Compass, PlayCircle, RotateCcw, X } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthContext'
import { TOURS, findTarget, tourForPath, toursFor, type Tour } from '../lib/tours'
import { Badge, Button, Card, PageHeader, Spinner, cx } from './ui'
import { confirmBox } from './Dialogs'
import { brandName } from '../lib/brand'

export interface ChecklistItem { key: string; label: string; hint: string; link: string; done: boolean }
export interface TourState { enabled: boolean; autoStart: boolean; progress: Record<string, string>; checklist: ChecklistItem[] | null; checklistDismissed: boolean }
interface TourSettings { enabled: boolean; autoStart: boolean; checklist: boolean }
interface TourAdmin { settings: TourSettings; tours: { tourId: string; done: number; skipped: number }[]; agencies: number; checklistComplete: number; checklistDismissed: number }

export function useTourState() {
  const { user } = useAuth()
  return useQuery({ queryKey: ['tours'], queryFn: () => api.get<TourState>('/tours'), enabled: !!user && user.role !== 'Advertiser', staleTime: 60_000 })
}

let running: ReturnType<typeof driver> | null = null
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Runs a tour on the current page. Steps whose target isn't on screen show in the middle; resolves with finished / skipped. */
export async function runTour(tour: Tour, onEnd?: (finished: boolean) => void) {
  running?.destroy()
  // Let the page finish drawing (lists load after the first paint).
  for (let i = 0; i < 10 && !document.querySelector('main h1'); i++) await wait(150)
  const steps: DriveStep[] = tour.steps.map((s) => ({ s, el: findTarget(s.target) })).filter((x) => !x.s.optional || x.el).map(({ s, el }) => {
    return { element: el, popover: { title: s.title, description: s.text, side: s.side, align: 'start' } }
  })
  let last = 0
  const d = driver({
    steps,
    showProgress: true,
    progressText: '{{current}} of {{total}}',
    nextBtnText: 'Next →',
    prevBtnText: '← Back',
    doneBtnText: 'Done',
    popoverClass: 'm4t-tour',
    animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    stagePadding: 6,
    stageRadius: 10,
    overlayOpacity: 0.55,
    allowKeyboardControl: true,
    // The guide character (owner, 24 Nov 2026): stands beside every step, moving like a GIF (CSS, so no motion for "reduce motion").
    onPopoverRender: (pop, o) => {
      const i = o.state.activeIndex ?? 0
      const img = document.createElement('img')
      img.src = '/guide/mascot.webp'
      img.alt = ''
      img.setAttribute('aria-hidden', 'true')
      img.className = 'm4t-guide-mascot' + (i === steps.length - 1 ? ' is-done' : i === 0 ? ' is-hello' : '')
      img.onerror = () => { if (!img.src.endsWith('.png')) img.src = '/guide/mascot.png' }
      pop.wrapper.classList.add('has-mascot')
      pop.wrapper.prepend(img)
    },
    onHighlighted: (_el, _s, o) => { last = o.state.activeIndex ?? last },
    onDestroyed: (_el, _s, o) => {
      running = null
      onEnd?.(o.reason === 'done' || last >= steps.length - 1)
    },
  })
  running = d
  d.drive()
}

function useMark() {
  const qc = useQueryClient()
  return (id: string, finished: boolean) => api.post(`/tours/${id}`, { status: finished ? 'done' : 'skipped' }).then(() => qc.invalidateQueries({ queryKey: ['tours'] })).catch(() => undefined)
}

/** Starts a tour, going to its page first when needed. */
export function useStartTour() {
  const nav = useNavigate()
  const loc = useLocation()
  const mark = useMark()
  return async (tour: Tour) => {
    if (loc.pathname !== tour.page) { nav(tour.page); await wait(700) }
    void runTour(tour, (finished) => void mark(tour.id, finished))
  }
}

/** The welcome tour, once per person, on the dashboard after the first login (admin can switch this off). */
export function TourAutoStart({ admin }: { admin: boolean }) {
  const { user } = useAuth()
  const loc = useLocation()
  const { data } = useTourState()
  const start = useStartTour()
  const tried = useRef(false)
  const startRef = useRef(start)
  startRef.current = start
  useEffect(() => {
    if (!user || !data || tried.current || !data.enabled || !data.autoStart) return
    if (loc.pathname !== (admin ? '/admin' : '/app')) return
    // Browser tests (puppeteer) would find an overlay over the page; they ask for tours with m4t.tours.force.
    let forced = false
    try { forced = localStorage.getItem('m4t.tours.force') === '1' } catch { /* private window */ }
    if (navigator.webdriver && !forced) return
    const welcome = toursFor(admin, user.plan).find((t) => t.welcome)
    if (!welcome || data.progress[welcome.id]) return
    const t = setTimeout(() => {
      if (tried.current || document.querySelector('[role="dialog"], [data-dialog]')) return
      tried.current = true
      void startRef.current(welcome)
    }, 1200)
    return () => clearTimeout(t)
  }, [user, data, loc.pathname, admin])
  return null
}

/** A page's own guide (e.g. the Add listing form builds a tour for the chosen product); the header compass starts it. */
let pageGuide: (() => void) | null = null
export function usePageGuide(start: () => void) {
  const ref = useRef(start)
  ref.current = start
  useEffect(() => {
    const fn = () => ref.current()
    pageGuide = fn
    return () => { if (pageGuide === fn) pageGuide = null }
  }, [])
}

/** Header button: the guide for this page, else the Guided tours page. */
export function GuideButton({ admin }: { admin: boolean }) {
  const { user } = useAuth()
  const loc = useLocation()
  const nav = useNavigate()
  const start = useStartTour()
  const { data } = useTourState()
  if (!user || (data && !data.enabled)) return null
  const tour = tourForPath(admin, user.plan, loc.pathname)
  return (
    <button type="button" data-tour="guide" onClick={() => (pageGuide ? pageGuide() : tour ? void start(tour) : nav(admin ? '/admin/tours' : '/app/tours'))}
      className="hx-tip relative rounded-full p-2 text-muted hover:bg-paper hover:text-brand" data-tip={tour ? `Guide: ${tour.title}` : 'Guided tours'} aria-label={tour ? `Guide for this page: ${tour.title}` : 'Guided tours'}>
      <Compass className="size-5" />
    </button>
  )
}

/** Dashboard card for new agencies: ticks itself from what they have done; hidden when all done or dismissed. */
export function GettingStarted() {
  const { data } = useTourState()
  const qc = useQueryClient()
  const hide = useMutation({ mutationFn: () => api.post('/tours/checklist/dismiss'), onSuccess: () => qc.invalidateQueries({ queryKey: ['tours'] }) })
  const [open, setOpen] = useState(false) // phones: one progress row ("3 of 6 · Continue") that opens the list (27 Nov 2026)
  const list = data?.checklist
  if (!data?.enabled || !list?.length || data.checklistDismissed) return null
  const done = list.filter((i) => i.done).length
  if (done === list.length) return null
  return (
    <div data-tour="getting-started" data-open={open || undefined}><Card className="mb-6">
      <div className="flex items-center justify-between gap-3 sm:items-start">
        <div className="flex min-w-0 items-center gap-3">
          <img src="/guide/mascot.webp" alt="" aria-hidden="true" className="m4t-guide-mascot m4t-guide-inline max-sm:hidden" />
          <div className="min-w-0">
          <h2 className="font-semibold">Getting started</h2>
          <p className="text-sm text-muted">{done} of {list.length} done<span className="max-sm:hidden">. Each step ticks itself as you go.</span></p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => setOpen((o) => !o)} className="rounded-lg bg-brand-light px-3 py-1.5 text-sm font-semibold text-brand sm:hidden" data-tap aria-expanded={open} data-gs-toggle>{open ? 'Close' : 'Continue'}</button>
          <button type="button" onClick={() => hide.mutate()} className="rounded p-1 text-muted hover:bg-paper hover:text-ink" aria-label="Hide getting started"><X className="size-4" /></button>
        </div>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${(done / list.length) * 100}%` }} /></div>
      <ul className={cx('mt-3 grid gap-2 sm:grid-cols-2', !open && 'max-sm:hidden')} data-gs-list>
        {list.map((i) => (
          <li key={i.key} data-checklist={i.key} data-done={i.done || undefined}>
            <Link to={i.link} className={cx('flex items-start gap-2.5 rounded-lg border p-3 text-sm transition-colors', i.done ? 'border-line-soft bg-paper/60' : 'border-line hover:border-brand/50')}>
              {i.done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted" />}
              <span><span className={cx('font-medium', i.done && 'text-muted line-through')}>{i.label}</span><span className="block text-xs text-muted">{i.hint}</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </Card></div>
  )
}

/** Guided tours page (agents and admins; admins also get the switches and the numbers). */
export function GuidedToursPage({ admin = false }: { admin?: boolean }) {
  const { user } = useAuth()
  const { data, isLoading } = useTourState()
  const start = useStartTour()
  const qc = useQueryClient()
  const reset = useMutation({ mutationFn: () => api.post('/tours/reset'), onSuccess: () => qc.invalidateQueries({ queryKey: ['tours'] }) })
  if (!user || isLoading) return <Spinner />
  const list = toursFor(admin, user.plan)
  return (
    <>
      <PageHeader title="Guided tours" subtitle="Short walk-throughs that point at the screen. Press the compass at the top on any page for the guide to that page."
        action={<Button variant="outline" onClick={async () => { if (await confirmBox('The welcome tour starts again on your next visit to the dashboard, and the getting started list comes back.', { title: 'Show the tours again?', okLabel: 'Show again' })) reset.mutate() }}><RotateCcw className="size-4" /> Show the tours again</Button>} />
      {data && !data.enabled && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Tours are switched off by {brandName()}{admin ? ' (switch them on below)' : ''}.</p>}
      {!admin && <GettingStarted />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-tour-list>
        {list.map((t) => {
          const st = data?.progress[t.id]
          return (
            <div key={t.id} data-tour-card={t.id} className="card flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{t.title}</h3>
                {st === 'done' ? <Badge tone="green">Done</Badge> : st === 'skipped' ? <Badge tone="gray">Skipped</Badge> : t.welcome ? <Badge tone="brand">Start here</Badge> : null}
              </div>
              <p className="mt-1 flex-1 text-sm text-muted">{t.summary}</p>
              <p className="mt-2 text-xs text-muted">{t.steps.length} steps · {t.page}</p>
              <Button size="sm" className="mt-3 self-start" onClick={() => void start(t)} disabled={!!data && !data.enabled}><PlayCircle className="size-4" /> {st ? 'Play again' : 'Start'}</Button>
            </div>
          )
        })}
      </div>
      {admin && <ToursAdmin />}
    </>
  )
}

function ToursAdmin() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['admin', 'tours'], queryFn: () => api.get<TourAdmin>('/admin/tours') })
  const [s, setS] = useState<TourSettings | null>(null)
  useEffect(() => { if (data && !s) setS(data.settings) }, [data, s])
  const save = useMutation({ mutationFn: (v: TourSettings) => api.put<TourSettings>('/admin/tours', v), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['tours'] }); void qc.invalidateQueries({ queryKey: ['admin', 'tours'] }) } })
  if (!data || !s) return null
  const name = (id: string) => { const t = TOURS.find((x) => x.id === id); return t ? `${t.title}${t.audience === 'admin' ? ' (admin)' : t.welcome ? (t.minPlan ? ' (sellers)' : ' (buyers)') : ''}` : id }
  const row = (k: keyof TourSettings, label: string, hint: string) => (
    <label className="flex items-start gap-3 py-2">
      <input type="checkbox" className="mt-1 size-4 accent-brand" checked={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })} data-tour-setting={k} />
      <span><span className="text-sm font-medium">{label}</span><span className="block text-xs text-muted">{hint}</span></span>
    </label>
  )
  return (
    <div className="mt-8 grid gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="font-semibold">Settings for everyone</h2>
        <div className="mt-2 divide-y divide-line-soft">
          {row('enabled', 'Guided tours on', 'The compass button, the tours and the Guided tours page.')}
          {row('autoStart', 'Start the welcome tour on first login', 'Once per person (agency owner, each staff login, each admin), on the dashboard.')}
          {row('checklist', 'Getting started list for agencies', 'On the dashboard until every step is done or the agency hides it.')}
        </div>
        <Button className="mt-3" loading={save.isPending} onClick={() => save.mutate(s)}>Save</Button>
      </Card>
      <Card>
        <h2 className="font-semibold">Who took the tours</h2>
        <p className="text-xs text-muted">{data.agencies} active agencies · {data.checklistComplete} took the welcome tour and made a booking · {data.checklistDismissed} hid the getting started list</p>
        {data.tours.length === 0 ? <p className="mt-3 text-sm text-muted">Nobody has taken a tour yet.</p> : (
          <table className="table mt-3 w-full text-sm" data-tour-stats>
            <thead><tr><th className="text-left">Tour</th><th className="text-right">Finished</th><th className="text-right">Closed early</th></tr></thead>
            <tbody>{data.tours.map((t) => <tr key={t.tourId}><td>{name(t.tourId)}</td><td className="text-right">{t.done}</td><td className="text-right">{t.skipped}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </div>
  )
}
