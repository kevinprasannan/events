import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'

/**
 * The brand in one place (EventGaruda phase 3). The name "will change any time": screens read it from here
 * (`useBrand()` in components, `brand()` in plain code), never from hard-coded text. Set on Admin → All settings → Brand,
 * served by GET /api/public/brand (no login), remembered in the browser so the first paint already shows it.
 */
export interface Brand {
  logoUrl: string; name: string; shortName: string; tagline: string; company: string; taxNumber: string; address: string
  supportEmail: string; supportPhone: string; domain: string; primary: string; accent: string
  /** Plan names admin set on Plan pricing (tier code → name). */
  planNames?: Record<string, string>
}

export const DEFAULT_BRAND: Brand = {
  logoUrl: '/logo.png?v=4', name: 'EventGaruda', shortName: 'EG', tagline: 'Event tickets, sold together', company: 'EventGaruda',
  taxNumber: '', address: '', supportEmail: 'support@eventgaruda.com', supportPhone: '', domain: '', primary: '#124e78', accent: '#f29f05',
}

const STORE = 'eg.brand'
let current: Brand = (() => {
  try { const v = localStorage.getItem(STORE); return v ? { ...DEFAULT_BRAND, ...JSON.parse(v) } : DEFAULT_BRAND } catch { return DEFAULT_BRAND }
})()

/** The brand as last loaded (for code outside components: titles, toasts, CSV names). */
export const brand = (): Brand => current
export const brandName = () => current.name

function paint(b: Brand) {
  const el = document.documentElement.style
  // Only a colour that differs from the built-in look is set, so the default look stays exactly as designed.
  if (b.primary && b.primary.toLowerCase() !== DEFAULT_BRAND.primary) {
    el.setProperty('--brand-c', b.primary)
    el.setProperty('--brand-c-dark', `color-mix(in oklab, ${b.primary} 62%, black)`)
    el.setProperty('--brand-c-light', `color-mix(in oklab, ${b.primary} 13%, white)`)
  } else { el.removeProperty('--brand-c'); el.removeProperty('--brand-c-dark'); el.removeProperty('--brand-c-light') }
  if (b.accent && b.accent.toLowerCase() !== DEFAULT_BRAND.accent) el.setProperty('--brand-a', b.accent); else el.removeProperty('--brand-a')
}
paint(current)

export function useBrand(): Brand {
  const q = useQuery({ queryKey: ['brand'], queryFn: () => api.get<Brand>('/public/brand'), staleTime: 5 * 60_000 })
  return q.data ? { ...DEFAULT_BRAND, ...q.data } : current
}

/** Mounted once (main.tsx): keeps the remembered brand, the colours and the browser tab's name in step with the setting. */
export function BrandSync() {
  const b = useBrand()
  useEffect(() => {
    const before = current
    current = b
    try { localStorage.setItem(STORE, JSON.stringify(b)) } catch { /* private mode */ }
    paint(b)
    if (before.name !== b.name && document.title.includes(before.name)) document.title = document.title.split(before.name).join(b.name)
  }, [b])
  return null
}
