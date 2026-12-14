import type { InventoryCategory } from './types'

/**
 * The products this platform sells (EventGaruda, 12 Dec 2026: "only events"). Phase 1 of the events-only plan: the other products' code
 * still builds, but no menu, product list, search tab or form offers them. Server twin: Domain/Products.cs.
 */
export const PRODUCTS_ON: InventoryCategory[] = ['Event']
export const productOn = (c: string | null | undefined): boolean => !!c && (PRODUCTS_ON as string[]).includes(c)

/**
 * Portal / admin pages that only serve products that are off: left out of menus, All settings and Find a page.
 * Their addresses still open (phase 2 deletes them).
 */
/**
 * Features switched off for now (owner, 14 Dec 2026: "no need sales pulse / Sales Target no need / CRM will take later / live monitor remove /
 * Health monitor remove"). Their code stays; they are out of menus, All settings, Find a page, the dashboards and tours, and their addresses go
 * back to the dashboard (PortalLayout). Server twin: Features in Domain/Products.cs. To bring one back, take it out of this list and switch it on there.
 */
/**
 * No handshakes between agencies (owner, 14 Dec 2026: "host inventory, create their own website and issue tickets there only; EventGaruda lists
 * all inventory, the organiser issues the ticket B2C with their own PG, EventGaruda the technical partner; no handshake between the agency").
 * Every account lists and sells its own events; buying from / reselling for other agencies is switched off: Explore, Search (agents), suppliers,
 * ticket resale, purchases (My Tickets, Upcoming, Before the event, cancellations, requests to suppliers), handshakes, partner API, credit
 * follow-up, manual bookings for an agent, deal announcements and offers to agents. Server twin: Features.Handshakes.
 */
export const HANDSHAKES_ON = false
const HANDSHAKE_PAGES = ['/app/marketplace', '/app/search', '/app/suppliers', '/app/tickets', '/app/trips', '/app/upcoming', '/app/before-travel',
  '/app/cancellations', '/app/supplier-requests', '/app/network', '/app/join', '/app/payments', '/app/manual-booking', '/app/announcements', '/app/offers',
  '/app/agency-account']

export const FEATURES_OFF = [
  ...(HANDSHAKES_ON ? [] : HANDSHAKE_PAGES),
  '/app/sales-pulse', '/app/targets', '/app/crm',
  '/admin/sales-pulse', '/admin/targets', '/admin/crm', '/admin/mail-in', '/admin/live-monitor', '/admin/eagle', '/admin/health',
  '/admin/inventory-map',
  // Owner, 14 Dec 2026: "remove menu Network / Plan Requests / User Productivity / Product Request / Content health".
  '/admin/network', '/admin/plan-requests', '/admin/productivity', '/admin/product-requests', '/app/product-requests',
  '/admin/product-health', '/admin/content-health',
]
export const featureOn = (to: string): boolean => !FEATURES_OFF.some((p) => to === p || to.startsWith(p + '/') || to.startsWith(p + '?'))
export const CRM_ON = featureOn('/app/crm')
export const PULSE_ON = featureOn('/app/sales-pulse')
export const TARGETS_ON = featureOn('/app/targets')
/** World maps (owner, 14 Dec 2026: "map need to be remove"): the home page network map, the admin Inventory map, the admin Network world view.
 * The venue location map on an event page stays. */
export const WORLD_MAPS_ON = false

export const OFF_PAGES = [
  '/app/transfer-requests', '/app/visas', '/app/trip-tracker',
  '/admin/visas', '/admin/insurance', '/admin/transfers', '/admin/trip-tracker',
  ...FEATURES_OFF,
]
export const pageOn = (to: string): boolean => !OFF_PAGES.some((p) => to === p || (!p.includes('?') && to.startsWith(p + '/')) || (!p.includes('?') && to.startsWith(p + '?')))
