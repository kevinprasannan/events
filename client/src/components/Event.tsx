import { Suspense, lazy, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import QRCode from 'qrcode'
import {
  Accessibility, Box as BoxIcon, CalendarDays, Check, ChevronDown, Clock, Copy, Globe, Languages, Map as MapIcon, Maximize2, Mic2, MapPin, Minimize2, Minus, Plus, Sparkles, Tag, Ticket, Timer, Trash2, Upload, Users, X,
} from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { Badge, Input, Modal, Select, Textarea, cx } from './ui'
import { PlaceInput } from './PlaceInput'
import { confirmBox } from './Dialogs'

// ---------------- Types (match Infrastructure/Events.cs) ----------------
export type SectionKind = 'Seated' | 'Tables' | 'Standing'
export interface EventSection {
  id: string; name: string; kind: SectionKind; color?: string | null; x: number; y: number; w: number; h: number; price: number
  rows: number; seatsPerRow: number; curved: boolean; firstRow?: string | null; aisleAfter: number[]; blocked: string[]; wheelchair: string[]
  capacity: number; tables: number; seatsPerTable: number; note?: string | null
  /** Turned by degrees; seated rows on arcs spanning `arc` degrees; `taper` seats added per row back; standing zone shape. */
  rotate?: number; arc?: number; taper?: number; shape?: string | null
  /** Child ticket price (13 Dec 2026); empty = children pay the full price. */
  childPrice?: number | null
  /** Seated rows with their own price (18 Dec 2026): row label → price; rows not listed cost the section price. */
  rowPrices?: Record<string, number> | null
}
export interface EventShow { id: string; start: string; gatesOpen?: string | null; ends?: string | null; closed?: boolean; prices?: Record<string, number> | null }
export interface EventArtist { name: string; role?: string | null; photo?: string | null }
export interface EventChannels { portalB2C: boolean; portalB2B: boolean; api: boolean }
interface EventBase {
  eventType?: string | null; organiser?: string | null; venueName: string; venueAddress?: string | null; city?: string | null; venueKind: string
  stage?: string | null; latitude?: number | null; longitude?: number | null; language?: string | null; ageLimit?: string | null; duration?: string | null
  lineUp?: EventArtist[] | null; schedule?: { time: string; title: string }[] | null; highlights?: string[] | null; goodToKnow?: string[] | null
  faqs?: { question: string; answer: string }[] | null; banner?: string | null; groupMin?: number | null; groupPercent?: number | null; maxPerOrder: number; holdMinutes: number
  stageX?: number | null; stageY?: number | null; stageW?: number | null; stageRound?: boolean; layout?: string | null
  /** Child tickets are for children under this age; entry at the gate: a QR per person, one per booking, or both. */
  childAge?: number | null; entry?: EntryMode | null
}
export type EntryMode = 'Each' | 'Group' | 'Both'
export interface EventInfo extends EventBase { sections: EventSection[]; shows: EventShow[]; earlyBirdUntil?: string | null; earlyBirdPercent?: number | null; channels?: EventChannels | null }
export interface EventSectionView extends Omit<EventSection, 'price' | 'childPrice' | 'rowPrices'> { price: number | null; fullPrice?: number | null; childPrice?: number | null; rowPrices?: Record<string, number | null> | null }
export interface EventShowView {
  id: string; start: string; gatesOpen?: string | null; ends?: string | null; prices: Record<string, number | null>; childPrices?: Record<string, number | null>
  /** Section → row → price on this show, for rows with their own price; and the cheapest ticket of the show. */
  rowPrices?: Record<string, Record<string, number | null>>; from?: number | null
}
type RowPrices = Record<string, Record<string, number | null>>
/** The row of a seat id ("S1-AB12" → "AB"); null for tables and standing. */
export function rowOf(id: string): string | null {
  const r = id.slice(id.indexOf('-') + 1)
  return /^T\d+-/.test(r) ? null : /^[A-Z]+/.exec(r)?.[0] ?? null
}
/** A seat's price: its row's own price when it has one, else the section's (on the show when given). */
export function seatPrice(sec: { id: string; price?: number | null; rowPrices?: Record<string, number | null> | null }, id: string, prices?: Record<string, number | null>, rowPrices?: RowPrices): number | null {
  const row = rowOf(id)
  const rp = row == null ? null : rowPrices ? rowPrices[sec.id]?.[row] : sec.rowPrices?.[row]
  return rp ?? prices?.[sec.id] ?? sec.price ?? null
}
/** Lowest and highest price in a section (they differ when some rows have their own price). */
export function priceRange(sec: { id: string; price?: number | null; rowPrices?: Record<string, number | null> | null }, prices?: Record<string, number | null>, rowPrices?: RowPrices): [number, number] | null {
  const base = prices?.[sec.id] ?? sec.price ?? null
  const rows = Object.values((rowPrices ? rowPrices[sec.id] : sec.rowPrices) ?? {}).filter((v): v is number => v != null)
  const all = [...(base != null ? [base] : []), ...rows]
  return all.length ? [Math.min(...all), Math.max(...all)] : null
}
const rangeText = (r: [number, number] | null, currency: string) => r == null ? null : r[0] === r[1] ? money(r[0], currency) : `${money(r[0], currency)}–${money(r[1], currency)}`
export interface EventView extends EventBase {
  sections: EventSectionView[]; shows: EventShowView[]; earlyBird: boolean; earlyBirdUntil?: string | null; earlyBirdPercent?: number | null; from: number | null
}
export interface EventPick { showId: string | null; seats: string[]; standing: Record<string, number>; childSeats?: string[]; childStanding?: Record<string, number> }
/** What the buyer picked on a booking: the option ("event", a manual booking's "issued", an agreed request "preq:…") and, for events, the show and tickets. */
export interface RateSelection { optionId: string; guided: boolean; extras: string[]; event?: EventPick | null }
export interface EventTaken { showId: string; taken: string[]; standingLeft: Record<string, number>; left: number }
export interface EventTicket {
  code: string; number: number; seat: string; seatLabel: string; section: string; event: string; show: string; gatesOpen?: string | null
  venue: string; address?: string | null; city?: string | null; reference: string; holder?: string | null; status: 'Valid' | 'Used' | 'Cancelled'; checkedInAt?: string | null; banner?: string | null
  child?: boolean; childAge?: number | null; groupCode?: string | null; entry?: EntryMode
}
/** A whole booking at the gate / on the group ticket page (13 Dec 2026). */
export interface EventGroup {
  code: string; reference: string; event: string; show: string; gatesOpen?: string | null; venue: string; city?: string | null; holder?: string | null
  total: number; used: number; children: number; status: 'Valid' | 'Used' | 'Cancelled'; childAge?: number | null; tickets: EventTicket[]
}
export const childLabel = (age?: number | null) => `Child${age ? ` (under ${age})` : ''}`

export const EVENT_TYPES = ['Concert', 'Comedy', 'Theatre', 'Conference', 'Sports', 'Festival', 'Workshop', 'Exhibition', 'Party', 'Other']
export const VENUE_KINDS = ['Auditorium', 'Hall', 'Open ground', 'Stadium', 'Theatre', 'Club', 'Other']
const PALETTE = ['#f29f05', '#124e78', '#0e7490', '#c9a227', '#15803d', '#be185d', '#475569']

export function rowLabel(first: string | null | undefined, k: number) {
  const start = first && /[a-z]/i.test(first[0]) ? first.toUpperCase().charCodeAt(0) - 65 : 0
  const n = start + k
  return n < 26 ? String.fromCharCode(65 + n) : String.fromCharCode(65 + Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26))
}
export function seatIds(s: Pick<EventSection, 'id' | 'kind' | 'rows' | 'seatsPerRow' | 'firstRow' | 'tables' | 'seatsPerTable' | 'taper'>): string[] {
  if (s.kind === 'Seated') return Array.from({ length: s.rows }, (_, r) => Array.from({ length: Math.max(1, s.seatsPerRow + r * (s.taper ?? 0)) }, (_, n) => `${s.id}-${rowLabel(s.firstRow, r)}${n + 1}`)).flat()
  if (s.kind === 'Tables') return Array.from({ length: s.tables }, (_, t) => Array.from({ length: s.seatsPerTable }, (_, n) => `${s.id}-T${t + 1}-${n + 1}`)).flat()
  return []
}
export const sellable = (s: Pick<EventSection, 'id' | 'kind' | 'rows' | 'seatsPerRow' | 'firstRow' | 'tables' | 'seatsPerTable' | 'capacity' | 'blocked' | 'taper'>) =>
  s.kind === 'Standing' ? s.capacity : seatIds(s).length - (s.blocked?.length ?? 0)
export const pickCount = (p: EventPick) => p.seats.length + Object.values(p.standing).reduce((a, b) => a + (b || 0), 0)
const seatShort = (id: string) => id.slice(id.indexOf('-') + 1)
const showLabel = (iso: string) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

// ---------------- Venue map ----------------
type MapSection = EventSection | EventSectionView
interface MapProps {
  sections: MapSection[]; stage?: string | null; taken?: string[]; selected?: string[]; standingLeft?: Record<string, number>
  prices?: Record<string, number | null>; rowPrices?: RowPrices; currency?: string; onSeat?: (id: string, section: MapSection) => void; onZone?: (section: MapSection) => void
  edit?: { active: string | null; onPick: (id: string) => void; onMove: (id: string, x: number, y: number) => void }
  compact?: boolean
}

function SeatDot({ id, color, state, wheelchair, onClick, title }: { id: string; color: string; state: 'free' | 'taken' | 'mine' | 'blocked'; wheelchair?: boolean; onClick?: () => void; title: string }) {
  if (state === 'blocked') return <span className="block size-full rounded-[3px] border border-dashed border-line" title={`${title} (not for sale)`} />
  return (
    <button type="button" data-seat={id} disabled={state === 'taken' || !onClick} onClick={onClick} title={title} aria-label={title}
      className={cx('flex size-full items-center justify-center rounded-[4px] border text-[8px] font-bold leading-none transition-transform', onClick && state !== 'taken' && 'hover:scale-125')}
      style={{ borderColor: state === 'taken' ? '#d4d4d8' : color, background: state === 'mine' ? color : state === 'taken' ? '#e4e4e7' : '#fff', color: state === 'mine' ? '#fff' : color }}>
      {state === 'mine' ? <Check className="size-2.5" /> : wheelchair ? <Accessibility className="size-2.5" /> : null}
    </button>
  )
}

/** Seat positions of a seated section in seat units: straight or on concentric arcs, rows widening (taper > 0) or narrowing, aisles as gaps. */
export function seatedGeometry(s: Pick<EventSection, 'id' | 'rows' | 'seatsPerRow' | 'firstRow' | 'aisleAfter' | 'curved' | 'arc' | 'taper'>) {
  const A = ((s.arc ?? 0) * Math.PI) / 180
  const seats: { id: string; row: string; x: number; y: number }[] = []
  const labels: { row: string; x: number; y: number }[] = []
  let prevRadius = 0
  for (let r = 0; r < s.rows; r++) {
    const n = Math.max(1, s.seatsPerRow + r * (s.taper ?? 0))
    const label = rowLabel(s.firstRow, r)
    const pos: number[] = []
    let gaps = 0
    for (let k = 0; k < n; k++) { pos.push(k + gaps * 0.7); if (s.aisleAfter.includes(k + 1)) gaps++ }
    const L = Math.max(0, pos[pos.length - 1])
    const rowPts = pos.map((p) => {
      if (A <= 0.01) {
        const t = L > 0 ? (p - L / 2) / (L / 2) : 0
        return { x: p - L / 2, y: r * 1.3 + (s.curved ? (1 - t * t) * 0.45 : 0) }
      }
      return { p }
    })
    if (A > 0.01) {
      const inner = Math.max(2, (Math.max(1, s.seatsPerRow) - 1 + gaps * 0.7) / A + 1)
      const radius = r === 0 ? inner : Math.max(prevRadius + 1.3, (L * 1.08) / A)
      prevRadius = radius
      pos.forEach((p, k) => {
        const th = L > 0 ? (p / L - 0.5) * A : 0
        rowPts[k] = { x: radius * Math.sin(th), y: radius * Math.cos(th) }
      })
    }
    rowPts.forEach((pt, k) => seats.push({ id: `${s.id}-${label}${k + 1}`, row: label, x: (pt as { x: number }).x, y: (pt as { y: number }).y }))
    const first = rowPts[0] as { x: number; y: number }, last = rowPts[rowPts.length - 1] as { x: number; y: number }
    labels.push({ row: label, x: first.x - 1, y: first.y }, { row: label, x: last.x + 1, y: last.y })
  }
  const xs = [...seats, ...labels].map((p) => p.x), ys = seats.map((p) => p.y)
  const minX = Math.min(...xs), minY = Math.min(...ys)
  return {
    seats: seats.map((p) => ({ ...p, x: p.x - minX, y: p.y - minY })),
    labels: labels.map((p) => ({ ...p, x: p.x - minX, y: p.y - minY })),
    w: Math.max(...xs) - minX + 1, h: Math.max(...ys) - minY + 1,
  }
}

const SHAPE_RADIUS: Record<string, string> = { Rect: '10px', Rounded: '32px', Ellipse: '50%', Kidney: '58% 42% 46% 54% / 64% 58% 42% 36%' }

export interface StageBox { x?: number | null; y?: number | null; w?: number | null; round?: boolean; label?: string | null }

export function VenueMap({ sections, stage, stageBox, taken = [], selected = [], standingLeft, prices, rowPrices, currency, onSeat, onZone, edit, compact }: MapProps & { stageBox?: StageBox }) {
  const ref = useRef<HTMLDivElement>(null)
  // Phones (2 Dec 2026: "seat selection on mobile very bad"): the map is wider than the screen; it opens centred on the stage with a
  // "swipe" hint, and − / + / Fit change its width (bigger seats to tap, or the whole hall at once). The seat designer (edit) is unchanged.
  const scroller = useRef<HTMLDivElement>(null)
  const base = compact ? 520 : 760
  const [zoom, setZoom] = useState(1)
  const [overflow, setOverflow] = useState(false)
  const minWidth = edit ? base : zoom === 0 ? 0 : Math.round(base * zoom)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    // Centred on the stage, also when the hall is laid out a moment later (fonts, the venue's width), until the person moves it themselves.
    let moved = false
    const mark = () => { moved = true }
    const fit = () => { setOverflow(el.scrollWidth > el.clientWidth + 4); if (!moved) el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2) }
    const id = requestAnimationFrame(fit)
    const ro = new ResizeObserver(fit)
    ro.observe(el); if (el.firstElementChild) ro.observe(el.firstElementChild)
    el.addEventListener('pointerdown', mark); el.addEventListener('wheel', mark, { passive: true }); el.addEventListener('touchstart', mark, { passive: true })
    return () => { cancelAnimationFrame(id); ro.disconnect(); el.removeEventListener('pointerdown', mark); el.removeEventListener('wheel', mark); el.removeEventListener('touchstart', mark) }
  }, [minWidth])
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null)
  const takenSet = new Set(taken), mine = new Set(selected)
  // Laid out in pixels from the canvas width: Y is in units of 0.62% of the width. Straight blocks never overlap the one above (rotated / wrap-around ones are placed as designed).
  const [W, setW] = useState(compact ? 620 : 900)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth || W))
    ro.observe(el); setW(el.clientWidth || W)
    return () => ro.disconnect()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const unit = (W * 0.62) / 100
  const geo = new Map(sections.filter((s) => s.kind === 'Seated').map((s) => {
    const g = seatedGeometry(s)
    const size = Math.max(5, Math.min(20, ((s.w / 100) * W - 6) / (g.w + 1)))
    return [s.id, { ...g, size }]
  }))
  const estimate = (s: MapSection) => {
    const width = (s.w / 100) * W
    if (s.kind === 'Standing') return 18 + Math.max(48, Math.max(8, s.h) * 4)
    if (s.kind === 'Tables') {
      const cols = Math.max(1, Math.min(s.tables, Math.round(s.w / 7)))
      const cell = Math.min(64, (width - (cols - 1) * 8) / cols)
      return 18 + Math.ceil(s.tables / cols) * (cell + 8)
    }
    const g = geo.get(s.id)!
    return 18 + g.h * g.size
  }
  const free = (s: MapSection) => (s.rotate ?? 0) !== 0 || (s.arc ?? 0) >= 150
  const stageTop = stageBox?.y != null ? stageBox.y * unit : 6
  const stageW = ((stageBox?.w ?? 44) / 100) * W
  const stageH = stageBox?.round ? stageW * 0.5 : Math.max(22, W * 0.03)
  const placed = new Map<string, { top: number; bottom: number }>()
  for (const s of [...sections].sort((a, b) => a.y - b.y)) {
    let top = free(s) ? s.y * unit : Math.max(s.y * unit, stageBox?.y != null ? 0 : stageTop + stageH + 4)
    if (!free(s)) for (const o of sections) {
      const p = placed.get(o.id)
      if (p && !free(o) && o.x < s.x + s.w && s.x < o.x + o.w && top < p.bottom + 8 && s.y * unit >= p.top) top = p.bottom + 8
    }
    const hgt = estimate(s), wid = (s.w / 100) * W
    const a = (((s.rotate ?? 0) % 360) * Math.PI) / 180
    const bboxH = Math.abs(wid * Math.sin(a)) + Math.abs(hgt * Math.cos(a))
    placed.set(s.id, { top, bottom: top + hgt / 2 + bboxH / 2 })
  }
  const height = Math.max(W * 0.62 * 0.7, stageTop + stageH + 20, ...[...placed.values()].map((p) => p.bottom + 14))
  const start = (e: RPointerEvent, id: string, x: number, y: number) => {
    if (!edit || !ref.current) return
    edit.onPick(id)
    const r = ref.current.getBoundingClientRect()
    drag.current = { id, dx: ((e.clientX - r.left) / r.width) * 100 - x, dy: (e.clientY - r.top) / unit - y }
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }
  const move = (e: RPointerEvent) => {
    if (!edit || !drag.current || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const x = Math.round(Math.max(0, Math.min(96, ((e.clientX - r.left) / r.width) * 100 - drag.current.dx)) * 2) / 2
    const y = Math.round(Math.max(0, Math.min(200, (e.clientY - r.top) / unit - drag.current.dy)) * 2) / 2
    edit.onMove(drag.current.id, x, y)
  }
  const sx = stageBox?.x ?? 50 - (stageBox?.w ?? 44) / 2
  return (
    <div className="relative">
    {!edit && (
      <div className="absolute right-2 top-2 z-10 flex overflow-hidden rounded-lg border border-line bg-white/95 text-xs font-bold shadow-sm" data-seat-zoom>
        <button type="button" onClick={() => setZoom((z) => (z === 0 ? 0.6 : Math.max(0.6, +(z - 0.3).toFixed(1))))} className="px-2.5 py-1.5 hover:bg-paper" aria-label="Zoom out">−</button>
        <button type="button" onClick={() => setZoom((z) => (z === 0 ? 1 : Math.min(2.2, +(z + 0.3).toFixed(1))))} className="border-x border-line px-2.5 py-1.5 hover:bg-paper" aria-label="Zoom in">+</button>
        <button type="button" onClick={() => setZoom(0)} className={cx('px-2.5 py-1.5 hover:bg-paper', zoom === 0 && 'bg-paper')} data-seat-fit>Fit</button>
      </div>
    )}
    <div ref={scroller} className="overflow-x-auto rounded-xl border border-line bg-[#fbfaf8] [-webkit-overflow-scrolling:touch]" data-seat-scroller>
      <div ref={ref} className="relative mx-auto" style={{ height, minWidth }}
        onPointerMove={move} onPointerUp={() => { drag.current = null }} onPointerLeave={() => { drag.current = null }}>
        <div onPointerDown={edit ? (e) => start(e, '__stage', sx, stageBox?.y ?? 1) : undefined}
          className={cx('absolute flex items-center justify-center bg-ink/85 text-[11px] font-bold tracking-[0.3em] text-white uppercase', stageBox?.round ? 'rounded-[50%]' : 'rounded-b-[40%]', edit && 'cursor-move select-none', edit?.active === '__stage' && 'ring-2 ring-accent ring-offset-2')}
          style={{ left: `${sx}%`, width: `${stageBox?.w ?? 44}%`, top: stageTop, height: stageH }}>{stage || 'Stage'}</div>
        {sections.map((s) => {
          const color = s.color || '#124e78'
          const range = priceRange(s, prices, rowPrices)
          const active = edit?.active === s.id
          const box = { left: `${s.x}%`, top: placed.get(s.id)?.top ?? 0, width: `${s.w}%`, transform: s.rotate ? `rotate(${s.rotate}deg)` : undefined, transformOrigin: 'center center' }
          const header = (
            <div onPointerDown={(e) => start(e, s.id, s.x, s.y)} className={cx('mb-1 flex items-center justify-between gap-1 text-[10px] leading-tight font-semibold', edit && 'cursor-move select-none')} style={{ color }}>
              <span className="truncate">{s.name}</span>
              {range != null && currency && <span className="shrink-0 rounded bg-white/80 px-1 tabular-nums">{rangeText(range, currency)}</span>}
            </div>
          )
          if (s.kind === 'Standing') {
            const left = standingLeft?.[s.id]
            return (
              <div key={s.id} className={cx('absolute', active && 'ring-2 ring-accent ring-offset-2')} style={box}>
                {header}
                <button type="button" onPointerDown={edit ? (e) => start(e, s.id, s.x, s.y) : undefined} onClick={() => !edit && onZone?.(s)} disabled={!edit && !onZone}
                  className="flex w-full flex-col items-center justify-center border-2 text-center text-xs font-semibold"
                  style={{ height: `${Math.max(8, s.h) * 4}px`, minHeight: 48, borderRadius: SHAPE_RADIUS[s.shape ?? 'Rect'] ?? '10px', borderColor: color, color, background: `repeating-linear-gradient(45deg, ${color}14 0 8px, ${color}26 8px 16px)` }}>
                  <Users className="size-4" />
                  <span>Standing · {left != null ? (left === 0 ? 'Sold out' : `${left} left`) : `${s.capacity} capacity`}</span>
                  {s.note && <span className="text-[10px] font-normal opacity-80">{s.note}</span>}
                </button>
              </div>
            )
          }
          if (s.kind === 'Tables') {
            return (
              <div key={s.id} className={cx('absolute', active && 'ring-2 ring-accent ring-offset-2')} style={box}>
                {header}
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.min(s.tables, Math.round(s.w / 7)))}, minmax(0, 1fr))` }}>
                  {Array.from({ length: s.tables }, (_, t) => (
                    <div key={t} className="relative mx-auto aspect-square w-full max-w-[64px]">
                      <span className="absolute inset-[26%] flex items-center justify-center rounded-full text-[9px] font-bold text-white" style={{ background: color }}>T{t + 1}</span>
                      {Array.from({ length: s.seatsPerTable }, (_, n) => {
                        const id = `${s.id}-T${t + 1}-${n + 1}`
                        const a = (n / s.seatsPerTable) * Math.PI * 2 - Math.PI / 2
                        const st = s.blocked.includes(id) ? 'blocked' : mine.has(id) ? 'mine' : takenSet.has(id) ? 'taken' : 'free'
                        return (
                          <span key={id} className="absolute flex size-[22%]" style={{ left: `${39 + Math.cos(a) * 40}%`, top: `${39 + Math.sin(a) * 40}%` }}>
                            <SeatDot id={id} color={color} state={st} title={`${s.name} table ${t + 1} seat ${n + 1}`} onClick={onSeat ? () => onSeat(id, s) : undefined} />
                          </span>
                        )
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )
          }
          const g = geo.get(s.id)!
          const sz = g.size, dot = Math.max(4, sz - 2)
          const offset = Math.max(0, ((s.w / 100) * W - g.w * sz) / 2)
          return (
            <div key={s.id} className={cx('absolute', active && 'ring-2 ring-accent ring-offset-2')} style={box}>
              {header}
              <div className="relative" style={{ height: g.h * sz }}>
                {g.labels.map((l, k) => <span key={k} className="absolute flex items-center justify-center text-[8px] font-semibold text-muted" style={{ left: offset + l.x * sz, top: l.y * sz, width: dot, height: dot }}>{l.row}</span>)}
                {g.seats.map((p) => {
                  const st = s.blocked.includes(p.id) ? 'blocked' : mine.has(p.id) ? 'mine' : takenSet.has(p.id) ? 'taken' : 'free'
                  return (
                    <span key={p.id} className="absolute flex" style={{ left: offset + p.x * sz, top: p.y * sz, width: dot, height: dot }}>
                      <SeatDot id={p.id} color={color} state={st} wheelchair={s.wheelchair.includes(p.id)} title={`${s.name} row ${p.row} seat ${p.id.slice(p.id.indexOf('-') + 1 + p.row.length)}${currency && seatPrice(s, p.id, prices, rowPrices) != null ? ` · ${money(seatPrice(s, p.id, prices, rowPrices)!, currency)}` : ''}`} onClick={onSeat ? () => onSeat(p.id, s) : undefined} />
                    </span>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
    {!edit && overflow && zoom !== 0 && <p className="mt-1.5 text-center text-xs text-muted" data-seat-hint>Swipe sideways to see all seats · − / + to zoom, Fit for the whole hall</p>}
    </div>
  )
}

// 3D venue (13 Dec 2026): three.js loads only when the 3D view opens. Default 3D where WebGL works (not in automated browsers, so the
// older seat tests keep the 2D map); each person's choice is kept in the browser.
const Venue3D = lazy(() => import('./Venue3D'))
const VIEW_KEY = 'eg.seatView'
function hasWebGl() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false }
}
function useSeatView(): ['2d' | '3d', (v: '2d' | '3d') => void, boolean] {
  const [ok] = useState(hasWebGl)
  const [v, setV] = useState<'2d' | '3d'>(() => {
    const saved = localStorage.getItem(VIEW_KEY)
    if (!ok) return '2d'
    if (saved === '2d' || saved === '3d') return saved
    return navigator.webdriver || matchMedia('(max-width: 767px) and (pointer: coarse)').matches ? '2d' : '3d'
  })
  return [v, (x) => { localStorage.setItem(VIEW_KEY, x); setV(x) }, ok]
}
function ViewSwitch({ value, onChange }: { value: '2d' | '3d'; onChange: (v: '2d' | '3d') => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-line text-xs font-semibold" role="group" aria-label="Seat map view" data-seat-view>
      <button type="button" onClick={() => onChange('3d')} aria-pressed={value === '3d'} className={cx('flex items-center gap-1 px-2.5 py-1.5', value === '3d' ? 'bg-brand text-on-brand' : 'bg-white hover:bg-paper')} data-seat-view-3d><BoxIcon className="size-3.5" /> 3D view</button>
      <button type="button" onClick={() => onChange('2d')} aria-pressed={value === '2d'} className={cx('flex items-center gap-1 border-l border-line px-2.5 py-1.5', value === '2d' ? 'bg-brand text-on-brand' : 'bg-white hover:bg-paper')} data-seat-view-2d><MapIcon className="size-3.5" /> 2D map</button>
    </div>
  )
}
const Loading3D = ({ height }: { height: number }) => <div className="flex items-center justify-center rounded-xl border border-line bg-paper text-sm text-muted" style={{ height }}>Loading the 3D venue…</div>

function Legend({ three }: { three?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-[11px] text-muted">
      <span className="flex items-center gap-1"><span className="size-3 rounded-[3px] border border-brand bg-white" style={three ? { background: '#124e78' } : undefined} /> Available{three ? ' (section colour)' : ''}</span>
      <span className="flex items-center gap-1"><span className="size-3 rounded-[3px] bg-brand" style={three ? { background: '#16a34a' } : undefined} /> Your seat</span>
      <span className="flex items-center gap-1"><span className="size-3 rounded-[3px] bg-zinc-200" /> Booked</span>
      {!three && <span className="flex items-center gap-1"><Accessibility className="size-3" /> Wheelchair</span>}
    </div>
  )
}

/**
 * What each section holds (14 Dec 2026, owner: "show seat and stage rows or length if data have"): rows from first to last letter, seats per
 * row (more per row towards the back when tapered), tables, standing capacity, seats in all and the price for this show.
 */
function SectionGuide({ sections, stage, prices, rowPrices, currency }: { sections: EventSectionView[]; stage?: string | null; prices?: Record<string, number | null>; rowPrices?: RowPrices; currency: string }) {
  const rows = sections.map((s) => {
    const all = s.kind === 'Seated' || s.kind === 'Tables' ? seatIds(s).filter((id) => !s.blocked.includes(id)).length : s.capacity
    const rowsTxt = s.kind === 'Seated' ? (s.rows > 1 ? `${rowLabel(s.firstRow, 0)}–${rowLabel(s.firstRow, s.rows - 1)} (${s.rows} rows)` : `Row ${rowLabel(s.firstRow, 0)}`)
      : s.kind === 'Tables' ? `${s.tables} table${s.tables === 1 ? '' : 's'}` : 'Standing'
    const perRow = s.kind === 'Seated' ? `${s.seatsPerRow}${s.taper ? ` (+${s.taper} each row back)` : ''}` : s.kind === 'Tables' ? `${s.seatsPerTable} per table` : '—'
    // Rows with their own price, grouped into runs of the same price: "A–C ₹2,500".
    const own = Object.entries((rowPrices ? rowPrices[s.id] : s.rowPrices) ?? {}).filter((x): x is [string, number] => x[1] != null)
    const order = s.kind === 'Seated' ? Array.from({ length: s.rows }, (_, k) => rowLabel(s.firstRow, k)) : []
    const runs: string[] = []
    let k = 0
    while (k < order.length) {
      const pr = own.find(([r]) => r === order[k])?.[1]
      if (pr == null) { k++; continue }
      let j = k; while (j + 1 < order.length && own.find(([r]) => r === order[j + 1])?.[1] === pr) j++
      runs.push(`${j > k ? `Rows ${order[k]}–${order[j]}` : `Row ${order[k]}`} ${money(pr, currency)}`); k = j + 1
    }
    return { s, all, rowsTxt, perRow, price: prices?.[s.id] ?? s.price, runs }
  })
  return (
    <div className="overflow-x-auto rounded-xl border border-line" data-section-guide>
      <table className="w-full min-w-[520px] text-left text-sm">
        <thead className="bg-paper text-xs text-muted"><tr><th className="px-3 py-2 font-semibold">Section</th><th className="px-3 py-2 font-semibold">Rows</th><th className="px-3 py-2 font-semibold">Seats per row</th><th className="px-3 py-2 text-right font-semibold">Seats</th><th className="px-3 py-2 text-right font-semibold">Price</th></tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ s, all, rowsTxt, perRow, price, runs }) => (
            <tr key={s.id}>
              <td className="px-3 py-2"><span className="flex items-center gap-2 font-semibold"><span className="size-3 shrink-0 rounded-full" style={{ background: s.color || '#124e78' }} />{s.name}</span>{s.note && <span className="block text-xs text-muted">{s.note}</span>}</td>
              <td className="px-3 py-2 text-muted">{rowsTxt}</td>
              <td className="px-3 py-2 text-muted">{perRow}</td>
              <td className="px-3 py-2 text-right tabular-nums">{all}</td>
              <td className="px-3 py-2 text-right font-semibold tabular-nums">{price != null ? money(price, currency) : '—'}{runs.length > 0 && <span className="block text-xs font-normal text-muted" data-row-prices>{runs.join(' · ')}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {stage && <p className="border-t border-line px-3 py-2 text-xs text-muted">Row {rowLabel(sections.find((x) => x.kind === 'Seated')?.firstRow, 0)} of each block is the row nearest the {stage.toLowerCase()}.</p>}
    </div>
  )
}

// ---------------- Booking: show + seats + standing ----------------
export function EventBooker({ ev, currency, value, onChange, loadTaken }: { ev: EventView; currency: string; value: EventPick; onChange: (p: EventPick) => void; loadTaken: (showId: string) => Promise<EventTaken> }) {
  const taken = useQuery({ queryKey: ['event-taken', ev.venueName, value.showId], queryFn: () => loadTaken(value.showId!), enabled: !!value.showId, refetchInterval: 20_000 })
  const show = ev.shows.find((s) => s.id === value.showId)
  const prices = show?.prices
  const count = pickCount(value)
  const full = count >= ev.maxPerOrder
  const kids = value.childSeats ?? []
  const kidStanding = value.childStanding ?? {}
  const toggle = (id: string) => {
    if (value.seats.includes(id)) onChange({ ...value, seats: value.seats.filter((x) => x !== id), childSeats: kids.filter((x) => x !== id) })
    else if (!full) onChange({ ...value, seats: [...value.seats, id] })
  }
  const setStanding = (id: string, n: number) => {
    const m = Math.max(0, n)
    onChange({ ...value, standing: { ...value.standing, [id]: m }, childStanding: { ...kidStanding, [id]: Math.min(kidStanding[id] ?? 0, m) } })
  }
  // Child tickets (13 Dec 2026): a section with a child price lets each chosen seat be marked Child; standing areas count children.
  const childOf = (secId: string) => ev.sections.find((x) => x.id === secId)?.childPrice != null
  const anyChild = ev.sections.some((x) => x.childPrice != null)
  const toggleKid = (id: string) => onChange({ ...value, childSeats: kids.includes(id) ? kids.filter((x) => x !== id) : [...kids, id] })
  const setKids = (id: string, n: number) => onChange({ ...value, childStanding: { ...kidStanding, [id]: Math.max(0, Math.min(n, value.standing[id] ?? 0)) } })
  // Drop seats that someone else just took.
  useEffect(() => {
    const t = new Set(taken.data?.taken ?? [])
    if (value.seats.some((s) => t.has(s))) onChange({ ...value, seats: value.seats.filter((s) => !t.has(s)) })
  }, [taken.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const standingSections = ev.sections.filter((s) => s.kind === 'Standing')
  const [view, setView, can3d] = useSeatView()
  // Full screen (14 Dec 2026, owner: "when open need to show max screen"): the stage and every seat over the whole screen, opened by itself
  // when the customer taps "Choose your seats" (not in automated browsers, so the older seat tests keep the inline map).
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const open = () => { if (!navigator.webdriver) setWide(true) }
    window.addEventListener('eg-seats-full', open)
    return () => window.removeEventListener('eg-seats-full', open)
  }, [])
  useEffect(() => {
    if (!wide) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setWide(false) }
    window.addEventListener('keydown', esc)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', esc) }
  }, [wide])
  return (
    <div className="space-y-4" data-seat-picker>
      <div>
        <p className="label">Show</p>
        <div className="flex flex-wrap gap-2">
          {ev.shows.map((s) => {
            const from = s.from != null ? [s.from] : Object.values(s.prices).filter((x): x is number => x != null)
            return (
              <button type="button" key={s.id} onClick={() => onChange({ showId: s.id, seats: [], standing: {}, childSeats: [], childStanding: {} })}
                className={cx('rounded-lg border px-3 py-2 text-left text-sm', value.showId === s.id ? 'border-brand bg-brand-light' : 'border-line hover:border-brand/50')}>
                <span className="block font-semibold">{showLabel(s.start)}</span>
                <span className="block text-xs text-muted">{from.length ? `from ${money(Math.min(...from), currency)}` : s.gatesOpen ? `Gates ${s.gatesOpen}` : ''}</span>
              </button>
            )
          })}
        </div>
      </div>
      {show && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="label mb-0">Choose your seats {taken.data && <span className="font-normal normal-case text-muted">· {taken.data.left} left</span>}</p>
            <div className="flex flex-wrap items-center gap-3">{can3d && <ViewSwitch value={view} onChange={setView} />}<Legend three={view === '3d'} />
              <button type="button" onClick={() => setWide(true)} className="flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold hover:border-brand" data-seat-full-open><Maximize2 className="size-3.5" /> Full screen</button></div>
          </div>
          {wide ? <button type="button" onClick={() => setWide(true)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-brand/40 bg-brand-light/40 py-6 text-sm font-semibold text-brand"><Maximize2 className="size-4" /> The seat map is open in full screen</button>
          : view === '3d' ? (
            <Suspense fallback={<Loading3D height={460} />}>
              <Venue3D sections={ev.sections} stage={ev.stage} stageBox={{ x: ev.stageX, y: ev.stageY, w: ev.stageW, round: ev.stageRound }} taken={taken.data?.taken} selected={value.seats} standingLeft={taken.data?.standingLeft}
                prices={prices} rowPrices={show?.rowPrices} currency={currency} onSeat={(id) => toggle(id)} onZone={(s) => setStanding(s.id, (value.standing[s.id] ?? 0) + (full ? 0 : 1))} />
            </Suspense>
          ) : (
            <VenueMap sections={ev.sections} stage={ev.stage} stageBox={{ x: ev.stageX, y: ev.stageY, w: ev.stageW, round: ev.stageRound }} taken={taken.data?.taken} selected={value.seats} standingLeft={taken.data?.standingLeft}
              prices={prices} rowPrices={show?.rowPrices} currency={currency} onSeat={(id) => toggle(id)} onZone={(s) => setStanding(s.id, (value.standing[s.id] ?? 0) + (full ? 0 : 1))} />
          )}
          {standingSections.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {standingSections.map((s) => {
                const n = value.standing[s.id] ?? 0
                const left = taken.data?.standingLeft[s.id] ?? s.capacity
                return (
                  <div key={s.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                    <div className="min-w-0"><p className="truncate text-sm font-semibold" style={{ color: s.color ?? undefined }}>{s.name}</p><p className="text-xs text-muted">{prices?.[s.id] != null ? money(prices[s.id]!, currency) : ''}{show.childPrices?.[s.id] != null ? ` · child ${money(show.childPrices[s.id]!, currency)}` : ''} · {left === 0 ? 'Sold out' : `${left} left`}</p></div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1.5">
                        <button type="button" aria-label={`Fewer ${s.name}`} disabled={n <= 0} onClick={() => setStanding(s.id, n - 1)} className="rounded-md border border-line p-1 disabled:opacity-30"><Minus className="size-3.5" /></button>
                        <span className="w-6 text-center text-sm font-semibold tabular-nums">{n}</span>
                        <button type="button" aria-label={`More ${s.name}`} disabled={full || n >= left} onClick={() => setStanding(s.id, n + 1)} className="rounded-md border border-line p-1 disabled:opacity-30"><Plus className="size-3.5" /></button>
                      </div>
                      {childOf(s.id) && n > 0 && (
                        <div className="flex items-center gap-1.5 text-xs" data-child-standing={s.id}>
                          <span className="text-muted">of which children</span>
                          <button type="button" aria-label={`Fewer children in ${s.name}`} disabled={(kidStanding[s.id] ?? 0) <= 0} onClick={() => setKids(s.id, (kidStanding[s.id] ?? 0) - 1)} className="rounded-md border border-line p-0.5 disabled:opacity-30"><Minus className="size-3" /></button>
                          <span className="w-4 text-center font-semibold tabular-nums">{kidStanding[s.id] ?? 0}</span>
                          <button type="button" aria-label={`More children in ${s.name}`} disabled={(kidStanding[s.id] ?? 0) >= n} onClick={() => setKids(s.id, (kidStanding[s.id] ?? 0) + 1)} className="rounded-md border border-line p-0.5 disabled:opacity-30"><Plus className="size-3" /></button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          <div className="rounded-lg bg-paper p-3 text-sm">
            {count === 0 ? <span className="text-muted">Tap seats on the map{standingSections.length ? ' or add standing tickets' : ''}. Up to {ev.maxPerOrder} per booking.</span> : (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-semibold">{count} ticket{count > 1 ? 's' : ''}:</span>
                {value.seats.map((id) => {
                  const sec = ev.sections.find((x) => x.id === id.split('-')[0])
                  const kid = kids.includes(id)
                  return (
                    <span key={id} className={cx('flex items-center gap-1 rounded-full border bg-white px-2 py-0.5 text-xs', kid ? 'border-sky-400' : 'border-line')} data-picked-seat={id}>
                      {sec?.name} {seatShort(id)}
                      {sec && !kid && seatPrice(sec, id, prices, show?.rowPrices) != null && <span className="text-muted tabular-nums">{money(seatPrice(sec, id, prices, show?.rowPrices)!, currency)}</span>}
                      {childOf(sec?.id ?? '') && (
                        <button type="button" onClick={() => toggleKid(id)} data-child-toggle={id} aria-pressed={kid} title={kid ? 'Child ticket: tap for adult' : 'Adult ticket: tap for child'}
                          className={cx('rounded-full px-1.5 font-semibold', kid ? 'bg-sky-100 text-sky-800' : 'bg-paper text-muted')}>{kid ? 'Child' : 'Adult'}</button>
                      )}
                      <button type="button" onClick={() => toggle(id)} aria-label={`Remove ${sec?.name} ${seatShort(id)}`}><X className="size-3" /></button>
                    </span>
                  )
                })}
                {Object.entries(value.standing).filter(([, n]) => n > 0).map(([id, n]) => <span key={id} className="rounded-full border border-line bg-white px-2 py-0.5 text-xs">{ev.sections.find((x) => x.id === id)?.name} × {n}{kidStanding[id] ? ` (${kidStanding[id]} child${kidStanding[id] > 1 ? 'ren' : ''})` : ''}</span>)}
              </div>
            )}
            {anyChild && count > 0 && <p className="mt-1 text-xs text-sky-800" data-child-note>{childLabel(ev.childAge)} tickets are cheaper in some sections: tap Adult / Child on each ticket. Each child still gets a seat and a ticket; the age may be checked at the gate.</p>}
            {(ev.earlyBird || (ev.groupMin && ev.groupPercent)) && (
              <p className="mt-1 text-xs text-emerald-700">
                {ev.earlyBird && <>Early bird {ev.earlyBirdPercent}% off till {date(ev.earlyBirdUntil)} (prices shown include it). </>}
                {ev.groupMin && ev.groupPercent ? <>Book {ev.groupMin}+ tickets: {ev.groupPercent}% off.</> : null}
              </p>
            )}
            <p className="mt-1 flex items-center gap-1 text-xs sm:text-[11px] text-muted"><Timer className="size-3" /> Seats are held for {ev.holdMinutes} minutes while you pay.</p>
          </div>
          <details className="rounded-xl border border-line bg-white" data-section-guide-box>
            <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Sections, rows and seats</summary>
            <div className="p-2"><SectionGuide sections={ev.sections} stage={ev.stage} prices={prices} rowPrices={show?.rowPrices} currency={currency} /></div>
          </details>
          {wide && createPortal(
            <div className="fixed inset-0 z-[90] flex flex-col bg-white text-ink" role="dialog" aria-modal="true" aria-label="Choose your seats" data-seat-full>
              <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold">Choose your seats</p>
                  <p className="truncate text-xs text-muted">{showLabel(show.start)}{ev.venueName ? ` · ${ev.venueName}` : ''}{taken.data ? ` · ${taken.data.left} left` : ''}</p>
                </div>
                <div className="ml-auto flex items-center gap-3">
                  {can3d && <ViewSwitch value={view} onChange={setView} />}
                  <div className="max-md:hidden"><Legend three={view === '3d'} /></div>
                  <button type="button" onClick={() => setWide(false)} className="flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold hover:border-brand" aria-label="Close full screen"><Minimize2 className="size-3.5" /> <span className="max-sm:hidden">Exit full screen</span></button>
                </div>
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-auto p-3 sm:p-5">
                {view === '3d' ? (
                  <Suspense fallback={<Loading3D height={Math.max(360, window.innerHeight - 190)} />}>
                    <Venue3D sections={ev.sections} stage={ev.stage} stageBox={{ x: ev.stageX, y: ev.stageY, w: ev.stageW, round: ev.stageRound }} taken={taken.data?.taken} selected={value.seats} standingLeft={taken.data?.standingLeft}
                      prices={prices} rowPrices={show?.rowPrices} currency={currency} onSeat={(id) => toggle(id)} onZone={(s) => setStanding(s.id, (value.standing[s.id] ?? 0) + (full ? 0 : 1))} height={Math.max(360, window.innerHeight - 190)} />
                  </Suspense>
                ) : (
                  <div className="mx-auto max-w-[1600px]">
                    <VenueMap sections={ev.sections} stage={ev.stage} stageBox={{ x: ev.stageX, y: ev.stageY, w: ev.stageW, round: ev.stageRound }} taken={taken.data?.taken} selected={value.seats} standingLeft={taken.data?.standingLeft}
                      prices={prices} rowPrices={show?.rowPrices} currency={currency} onSeat={(id) => toggle(id)} onZone={(s) => setStanding(s.id, (value.standing[s.id] ?? 0) + (full ? 0 : 1))} />
                  </div>
                )}
                <div className="mx-auto max-w-[1600px]"><SectionGuide sections={ev.sections} stage={ev.stage} prices={prices} rowPrices={show?.rowPrices} currency={currency} /></div>
              </div>
              <div className="flex flex-wrap items-center gap-3 border-t border-line bg-paper px-4 py-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
                <p className="min-w-0 flex-1 truncate text-sm">
                  {count === 0 ? <span className="text-muted">Tap seats on the map. Up to {ev.maxPerOrder} per booking.</span>
                    : <><b>{count} ticket{count > 1 ? 's' : ''}:</b> {[...value.seats.map((id) => `${ev.sections.find((x) => x.id === id.split('-')[0])?.name ?? ''} ${seatShort(id)}`),
                      ...Object.entries(value.standing).filter(([, n]) => n > 0).map(([id, n]) => `${ev.sections.find((x) => x.id === id)?.name} × ${n}`)].join(', ')}</>}
                </p>
                <button type="button" onClick={() => setWide(false)} className="rounded-xl bg-brand px-6 py-2.5 text-sm font-semibold text-white" data-seat-full-done>{count ? `Done · ${count} ticket${count > 1 ? 's' : ''}` : 'Done'}</button>
              </div>
            </div>, document.body)}
        </>
      )}
    </div>
  )
}

// ---------------- Event page ----------------
function Initials({ name, photo }: { name: string; photo?: string | null }) {
  return photo ? <img src={photo} alt="" className="size-14 rounded-full object-cover" />
    : <span className="flex size-14 items-center justify-center rounded-full bg-brand-light text-base font-bold text-brand">{name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
}

function H({ icon: Icon, children }: { icon: typeof Ticket; children: ReactNode }) {
  return <h3 className="mb-3 flex items-center gap-2 text-base font-bold"><Icon className="size-5 text-brand" /> {children}</h3>
}

export function EventPage({ ev, currency, onPick }: { ev: EventView; currency: string; onPick?: (showId: string) => void }) {
  const facts: [typeof Ticket, string][] = ([
    [CalendarDays, ev.shows.length ? (ev.shows.length > 1 ? `${ev.shows.length} shows · from ${date(ev.shows[0].start)}` : showLabel(ev.shows[0].start)) : 'No upcoming shows'],
    [MapPin, [ev.venueName, ev.city].filter(Boolean).join(', ')],
    [Languages, ev.language ?? ''], [Users, ev.ageLimit ? `Age ${ev.ageLimit}` : ''], [Clock, ev.duration ?? ''],
  ] as [typeof Ticket, string][]).filter(([, v]) => v)
  return (
    <div className="space-y-8">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {ev.eventType && <Badge tone="accent">{ev.eventType}</Badge>}
          {ev.organiser && <span className="text-sm text-muted">by <b className="text-ink">{ev.organiser}</b></span>}
          {ev.from != null && <span className="ml-auto text-sm text-muted">from <b className="text-xl text-brand">{money(ev.from, currency)}</b></span>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {facts.map(([Icon, v]) => <span key={v} className="flex items-center gap-1.5 rounded-full bg-paper px-3 py-1.5 text-sm"><Icon className="size-4 text-brand" /> {v}</span>)}
        </div>
        {ev.earlyBird && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800"><Tag className="mr-1 inline size-4" /> Early bird: {ev.earlyBirdPercent}% off till {date(ev.earlyBirdUntil)}{ev.groupMin && ev.groupPercent ? ` · ${ev.groupPercent}% off for ${ev.groupMin}+ tickets` : ''}</p>}
        {!ev.earlyBird && ev.groupMin && ev.groupPercent ? <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800"><Tag className="mr-1 inline size-4" /> {ev.groupPercent}% off for {ev.groupMin}+ tickets</p> : null}
        {!!ev.highlights?.length && <ul className="mt-4 grid gap-2 sm:grid-cols-2">{ev.highlights.map((h) => <li key={h} className="flex items-start gap-2 text-sm"><Sparkles className="mt-0.5 size-4 shrink-0 text-accent" /> {h}</li>)}</ul>}
      </div>

      {ev.shows.length > 0 && (
        <section id="event-shows" className="scroll-mt-20">
          <H icon={CalendarDays}>Shows</H>
          <div className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {ev.shows.map((s) => {
              const v = s.from != null ? [s.from] : Object.values(s.prices).filter((x): x is number => x != null)
              return (
                <div key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="w-14 rounded-lg bg-brand-light py-1 text-center text-brand"><p className="text-xs sm:text-[10px] font-bold uppercase">{new Date(s.start).toLocaleDateString('en-IN', { month: 'short' })}</p><p className="text-xl leading-none font-bold">{new Date(s.start).getDate()}</p></div>
                  <div className="min-w-[10rem] flex-1"><p className="font-semibold">{new Date(s.start).toLocaleDateString('en-IN', { weekday: 'long' })} · {new Date(s.start).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</p>
                    <p className="text-xs text-muted">{s.gatesOpen && `Gates open ${s.gatesOpen}`}{s.ends && ` · ends ${s.ends}`}</p></div>
                  <div className="ml-auto flex items-center gap-3">
                    {v.length > 0 && <p className="text-sm">from <b className="text-brand">{money(Math.min(...v), currency)}</b></p>}
                    {onPick && <button type="button" onClick={() => onPick(s.id)} className="rounded-lg bg-accent px-4 py-1.5 text-sm font-semibold text-deep">Book</button>}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {!!ev.lineUp?.length && (
        <section>
          <H icon={Mic2}>Line-up</H>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {ev.lineUp.map((a) => <div key={a.name} className="flex flex-col items-center rounded-xl border border-line p-3 text-center"><Initials name={a.name} photo={a.photo} /><p className="mt-2 text-sm font-semibold">{a.name}</p>{a.role && <p className="text-xs text-muted">{a.role}</p>}</div>)}
          </div>
        </section>
      )}

      {!!ev.schedule?.length && (
        <section>
          <H icon={Clock}>Schedule</H>
          <ol className="space-y-2 border-l-2 border-dashed border-line pl-4">
            {ev.schedule.map((x, k) => <li key={k} className="relative text-sm"><span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-accent" /><b className="mr-2 tabular-nums">{x.time}</b>{x.title}</li>)}
          </ol>
        </section>
      )}

      <section>
        {/* Owner, 24 Nov 2026: "venue and prices showing on event but book map can select, little confusion" → "is it need here": the
            seat map shows only once, where seats are picked (after Book); this page lists the sections and prices with one button to it. */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <H icon={Ticket}>Ticket prices</H>
          {onPick && ev.shows.length > 0 && (ev.shows.length === 1
            ? <button type="button" onClick={() => onPick(ev.shows[0].id)} className="mb-3 rounded-lg bg-accent px-4 py-1.5 text-sm font-semibold text-deep" data-choose-seats>{ev.sections.some((x) => x.kind !== 'Standing') ? 'Choose your seats' : 'Choose tickets'}</button>
            : <button type="button" onClick={() => document.getElementById('event-shows')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="mb-3 rounded-lg bg-accent px-4 py-1.5 text-sm font-semibold text-deep" data-choose-seats>Choose a show</button>)}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-ticket-prices>
          {ev.sections.map((s) => (
            <div key={s.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <span className="size-3 shrink-0 rounded-full" style={{ background: s.color ?? '#124e78' }} />
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{s.name}</span><span className="text-xs text-muted">{s.kind === 'Standing' ? `Standing · ${s.capacity}` : s.kind === 'Tables' ? `${s.tables} tables × ${s.seatsPerTable}` : `${s.rows} rows × ${s.seatsPerRow}`}</span></span>
              {s.price != null && <span className="text-right">{s.fullPrice != null && <span className="block text-xs sm:text-[11px] text-muted line-through">{money(s.fullPrice, currency)}</span>}<b className="tabular-nums">{rangeText(priceRange(s), currency)}</b>{s.childPrice != null && <span className="block text-xs text-sky-800" data-child-price-view>{childLabel(ev.childAge)} {money(s.childPrice, currency)}</span>}</span>}
            </div>
          ))}
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted"><MapPin className="size-4 text-brand" /> {[ev.venueName, ev.venueAddress, ev.city].filter(Boolean).join(', ')}
          {ev.latitude != null && ev.longitude != null && <a className="font-semibold text-brand underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${ev.latitude},${ev.longitude}`}>Open map</a>}</p>
      </section>

      {!!ev.goodToKnow?.length && <section><H icon={Globe}>Good to know</H><ul className="grid gap-1.5 text-sm sm:grid-cols-2">{ev.goodToKnow.map((g) => <li key={g} className="flex items-start gap-1.5"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {g}</li>)}</ul></section>}
      {!!ev.faqs?.length && (
        <section><H icon={ChevronDown}>FAQs</H>
          <div className="divide-y divide-line rounded-xl border border-line">{ev.faqs.map((f) => <details key={f.question} className="px-4 py-3"><summary className="cursor-pointer text-sm font-semibold">{f.question}</summary><p className="mt-1 text-sm text-muted">{f.answer}</p></details>)}</div>
        </section>
      )}
    </div>
  )
}

// ---------------- E-tickets ----------------
export function TicketQr({ value, size = 132 }: { value: string; size?: number }) {
  const [src, setSrc] = useState<string>('')
  useEffect(() => { void QRCode.toDataURL(value, { margin: 1, width: size * 2, color: { dark: '#06192a', light: '#ffffff' } }).then(setSrc) }, [value, size])
  return src ? <img src={src} alt="Ticket QR code" style={{ width: size, height: size }} /> : <span style={{ width: size, height: size }} className="block rounded bg-paper" />
}

export const ticketLink = (code: string) => `${window.location.origin}/ticket/${code}`

export function TicketCard({ t, noQr }: { t: EventTicket; noQr?: boolean }) {
  return (
    <div className={cx('flex overflow-hidden rounded-xl border bg-white', t.status === 'Valid' ? 'border-line' : 'border-line opacity-70')}>
      <div className="min-w-0 flex-1 p-4">
        <p className="text-xs font-semibold text-accent uppercase">Ticket {t.number}</p>
        <p className="font-bold">{t.event}</p>
        <p className="mt-1 text-sm">{showLabel(t.show)}{t.gatesOpen ? ` · gates ${t.gatesOpen}` : ''}</p>
        <p className="text-sm text-muted">{[t.venue, t.city].filter(Boolean).join(', ')}</p>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-lg font-bold text-brand">{t.seatLabel}{t.child && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800 uppercase" data-ticket-child>{childLabel(t.childAge)}</span>}</p>
        {t.holder && <p className="text-xs text-muted">{t.holder}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={t.status === 'Valid' ? 'green' : t.status === 'Used' ? 'gray' : 'red'}>{t.status === 'Used' ? `Used ${t.checkedInAt ? new Date(t.checkedInAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''}` : t.status}</Badge>
          <span className="font-mono text-xs text-muted">{t.code}</span>
          <a href={`/ticket/${t.code}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brand underline">Open / print</a>
        </div>
      </div>
      {!noQr && <div className="flex items-center border-l border-dashed border-line bg-paper/50 p-3"><TicketQr value={ticketLink(t.code)} size={112} /></div>}
    </div>
  )
}

/** One QR for the whole booking (13 Dec 2026): the gate ticks who is here; the others come in later with the same QR. */
export function GroupTicketCard({ code, tickets }: { code: string; tickets: EventTicket[] }) {
  const t = tickets[0]
  const used = tickets.filter((x) => x.status === 'Used').length
  const kids = tickets.filter((x) => x.child).length
  return (
    <div className="flex overflow-hidden rounded-xl border-2 border-brand/30 bg-white" data-group-ticket>
      <div className="min-w-0 flex-1 p-4">
        <p className="text-xs font-semibold text-accent uppercase">Group ticket · {tickets.length} people{kids ? ` (${kids} child${kids > 1 ? 'ren' : ''})` : ''}</p>
        <p className="font-bold">{t.event}</p>
        <p className="mt-1 text-sm">{showLabel(t.show)}{t.gatesOpen ? ` · gates ${t.gatesOpen}` : ''}</p>
        <p className="text-sm text-muted">{[t.venue, t.city].filter(Boolean).join(', ')}</p>
        <p className="mt-2 text-sm">One QR for everyone on this booking. Those who arrive late show the same QR: the gate admits only who is there.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={used === tickets.length ? 'gray' : 'green'}>{used ? `${used} of ${tickets.length} in` : 'Valid'}</Badge>
          <span className="font-mono text-xs text-muted">{code}</span>
          <a href={`/ticket/${code}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brand underline">Open / print</a>
        </div>
      </div>
      <div className="flex items-center border-l border-dashed border-line bg-paper/50 p-3"><TicketQr value={ticketLink(code)} size={128} /></div>
    </div>
  )
}

export function TicketList({ load, emptyText = 'E-tickets appear here once the booking is confirmed.' }: { load: () => Promise<EventTicket[]>; emptyText?: string }) {
  const q = useQuery({ queryKey: ['event-tickets', load.toString()], queryFn: load })
  if (q.isLoading) return <p className="text-sm text-muted">Loading tickets…</p>
  if (!q.data?.length) return <p className="text-sm text-muted">{emptyText}</p>
  const group = q.data[0].groupCode
  const groupOnly = !!group && q.data[0].entry === 'Group'
  return (
    <div className="space-y-3">
      {group && <GroupTicketCard code={group} tickets={q.data} />}
      {groupOnly && <p className="text-xs text-muted">The tickets of this booking (entry with the group QR above):</p>}
      <div className="grid gap-3 lg:grid-cols-2">{q.data.map((t) => <TicketCard key={t.code} t={t} noQr={groupOnly} />)}</div>
    </div>
  )
}

// ---------------- Seller: section designer ----------------
const isoLocal = (days: number, h: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(h).padStart(2, '0')}:00` }
const sec = (id: string, name: string, kind: SectionKind, color: string, x: number, y: number, w: number, h: number, price: number, extra: Partial<EventSection> = {}): EventSection =>
  ({ id, name, kind, color, x, y, w, h, price, rows: 0, seatsPerRow: 0, curved: false, firstRow: 'A', aisleAfter: [], blocked: [], wheelchair: [], capacity: 0, tables: 0, seatsPerTable: 0, note: '', rotate: 0, arc: 0, taper: 0, shape: null, ...extra })
const seated = (rows: number, seatsPerRow: number, extra: Partial<EventSection> = {}): Partial<EventSection> => ({ rows, seatsPerRow, ...extra })
type StageSet = Pick<EventInfo, 'stageX' | 'stageY' | 'stageW' | 'stageRound' | 'stage'>
export interface VenueTemplate { key: string; label: string; kind: string; group: 'Auditorium layouts' | 'Other venues'; hint: string; sections: () => EventSection[]; stage?: Partial<StageSet> }
const [O, P, T, G, Gr, Pk, Sl] = PALETTE

/** Ready layouts: the 18 auditorium shapes (owner, 20 Nov 2026) and other venues. The seller adjusts sizes, prices and positions after picking one. */
export const TEMPLATES: VenueTemplate[] = [
  { key: 'fan', label: 'Fan-shaped', kind: 'Auditorium', group: 'Auditorium layouts', hint: 'Rows widen towards the back on gentle arcs', sections: () => [
    sec('S1', 'Front orchestra', 'Seated', O, 22, 8, 56, 10, 1500, seated(5, 14, { arc: 60, taper: 2 })),
    sec('S2', 'Rear orchestra', 'Seated', P, 8, 40, 84, 10, 1000, seated(7, 26, { arc: 60, taper: 2, firstRow: 'F' }))] },
  { key: 'reverse-fan', label: 'Reverse fan-shaped', kind: 'Auditorium', group: 'Auditorium layouts', hint: 'Widest near the stage, narrowing to the back', sections: () => [
    sec('S1', 'Stalls', 'Seated', P, 6, 8, 88, 10, 1200, seated(12, 34, { taper: -2, aisleAfter: [9, 25] }))] },
  { key: 'horseshoe', label: 'Horseshoe-shaped', kind: 'Theatre', group: 'Auditorium layouts', hint: 'Curved stalls with side boxes wrapping round', sections: () => [
    sec('S1', 'Stalls', 'Seated', P, 22, 9, 56, 10, 1200, seated(8, 18, { arc: 110, taper: 1 })),
    sec('S2', 'Left boxes', 'Seated', T, 0, 20, 26, 10, 1800, seated(3, 12, { rotate: 62 })),
    sec('S3', 'Right boxes', 'Seated', T, 74, 20, 26, 10, 1800, seated(3, 12, { rotate: -62 })),
    sec('S4', 'Dress circle', 'Seated', O, 12, 62, 76, 10, 900, seated(4, 30, { arc: 120, firstRow: 'A' }))] },
  { key: 'u', label: 'U-shaped', kind: 'Hall', group: 'Auditorium layouts', hint: 'Seating on three sides around a central floor', sections: () => [
    sec('S1', 'Left side', 'Seated', T, 0, 22, 30, 10, 900, seated(4, 14, { rotate: 90 })),
    sec('S2', 'Right side', 'Seated', T, 70, 22, 30, 10, 900, seated(4, 14, { rotate: -90 })),
    sec('S3', 'Floor', 'Standing', O, 27, 12, 46, 18, 1200, { capacity: 300, shape: 'Rounded' }),
    sec('S4', 'Back stand', 'Seated', P, 22, 52, 56, 10, 700, seated(5, 22))] },
  { key: 'l', label: 'L-shaped', kind: 'Hall', group: 'Auditorium layouts', hint: 'Main block plus a side wing at right angles', sections: () => [
    sec('S1', 'Main block', 'Seated', P, 6, 9, 62, 10, 1000, seated(10, 22, { aisleAfter: [11] })),
    sec('S2', 'Side wing', 'Seated', T, 64, 20, 36, 10, 800, seated(5, 14, { rotate: -90 }))] },
  { key: 't', label: 'T-shaped', kind: 'Hall', group: 'Auditorium layouts', hint: 'Wide block across the stage, deep block behind', sections: () => [
    sec('S1', 'Front cross', 'Seated', O, 4, 9, 92, 10, 1400, seated(4, 38, { aisleAfter: [10, 28] })),
    sec('S2', 'Centre stem', 'Seated', P, 30, 30, 40, 10, 900, seated(10, 16, { firstRow: 'E', aisleAfter: [8] }))] },
  { key: 'y', label: 'Y-shaped', kind: 'Hall', group: 'Auditorium layouts', hint: 'Two angled arms meeting a central stem', sections: () => [
    sec('S1', 'Left arm', 'Seated', T, 3, 12, 38, 10, 1100, seated(6, 14, { rotate: 28 })),
    sec('S2', 'Right arm', 'Seated', T, 59, 12, 38, 10, 1100, seated(6, 14, { rotate: -28 })),
    sec('S3', 'Stem', 'Seated', P, 32, 46, 36, 10, 800, seated(8, 14))], stage: { stageX: 36, stageW: 28 } },
  { key: 'v', label: 'V-shaped', kind: 'Hall', group: 'Auditorium layouts', hint: 'Two blocks angled in a V towards the stage', sections: () => [
    sec('S1', 'Left wing', 'Seated', P, 4, 14, 44, 10, 1000, seated(8, 16, { rotate: 22 })),
    sec('S2', 'Right wing', 'Seated', P, 52, 14, 44, 10, 1000, seated(8, 16, { rotate: -22 }))], stage: { stageX: 38, stageW: 24 } },
  { key: 'wedge', label: 'Wedge-shaped', kind: 'Auditorium', group: 'Auditorium layouts', hint: 'Straight rows fanning out to a wide back', sections: () => [
    sec('S1', 'Wedge', 'Seated', P, 8, 9, 84, 10, 1000, seated(12, 10, { taper: 3 }))], stage: { stageX: 38, stageW: 24 } },
  { key: 'bowl', label: 'Bowl-shaped', kind: 'Stadium', group: 'Auditorium layouts', hint: 'Seats wrapping round a central floor', sections: () => [
    sec('S1', 'Floor', 'Standing', O, 33, 12, 34, 22, 2500, { capacity: 800, shape: 'Ellipse' }),
    sec('S2', 'Lower bowl', 'Seated', P, 6, 10, 88, 10, 1500, seated(7, 34, { arc: 200 }))], stage: { stageX: 42, stageW: 16, stageY: 4 } },
  { key: 'amphitheatre', label: 'Amphitheatre-shaped', kind: 'Open ground', group: 'Auditorium layouts', hint: 'Semicircular tiers rising around the stage', sections: () => [
    sec('S1', 'Cavea', 'Seated', Gr, 6, 4, 88, 10, 800, seated(10, 16, { arc: 180, taper: 3 }))], stage: { stageX: 41, stageW: 18, stageY: 3, stageRound: true } },
  { key: 'arena', label: 'Arena-shaped', kind: 'Stadium', group: 'Auditorium layouts', hint: 'Stands on all four sides of a central stage', sections: () => [
    sec('S1', 'North stand', 'Seated', T, 25, 2, 50, 10, 1500, seated(4, 24, { rotate: 180 })),
    sec('S2', 'Floor', 'Standing', O, 31, 27, 38, 18, 3000, { capacity: 1200, shape: 'Rounded' }),
    sec('S3', 'West stand', 'Seated', P, 0, 33, 28, 10, 1200, seated(4, 16, { rotate: 90 })),
    sec('S4', 'East stand', 'Seated', P, 72, 33, 28, 10, 1200, seated(4, 16, { rotate: -90 })),
    sec('S5', 'South stand', 'Seated', T, 25, 52, 50, 10, 1500, seated(4, 24))], stage: { stageX: 43, stageW: 14, stageY: 32, stageRound: true, stage: 'Ring' } },
  { key: 'courtyard', label: 'Courtyard-shaped', kind: 'Theatre', group: 'Auditorium layouts', hint: 'Standing yard with galleries on three sides', sections: () => [
    sec('S1', 'The yard', 'Standing', O, 30, 11, 40, 22, 600, { capacity: 400 }),
    sec('S2', 'Left gallery', 'Seated', T, 2, 22, 30, 10, 1100, seated(3, 16, { rotate: 90 })),
    sec('S3', 'Right gallery', 'Seated', T, 68, 22, 30, 10, 1100, seated(3, 16, { rotate: -90 })),
    sec('S4', 'Back gallery', 'Seated', P, 20, 52, 60, 10, 900, seated(3, 30))] },
  { key: 'butterfly', label: 'Butterfly-shaped', kind: 'Auditorium', group: 'Auditorium layouts', hint: 'Two curved wings either side of a centre aisle', sections: () => [
    sec('S1', 'Left wing', 'Seated', P, 3, 12, 46, 10, 1000, seated(9, 14, { arc: 50, taper: 1, rotate: 10 })),
    sec('S2', 'Right wing', 'Seated', P, 51, 12, 46, 10, 1000, seated(9, 14, { arc: 50, taper: 1, rotate: -10 }))] },
  { key: 'dumbbell', label: 'Dumbbell-shaped', kind: 'Hall', group: 'Auditorium layouts', hint: 'Two rounded seating areas joined by a narrow middle', sections: () => [
    sec('S1', 'Front lobe', 'Seated', O, 18, 8, 64, 10, 1400, seated(5, 20, { arc: 130 })),
    sec('S2', 'Neck', 'Seated', Sl, 38, 34, 24, 10, 900, seated(4, 8, { firstRow: 'F' })),
    sec('S3', 'Back lobe', 'Seated', P, 18, 50, 64, 10, 1000, seated(5, 20, { arc: 130, firstRow: 'J' }))] },
  { key: 'crescent', label: 'Crescent-shaped', kind: 'Auditorium', group: 'Auditorium layouts', hint: 'A few long rows on a wide crescent', sections: () => [
    sec('S1', 'Crescent', 'Seated', P, 4, 8, 92, 10, 1000, seated(4, 40, { arc: 150, aisleAfter: [10, 20, 30] }))] },
  { key: 'kidney', label: 'Kidney-shaped', kind: 'Club', group: 'Auditorium layouts', hint: 'Kidney floor with two uneven curved seating banks', sections: () => [
    sec('S1', 'Dance floor', 'Standing', O, 24, 11, 52, 20, 1500, { capacity: 500, shape: 'Kidney' }),
    sec('S2', 'Long bank', 'Seated', P, 6, 36, 56, 10, 1200, seated(4, 18, { arc: 100, rotate: 6 })),
    sec('S3', 'Short bank', 'Seated', T, 62, 34, 34, 10, 1200, seated(4, 10, { arc: 90, rotate: -12 }))] },
  { key: 'freeform', label: 'Freeform / organic', kind: 'Other', group: 'Auditorium layouts', hint: 'Mixed blocks, angles, tables and a rounded zone: drag to taste', sections: () => [
    sec('S1', 'Main bank', 'Seated', P, 12, 9, 48, 10, 1200, seated(8, 16, { arc: 40, rotate: 6 })),
    sec('S2', 'Side bank', 'Seated', T, 62, 12, 34, 10, 1000, seated(5, 10, { rotate: -32 })),
    sec('S3', 'Lounge tables', 'Tables', G, 62, 44, 34, 20, 2500, { tables: 6, seatsPerTable: 6 }),
    sec('S4', 'Garden', 'Standing', Gr, 6, 48, 40, 18, 600, { capacity: 250, shape: 'Rounded' })] },
  { key: 'auditorium', label: 'Classic auditorium', kind: 'Auditorium', group: 'Other venues', hint: 'Premium, stalls and balcony', sections: () => [
    sec('S1', 'Premium', 'Seated', O, 18, 9, 64, 20, 1500, seated(5, 20, { curved: true, aisleAfter: [5, 15] })),
    sec('S2', 'Stalls', 'Seated', P, 10, 32, 80, 30, 1000, seated(10, 26, { curved: true, firstRow: 'F', aisleAfter: [7, 19] })),
    sec('S3', 'Balcony', 'Seated', T, 8, 68, 84, 24, 600, seated(6, 28, { curved: true, aisleAfter: [9, 19] }))] },
  { key: 'hall', label: 'Banquet hall', kind: 'Hall', group: 'Other venues', hint: 'Round tables and a bar area', sections: () => [
    sec('S1', 'VIP tables', 'Tables', G, 20, 9, 60, 22, 3000, { tables: 6, seatsPerTable: 8 }),
    sec('S2', 'Tables', 'Tables', P, 8, 36, 84, 34, 1800, { tables: 14, seatsPerTable: 8 }),
    sec('S3', 'Standing (bar)', 'Standing', T, 8, 80, 84, 12, 800, { capacity: 150 })] },
  { key: 'ground', label: 'Open ground', kind: 'Open ground', group: 'Other venues', hint: 'Fan pit, VIP deck and general admission', sections: () => [
    sec('S1', 'Fan pit', 'Standing', O, 25, 9, 50, 16, 3000, { capacity: 500 }),
    sec('S2', 'VIP deck', 'Tables', G, 3, 9, 20, 40, 6000, { tables: 10, seatsPerTable: 6 }),
    sec('S3', 'General admission', 'Standing', P, 25, 30, 72, 50, 1500, { capacity: 3000 })] },
  { key: 'stadium', label: 'Stadium', kind: 'Stadium', group: 'Other venues', hint: 'Floor plus three stands', sections: () => [
    sec('S1', 'Floor', 'Standing', O, 30, 10, 40, 30, 4000, { capacity: 2000 }),
    sec('S2', 'West stand', 'Seated', P, 2, 10, 26, 40, 2000, seated(12, 14)),
    sec('S3', 'East stand', 'Seated', P, 72, 10, 26, 40, 2000, seated(12, 14)),
    sec('S4', 'South stand', 'Seated', T, 10, 60, 80, 30, 1200, seated(10, 40, { aisleAfter: [10, 20, 30] }))] },
]
void Pk

export function newEvent(): EventInfo {
  return {
    eventType: 'Concert', organiser: '', venueName: '', venueAddress: '', city: '', venueKind: 'Auditorium', stage: 'Stage',
    sections: TEMPLATES.find((t) => t.key === 'auditorium')!.sections(), shows: [{ id: '', start: isoLocal(30, 19), gatesOpen: '18:00', ends: '22:00' }],
    language: '', ageLimit: '', duration: '', lineUp: [], schedule: [], highlights: [], goodToKnow: [], faqs: [],
    maxPerOrder: 10, holdMinutes: 10, channels: { portalB2C: true, portalB2B: true, api: true },
  }
}

const lines = (l?: string[] | null) => (l ?? []).join('\n')
const toLines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const num = (s: string) => (s === '' ? null : Number(s))

function Upload1({ value, onChange, label }: { value?: string | null; onChange: (u: string | null) => void; label: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <span className="inline-flex items-center gap-2">
      {value && <img src={value} alt="" className="h-10 w-16 rounded object-cover" />}
      <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold"><Upload className="size-3.5" />{busy ? 'Uploading…' : value ? 'Replace' : label}
        <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setBusy(true); try { onChange((await api.upload(f)).url) } finally { setBusy(false) } }} />
      </label>
      {value && <button type="button" className="text-xs text-muted hover:text-red-600" onClick={() => onChange(null)}>Remove</button>}
    </span>
  )
}

function Box({ title, hint, children, right }: { title: string; hint?: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{title}</p>{hint && <p className="text-xs text-muted">{hint}</p>}</div>{right}</div>
      <div className="mt-3">{children}</div>
    </div>
  )
}

/** venueOnBasics: the listing form asks the venue, city and map pin once on Basics; the designer then only shows it. */
export function EventDesigner({ value: e, onChange, currency, venueOnBasics }: { value: EventInfo; onChange: (e: EventInfo) => void; currency: string; venueOnBasics?: string }) {
  const set = (p: Partial<EventInfo>) => onChange({ ...e, ...p })
  const [active, setActive] = useState<string | null>(e.sections[0]?.id ?? null)
  const [mode, setMode] = useState<'select' | 'block' | 'wheelchair'>('select')
  const cur = e.sections.find((s) => s.id === active) ?? null
  const setSec = (id: string, p: Partial<EventSection>) => set({ sections: e.sections.map((s) => (s.id === id ? { ...s, ...p } : s)) })
  const nextId = () => { let n = e.sections.length + 1; while (e.sections.some((s) => s.id === `S${n}`)) n++; return `S${n}` }
  const add = (kind: SectionKind) => {
    const id = nextId()
    const s = sec(id, kind === 'Standing' ? 'Standing zone' : kind === 'Tables' ? 'Tables' : 'Seats', kind, PALETTE[e.sections.length % PALETTE.length], 30, 40, 40, 16, 1000,
      kind === 'Seated' ? { rows: 5, seatsPerRow: 16 } : kind === 'Tables' ? { tables: 6, seatsPerTable: 8 } : { capacity: 200 })
    set({ sections: [...e.sections, s] }); setActive(id)
  }
  const onSeat = (id: string) => {
    if (!cur || mode === 'select') return
    const key = mode === 'block' ? 'blocked' : 'wheelchair'
    const s = e.sections.find((x) => x.id === id.split('-')[0])
    if (!s) return
    setSec(s.id, { [key]: s[key].includes(id) ? s[key].filter((x) => x !== id) : [...s[key], id] } as Partial<EventSection>)
  }
  const perShow = e.sections.reduce((n, s) => n + sellable(s), 0)
  const setShow = (k: number, p: Partial<EventShow>) => set({ shows: e.shows.map((s, j) => (j === k ? { ...s, ...p } : s)) })
  const ch = e.channels ?? { portalB2C: true, portalB2B: true, api: true }
  const [preview3d, setPreview3d] = useState(false)
  const [can3d] = useState(hasWebGl)
  return (
    <div className="space-y-4">
      <Box title="Event and venue">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Event type" value={e.eventType ?? 'Other'} onChange={(x) => set({ eventType: x.target.value })}>{EVENT_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
          <Input label="Organiser" value={e.organiser ?? ''} onChange={(x) => set({ organiser: x.target.value })} />
          <Select label="Venue type" value={e.venueKind} onChange={(x) => set({ venueKind: x.target.value })}>{VENUE_KINDS.map((t) => <option key={t}>{t}</option>)}</Select>
          {venueOnBasics != null ? (
            <div className="sm:col-span-2" data-venue-from-basics><span className="label">Venue</span>
              <p className="rounded-xl border border-line bg-paper px-3 py-2 text-sm">{venueOnBasics || 'Not set yet'} <span className="text-xs text-muted">· venue, city and map pin are set on Basics</span></p></div>
          ) : (<>
          <Input label="Venue name" value={e.venueName} onChange={(x) => set({ venueName: x.target.value })} required />
          <PlaceInput mode="city" label="City" value={e.city ?? ''} onChange={(v) => set({ city: v })} />
          <Input label="Address" value={e.venueAddress ?? ''} onChange={(x) => set({ venueAddress: x.target.value })} />
          <Input label="Latitude" type="number" step="any" value={e.latitude ?? ''} onChange={(x) => set({ latitude: num(x.target.value) })} />
          <Input label="Longitude" type="number" step="any" value={e.longitude ?? ''} onChange={(x) => set({ longitude: num(x.target.value) })} />
          </>)}
          <Input label="Stage label" value={e.stage ?? ''} onChange={(x) => set({ stage: x.target.value })} placeholder="Stage / Screen / Pitch" />
          <Input label="Language" value={e.language ?? ''} onChange={(x) => set({ language: x.target.value })} />
          <Input label="Age limit" value={e.ageLimit ?? ''} onChange={(x) => set({ ageLimit: x.target.value })} placeholder="16+" />
          <Input label="Duration" value={e.duration ?? ''} onChange={(x) => set({ duration: x.target.value })} placeholder="2 hours" />
        </div>
        <div className="mt-3"><span className="label">Banner (wide photo)</span><Upload1 value={e.banner} label="Banner" onChange={(u) => set({ banner: u })} /></div>
      </Box>

      <Box title="Seating layout" hint="Drag a section by its name to place it. Mix seated rows, banquet tables and standing zones. Pick a template to start." right={<span className="text-right text-xs text-muted"><b className="text-base text-ink">{perShow.toLocaleString('en-IN')}</b><br />tickets per show</span>}>
        <details className="mb-3 rounded-lg border border-line bg-white" open={!e.layout}>
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Layout templates{e.layout ? <span className="ml-2 font-normal text-muted">current: {TEMPLATES.find((t) => t.key === e.layout)?.label ?? e.layout}</span> : null}</summary>
          {(['Auditorium layouts', 'Other venues'] as const).map((grp) => (
            <div key={grp} className="border-t border-line px-3 py-2">
              <p className="mb-1.5 text-xs sm:text-[11px] font-semibold tracking-wide text-muted uppercase">{grp}</p>
              <div className="grid gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
                {TEMPLATES.filter((t) => t.group === grp).map((t) => (
                  <button type="button" key={t.key} title={t.hint} onClick={async () => { if (await confirmBox(`Replace the layout with the ${t.label} template?`)) { const secs = t.sections(); set({ sections: secs, venueKind: t.kind, layout: t.key, stageX: t.stage?.stageX ?? null, stageY: t.stage?.stageY ?? null, stageW: t.stage?.stageW ?? null, stageRound: t.stage?.stageRound ?? false, stage: t.stage?.stage ?? 'Stage' }); setActive(secs[0].id) } }}
                    className={cx('rounded-lg border px-2.5 py-1.5 text-left text-xs', e.layout === t.key ? 'border-brand bg-brand-light' : 'border-line hover:border-brand')}>
                    <span className="block font-semibold">{t.label}</span><span className="block text-xs sm:text-[10px] leading-tight text-muted">{t.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </details>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => add('Seated')} className="flex items-center gap-1 rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand"><Plus className="size-3" /> Seated rows</button>
          <button type="button" onClick={() => add('Tables')} className="flex items-center gap-1 rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand"><Plus className="size-3" /> Tables</button>
          <button type="button" onClick={() => add('Standing')} className="flex items-center gap-1 rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand"><Plus className="size-3" /> Standing zone</button>
          <button type="button" onClick={() => setActive('__stage')} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', active === '__stage' ? 'border-brand bg-brand text-on-brand' : 'border-line')}>Stage position</button>
          {can3d && e.sections.length > 0 && (
            <button type="button" onClick={() => setPreview3d(true)} className="ml-auto flex items-center gap-1 rounded-full border border-brand px-3 py-1 text-xs font-semibold text-brand" data-venue-3d-preview><BoxIcon className="size-3.5" /> 3D preview</button>
          )}
        </div>
        <Modal open={preview3d} onClose={() => setPreview3d(false)} title="3D preview: how buyers will see the venue" size="xl">
          {preview3d && (
            <Suspense fallback={<Loading3D height={520} />}>
              <Venue3D preview height={520} sections={e.sections} stage={e.stage} stageBox={{ x: e.stageX, y: e.stageY, w: e.stageW, round: e.stageRound }} currency={currency} prices={Object.fromEntries(e.sections.map((s) => [s.id, s.price]))} />
            </Suspense>
          )}
        </Modal>
        <div className="grid gap-4">
          <div>
            {cur && cur.kind !== 'Standing' && (
              <div className="mb-2 flex flex-wrap gap-1 text-xs">
                {(['select', 'block', 'wheelchair'] as const).map((m) => <button type="button" key={m} onClick={() => setMode(m)} className={cx('rounded-full border px-2.5 py-1 font-semibold', mode === m ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{m === 'select' ? 'Move' : m === 'block' ? 'Click seats: not for sale' : 'Click seats: wheelchair'}</button>)}
              </div>
            )}
            <VenueMap compact sections={e.sections} stage={e.stage} stageBox={{ x: e.stageX, y: e.stageY, w: e.stageW, round: e.stageRound }} currency={currency} prices={Object.fromEntries(e.sections.map((s) => [s.id, s.price]))}
              onSeat={mode === 'select' ? undefined : (id) => onSeat(id)}
              edit={{ active, onPick: (id) => { setActive(id) }, onMove: (id, x, y) => (id === '__stage' ? set({ stageX: x, stageY: y }) : setSec(id, { x, y })) }} />
          </div>
          {active === '__stage' ? (
            <div className="grid gap-2 rounded-xl bg-paper p-3 sm:grid-cols-2 [&>p]:sm:col-span-2 [&>button]:justify-self-start">
              <p className="text-sm font-bold">Stage</p>
              <p className="text-xs text-muted">Drag the stage on the map, or set it here. Top centre by default; put it in the middle for an arena.</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs"><span className="label">Left {Math.round(e.stageX ?? 28)}%</span><input type="range" min={0} max={94} value={e.stageX ?? 28} onChange={(x) => set({ stageX: Number(x.target.value) })} className="w-full accent-brand" /></label>
                <label className="text-xs"><span className="label">Width {Math.round(e.stageW ?? 44)}%</span><input type="range" min={6} max={100} value={e.stageW ?? 44} onChange={(x) => set({ stageW: Number(x.target.value) })} className="w-full accent-brand" /></label>
                <label className="text-xs"><span className="label">Down {Math.round(e.stageY ?? 1)}</span><input type="range" min={0} max={150} value={e.stageY ?? 1} onChange={(x) => set({ stageY: Number(x.target.value) })} className="w-full accent-brand" /></label>
                <label className="mt-5 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={!!e.stageRound} onChange={(x) => set({ stageRound: x.target.checked })} /> Round stage</label>
              </div>
              <button type="button" className="text-xs font-semibold text-brand" onClick={() => set({ stageX: null, stageY: null, stageW: null, stageRound: false })}>Back to top centre</button>
            </div>
          ) : cur ? (
            <div className="grid gap-2 rounded-xl bg-paper p-3 sm:grid-cols-2 [&>p]:sm:col-span-2 [&>div:first-child]:sm:col-span-2">
              <div className="flex items-center justify-between"><p className="text-sm font-bold">Section {cur.id}</p>
                <span className="flex gap-1">
                  <button type="button" title="Duplicate" onClick={() => { const id = nextId(); set({ sections: [...e.sections, { ...cur, id, name: `${cur.name} 2`, y: Math.min(90, cur.y + 6), blocked: [], wheelchair: [] }] }); setActive(id) }} className="rounded p-1 text-muted hover:text-brand"><Copy className="size-4" /></button>
                  <button type="button" title="Delete section" disabled={e.sections.length <= 1} onClick={() => { set({ sections: e.sections.filter((s) => s.id !== cur.id) }); setActive(e.sections.find((s) => s.id !== cur.id)?.id ?? null) }} className="rounded p-1 text-muted hover:text-red-600 disabled:opacity-30"><Trash2 className="size-4" /></button>
                </span>
              </div>
              <Input label="Name" value={cur.name} onChange={(x) => setSec(cur.id, { name: x.target.value })} />
              <div className="grid grid-cols-2 gap-2">
                <Select label="Kind" value={cur.kind} onChange={(x) => { const k = x.target.value as SectionKind; setSec(cur.id, { kind: k, rows: cur.rows || 5, seatsPerRow: cur.seatsPerRow || 16, tables: cur.tables || 6, seatsPerTable: cur.seatsPerTable || 8, capacity: cur.capacity || 200, blocked: [], wheelchair: [] }) }}>
                  <option value="Seated">Seated rows</option><option value="Tables">Tables</option><option value="Standing">Standing</option>
                </Select>
                <Input label={`Price (${currency})`} type="number" min={1} value={cur.price} onChange={(x) => setSec(cur.id, { price: Number(x.target.value) || 0 })} />
              </div>
              <Input label={`Child price (${currency}, optional)`} type="number" min={0} value={cur.childPrice ?? ''} data-child-price
                onChange={(x) => setSec(cur.id, { childPrice: x.target.value === '' ? null : Number(x.target.value) })} placeholder="Empty = full price" />
              {cur.kind === 'Seated' && <div className="grid grid-cols-3 gap-2">
                <Input label="Rows" type="number" min={1} max={60} value={cur.rows} onChange={(x) => setSec(cur.id, { rows: Math.max(1, Number(x.target.value) || 1), blocked: [], wheelchair: [] })} />
                <Input label="Seats / row" type="number" min={1} max={80} value={cur.seatsPerRow} onChange={(x) => setSec(cur.id, { seatsPerRow: Math.max(1, Number(x.target.value) || 1), blocked: [], wheelchair: [] })} />
                <Input label="First row" maxLength={1} value={cur.firstRow ?? 'A'} onChange={(x) => setSec(cur.id, { firstRow: x.target.value.toUpperCase() || 'A', blocked: [], wheelchair: [] })} />
              </div>}
              {cur.kind === 'Seated' && <>
                <Input label="Aisle after seat no." value={cur.aisleAfter.join(', ')} placeholder="e.g. 6, 16" onChange={(x) => setSec(cur.id, { aisleAfter: x.target.value.split(',').map((v) => Number(v.trim())).filter((n) => n > 0) })} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={cur.curved} onChange={(x) => setSec(cur.id, { curved: x.target.checked })} /> Curved rows</label>
                <RowPriceEditor sec={cur} currency={currency} onChange={(rowPrices) => setSec(cur.id, { rowPrices })} />
              </>}
              {cur.kind === 'Tables' && <div className="grid grid-cols-2 gap-2">
                <Input label="Tables" type="number" min={1} max={200} value={cur.tables} onChange={(x) => setSec(cur.id, { tables: Math.max(1, Number(x.target.value) || 1), blocked: [] })} />
                <Input label="Seats / table" type="number" min={1} max={20} value={cur.seatsPerTable} onChange={(x) => setSec(cur.id, { seatsPerTable: Math.max(1, Number(x.target.value) || 1), blocked: [] })} />
              </div>}
              {cur.kind === 'Standing' && <Input label="Capacity" type="number" min={1} value={cur.capacity} onChange={(x) => setSec(cur.id, { capacity: Math.max(1, Number(x.target.value) || 1) })} />}
              {cur.kind === 'Standing' && <Select label="Shape" value={cur.shape ?? 'Rect'} onChange={(x) => setSec(cur.id, { shape: x.target.value })}><option value="Rect">Rectangle</option><option value="Rounded">Rounded</option><option value="Ellipse">Oval</option><option value="Kidney">Kidney</option></Select>}
              {cur.kind === 'Seated' && <div className="grid grid-cols-2 gap-2">
                <label className="text-xs"><span className="label">Arc {cur.arc ?? 0}°</span><input type="range" min={0} max={300} step={5} value={cur.arc ?? 0} onChange={(x) => setSec(cur.id, { arc: Number(x.target.value) })} className="w-full accent-brand" /></label>
                <Input label="Seats added per row" type="number" min={-10} max={10} value={cur.taper ?? 0} onChange={(x) => setSec(cur.id, { taper: Math.max(-10, Math.min(10, Number(x.target.value) || 0)), blocked: [], wheelchair: [] })} />
              </div>}
              <label className="block text-xs"><span className="label">Turn {cur.rotate ?? 0}°</span><input type="range" min={-180} max={180} step={1} value={cur.rotate ?? 0} onChange={(x) => setSec(cur.id, { rotate: Number(x.target.value) })} className="w-full accent-brand" /></label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs"><span className="label">Width {cur.w}%</span><input type="range" min={6} max={100} value={cur.w} onChange={(x) => setSec(cur.id, { w: Number(x.target.value) })} className="w-full accent-brand" /></label>
                {cur.kind === 'Standing' ? <label className="text-xs"><span className="label">Height</span><input type="range" min={6} max={60} value={cur.h} onChange={(x) => setSec(cur.id, { h: Number(x.target.value) })} className="w-full accent-brand" /></label>
                  : <label className="text-xs"><span className="label">Colour</span><input type="color" value={cur.color ?? '#124e78'} onChange={(x) => setSec(cur.id, { color: x.target.value })} className="h-8 w-full rounded" /></label>}
              </div>
              {cur.kind === 'Standing' && <label className="text-xs"><span className="label">Colour</span><input type="color" value={cur.color ?? '#124e78'} onChange={(x) => setSec(cur.id, { color: x.target.value })} className="h-8 w-full rounded" /></label>}
              <Input label="Note" value={cur.note ?? ''} placeholder="e.g. Lift access" onChange={(x) => setSec(cur.id, { note: x.target.value })} />
              <p className="text-xs text-muted">{sellable(cur)} tickets{cur.blocked.length ? ` · ${cur.blocked.length} not for sale` : ''}{cur.wheelchair.length ? ` · ${cur.wheelchair.length} wheelchair` : ''}</p>
            </div>
          ) : <p className="text-sm text-muted">Click a section to edit it.</p>}
        </div>
      </Box>

      <Box title="Shows" hint="Each show has its own seats. Override a section's price for one show if needed.">
        <div className="space-y-2">
          {e.shows.map((s, k) => (
            <div key={k} className={cx('rounded-lg border border-line p-3', s.closed && 'bg-paper opacity-75')}>
              <div className="flex flex-wrap items-end gap-2">
                <Input className="w-56" label="Date and start time" type="datetime-local" value={s.start.slice(0, 16)} onChange={(x) => setShow(k, { start: x.target.value })} required />
                <Input className="w-28" label="Gates open" type="time" value={s.gatesOpen ?? ''} onChange={(x) => setShow(k, { gatesOpen: x.target.value || null })} />
                <Input className="w-28" label="Ends" type="time" value={s.ends ?? ''} onChange={(x) => setShow(k, { ends: x.target.value || null })} />
                <label className="mb-2 flex items-center gap-1.5 text-xs"><input type="checkbox" className="accent-brand" checked={!!s.closed} onChange={(x) => setShow(k, { closed: x.target.checked })} /> Stop sales</label>
                <button type="button" aria-label="Remove show" disabled={e.shows.length <= 1} onClick={() => set({ shows: e.shows.filter((_, j) => j !== k) })} className="mb-1 ml-auto rounded p-1.5 text-muted hover:text-red-600 disabled:opacity-30"><Trash2 className="size-4" /></button>
              </div>
              <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-brand">Prices for this show</summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  {e.sections.map((x) => <Input key={x.id} label={`${x.name} (default ${x.price})`} type="number" min={0} value={s.prices?.[x.id] ?? ''} onChange={(v) => { const p = { ...(s.prices ?? {}) }; if (v.target.value) p[x.id] = Number(v.target.value); else delete p[x.id]; setShow(k, { prices: p }) }} />)}
                </div>
              </details>
            </div>
          ))}
        </div>
        <button type="button" className="mt-2 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => { const last = e.shows[e.shows.length - 1]; const d = new Date(last?.start ?? isoLocal(30, 19)); d.setDate(d.getDate() + 1); const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; set({ shows: [...e.shows, { id: '', start: iso, gatesOpen: last?.gatesOpen, ends: last?.ends }] }) }}><Plus className="size-3.5" /> Add show (next day, same times)</button>
      </Box>

      <Box title="Offers and limits">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="Early bird % off" type="number" min={0} max={90} value={e.earlyBirdPercent ?? ''} onChange={(x) => set({ earlyBirdPercent: num(x.target.value) })} />
          <Input label="Early bird until" type="date" value={e.earlyBirdUntil?.slice(0, 10) ?? ''} onChange={(x) => set({ earlyBirdUntil: x.target.value || null })} />
          <span />
          <Input label="Group: from tickets" type="number" min={2} value={e.groupMin ?? ''} onChange={(x) => set({ groupMin: num(x.target.value) })} />
          <Input label="Group % off" type="number" min={0} max={90} value={e.groupPercent ?? ''} onChange={(x) => set({ groupPercent: num(x.target.value) })} />
          <span />
          <Input label="Max tickets per booking" type="number" min={1} max={50} value={e.maxPerOrder} onChange={(x) => set({ maxPerOrder: Number(x.target.value) || 10 })} />
          <Input label="Seat hold while paying (min)" type="number" min={5} max={60} value={e.holdMinutes} onChange={(x) => set({ holdMinutes: Number(x.target.value) || 10 })} />
        </div>
      </Box>

      <Box title="Children and entry at the gate" hint="Child prices are set per section (above). Each child still gets a seat and a ticket.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="Child tickets are for under (years)" type="number" min={1} max={17} value={e.childAge ?? ''} placeholder="12" data-child-age
            onChange={(x) => set({ childAge: num(x.target.value) })} disabled={!e.sections.some((x) => x.childPrice != null)} />
          <Select label="Entry at the gate" value={e.entry ?? 'Each'} onChange={(x) => set({ entry: x.target.value as EntryMode })} data-entry-mode className="sm:col-span-2">
            <option value="Each">A QR per person (each guest shows their own)</option>
            <option value="Group">One QR per booking (the group shows one code)</option>
            <option value="Both">Both (a group QR and one per person)</option>
          </Select>
        </div>
        <p className="mt-2 text-xs text-muted">Either way the gate can admit part of a booking: those who arrive late come in later with the same booking.</p>
      </Box>

      <Box title="Where to sell" hint="Explore follows the listing's visibility below. Websites and the partner API also need &quot;Allow in partner portals & API&quot;.">
        <div className="flex flex-wrap gap-4 text-sm">
          {([['portalB2C', 'Guests on websites (B2C)'], ['portalB2B', 'Sub-agents on websites (B2B)'], ['api', 'Partner API']] as const).map(([k, l]) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={ch[k]} onChange={(x) => set({ channels: { ...ch, [k]: x.target.checked } })} /> {l}</label>
          ))}
        </div>
      </Box>

      <Box title="Line-up, schedule and content">
        <div className="space-y-2">
          <p className="label">Line-up</p>
          {(e.lineUp ?? []).map((a, k) => (
            <div key={k} className="flex flex-wrap items-center gap-2">
              <input className="input w-48" placeholder="Name" value={a.name} onChange={(x) => set({ lineUp: (e.lineUp ?? []).map((y, j) => (j === k ? { ...y, name: x.target.value } : y)) })} />
              <input className="input w-40" placeholder="Role (Headliner…)" value={a.role ?? ''} onChange={(x) => set({ lineUp: (e.lineUp ?? []).map((y, j) => (j === k ? { ...y, role: x.target.value } : y)) })} />
              <Upload1 value={a.photo} label="Photo" onChange={(u) => set({ lineUp: (e.lineUp ?? []).map((y, j) => (j === k ? { ...y, photo: u } : y)) })} />
              <button type="button" aria-label="Remove" onClick={() => set({ lineUp: (e.lineUp ?? []).filter((_, j) => j !== k) })} className="rounded p-1 text-muted hover:text-red-600"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <button type="button" className="flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ lineUp: [...(e.lineUp ?? []), { name: '', role: '' }] })}><Plus className="size-3.5" /> Add artist / speaker</button>
          <p className="label mt-3">Schedule</p>
          {(e.schedule ?? []).map((x, k) => (
            <div key={k} className="flex items-center gap-2">
              <input className="input w-28" type="time" value={x.time} onChange={(v) => set({ schedule: (e.schedule ?? []).map((y, j) => (j === k ? { ...y, time: v.target.value } : y)) })} />
              <input className="input flex-1" placeholder="What happens" value={x.title} onChange={(v) => set({ schedule: (e.schedule ?? []).map((y, j) => (j === k ? { ...y, title: v.target.value } : y)) })} />
              <button type="button" aria-label="Remove" onClick={() => set({ schedule: (e.schedule ?? []).filter((_, j) => j !== k) })} className="rounded p-1 text-muted hover:text-red-600"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <button type="button" className="flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ schedule: [...(e.schedule ?? []), { time: '19:00', title: '' }] })}><Plus className="size-3.5" /> Add schedule item</button>
          <div className="grid gap-3 pt-2 sm:grid-cols-2">
            <Textarea label="Highlights (one per line)" rows={3} value={lines(e.highlights)} onChange={(x) => set({ highlights: x.target.value.split('\n') })} onBlur={(x) => set({ highlights: toLines(x.target.value) })} />
            <Textarea label="Good to know (one per line)" rows={3} value={lines(e.goodToKnow)} onChange={(x) => set({ goodToKnow: x.target.value.split('\n') })} onBlur={(x) => set({ goodToKnow: toLines(x.target.value) })} />
          </div>
          <p className="label mt-2">FAQs</p>
          {(e.faqs ?? []).map((f, k) => (
            <div key={k} className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
              <input className="input" placeholder="Question" value={f.question} onChange={(x) => set({ faqs: (e.faqs ?? []).map((y, j) => (j === k ? { ...y, question: x.target.value } : y)) })} />
              <input className="input" placeholder="Answer" value={f.answer} onChange={(x) => set({ faqs: (e.faqs ?? []).map((y, j) => (j === k ? { ...y, answer: x.target.value } : y)) })} />
              <button type="button" aria-label="Remove" onClick={() => set({ faqs: (e.faqs ?? []).filter((_, j) => j !== k) })} className="rounded p-1 text-muted hover:text-red-600"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <button type="button" className="flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => set({ faqs: [...(e.faqs ?? []), { question: '', answer: '' }] })}><Plus className="size-3.5" /> Add FAQ</button>
        </div>
      </Box>
    </div>
  )
}

/**
 * "Choose your seats" (2 Dec 2026: "need a good focus, some places it's showing hidden"): brings the seat picker (show + seat map) into
 * view just below whatever sticks to the top (site header, preview bar), in the page or inside a booking window, and lights it up briefly.
 */
export function focusSeatPicker(delay = 60) {
  window.setTimeout(() => {
    const el = document.querySelector<HTMLElement>('[data-seat-picker]') ?? document.getElementById('book-box')
    if (!el) return
    const stuck = [...document.querySelectorAll<HTMLElement>('header, [data-mini-preview]')]
      .filter((h) => { const p = getComputedStyle(h).position; return p === 'sticky' || p === 'fixed' || !!h.closest('header[style], .sticky') })
      .map((h) => h.getBoundingClientRect().bottom).filter((b) => b > 0 && b < innerHeight / 2)
    el.style.scrollMarginTop = `${Math.max(16, ...stuck) + 12}px`
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    el.setAttribute('data-seat-focus', 'on')
    window.setTimeout(() => el.removeAttribute('data-seat-focus'), 2600)
    // The seat map then opens over the whole screen (EventBooker listens; not in automated browsers).
    window.dispatchEvent(new Event('eg-seats-full'))
  }, delay)
}


/**
 * Row prices inside a seated section (owner, 18 Dec 2026: "seat based price"): a price box per row, empty = the section price. "Same price
 * for rows … to …" fills a run of rows at once (front rows dearer, back rows cheaper).
 */
function RowPriceEditor({ sec, currency, onChange }: { sec: EventSection; currency: string; onChange: (p: Record<string, number> | null) => void }) {
  const rows = Array.from({ length: sec.rows }, (_, k) => rowLabel(sec.firstRow, k))
  const own = sec.rowPrices ?? {}
  const count = Object.keys(own).filter((r) => rows.includes(r)).length
  const [open, setOpen] = useState(count > 0)
  const [from, setFrom] = useState(rows[0] ?? 'A'), [to, setTo] = useState(rows[Math.min(2, rows.length - 1)] ?? 'A'), [amt, setAmt] = useState('')
  const put = (next: Record<string, number>) => { const keep = Object.fromEntries(Object.entries(next).filter(([r, v]) => rows.includes(r) && v > 0 && v !== sec.price)); onChange(Object.keys(keep).length ? keep : null) }
  const fill = () => {
    const a = rows.indexOf(from), b = rows.indexOf(to), v = Number(amt)
    if (a < 0 || b < 0 || !(v > 0)) return
    const next = { ...own }
    for (let k = Math.min(a, b); k <= Math.max(a, b); k++) next[rows[k]] = v
    put(next)
  }
  return (
    <div className="sm:col-span-2 rounded-lg border border-line bg-white p-2" data-row-price-editor>
      <button type="button" className="flex w-full items-center justify-between text-left text-sm font-semibold" onClick={() => setOpen(!open)}>
        <span>Price by row <span className="font-normal text-muted">({count ? `${count} row${count > 1 ? 's' : ''} with their own price` : 'optional: every row at the section price'})</span></span>
        <ChevronDown className={cx('size-4 transition', open && 'rotate-180')} />
      </button>
      {open && <div className="mt-2 space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs"><span className="block text-muted">Rows</span><select className="input py-1" value={from} onChange={(e) => setFrom(e.target.value)} data-row-from>{rows.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="text-xs"><span className="block text-muted">to</span><select className="input py-1" value={to} onChange={(e) => setTo(e.target.value)} data-row-to>{rows.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="text-xs"><span className="block text-muted">Price ({currency})</span><input className="input w-28 py-1" type="number" min={1} value={amt} onChange={(e) => setAmt(e.target.value)} data-row-amount /></label>
          <button type="button" className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand" onClick={fill} data-row-apply>Set these rows</button>
          {count > 0 && <button type="button" className="text-xs font-semibold text-red-700 underline" onClick={() => onChange(null)}>All rows at the section price</button>}
        </div>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {rows.map((r) => (
            <label key={r} className="flex items-center gap-1 text-xs"><span className="w-6 shrink-0 text-right font-semibold">{r}</span>
              <input className="input w-full py-1" type="number" min={1} placeholder={String(sec.price || '')} value={own[r] ?? ''} data-row-price={r}
                onChange={(e) => { const next = { ...own }; if (e.target.value === '') delete next[r]; else next[r] = Number(e.target.value); put(next) }} /></label>
          ))}
        </div>
        <p className="text-xs text-muted">Empty = the section price ({money(sec.price || 0, currency)}). Row {rows[0]} is nearest the stage. A show with its own section price moves every row by the same amount.</p>
      </div>}
    </div>
  )
}
