import { api } from '../../lib/api'

/** AI Travel Planner (owner, 27 Nov 2026): shared types and addresses for the agent portal, the public website and agency websites. */
export type PlannerChannel = 'agent' | 'public' | 'site'

export interface PlanPlace { id: string; name: string; lat: number; lng: number; address?: string | null; rating?: number | null; ratings?: number | null; type?: string | null; priceLevel?: string | null; mapsUrl?: string | null; source: string }
export interface PlanStop { id: string; kind: string; place: PlanPlace; minutes: number; note?: string | null; legKm?: number | null; legMin?: number | null }
export interface PlanDay {
  day: number; date?: string | null; title?: string | null; notes?: string | null; base?: string | null; basePlace?: PlanPlace | null; hotel?: PlanPlace | null
  stops: PlanStop[]; from?: PlanPlace | null; to?: PlanPlace | null; endKm?: number | null; endMin?: number | null; km: number; driveMin: number; visitMin: number; polyline?: string | null; overLimit: boolean
}
export interface PlanSettings { start?: string | null; startPlace?: PlanPlace | null; destinations: string[]; startDate?: string | null; adults: number; children: number; budget?: number | null; currency: string; interests: string[]; maxDriveHours: number; hotelLevel: string; returnToStart: boolean }
export interface BudgetLine { key: string; label: string; amount: number; basis: string; overridden: boolean }
export interface PlanBudget { currency: string; lines: BudgetLine[]; total: number; budget?: number | null; difference?: number | null; over: boolean; note: string }
export interface PlanChange { type: 'added' | 'removed' | 'moved' | 'changed' | 'info'; day?: number | null; label: string }
export interface PlanProposal { id: string; instruction: string; reply: string; changes: PlanChange[]; newTotal?: number | null }
export interface PlanTrip {
  key: string; channel: PlannerChannel; title: string; inputText?: string | null; settings: PlanSettings; days: PlanDay[]; budget: PlanBudget; status: string
  createdAt: string; updatedAt: string; mapsSource: string; limited: boolean; canEdit: boolean; mine: boolean; proposal?: PlanProposal | null
  contactName?: string | null; crmLeadId?: number | null; inventoryId?: number | null; totalKm: number; totalDriveMin: number; notice?: string | null; createdBy?: string | null
}
export interface PlanSummary { key: string; title: string; channel: string; status: string; days: number; start?: string | null; destinations: string[]; startDate?: string | null; updatedAt: string; contactName?: string | null; contactPhone?: string | null; createdBy?: string | null; stops: number }
export interface PlannerConfig { enabled: boolean; why?: string | null; mapsSource: string; matchListings: boolean; productRequest: boolean; package: boolean; pricing: string; price: number; priceUnit: string; freeForYou: boolean; dailyLimit: number; usedToday: number; maxDays: number; canSell: boolean }
export interface CreateResult { questions?: string[] | null; trip?: PlanTrip | null }
export interface MatchItem { inventoryId: number; title: string; price?: number | null; currency: string; priceNote?: string | null; label: string; link?: string | null }
export interface MatchGroup { category: string; label: string; items: MatchItem[]; more: number }
export interface Matches { day: number; place?: string | null; date: string; groups: MatchGroup[]; note?: string | null }
export interface SearchResult { places: PlanPlace[]; source: string; limited: boolean }

export interface PlannerCtx { channel: PlannerChannel; slug?: string; siteBase?: string }

const root = (c: PlannerCtx) => (c.channel === 'site' ? `/planner/sites/${c.slug}` : c.channel === 'public' ? '/planner/public' : '/planner')
export const plannerPaths = {
  config: (c: PlannerCtx) => `${root(c)}/config`,
  create: (c: PlannerCtx) => `${root(c)}/trips`,
  trip: (c: PlannerCtx, key: string) => (c.channel === 'site' ? `/planner/sites/${c.slug}/t/${key}` : `/planner/t/${key}`),
}
export const plannerApi = {
  config: (c: PlannerCtx) => api.get<PlannerConfig>(plannerPaths.config(c)),
  create: (c: PlannerCtx, body: unknown) => api.post<CreateResult>(plannerPaths.create(c), body),
  get: (c: PlannerCtx, key: string) => api.get<PlanTrip>(plannerPaths.trip(c, key)),
}

/** Where the workspace / list pages of each channel live. */
export const plannerHome = (c: PlannerCtx) => (c.channel === 'agent' ? '/app/planner' : c.channel === 'site' ? `${c.siteBase ?? ''}/planner` : '/planner')

/** Trips planned on the public website / an agency website are remembered in this browser (their key is the link). */
const storeKey = (c: PlannerCtx) => (c.channel === 'site' ? `m4t.planner.site.${c.slug}` : 'm4t.planner.public')
export function rememberedTrips(c: PlannerCtx): { key: string; title: string; at: string }[] {
  try { return JSON.parse(localStorage.getItem(storeKey(c)) ?? '[]') } catch { return [] }
}
export function rememberTrip(c: PlannerCtx, key: string, title: string) {
  try { localStorage.setItem(storeKey(c), JSON.stringify([{ key, title, at: new Date().toISOString() }, ...rememberedTrips(c).filter((t) => t.key !== key)].slice(0, 20))) } catch { /* private window */ }
}
export function forgetTrip(c: PlannerCtx, key: string) {
  try { localStorage.setItem(storeKey(c), JSON.stringify(rememberedTrips(c).filter((t) => t.key !== key))) } catch { /* ignore */ }
}

/** The edit body for PUT: days with stops by place id (the server keeps only real places it knows). */
export const editDays = (days: PlanDay[]) => days.map((d) => ({ title: d.title ?? null, notes: d.notes ?? null, hotelId: d.hotel?.id ?? null, stops: d.stops.map((s) => ({ id: s.id, placeId: s.place.id, kind: s.kind, minutes: s.minutes, note: s.note ?? null })) }))

export const hm = (min?: number | null) => { const m = Math.max(0, Math.round(min ?? 0)); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min` }
export const DAY_COLORS = ['#124e78', '#f29f05', '#0284c7', '#059669', '#c026d3', '#b45309', '#0f766e', '#be123c', '#4f46e5', '#65a30d']
export const dayColor = (n: number) => DAY_COLORS[(n - 1) % DAY_COLORS.length]

/** Google's encoded polyline → points. */
export function decodePolyline(s: string): [number, number][] {
  const out: [number, number][] = []
  let i = 0, lat = 0, lng = 0
  while (i < s.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b: number
      do { b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20 && i < s.length)
      const d = result & 1 ? ~(result >> 1) : result >> 1
      if (which === 0) lat += d; else lng += d
    }
    out.push([lat / 1e5, lng / 1e5])
  }
  return out
}

export const KIND_LABEL: Record<string, string> = {
  attraction: 'Sightseeing', waterfall: 'Waterfall', viewpoint: 'Viewpoint', beach: 'Beach', temple: 'Temple', museum: 'Museum', park: 'Park', restaurant: 'Food',
  break: 'Break', activity: 'Activity', shopping: 'Shopping', family: 'Family', hotel: 'Stay',
}
