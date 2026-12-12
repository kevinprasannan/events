import type { BookingStatus, ConnectionStatus, InventoryStatus, PlanTier, RequestStatus, Visibility } from './types'
import { brand } from './brand'

export function money(value: number | null | undefined, currency = 'INR') {
  if (value === null || value === undefined) return '—'
  try {
    // 0 or 2 decimals, never one (₹26,239.50, not ₹26,239.5; whole amounts stay ₹26,239).
    const whole = Math.abs(value - Math.round(value)) < 0.005
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: whole ? 0 : 2, minimumFractionDigits: whole ? 0 : 2 }).format(value)
  } catch {
    return `${currency} ${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
  }
}

/**
 * Server times are UTC moments sent without a zone ("2026-11-23T06:15:43.6"): read them as UTC so each viewer sees their own clock
 * (India, UAE, USA). Plain dates ("2026-12-15T00:00:00", travel dates) stay that calendar date for everyone.
 */
export function parseServerDate(value: string): Date {
  const hasZone = /[zZ]|[+-]\d\d:\d\d$/.test(value)
  const plainDate = /^\d{4}-\d\d-\d\d(T00:00(:00(\.0+)?)?)?$/.test(value)
  return new Date(hasZone || plainDate ? value : value + 'Z')
}

export function date(value?: string | null, withTime = false) {
  if (!value) return '—'
  const d = parseServerDate(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

/** Turns an ISO date into the value an <input type="date"> expects. */
export const toDateInput = (value?: string | null) => (value ? value.slice(0, 10) : '')

/** Default plan names (EventGaruda: one ladder, event wording); admin renames them on Plan pricing. */
export const DEFAULT_PLAN_NAMES: Record<PlanTier, string> = { Basic: 'Starter', BasicPlus: 'Pro', Premium: 'Partner', PremiumPlus: 'Network', PremiumPlusApi: 'Network API' }
/** PLAN_NAMES[tier] = the name people see, from the brand setting's plan names (live, read on every use). */
export const PLAN_NAMES = Object.defineProperties({} as Record<PlanTier, string>, Object.fromEntries(
  (Object.keys(DEFAULT_PLAN_NAMES) as PlanTier[]).map((t) => [t, { enumerable: true, get: () => brand().planNames?.[t] || DEFAULT_PLAN_NAMES[t] }])))
export const planName = (t: PlanTier | string | null | undefined) => (t ? PLAN_NAMES[t as PlanTier] ?? String(t) : '')
/** [tier, name] for every plan, lowest first; the name is read live (a rename shows at once). */
export const PLAN_PAIRS: [PlanTier, string][] = (Object.keys(DEFAULT_PLAN_NAMES) as PlanTier[]).map((t) => {
  const pair = [t, ''] as [PlanTier, string]
  Object.defineProperty(pair, 1, { enumerable: true, get: () => PLAN_NAMES[t] })
  return pair
})

export const TIER_LABELS: Record<'Own' | 'MyAgent' | 'Handshake' | 'Open', string> = {
  Own: 'Mine',
  MyAgent: 'My agent',
  Handshake: 'Handshake',
  Open: 'Open network',
}

export const VISIBILITY_LABELS: Record<Visibility, string> = {
  Private: 'Private (in-house)',
  SelectedAgents: 'Selected agents',
  Marketplace: 'All agents',
}

type Tone = 'green' | 'amber' | 'red' | 'gray' | 'brand' | 'blue'

export const statusTone: Record<BookingStatus | ConnectionStatus | InventoryStatus | RequestStatus | "Open" | "Closed", Tone> = {
  Pending: 'amber',
  Confirmed: 'green',
  Rejected: 'red',
  Cancelled: 'gray',
  Accepted: 'green',
  Blocked: 'red',
  Draft: 'gray',
  Active: 'green',
  Paused: 'amber',
  SoldOut: 'blue',
  Expired: 'gray',
  Approved: 'green',
  Open: 'amber',
  Closed: 'gray',
}

export const statusLabel = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2')

/** Date and time for values stored in UTC (the API may omit the "Z"). Shown in the viewer's local time. */
export function dateTime(value?: string | null) {
  if (!value) return '—'
  const d = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : value + 'Z')
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** Today as yyyy-mm-dd in the viewer's own time zone (date inputs' min). */
export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The dates a listing can be booked on: not in the past, inside its start - end (yyyy-mm-dd, or undefined when open). */
export function bookableRange(start?: string | null, end?: string | null): { min: string; max?: string } {
  const today = todayIso()
  const s = start?.slice(0, 10), e = end?.slice(0, 10)
  return { min: s && s > today ? s : today, max: e && e >= today ? e : e ? today : undefined }
}

const PLURALS: Record<string, string> = { pax: 'pax', child: 'children', person: 'people', search: 'searches', bus: 'buses', class: 'classes', thing: 'things', entry: 'entries', 'day left': 'days left' }
/** "1 day", "3 days", "2 pax", "2 children": a count with the right word (no more "day(s)"). */
export function plural(n: number | null | undefined, one: string, many?: string): string {
  const k = n ?? 0
  return `${k} ${k === 1 ? one : many ?? PLURALS[one] ?? (/(s|x|ch|sh)$/.test(one) ? one + 'es' : /[^aeiou]y$/.test(one) ? one.slice(0, -1) + 'ies' : one + 's')}`
}
