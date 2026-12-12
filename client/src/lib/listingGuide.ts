// Add-listing guide (owner, 26 Nov 2026: a step tour per product + tips and a checklist on the form). A tour is built for the product chosen
// on the form (only Events now); steps whose part of the form isn't shown are skipped.
import type { InventoryCategory } from './types'
import type { Target, Tour, TourStep } from './tours'
import { brandName } from './brand'

const visible = (el: Element | null | undefined): el is Element => !!el && (el as HTMLElement).getClientRects().length > 0
/** A form section by its data-tour name. */
export const sec = (id: string): Target => `[data-tour="${id}"]`
/** A field box by its label text (the label's wrapper). */
export const field = (text: string): Target => () => {
  const l = [...document.querySelectorAll('main label, main .label')].find((e) => visible(e) && (e.textContent ?? '').trim().startsWith(text))
  return l?.parentElement ?? undefined
}
const S = (target: Target[] | undefined, title: string, text: string, optional = true): TourStep & { optional?: boolean } => ({ target, title, text, optional })

/** Per product: the words for the shared steps, and its own extra steps. */
interface CatGuide {
  intro: string
  title: string
  places: string
  details: string
  stock: string
  policies?: string
  extra?: (TourStep & { optional?: boolean })[]
  /** Where the extra steps go: after the details (default) or after stock. */
  extraAfterStock?: (TourStep & { optional?: boolean })[]
}

const G: Record<InventoryCategory, CatGuide> = {
  Event: {
    intro: 'An event: shows with seats, tables or standing zones and e-tickets with a QR code.',
    title: 'Event + city + date, e.g. "Sunburn Arena · Mumbai · 14 Dec".',
    places: 'City and venue.',
    details: 'Tick "Seating, shows and e-tickets" to design the venue (templates), add shows, prices per section, early-bird and group offers.',
    stock: 'With seating, tickets and prices come from the venue sections and shows.',
    extra: [S([sec('inv-event')], 'Seating and shows', 'Seated rows, banquet tables, standing zones; templates for auditorium, hall, ground; shows with their own prices; gate check-in by QR.')],
  },
} as Record<InventoryCategory, CatGuide>

const DEFAULT: CatGuide = { intro: 'Fill the form top to bottom; the checklist on the right ticks as you go.', title: 'A clear title buyers understand at a glance.', places: 'Where and when.', details: 'The product details.', stock: 'How many and your net price.' }

/** The guide tour for the product chosen on the Add / Edit listing form. */
export function listingTour(cat: InventoryCategory, label: string, edit: boolean): Tour {
  const g = G[cat] ?? DEFAULT
  const steps: (TourStep & { optional?: boolean })[] = [
    S(undefined, `${edit ? 'Edit' : 'Add'} ${/^[AEIOU]/.test(label) ? 'an' : 'a'} ${label} listing`, `${g.intro} We go section by section; press Next. The checklist on the right shows what is still missing.`, false),
    S([sec('inv-category')], 'Product type', edit ? 'The product can\'t change after saving; make a new listing for another product.' : `${label} is chosen. Each product has its own form, so pick the right one first.`),
    S([field('Title'), sec('inv-basic')], 'Title', g.title),
    S([sec('inv-basic')], 'Places and dates', g.places),
    S([sec('inv-details')], `${label} details`, g.details),
    ...(g.extra ?? []),
    S([sec('inv-stock')], 'Stock and your price', `${g.stock} Net price = your own (Mine) price.`),
    ...(g.extraAfterStock ?? []),
    S([sec('inv-prices')], 'Price for each customer type', `Mine (your own use), My agent (agents you know), Handshake (connected through ${brandName()}) and Open (unknown agents). Leave one empty to use your own price.`),
    S([sec('inv-photos')], 'Photos', 'At least 3 good photos. Listings with photos get many more requests; the first photo is the cover.'),
    S([sec('inv-policies')], 'Inclusions and policies', g.policies ?? 'One item per line for inclusions and exclusions; the cancellation policy and terms protect you in a dispute.'),
    S([sec('inv-sharing')], 'Who can see it', 'Private (in-house), Selected agents, or the whole network (by plan). "Allow resale" lets connected agents resell it.'),
    S([sec('inv-mode')], 'Booking mode', 'Online = buyers book at once; Request only = you accept, counter or decline; Offline = handshake request, you send a payment link.'),
    S([sec('inv-checklist')], 'Checklist', 'Red items are required, amber ones make the listing better. Click an item to jump to it.'),
    S([sec('inv-submit')], edit ? 'Save' : 'Publish', `${edit ? 'Save your changes.' : 'Publish.'} Later, the Seats button on My Inventory adds, reduces or blocks seats without editing the whole listing.`),
  ]
  return { id: `listing-${cat}`, title: `Add ${label} listing`, summary: `Step by step for ${label}`, audience: 'agent', page: '/app/inventory/new', steps }
}

/** One-line tips under each section, per product (shown on the form). */
export const TIPS: Partial<Record<InventoryCategory, Partial<Record<'basic' | 'details' | 'stock', string>>>> = Object.fromEntries(
  Object.entries(G).map(([k, g]) => [k, { basic: `${g.title} ${g.places}`, details: g.details, stock: g.stock }]),
)
