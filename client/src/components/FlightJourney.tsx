import { Clock, Plane } from 'lucide-react'
import { cx } from './ui'

/**
 * Connecting flights (owner, 26 Nov 2026: "build the connection section; need stops, at least 2 connections"): one flight of a journey as
 * stored on the listing (attribute `legs`, and `returnLegs` on a round trip) and sent by search / booking (server `FlightLeg`). Times are local
 * to each airport; departDay / arriveDay count from the journey's first day (for the +1 marks); layoverMin = the wait before this flight.
 */
export interface FlightLeg {
  flightNumber?: string | null; airline?: string | null; from?: string | null; to?: string | null; departTime?: string | null; arriveTime?: string | null
  arriveDayOffset?: number; aircraft?: string | null; departDayOffset?: number | null; departDay?: number; arriveDay?: number; durationMin?: number | null; layoverMin?: number | null
}

export const MAX_CONNECTIONS = 3

/** A booking's service details without the journey text (shown as its own list where the legs are known). */
export const withoutJourney = (text?: string | null) => (text ?? '').split(' · ').filter((p) => !/^(Journey|Return): /.test(p)).join(' · ')

/** The legs of a listing / booking: a JSON text (listing attribute) or an array; null when non-stop. */
export function parseLegs(v: unknown): FlightLeg[] | null {
  let x = v
  if (typeof v === 'string') { if (!v.trim()) return null; try { x = JSON.parse(v) } catch { return null } }
  return Array.isArray(x) && x.length > 1 ? (x as FlightLeg[]) : null
}

/** "Dubai (DXB)" → "DXB". */
export const codeOf = (place?: string | null) => place?.match(/\(([A-Za-z]{3})\)/)?.[1]?.toUpperCase() ?? (/^\s*[A-Za-z]{3}\s*$/.test(place ?? '') ? place!.trim().toUpperCase() : place ?? '')
/** "Dubai (DXB)" → "Dubai". */
export const cityOf = (place?: string | null) => (place ?? '').replace(/\s*\([A-Za-z]{3}\)\s*/, '').trim() || codeOf(place)
export const fmtMin = (m?: number | null) => (m == null ? '' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`)
export const stopsText = (n: number) => (n <= 0 ? 'Non-stop' : n === 1 ? '1 stop' : `${n} stops`)

interface SegLike { stops: string; legs?: FlightLeg[] | null }
/** Number of stops: the legs, else the stops text ("Non-stop", "1 stop (DXB)", "2+ stops"). */
export function stopsCount(s: SegLike): number {
  if (s.legs && s.legs.length > 1) return s.legs.length - 1
  if (/non/i.test(s.stops)) return 0
  const n = Number(s.stops.match(/\d+/)?.[0])
  return Number.isFinite(n) ? n : 0
}
/** Via airports: from the legs, or "1 stop (DXB)" on API fares. */
export function viaCodes(s: SegLike): string[] {
  if (s.legs && s.legs.length > 1) return s.legs.slice(1).map((l) => codeOf(l.from)).filter(Boolean)
  return (s.stops.match(/\(([A-Z]{3}(?:\s*,\s*[A-Z]{3})*)\)/)?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean)
}
/** "1 stop · DXB 2h 15m" / "2 stops · DXB, LHR" / the plain stops text. */
export function stopsSummary(s: SegLike): string {
  const legs = s.legs && s.legs.length > 1 ? s.legs : null
  if (!legs) return s.stops
  const n = legs.length - 1
  return n === 1 ? `1 stop · ${codeOf(legs[1].from)}${legs[1].layoverMin != null ? ` ${fmtMin(legs[1].layoverMin)}` : ''}` : `${stopsText(n)} · ${legs.slice(1).map((l) => codeOf(l.from)).join(', ')}`
}

const Day = ({ d }: { d?: number }) => (d ? <sup className="ml-0.5 text-[10px] font-semibold text-accent">{d > 0 ? `+${d}` : d}</sup> : null)

/** Every flight of a connecting journey with the change of planes between them. */
export function FlightJourney({ legs, title, className, compact }: { legs: FlightLeg[]; title?: string; className?: string; compact?: boolean }) {
  return (
    <div className={cx('text-sm', className)} data-journey>
      {title && <p className="mb-1 text-xs font-semibold text-muted uppercase">{title}</p>}
      <ol className="space-y-1">
        {legs.map((l, k) => (
          <li key={k}>
            {l.layoverMin != null && (
              <p className="my-1 flex items-center gap-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900" data-layover>
                <Clock className="size-3.5 shrink-0" /> Change planes in <b>{cityOf(l.from)} ({codeOf(l.from)})</b> · layover {fmtMin(l.layoverMin)}
              </p>
            )}
            <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md border border-line bg-white px-2', compact ? 'py-1' : 'py-1.5')} data-leg>
              <span className="flex items-center gap-1 font-semibold"><Plane className="size-3.5 text-brand" />{[l.airline, l.flightNumber].filter(Boolean).join(' ') || `Flight ${k + 1}`}</span>
              <span className="whitespace-nowrap">
                <b>{codeOf(l.from)}</b> {l.departTime ?? '--:--'}<Day d={l.departDay} /> → <b>{codeOf(l.to)}</b> {l.arriveTime ?? '--:--'}<Day d={l.arriveDay} />
              </span>
              {!compact && <span className="text-xs text-muted">{[cityOf(l.from) + ' → ' + cityOf(l.to), fmtMin(l.durationMin), l.aircraft].filter(Boolean).join(' · ')}</span>}
              {compact && l.durationMin != null && <span className="text-xs text-muted">{fmtMin(l.durationMin)}</span>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}
