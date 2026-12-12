// Premium customer badges (owner, 29 Nov 2026: "all the customers we need to serve very good if it's a premium customer, need some badge all
// level"). One map from the server (GET /api/badges, cached 2 min) and one chip used next to agency names everywhere:
// VIP (admin marks, gold), plan (Premium / Premium Plus / Premium Plus API, purple), Top buyer (blue), Top seller (green).
import { useQuery } from '@tanstack/react-query'
import { Crown, Gem, ShoppingBag, Trophy } from 'lucide-react'
import { api, getToken } from '../lib/api'

/** p = plan key, v = VIP, b = top buyer, s = top seller, r = VIP reason (admins only). */
export interface AgencyBadge { p?: string | null; v: boolean; b: boolean; s: boolean; r?: string | null }
interface BadgeMap { enabled: boolean; items: Record<string, AgencyBadge> }

export function useBadges() {
  const on = typeof window !== 'undefined' && /^\/(app|admin)/.test(window.location.pathname) && !!getToken()
  return useQuery({ queryKey: ['badges'], queryFn: () => api.get<BadgeMap>('/badges'), enabled: on, staleTime: 120_000 })
}

const PLAN: Record<string, string> = { Premium: 'Premium', PremiumPlus: 'Premium Plus', PremiumPlusApi: 'Premium Plus API' }
type Kind = { key: string; label: string; short: string; icon: typeof Crown; cls: string }
function kinds(b: AgencyBadge): Kind[] {
  const k: Kind[] = []
  if (b.v) k.push({ key: 'vip', label: 'VIP customer', short: 'VIP', icon: Crown, cls: 'border-amber-300 bg-gradient-to-r from-amber-100 to-yellow-50 text-amber-800 dark:from-amber-900/50 dark:to-amber-800/30 dark:text-amber-200' })
  if (b.p) k.push({ key: 'plan', label: `${PLAN[b.p] ?? b.p} plan`, short: PLAN[b.p] ?? b.p, icon: Gem, cls: 'border-violet-300 bg-violet-50 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200' })
  if (b.b) k.push({ key: 'buyer', label: 'Top buyer', short: 'Top buyer', icon: ShoppingBag, cls: 'border-sky-300 bg-sky-50 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200' })
  if (b.s) k.push({ key: 'seller', label: 'Top seller', short: 'Top seller', icon: Trophy, cls: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' })
  return k
}

/** True when the agency carries any badge (serve first). */
export function useIsPremium(id?: number | null) {
  const { data } = useBadges()
  return id != null && !!data?.items[String(id)]
}

/**
 * The badge chips for one agency. compact = only the highest badge (the tooltip lists all); nothing when the agency has none.
 */
export function PremiumBadge({ id, compact, className = '' }: { id?: number | null; compact?: boolean; className?: string }) {
  const { data } = useBadges()
  const b = id != null ? data?.items[String(id)] : undefined
  if (!b) return null
  const all = kinds(b)
  if (all.length === 0) return null
  const tip = all.map((k) => k.label).join(' · ') + (b.r ? ` — ${b.r}` : '') + ' · serve first'
  const shown = compact ? all.slice(0, 1) : all
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 align-middle ${className}`} title={tip} data-premium-badge={all.map((k) => k.key).join(' ')}>
      {shown.map((k) => (
        <span key={k.key} className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px text-[10px] leading-4 font-bold whitespace-nowrap ${k.cls}`}>
          <k.icon className="h-3 w-3" aria-hidden />{k.short}
        </span>
      ))}
      {compact && all.length > 1 && <span className="text-[10px] font-semibold text-muted">+{all.length - 1}</span>}
    </span>
  )
}
