import L, { type Map as LMap } from 'leaflet'

/**
 * Removes a Leaflet map without the "reading '_leaflet_pos'" error: Leaflet ends a zoom animation with a 250 ms timer bound to the map; if
 * the page changes meanwhile (e.g. logging in from the home page while its map still zooms) that timer runs after remove() deleted the map
 * pane. The map is removed at once (so a new map can start on the same element, e.g. React's double mount in development), then given a
 * blank stand-in pane so a late animation step has nothing to trip over.
 */
export function removeMap(m: LMap) {
  try { m.stop(); m.off() } catch { /* ignore */ }
  try { m.remove() } catch { /* already gone */ }
  const pane = document.createElement('div') as HTMLDivElement & { _leaflet_pos?: unknown }
  pane._leaflet_pos = L.point(0, 0)
  ;(m as unknown as Record<string, unknown>)._mapPane = pane
}
