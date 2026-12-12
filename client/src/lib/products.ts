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
export const OFF_PAGES = [
  '/app/transfer-requests', '/app/planner', '/app/visas', '/app/flights', '/app/trip-tracker',
  '/admin/visas', '/admin/insurance', '/admin/transfers', '/admin/flights', '/admin/planner', '/admin/themes', '/admin/trip-tracker', '/admin/price-apis',
  '/admin/supplier-apis?tab=airport', '/admin/supplier-apis?tab=airportzo',
]
export const pageOn = (to: string): boolean => !OFF_PAGES.some((p) => to === p || (!p.includes('?') && to.startsWith(p + '/')) || (!p.includes('?') && to.startsWith(p + '?')))
