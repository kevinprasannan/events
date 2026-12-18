import {
  Bus, Car, CarFront, ConciergeBell, FerrisWheel, Hotel, Landmark, Mountain, PartyPopper, Plane, Presentation, Sailboat, Ship, ShieldPlus, Stamp, TrainFront, TreePalm,
  type LucideIcon,
} from 'lucide-react'
import type { InventoryCategory } from './types'
import { productOn } from './products'

/** Sports for event listings and the Events search's Sports filter (same list as the server's CategoryFields). */
const SPORTS_ONLY = { key: 'eventType', values: ['Sports'] }
export const SPORTS = ['Football', 'Cricket', 'Tennis', 'Formula 1', 'Motorsport', 'Rugby', 'Basketball', 'Golf', 'Athletics', 'Boxing / MMA', 'Horse racing', 'Other']

export interface FieldDef {
  key: string
  label: string
  type?: 'text' | 'time' | 'number' | 'select' | 'textarea' | 'multiselect' | 'themes' | 'email' | 'tel' | 'country'
  options?: string[]
  placeholder?: string
  required?: boolean
  /** Shown on listing cards. */
  highlight?: boolean
  /** Type-ahead list (a <datalist> id), e.g. the airline master. */
  list?: string
  /** Display text for select options (value → label). */
  optionLabels?: Record<string, string>
  /** Shown only when another field has one of these values (e.g. the sport fields only for a Sports event). */
  showWhen?: { key: string; values: string[] }
}

/** Whether a field is shown for the listing's current details. */
export const fieldShown = (f: FieldDef, attrs: Record<string, string>) => !f.showWhen || f.showWhen.values.includes(attrs[f.showWhen.key] ?? '')

export interface CategoryDef {
  key: InventoryCategory
  label: string
  icon: LucideIcon
  unit: string
  /** `place`: a place drop-down (components/PlaceInput.tsx); without it the field is free text (airports, helipads, venues). */
  origin: { label: string; placeholder: string; place?: 'city' | 'country' | 'airport' } | null
  destination: { label: string; placeholder: string; place?: 'city' | 'country' | 'airport' } | null
  startLabel: string
  endLabel: string | null
  fields: FieldDef[]
}


/**
 * Every product. Only Events are sold (lib/products.ts); the others keep a label, icon and unit so old bookings and listings still read,
 * but no fields (their forms were removed in the events-only phase 2).
 */
const DEFS: CategoryDef[] = [
  { key: 'Airline', label: 'Airline', icon: Plane, unit: 'seat', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Hotel', label: 'Hotel', icon: Hotel, unit: 'room', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Holidays', label: 'Holidays', icon: TreePalm, unit: 'pax', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Bus', label: 'Bus', icon: Bus, unit: 'seat', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Car', label: 'Car', icon: Car, unit: 'vehicle', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Visa', label: 'Visa', icon: Stamp, unit: 'application', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Activity', label: 'Activity', icon: FerrisWheel, unit: 'pax', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Sightseeing', label: 'Sightseeing', icon: Landmark, unit: 'pax', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Helicopter', label: 'Helicopter', icon: Mountain, unit: 'seat', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Cruise', label: 'Cruise', icon: Ship, unit: 'cabin', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  {
    key: 'Event', label: 'Events', icon: PartyPopper, unit: 'ticket',
    origin: { label: 'City', placeholder: 'Mumbai', place: 'city' },
    destination: { label: 'Venue', placeholder: 'Rangmanch Auditorium' },
    startLabel: 'Event date', endLabel: 'Last show',
    fields: [
      { key: 'eventType', label: 'Event type', type: 'select', options: ['Concert', 'Comedy', 'Theatre', 'Conference', 'Sports', 'Festival', 'Workshop', 'Exhibition', 'Party', 'Other'], highlight: true },
      { key: 'venue', label: 'Venue', highlight: true },
      // Start time and gates open (18 Dec 2026): asked on Basics next to the event date when the event has no seating plan (its shows carry the times).
      { key: 'startTime', label: 'Start time', type: 'time', highlight: true },
      { key: 'gatesOpen', label: 'Gates open', type: 'time' },
      { key: 'language', label: 'Language' },
      { key: 'ageLimit', label: 'Age limit' },
      { key: 'duration', label: 'Duration', highlight: true },
      // Sports events (26 Nov 2026, Sports Events 365): optional; own sports events then filter like the live ones in Search → Events.
      { key: 'sport', label: 'Sport', type: 'select', options: SPORTS, showWhen: SPORTS_ONLY },
      { key: 'tournament', label: 'Tournament / competition', placeholder: 'Premier League', showWhen: SPORTS_ONLY },
      { key: 'homeTeam', label: 'Home team / player', placeholder: 'Chennai Kings XI', showWhen: SPORTS_ONLY },
      { key: 'awayTeam', label: 'Away team / player', placeholder: 'Mumbai Mariners XI', showWhen: SPORTS_ONLY },
    ],
  },
  { key: 'Insurance', label: 'Insurance', icon: ShieldPlus, unit: 'traveller', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Rail', label: 'Rail', icon: TrainFront, unit: 'pass', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Charter', label: 'Charter', icon: Sailboat, unit: 'charter', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'Mice', label: 'MICE', icon: Presentation, unit: 'delegate', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
  { key: 'AirportService', label: 'Airport services', icon: ConciergeBell, unit: 'pax', origin: null, destination: null, startLabel: 'Date', endLabel: null, fields: [] },
]

/**
 * Products in the order the market needs them (owner, 25 Nov 2026: "rearrange product order, market needs, on all the areas"): every product
 * list (search tabs, drop-downs, filters, admin screens) follows it. The server has the same order (CategoryFields.MarketOrder).
 */
export const MARKET_ORDER: InventoryCategory[] = ['Airline', 'Hotel', 'Holidays', 'AirportService', 'Visa', 'Activity', 'Sightseeing', 'Insurance', 'Car', 'Bus', 'Rail', 'Cruise', 'Event', 'Mice', 'Charter', 'Helicopter']
/** Every product's definition (old bookings and listings still read their labels / icons). */
export const ALL_CATEGORIES: CategoryDef[] = [...DEFS].sort((a, b) => MARKET_ORDER.indexOf(a.key) - MARKET_ORDER.indexOf(b.key))
/** The products that are on (lib/products.ts): what every product list, filter and form offers. */
export const CATEGORIES: CategoryDef[] = ALL_CATEGORIES.filter((c) => productOn(c.key))

export const CATEGORY_MAP = Object.fromEntries(ALL_CATEGORIES.map((c) => [c.key, c])) as Record<InventoryCategory, CategoryDef>

export const categoryIcon = (c: InventoryCategory): LucideIcon => CATEGORY_MAP[c]?.icon ?? CarFront

/** Attribute keys that only the seller should see (hidden from buyers on listings). */
export const PRIVATE_ATTRIBUTES = new Set(['pnr'])
