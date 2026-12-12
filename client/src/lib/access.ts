// Roles & screen access (owner, 28 Nov 2026): a person with a custom role gets a level per screen area: Off (hidden from the menu, the page
// says "no access"), View (open, changes refused by the server) or Full. People on built-in roles get `custom: false` and nothing changes.
import { useQuery } from '@tanstack/react-query'
import { api } from './api'

export type AccessLevel = 'Off' | 'View' | 'Full'
export interface AccessArea { key: string; label: string; group: string; routes: string[]; locked: boolean; note?: string | null }
export interface AccessMe { custom: boolean; roleName?: string | null; levels: Record<string, AccessLevel>; areas: AccessArea[]; always: string[] }

const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + '/')

/** The area a portal page belongs to (longest route prefix), or null (always open / not covered). */
export function areaOfRoute(me: AccessMe | undefined, path: string): AccessArea | null {
  if (!me?.custom || me.always.some((a) => under(path, a))) return null
  let best: AccessArea | null = null; let len = 0
  for (const a of me.areas) for (const r of a.routes) if (under(path, r) && r.length > len) { best = a; len = r.length }
  return best
}

/** Level of a page for this login: 'Full' for everyone on a built-in role. */
export function levelOfRoute(me: AccessMe | undefined, path: string): AccessLevel {
  const a = areaOfRoute(me, path)
  return a ? (me!.levels[a.key] ?? 'Off') : 'Full'
}

export function useAccess(enabled = true) {
  return useQuery({ queryKey: ['access', 'me'], queryFn: () => api.get<AccessMe>('/access/me'), enabled, staleTime: 60_000, refetchInterval: 120_000 })
}
