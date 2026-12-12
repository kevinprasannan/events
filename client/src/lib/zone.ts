import { useQuery } from '@tanstack/react-query'
import { api } from './api'

/**
 * Work time zone (23 Nov 2026: "CRM follow-up, interzone"; chose agency time, the customer's time and staff zones): CRM follow-ups and the
 * to-do are entered and shown on the person's work clock: a staff login's own zone, else the agency's (My Profile → Time zone), labelled
 * ("18:00 Dubai time"), whatever the device's clock says. Moments are still stored in UTC.
 */
export interface ZoneInfo { timeZone: string; isDefault: boolean; options: { id: string; label: string; short: string }[]; workZone?: string | null; workShort?: string | null; staff?: boolean; staffZone?: string | null }

let current: { zone: string; short: string } | null = null
/** The zone the screen works in (set by useWorkZone); the device's zone until loaded. */
export const workZone = () => current?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
export const workShort = () => current?.short ?? ''

export function useWorkZone() {
  const q = useQuery({ queryKey: ['timezone'], queryFn: () => api.get<ZoneInfo>('/account/timezone'), staleTime: 5 * 60_000 })
  if (q.data?.workZone) current = { zone: q.data.workZone, short: q.data.workShort ?? q.data.workZone }
  return { zone: workZone(), short: workShort(), info: q.data, ready: !!q.data }
}

const asUtc = (iso: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + 'Z')

/** The wall-clock parts of a moment in a zone. */
function parts(d: Date, zone: string) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const o: Record<string, number> = {}
  for (const p of f.formatToParts(d)) if (p.type !== 'literal') o[p.type] = Number(p.value)
  return o as { year: number; month: number; day: number; hour: number; minute: number; second: number }
}
const offsetMs = (d: Date, zone: string) => { const p = parts(d, zone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(d.getTime() / 1000) * 1000 }

/** "2026-11-24T18:00" typed as a time in `zone` → the ISO moment. */
export function fromZoned(local: string, zone = workZone()): string | null {
  if (!local) return null
  const [d, t = '00:00'] = local.split('T')
  const [y, m, day] = d.split('-').map(Number); const [h, min] = t.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, day, h, min)
  let utc = guess - offsetMs(new Date(guess), zone)
  utc = guess - offsetMs(new Date(utc), zone) // once more across a daylight-saving change
  return new Date(utc).toISOString()
}

/** A moment → "2026-11-24T18:00" in `zone` (for datetime-local inputs). */
export function toZoned(iso?: string | null, zone = workZone()): string {
  if (!iso) return ''
  const p = parts(asUtc(iso), zone); const n = (x: number) => String(x).padStart(2, '0')
  return `${p.year}-${n(p.month)}-${n(p.day)}T${n(p.hour)}:${n(p.minute)}`
}

/** "24 Nov, 18:00" in `zone`. */
export function fmtZoned(iso?: string | null, zone = workZone(), withDay = true): string {
  if (!iso) return ''
  return asUtc(iso).toLocaleString('en-IN', { timeZone: zone, ...(withDay ? { day: '2-digit', month: 'short' } : {}), hour: '2-digit', minute: '2-digit', hour12: false })
}

/** Today's date "YYYY-MM-DD" in `zone`, plus `addDays`. */
export function todayIn(zone = workZone(), addDays = 0): string {
  const p = parts(new Date(), zone); const d = new Date(Date.UTC(p.year, p.month - 1, p.day + addDays)); return d.toISOString().slice(0, 10)
}

/** The moment the day ends in `zone` (for "due today"). */
export const endOfTodayIn = (zone = workZone()) => new Date(fromZoned(`${todayIn(zone, 1)}T00:00`, zone)!)

/** The hour (0-23) of a moment in `zone`. */
export const hourIn = (iso: string, zone: string) => parts(asUtc(iso), zone).hour

/** Short name of a zone from the server's list (falls back to the id). */
export const shortOf = (zone: string, info?: ZoneInfo) => info?.options.find((o) => o.id === zone)?.short ?? zone

/** The customer's likely zone from a phone with a country code (+971 → Dubai); null without one. Same list as the server (AgencyTime.FromPhone). */
const DIAL: [string, string][] = [['971', 'Asia/Dubai'], ['966', 'Asia/Riyadh'], ['974', 'Asia/Qatar'], ['968', 'Asia/Muscat'], ['973', 'Asia/Bahrain'], ['965', 'Asia/Kuwait'],
  ['977', 'Asia/Kathmandu'], ['94', 'Asia/Colombo'], ['65', 'Asia/Singapore'], ['60', 'Asia/Kuala_Lumpur'], ['66', 'Asia/Bangkok'], ['61', 'Australia/Sydney'],
  ['44', 'Europe/London'], ['33', 'Europe/Paris'], ['49', 'Europe/Paris'], ['39', 'Europe/Paris'], ['34', 'Europe/Paris'], ['31', 'Europe/Paris'], ['41', 'Europe/Paris'],
  ['91', 'Asia/Kolkata'], ['1', 'America/New_York']]
/** US / Canada area codes outside Eastern time (same as the server's AgencyTime.UsArea); other +1 numbers = Eastern. */
const US_AREA: Record<string, string> = Object.fromEntries(([
  ['America/Chicago', '205 251 256 334 659 938 479 501 870 217 224 309 312 331 447 464 618 630 708 773 779 815 847 872 219 319 515 563 641 712 316 620 785 913 270 364 225 318 337 504 985 218 320 507 612 651 763 952 228 601 662 769 314 417 557 573 636 660 816 308 402 531 405 539 572 580 918 210 214 254 281 325 346 361 409 430 432 469 512 682 713 726 737 806 817 830 832 903 936 940 945 956 972 979 262 274 414 534 608 715 920 615 629 731 901 931 701 605 204 306 431 639'],
  ['America/Denver', '303 719 720 970 983 208 986 406 505 575 385 435 801 307 915 403 587 780 825 368'],
  ['America/Phoenix', '480 520 602 623 928'],
  ['America/Los_Angeles', '209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 747 760 805 818 820 831 840 858 909 916 925 949 951 206 253 360 425 509 564 458 503 541 971 702 725 775 236 250 604 672 778'],
  ['America/Anchorage', '907'],
  ['Pacific/Honolulu', '808']
] as [string, string][]).flatMap(([z, codes]) => codes.split(' ').map((c) => [c, z])))
export function zoneFromPhone(phone?: string | null): string | null {
  const raw = (phone ?? '').trim()
  let digits = raw.replace(/\D/g, '')
  if (raw.startsWith('00')) digits = digits.slice(2); else if (!raw.startsWith('+')) return null
  const hit = [...DIAL].sort((a, b) => b[0].length - a[0].length).find(([c]) => digits.startsWith(c))
  if (hit?.[0] === '1' && digits.length >= 4) return US_AREA[digits.slice(1, 4)] ?? hit[1]
  return hit?.[1] ?? null
}
