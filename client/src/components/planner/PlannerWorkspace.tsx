import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown, ArrowUp, Bed, Car, Copy, ExternalLink, GripVertical, Hotel, Map as MapIcon, MessageSquarePlus, PackagePlus, Pencil, Plus, Printer, RefreshCw,
  Route as RouteIcon, Search, Send, Sparkles, Star, Trash2, TriangleAlert, Wand2, X,
} from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { AI_REQUEST_KEY } from '../AiAsk'
import { confirmBox } from '../Dialogs'
import { PhoneInput } from '../PhoneInput'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, Select, Spinner, Tabs, Textarea, cx } from '../ui'
import { PlannerMap } from './PlannerMap'
import {
  KIND_LABEL, dayColor, editDays, forgetTrip, hm, plannerApi, plannerHome, plannerPaths, rememberTrip,
  type Matches, type PlanDay, type PlannerCtx, type PlanPlace, type PlanTrip, type SearchResult,
} from './plannerApi'

type Tab = 'itinerary' | 'budget' | 'places' | 'assistant'
const SOURCE_TEXT: Record<string, string> = { google: 'Google Maps', simulated: 'Simulated places (test)', list: 'Our place list (limited)', estimate: 'Estimates' }

/**
 * The trip: day plan (drag stops, move between days, add / remove, regenerate a day), the route on a map, budget estimate, hotels and
 * activities, and the assistant (proposed changes shown as a diff before they are applied). Shared by the agent portal, the public
 * website and agency websites (ctx.channel).
 */
export function PlannerWorkspace({ ctx, tripKey }: { ctx: PlannerCtx; tripKey: string }) {
  const qc = useQueryClient()
  const nav = useNavigate()
  const qk = ['planner-trip', ctx.channel, ctx.slug ?? '', tripKey]
  const q = useQuery({ queryKey: qk, queryFn: () => plannerApi.get(ctx, tripKey), retry: false })
  const cfg = useQuery({ queryKey: ['planner-config', ctx.channel, ctx.slug ?? ''], queryFn: () => plannerApi.config(ctx), staleTime: 60_000 })
  const [tab, setTab] = useState<Tab>('itinerary')
  const [activeDay, setActiveDay] = useState<number | null>(null)
  const [showMap, setShowMap] = useState(false)
  const [placesDay, setPlacesDay] = useState(1)
  const base = plannerPaths.trip(ctx, tripKey)
  const set = (t: PlanTrip) => qc.setQueryData(qk, t)
  const run = useMutation({
    mutationFn: ({ method, path = '', body }: { method: 'put' | 'post' | 'del'; path?: string; body?: unknown }) =>
      method === 'del' ? api.del<unknown>(base) : api[method]<PlanTrip>(base + path, body),
    onSuccess: (t) => { if (t && typeof t === 'object' && 'key' in (t as PlanTrip)) set(t as PlanTrip) },
  })
  const t = q.data
  useEffect(() => { if (t && ctx.channel !== 'agent') rememberTrip(ctx, t.key, t.title) }, [t?.key, t?.title]) // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <Spinner />
  if (!t) return <ErrorNote error={q.error ?? new Error('Trip not found.')} />
  const edit = (days: PlanDay[], extra: Record<string, unknown> = {}) => run.mutate({ method: 'put', body: { days: editDays(days), ...extra } })
  const busy = run.isPending
  const c = cfg.data

  return (
    <div className="space-y-4" data-planner-trip={t.key}>
      <TripHeader t={t} ctx={ctx} busy={busy} onRename={(title) => run.mutate({ method: 'put', body: { title } })}
        onOptimize={() => run.mutate({ method: 'post', path: '/route?optimize=true' })}
        onRegenerate={async () => { if (await confirmBox('Make the whole plan again from your words? Your changes to the days will be replaced.', { okLabel: 'Make it again' })) run.mutate({ method: 'post', path: '/regenerate', body: {} }) }}
        onDuplicate={async () => { const copy = await api.post<PlanTrip>(`${base}/duplicate`); nav(`${plannerHome(ctx)}/${copy.key}`) }}
        onDelete={async () => { if (await confirmBox('Delete this trip?', { danger: true, okLabel: 'Delete' })) { await api.del(base); forgetTrip(ctx, t.key); nav(plannerHome(ctx)) } }} />
      {t.notice && <Notice tone={t.limited ? 'amber' : 'brand'}>{t.notice}</Notice>}
      {!t.notice && t.limited && <Notice tone="amber">Map search is limited right now: places come from our own list and distances are estimates.</Notice>}
      <ErrorNote error={run.error} />
      <Actions t={t} ctx={ctx} cfg={c} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="mb-3 flex items-center justify-between gap-2 lg:hidden">
            <Button size="sm" variant="outline" onClick={() => setShowMap((x) => !x)} data-planner-map-toggle><MapIcon className="size-4" /> {showMap ? 'Hide map' : 'Show map'}</Button>
            <span className="text-xs text-muted">{t.totalKm.toLocaleString()} km · {hm(t.totalDriveMin)} driving</span>
          </div>
          {showMap && <div className="mb-3 lg:hidden"><PlannerMap trip={t} activeDay={activeDay} height={300} /></div>}
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ value: 'itinerary', label: 'Itinerary' }, { value: 'budget', label: 'Budget' }, { value: 'places', label: 'Hotels & activities' }, { value: 'assistant', label: 'Assistant' }]} />
          {tab === 'itinerary' && <Itinerary t={t} ctx={ctx} busy={busy} activeDay={activeDay} setActiveDay={setActiveDay} edit={edit} cfg={c}
            onRegenerateDay={(day) => run.mutate({ method: 'post', path: '/regenerate', body: { day } })}
            onAddPlace={(day) => { setPlacesDay(day); setTab('places') }} />}
          {tab === 'budget' && <BudgetTab t={t} busy={busy} save={(body) => run.mutate({ method: 'put', body })} />}
          {tab === 'places' && <PlacesTab t={t} base={base} day={placesDay} setDay={setPlacesDay} busy={busy} edit={edit} />}
          {tab === 'assistant' && <AssistantTab t={t} base={base} onTrip={set} />}
        </div>
        <div className="hidden min-w-0 lg:block">
          <div className="sticky top-20 space-y-2">
            <PlannerMap trip={t} activeDay={activeDay} height={520} />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>{t.totalKm.toLocaleString()} km · {hm(t.totalDriveMin)} driving · map data: {SOURCE_TEXT[t.mapsSource] ?? t.mapsSource}</span>
              {activeDay && <button className="font-semibold text-brand" onClick={() => setActiveDay(null)}>Show all days</button>}
            </div>
          </div>
        </div>
      </div>
      {t.proposal && t.proposal.changes.length > 0 && <DiffDialog t={t} base={base} onTrip={set} />}
    </div>
  )
}

function TripHeader({ t, ctx, busy, onRename, onOptimize, onRegenerate, onDuplicate, onDelete }: {
  t: PlanTrip; ctx: PlannerCtx; busy: boolean; onRename: (s: string) => void; onOptimize: () => void; onRegenerate: () => void; onDuplicate: () => void; onDelete: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(t.title)
  useEffect(() => setTitle(t.title), [t.title])
  const s = t.settings
  const facts = [
    s.start ? `From ${s.start}` : null, `${t.days.length} day${t.days.length === 1 ? '' : 's'}`, `${s.adults} adult${s.adults === 1 ? '' : 's'}${s.children ? `, ${s.children} child${s.children === 1 ? '' : 'ren'}` : ''}`,
    s.startDate ? date(s.startDate) : null, s.budget ? `Budget ${money(s.budget, s.currency)}` : null,
  ].filter(Boolean)
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {editing && t.canEdit ? (
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); onRename(title); setEditing(false) }}>
            <input className="input min-w-0 flex-1 text-lg font-bold" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} autoFocus />
            <Button size="sm" type="submit">Save</Button>
          </form>
        ) : (
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-bold text-ink sm:text-2xl">
            {t.title}
            {t.canEdit && <button className="hx-tip rounded p-1 text-muted hover:text-brand" data-tip="Rename" aria-label="Rename" onClick={() => setEditing(true)}><Pencil className="size-4" /></button>}
          </h1>
        )}
        <div className="mt-1 flex flex-wrap gap-1.5">
          {facts.map((f) => <Badge key={f} tone="gray">{f}</Badge>)}
          {t.status === 'sent' && <Badge tone="green">Sent</Badge>}
          {t.channel === 'site' && ctx.channel === 'agent' && <Badge tone="brand">From your website{t.contactName ? `: ${t.contactName}` : ''}</Badge>}
          {t.createdBy && <Badge tone="gray">by {t.createdBy}</Badge>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {t.canEdit && <Button size="sm" variant="outline" onClick={onOptimize} loading={busy} data-planner-optimize><RouteIcon className="size-4" /> Optimise route</Button>}
        {t.canEdit && <Button size="sm" variant="outline" onClick={onRegenerate} disabled={busy}><RefreshCw className="size-4" /> Plan again</Button>}
        <a href={ctx.channel === 'site' ? `${ctx.siteBase ?? ''}/planner/print/${t.key}` : `/planner/print/${t.key}`} target="_blank" rel="noreferrer" className="hx-btn inline-flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:border-brand hover:text-brand" data-planner-print><Printer className="size-4" /> Print / PDF</a>
        {(t.canEdit || (ctx.channel === 'agent' && t.channel === 'site')) && <Button size="sm" variant="outline" onClick={onDuplicate}><Copy className="size-4" /> {t.channel === 'site' && ctx.channel === 'agent' ? 'Copy to my trips' : 'Duplicate'}</Button>}
        {t.canEdit && <Button size="sm" variant="ghost" onClick={onDelete} aria-label="Delete trip"><Trash2 className="size-4" /></Button>}
      </div>
    </div>
  )
}

/** Marketplace links (agents), save / send (public and agency websites). */
function Actions({ t, ctx, cfg }: { t: PlanTrip; ctx: PlannerCtx; cfg?: { productRequest: boolean; package: boolean; canSell: boolean } }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [save, setSave] = useState<null | 'save' | 'send'>(null)
  const base = plannerPaths.trip(ctx, t.key)
  const pkg = useMutation({ mutationFn: () => api.post<{ inventoryId: number; trip: PlanTrip }>(`${base}/package`), onSuccess: (r) => qc.setQueryData(['planner-trip', ctx.channel, ctx.slug ?? '', t.key], r.trip) })
  const preq = useMutation({
    mutationFn: () => api.get<unknown>(`${base}/product-request`),
    onSuccess: (p) => { try { sessionStorage.setItem(AI_REQUEST_KEY, JSON.stringify(p)) } catch { /* private window */ } nav('/app/product-requests?ai=1') },
  })
  if (ctx.channel === 'agent') {
    if (!t.canEdit && t.channel !== 'agent') return null
    if (!cfg?.productRequest && !cfg?.package) return null
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line-soft bg-white p-3 text-sm">
        <span className="mr-auto text-muted">Turn the plan into business:</span>
        {cfg?.productRequest && <Button size="sm" variant="outline" onClick={() => preq.mutate()} loading={preq.isPending} data-planner-preq><MessageSquarePlus className="size-4" /> Send as a product request</Button>}
        {cfg?.package && cfg.canSell && (t.inventoryId
          ? <Link to={`/app/inventory/${t.inventoryId}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand"><PackagePlus className="size-4" /> Open the draft package</Link>
          : <Button size="sm" variant="outline" onClick={() => pkg.mutate()} loading={pkg.isPending} disabled={!t.canEdit} data-planner-package><PackagePlus className="size-4" /> Save as a holiday package (draft)</Button>)}
        <ErrorNote error={pkg.error ?? preq.error} />
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line-soft bg-white p-3 text-sm">
      <span className="mr-auto text-muted">
        {t.status === 'sent' ? (ctx.channel === 'site' ? 'Sent to the agency. They will contact you.' : 'Sent. Our team will contact you.')
          : t.status === 'saved' ? 'Saved. Keep this page\'s link to open it again.' : 'Plan freely. To keep this trip or get help booking it, leave your name and mobile.'}
      </span>
      {ctx.channel === 'public' && t.status === 'draft' && <Button size="sm" variant="outline" onClick={() => setSave('save')} data-planner-save>Save my trip</Button>}
      {t.status !== 'sent' && <Button size="sm" onClick={() => setSave('send')} data-planner-send><Send className="size-4" /> {ctx.channel === 'site' ? 'Save & send to the agency' : 'Send as an enquiry'}</Button>}
      {save && <SaveDialog t={t} ctx={ctx} send={save === 'send'} onClose={() => setSave(null)} />}
    </div>
  )
}

function SaveDialog({ t, ctx, send, onClose }: { t: PlanTrip; ctx: PlannerCtx; send: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ name: '', phone: '', email: '', message: '' })
  const path = ctx.channel === 'site' ? '/save' : send ? '/enquiry' : '/save'
  const m = useMutation({
    mutationFn: () => api.post<PlanTrip>(plannerPaths.trip(ctx, t.key) + path, f),
    onSuccess: (r) => { qc.setQueryData(['planner-trip', ctx.channel, ctx.slug ?? '', t.key], r); onClose() },
  })
  return (
    <Modal open onClose={onClose} title={send ? (ctx.channel === 'site' ? 'Send your trip to the agency' : 'Send your trip as an enquiry') : 'Save your trip'} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={() => m.mutate()} loading={m.isPending} data-planner-save-submit>{send ? 'Send' : 'Save'}</Button></>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate() }}>
        <Input label="Your name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <PhoneInput label="Mobile" value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
        <Input label="Email (optional)" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        {send && <Textarea label="Anything else? (optional)" rows={2} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />}
        <p className="text-xs text-muted">{send ? 'The plan is a suggestion: prices and availability are confirmed only when you book.' : 'We keep your trip so you can open it again from this link.'}</p>
        <ErrorNote error={m.error} />
      </form>
    </Modal>
  )
}

// ---------------- Itinerary ----------------
function Itinerary({ t, ctx, busy, activeDay, setActiveDay, edit, onRegenerateDay, onAddPlace, cfg }: {
  t: PlanTrip; ctx: PlannerCtx; busy: boolean; activeDay: number | null; setActiveDay: (n: number | null) => void; edit: (days: PlanDay[]) => void
  onRegenerateDay: (day: number) => void; onAddPlace: (day: number) => void; cfg?: { matchListings: boolean; maxDays: number }
}) {
  const [drag, setDragState] = useState<{ day: number; idx: number } | null>(null)
  // The dragged stop also in a ref: drop can arrive before React re-renders with the new state.
  const dragRef = useRef<{ day: number; idx: number } | null>(null)
  const setDrag = (x: { day: number; idx: number } | null) => { dragRef.current = x; setDragState(x) }
  const clone = () => t.days.map((d) => ({ ...d, stops: [...d.stops] }))
  const move = (from: { day: number; idx: number }, toDay: number, toIdx: number) => {
    const days = clone()
    const [s] = days[from.day - 1].stops.splice(from.idx, 1)
    const target = days[toDay - 1].stops
    target.splice(Math.min(from.day === toDay && toIdx > from.idx ? toIdx - 1 : toIdx, target.length), 0, s)
    edit(days)
  }
  const onDrop = (e: DragEvent, day: number, idx: number) => { e.preventDefault(); const from = dragRef.current; if (from) move(from, day, idx); setDrag(null) }
  return (
    <div className="space-y-3">
      {t.days.map((d) => (
        <section key={d.day} className={cx('card overflow-hidden', activeDay === d.day && 'ring-2 ring-brand/40')} data-planner-day={d.day}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-4 py-3" style={{ borderLeft: `4px solid ${dayColor(d.day)}` }}>
            <button className="min-w-0 flex-1 text-left" onClick={() => setActiveDay(activeDay === d.day ? null : d.day)} title="Show this day on the map">
              <p className="text-xs font-bold tracking-wide uppercase" style={{ color: dayColor(d.day) }}>Day {d.day}{d.date ? ` · ${date(d.date)}` : ''}{d.base ? ` · ${d.base}` : ''}</p>
              <p className="truncate font-semibold text-ink">{d.title ?? `Day ${d.day}`}</p>
            </button>
            <span className={cx('flex items-center gap-1 text-xs', d.overLimit ? 'font-semibold text-amber-700' : 'text-muted')} data-planner-drive={d.driveMin}>
              {d.overLimit && <TriangleAlert className="size-3.5" />}<Car className="size-3.5" /> {Math.round(d.km).toLocaleString()} km · {hm(d.driveMin)}
            </span>
            {t.canEdit && <Button size="sm" variant="ghost" onClick={() => onRegenerateDay(d.day)} disabled={busy} data-planner-regen-day={d.day}><Wand2 className="size-4" /> New ideas</Button>}
          </div>
          <div className="space-y-1 p-3" onDragOver={(e) => { if (t.canEdit && dragRef.current) e.preventDefault() }} onDrop={(e) => onDrop(e, d.day, d.stops.length)}>
            {d.notes && <p className="mb-2 rounded-lg bg-mist px-3 py-2 text-xs text-ink/80">{d.notes}</p>}
            {d.overLimit && <p className="mb-2 text-xs text-amber-700">More than {t.settings.maxDriveHours} h of driving: ask the assistant to reduce it, or move a stop to another day.</p>}
            {d.from && <Point label={d.day === 1 ? 'Start' : 'Leave'} place={d.from} />}
            {d.stops.length === 0 && <p className="px-2 py-3 text-sm text-muted">No stops yet.{t.canEdit ? ' Add places from Hotels & activities, or drag one here.' : ''}</p>}
            {d.stops.map((s, i) => (
              <div key={s.id}>
                {s.legKm != null && <Leg km={s.legKm} min={s.legMin} />}
                <div draggable={t.canEdit} onDragStart={() => setDrag({ day: d.day, idx: i })} onDragEnd={() => setDrag(null)}
                  onDragOver={(e) => { if (t.canEdit && dragRef.current) e.preventDefault() }} onDrop={(e) => { e.stopPropagation(); onDrop(e, d.day, i) }}
                  className={cx('group flex items-start gap-2 rounded-lg border border-line-soft bg-white p-2.5 transition-colors', t.canEdit && 'cursor-grab hover:border-brand/40', drag?.day === d.day && drag.idx === i && 'opacity-50')}
                  data-planner-stop={s.id} data-planner-stop-name={s.place.name}>
                  {t.canEdit && <GripVertical className="mt-1 hidden size-4 shrink-0 text-muted sm:block" />}
                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ background: dayColor(d.day) }}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{s.place.name}</p>
                    <p className="flex flex-wrap gap-x-2 text-xs text-muted">
                      <span>{KIND_LABEL[s.kind] ?? s.kind}</span><span>about {hm(s.minutes)}</span>
                      {s.place.rating != null && <span className="inline-flex items-center gap-0.5"><Star className="size-3 fill-amber-400 text-amber-400" /> {s.place.rating}{s.place.ratings ? ` (${s.place.ratings.toLocaleString()})` : ''}</span>}
                      {s.place.address && <span className="truncate">{s.place.address}</span>}
                    </p>
                    {s.note && <p className="mt-0.5 text-xs text-ink/70">{s.note}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {s.place.mapsUrl && <a href={s.place.mapsUrl} target="_blank" rel="noreferrer" className="text-muted hover:text-brand" aria-label="Open in Google Maps"><ExternalLink className="size-3.5" /></a>}
                    {t.canEdit && (
                      <div className="flex items-center gap-0.5">
                        <IconBtn label="Up" disabled={i === 0 || busy} onClick={() => move({ day: d.day, idx: i }, d.day, i - 1)}><ArrowUp className="size-3.5" /></IconBtn>
                        <IconBtn label="Down" disabled={i === d.stops.length - 1 || busy} onClick={() => move({ day: d.day, idx: i }, d.day, i + 2)}><ArrowDown className="size-3.5" /></IconBtn>
                        <IconBtn label="Remove" disabled={busy} onClick={() => { const days = clone(); days[d.day - 1].stops.splice(i, 1); edit(days) }} data={`remove-${s.id}`}><X className="size-3.5" /></IconBtn>
                      </div>
                    )}
                    {t.canEdit && t.days.length > 1 && (
                      <select className="rounded border border-line bg-white px-1 py-0.5 text-[11px] text-muted" value={d.day} aria-label="Move to day" data-planner-move={s.id}
                        onChange={(e) => move({ day: d.day, idx: i }, Number(e.target.value), Number.MAX_SAFE_INTEGER)}>
                        {t.days.map((x) => <option key={x.day} value={x.day}>{x.day === d.day ? `Day ${x.day}` : `→ Day ${x.day}`}</option>)}
                      </select>
                    )}
                  </div>
                </div>
              </div>
            ))}
            {d.to && <><Leg km={d.endKm ?? 0} min={d.endMin} /><Point label={d.hotel && d.to.id === d.hotel.id ? 'Stay' : 'End'} place={d.to} icon={d.hotel && d.to.id === d.hotel.id ? <Bed className="size-3.5" /> : undefined} /></>}
            <div className="flex flex-wrap gap-2 pt-2">
              {t.canEdit && <Button size="sm" variant="outline" onClick={() => onAddPlace(d.day)}><Plus className="size-4" /> Add place or stay</Button>}
              {cfg?.matchListings && <MatchesPanel t={t} ctx={ctx} day={d.day} />}
            </div>
          </div>
        </section>
      ))}
      {t.canEdit && (
        <div className="flex flex-wrap gap-2">
          {t.days.length < (cfg?.maxDays ?? 21) && <Button size="sm" variant="outline" onClick={() => edit([...clone(), { ...t.days[t.days.length - 1], day: t.days.length + 1, title: `Day ${t.days.length + 1}`, notes: null, stops: [], hotel: null }])} data-planner-add-day><Plus className="size-4" /> Add a day</Button>}
          {t.days.length > 1 && <Button size="sm" variant="ghost" onClick={async () => { if (await confirmBox(`Remove day ${t.days.length} and its stops?`, { danger: true, okLabel: 'Remove day' })) edit(clone().slice(0, -1)) }}><Trash2 className="size-4" /> Remove last day</Button>}
        </div>
      )}
      <p className="text-xs text-muted">Drive times and distances are estimates. Places come from {SOURCE_TEXT[t.mapsSource] ?? 'the map'}; opening hours, prices and availability are not checked.</p>
    </div>
  )
}

const IconBtn = ({ label, onClick, disabled, children, data }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode; data?: string }) => (
  <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} data-planner-btn={data}
    className="rounded p-1 text-muted hover:bg-paper hover:text-ink disabled:opacity-30">{children}</button>
)
const Leg = ({ km, min }: { km: number; min?: number | null }) => (
  <div className="flex items-center gap-2 py-0.5 pl-4 text-[11px] text-muted"><span className="h-4 border-l-2 border-dotted border-line" /> <Car className="size-3" /> {Math.round(km)} km · {hm(min)}</div>
)
const Point = ({ label, place, icon }: { label: string; place: PlanPlace; icon?: ReactNode }) => (
  <div className="flex items-center gap-2 px-2 py-1 text-sm"><span className="flex items-center gap-1 rounded bg-paper px-1.5 py-0.5 text-[11px] font-bold text-muted uppercase">{icon}{label}</span><span className="truncate text-ink">{place.name}</span></div>
)

function MatchesPanel({ t, ctx, day }: { t: PlanTrip; ctx: PlannerCtx; day: number }) {
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['planner-matches', t.key, day, t.updatedAt], queryFn: () => api.get<Matches>(`${plannerPaths.trip(ctx, t.key)}/matches?day=${day}`), enabled: open })
  const link = (l?: string | null) => (l && ctx.channel === 'site' && !l.startsWith('/') ? `${ctx.siteBase ?? ''}/${l}` : l ?? '#')
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen((x) => !x)} data-planner-matches={day}><Hotel className="size-4" /> {open ? 'Hide listings' : ctx.channel === 'site' ? 'Our packages & stays' : 'Matching listings'}</Button>
      {open && (
        <div className="w-full rounded-lg border border-line-soft bg-paper p-3" data-planner-matches-panel={day}>
          {q.isLoading ? <Spinner /> : q.data?.groups.length ? (
            <div className="space-y-3">
              {q.data.groups.map((g) => (
                <div key={g.category}>
                  <p className="mb-1 text-xs font-bold text-muted uppercase">{g.label}{g.more > 0 ? ` · ${g.more} more` : ''}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {g.items.map((x) => (
                      <Link key={x.inventoryId} to={link(x.link)} className="card hx-lift block p-2.5 text-sm" data-planner-match={x.inventoryId}>
                        <p className="line-clamp-2 font-semibold text-ink">{x.title}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          {x.price != null ? <b className="text-ink">{money(x.price, x.currency)}</b> : <span>Log in to see the price</span>}
                          {x.priceNote && <span>{x.priceNote}</span>}{x.label && <Badge tone="gray">{x.label}</Badge>}
                        </p>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-[11px] text-muted">Listed on Marketplace4Travel for {q.data.place} around {date(q.data.date)}: prices and availability are confirmed in the normal booking.</p>
            </div>
          ) : <p className="text-sm text-muted">{q.data?.note ?? 'No matching listings.'}</p>}
        </div>
      )}
    </>
  )
}

// ---------------- Budget ----------------
function BudgetTab({ t, busy, save }: { t: PlanTrip; busy: boolean; save: (body: unknown) => void }) {
  const b = t.budget; const s = t.settings
  const [f, setF] = useState({ adults: s.adults, children: s.children, startDate: s.startDate?.slice(0, 10) ?? '', budget: s.budget ? String(s.budget) : '', currency: s.currency, hotelLevel: s.hotelLevel, maxDriveHours: s.maxDriveHours })
  const [ov, setOv] = useState<Record<string, string>>(() => Object.fromEntries(b.lines.filter((l) => l.overridden).map((l) => [l.key, String(l.amount)])))
  useEffect(() => setOv(Object.fromEntries(b.lines.filter((l) => l.overridden).map((l) => [l.key, String(l.amount)]))), [t.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  const pct = b.budget ? Math.min(100, Math.round((b.total / b.budget) * 100)) : null
  const num = (k: string) => (ov[k]?.trim() ? Number(ov[k]) : null)
  return (
    <div className="space-y-4">
      <Card title="Budget estimate">
        <div className="space-y-2" data-planner-budget={b.total}>
          {b.lines.map((l) => (
            <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-2 border-b border-line-soft pb-2 text-sm last:border-0">
              <div className="min-w-0"><p className="font-medium text-ink">{l.label}{l.overridden && <Badge tone="brand" className="ml-1.5">yours</Badge>}</p><p className="truncate text-xs text-muted" title={l.basis}>{l.basis}</p></div>
              {t.canEdit
                ? <input className="input text-right" inputMode="decimal" aria-label={`${l.label} amount`} placeholder={String(Math.round(l.amount))} value={ov[l.key] ?? ''} onChange={(e) => setOv({ ...ov, [l.key]: e.target.value })} />
                : <span className="text-right font-semibold">{money(l.amount, b.currency)}</span>}
            </div>
          ))}
          <div className="flex items-center justify-between pt-1 text-base font-bold"><span>Estimated total</span><span>{money(b.total, b.currency)}</span></div>
          {pct != null && (
            <div>
              <div className="h-2 overflow-hidden rounded-full bg-paper"><div className={cx('h-full rounded-full', b.over ? 'bg-red-500' : 'bg-emerald-500')} style={{ width: `${pct}%` }} /></div>
              <p className={cx('mt-1 text-sm', b.over ? 'font-semibold text-red-700' : 'text-emerald-700')}>
                {b.over ? `${money(-(b.difference ?? 0), b.currency)} over your budget of ${money(b.budget, b.currency)}` : `${money(b.difference ?? 0, b.currency)} left of ${money(b.budget, b.currency)}`}
              </p>
            </div>
          )}
          <p className="text-xs text-muted">{b.note}</p>
          {t.canEdit && <div className="flex gap-2"><Button size="sm" onClick={() => save({ budgetOverrides: { fuel: num('fuel'), hotel: num('hotel'), food: num('food'), activities: num('activities'), other: num('other') } })} loading={busy}>Save amounts</Button>
            <Button size="sm" variant="ghost" onClick={() => save({ budgetOverrides: {} })}>Use estimates</Button></div>}
        </div>
      </Card>
      {t.canEdit && (
        <Card title="Trip details">
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
            e.preventDefault()
            save({ settings: { adults: f.adults, children: f.children, startDate: f.startDate || null, clearStartDate: !f.startDate, budget: f.budget ? Number(f.budget) : null, clearBudget: !f.budget, currency: f.currency, hotelLevel: f.hotelLevel, maxDriveHours: Number(f.maxDriveHours) } })
          }}>
            <Input label="Adults" type="number" min={1} max={50} value={f.adults} onChange={(e) => setF({ ...f, adults: Number(e.target.value) })} />
            <Input label="Children" type="number" min={0} max={50} value={f.children} onChange={(e) => setF({ ...f, children: Number(e.target.value) })} />
            <Input label="Start date" type="date" value={f.startDate} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <Input label="Budget" inputMode="decimal" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} />
              <Select label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}><option>INR</option><option>AED</option><option>USD</option></Select>
            </div>
            <Select label="Hotels" value={f.hotelLevel} onChange={(e) => setF({ ...f, hotelLevel: e.target.value })}><option value="budget">Budget / affordable</option><option value="mid">Standard</option><option value="premium">Premium</option></Select>
            <Input label="Most driving a day (hours)" type="number" min={1} max={16} step={0.5} value={f.maxDriveHours} onChange={(e) => setF({ ...f, maxDriveHours: Number(e.target.value) })} />
            <div className="sm:col-span-2"><Button type="submit" size="sm" loading={busy}>Save details</Button></div>
          </form>
        </Card>
      )}
    </div>
  )
}

// ---------------- Hotels & activities ----------------
const SEARCH_KINDS = [['hotel', 'Hotels'], ['attraction', 'Sightseeing'], ['restaurant', 'Restaurants'], ['family', 'Family'], ['waterfall', 'Waterfalls'], ['viewpoint', 'Viewpoints'], ['park', 'Parks'], ['museum', 'Museums'], ['break', 'Breaks'], ['fuel', 'Fuel']] as const

function PlacesTab({ t, base, day, setDay, busy, edit }: { t: PlanTrip; base: string; day: number; setDay: (n: number) => void; busy: boolean; edit: (days: PlanDay[]) => void }) {
  const [kind, setKind] = useState<string>('hotel')
  const [text, setText] = useState('')
  const search = useMutation({ mutationFn: (body: { query?: string; kind: string; day: number }) => api.post<SearchResult>(`${base}/places/search`, body) })
  useEffect(() => { search.mutate({ kind, day }) }, [kind, day]) // eslint-disable-line react-hooks/exhaustive-deps
  const d = t.days[Math.min(day, t.days.length) - 1]
  const inTrip = useMemo(() => new Set(t.days.flatMap((x) => [...x.stops.map((s) => s.place.id), x.hotel?.id])), [t])
  const add = (p: PlanPlace) => {
    const days = t.days.map((x) => ({ ...x, stops: [...x.stops] }))
    days[d.day - 1].stops.push({ id: '', kind: kind === 'hotel' ? 'attraction' : kind === 'fuel' ? 'break' : kind, place: p, minutes: kind === 'restaurant' ? 60 : kind === 'break' || kind === 'fuel' ? 30 : 90 })
    edit(days)
  }
  const stay = (p: PlanPlace) => { const days = t.days.map((x) => ({ ...x })); days[d.day - 1].hotel = p; edit(days) }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <Select label="For day" value={day} onChange={(e) => setDay(Number(e.target.value))} className="w-36">{t.days.map((x) => <option key={x.day} value={x.day}>Day {x.day}{x.base ? ` · ${x.base}` : ''}</option>)}</Select>
        <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); search.mutate({ query: text, kind, day }) }}>
          <input className="input min-w-0 flex-1" placeholder={`Search near ${d?.base ?? 'this day'}, e.g. "lake view resort"`} value={text} onChange={(e) => setText(e.target.value)} data-planner-search-input />
          <Button type="submit" variant="outline" aria-label="Search"><Search className="size-4" /></Button>
        </form>
      </div>
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
        {SEARCH_KINDS.map(([k, label]) => (
          <button key={k} onClick={() => { setKind(k); setText('') }} className={cx('rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap', kind === k ? 'border-transparent bg-brand text-on-brand' : 'border-line bg-white text-ink')}>{label}</button>
        ))}
      </div>
      {d?.hotel && <p className="text-sm text-muted">Day {d.day} stay: <b className="text-ink">{d.hotel.name}</b> <span className="text-xs">(a suggestion: availability and price are not checked)</span></p>}
      {search.isPending ? <Spinner /> : search.data?.places.length ? (
        <div className="space-y-2" data-planner-results>
          {search.data.places.map((p) => (
            <div key={p.id} className="flex items-start gap-3 rounded-lg border border-line-soft bg-white p-3" data-planner-result={p.id}>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{p.name}</p>
                <p className="flex flex-wrap gap-x-2 text-xs text-muted">
                  {p.rating != null && <span className="inline-flex items-center gap-0.5"><Star className="size-3 fill-amber-400 text-amber-400" /> {p.rating}{p.ratings ? ` (${p.ratings.toLocaleString()})` : ''}</span>}
                  {p.priceLevel && <span>{p.priceLevel.replace('PRICE_LEVEL_', '').replace('_', ' ').toLowerCase()}</span>}
                  {p.address && <span>{p.address}</span>}
                </p>
                {p.mapsUrl && <a href={p.mapsUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brand">Open in Google Maps</a>}
              </div>
              {t.canEdit && (
                <div className="flex shrink-0 flex-col gap-1">
                  {kind === 'hotel' && d && d.day < t.days.length + (t.settings.returnToStart ? 0 : 1)
                    ? <Button size="sm" variant="outline" disabled={busy || d.hotel?.id === p.id} onClick={() => stay(p)} data-planner-stay={p.id}><Bed className="size-4" /> {d.hotel?.id === p.id ? 'Your stay' : 'Stay here'}</Button>
                    : <Button size="sm" variant="outline" disabled={busy || inTrip.has(p.id)} onClick={() => add(p)} data-planner-add={p.id}><Plus className="size-4" /> {inTrip.has(p.id) ? 'In the trip' : `Add to day ${d?.day}`}</Button>}
                </div>
              )}
            </div>
          ))}
          <p className="text-[11px] text-muted">From {SOURCE_TEXT[search.data.source] ?? search.data.source}. Hotels here are places on the map, not bookings: prices and rooms come only from listings.</p>
        </div>
      ) : <Empty title="No places found">{search.data?.limited ? 'Map search is limited right now (our own place list): try a town name.' : 'Try another word or kind.'}</Empty>}
    </div>
  )
}

// ---------------- Assistant ----------------
const EXAMPLES = ['Add a waterfall near the current route', 'Reduce driving time on Day 2', 'Find affordable accommodation', 'Replace one destination', 'Reduce the overall budget']

function AssistantTab({ t, base, onTrip }: { t: PlanTrip; base: string; onTrip: (t: PlanTrip) => void }) {
  const [text, setText] = useState('')
  const [log, setLog] = useState<{ q: string; a: string }[]>([])
  const ask = useMutation({
    mutationFn: (q: string) => api.post<PlanTrip>(`${base}/assistant`, { text: q }),
    onSuccess: (r, q) => { onTrip(r); setLog((l) => [...l, { q, a: r.proposal?.reply ?? r.notice ?? 'Done.' }]); setText('') },
  })
  if (!t.canEdit) return <Notice>Only the trip's owner can use the assistant on it. Copy the trip to change it.</Notice>
  return (
    <div className="space-y-3">
      <Notice><Sparkles className="mr-1 inline size-4" /> Ask for a change in plain words. You'll see the changes first; nothing is applied until you press Apply.</Notice>
      <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((x) => <button key={x} onClick={() => ask.mutate(x)} disabled={ask.isPending} className="rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-ink hover:border-brand hover:text-brand" data-planner-example>{x}</button>)}</div>
      <div className="space-y-2">{log.map((m, i) => (
        <div key={i} className="space-y-1 text-sm"><p className="ml-auto w-fit max-w-[85%] rounded-xl bg-brand px-3 py-2 text-on-brand">{m.q}</p><p className="w-fit max-w-[85%] rounded-xl bg-white px-3 py-2 ring-1 ring-line-soft">{m.a}</p></div>
      ))}</div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) ask.mutate(text.trim()) }}>
        <input className="input min-w-0 flex-1" placeholder='e.g. "Add a waterfall on day 2"' value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} data-planner-assistant-input />
        <Button type="submit" loading={ask.isPending} data-planner-assistant-send><Send className="size-4" /> Ask</Button>
      </form>
      <ErrorNote error={ask.error} />
    </div>
  )
}

const CHANGE_TONE: Record<string, string> = { added: 'border-emerald-300 bg-emerald-50 text-emerald-800', removed: 'border-red-300 bg-red-50 text-red-800', moved: 'border-sky-300 bg-sky-50 text-sky-800', changed: 'border-amber-300 bg-amber-50 text-amber-900', info: 'border-line bg-paper text-ink' }
const CHANGE_WORD: Record<string, string> = { added: 'Added', removed: 'Removed', moved: 'Moved', changed: 'Changed', info: 'Result' }

function DiffDialog({ t, base, onTrip }: { t: PlanTrip; base: string; onTrip: (t: PlanTrip) => void }) {
  const p = t.proposal!
  const act = useMutation({ mutationFn: (apply: boolean) => api.post<PlanTrip>(`${base}/assistant/${p.id}/${apply ? 'apply' : 'discard'}`), onSuccess: onTrip })
  return (
    <Modal open onClose={() => act.mutate(false)} title="Proposed changes" size="md"
      footer={<><Button variant="ghost" onClick={() => act.mutate(false)} disabled={act.isPending} data-planner-discard>Discard</Button><Button onClick={() => act.mutate(true)} loading={act.isPending} data-planner-apply>Apply changes</Button></>}>
      <div className="space-y-3" data-planner-diff>
        <p className="text-sm text-muted">"{p.instruction}"</p>
        {p.reply && <p className="text-sm text-ink">{p.reply}</p>}
        <ul className="space-y-1.5">
          {p.changes.map((c, i) => (
            <li key={i} className={cx('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', CHANGE_TONE[c.type] ?? CHANGE_TONE.info)} data-planner-change={c.type}>
              <span className="shrink-0 text-[11px] font-bold uppercase">{CHANGE_WORD[c.type] ?? c.type}</span><span>{c.label}</span>
            </li>
          ))}
        </ul>
        <ErrorNote error={act.error} />
      </div>
    </Modal>
  )
}

