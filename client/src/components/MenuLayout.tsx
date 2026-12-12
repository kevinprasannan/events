import { useEffect, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PanelLeft, PanelTop } from 'lucide-react'
import { api } from '../lib/api'
import { cx } from './ui'

/**
 * Appearance of the agent / admin portal (owner, 21 Nov 2026): menu layout (top bar or left sidebar), font, text size, density,
 * theme colour and light / dark. Admin sets the defaults for everyone (Settings → Appearance); each person can change any of them
 * for themselves (kept in this browser). Phones always use the bottom tab bar + the slide-in menu. The public website keeps its brand look.
 */
export type MenuLayout = 'top' | 'side'
export interface Appearance { menuLayout: MenuLayout; font: string; size: string; density: string; theme: string; mode: string; buy: string; sell: string; pay: string; receive: string; sideButtons: string; tripTemplate?: string; searchLook?: string; model?: string; publicModel?: string; siteModel?: string; arrow?: string; motion?: string; celeSales?: string; celeRegion?: string; celeTarget?: string }
export const DEFAULT_APPEARANCE: Appearance = { menuLayout: 'side', font: 'outfit', size: 'normal', density: 'comfortable', theme: 'garuda', mode: 'light', buy: 'sky', sell: 'emerald', pay: 'orange', receive: 'teal', sideButtons: 'on', tripTemplate: '2', searchLook: '2', model: '1', publicModel: '1', siteModel: '1', arrow: 'on', motion: 'on', celeSales: 'on', celeRegion: 'on', celeTarget: 'on' }
/** Colours for the two pairs (owner's colleague, 23 Nov 2026): Buying / Selling and Paying / Receiving. Same keys on the server (UiController.SideColors). */
export const SIDE_COLORS = [
  { key: 'sky', label: 'Blue', color: '#0284c7' }, { key: 'emerald', label: 'Green', color: '#059669' }, { key: 'orange', label: 'Orange', color: '#ea580c' },
  { key: 'teal', label: 'Teal', color: '#0d9488' }, { key: 'indigo', label: 'Indigo', color: '#4f46e5' }, { key: 'violet', label: 'Violet', color: '#7c3aed' },
  { key: 'rose', label: 'Rose', color: '#e11d48' }, { key: 'amber', label: 'Amber', color: '#d97706' }, { key: 'cyan', label: 'Cyan', color: '#0891b2' },
  { key: 'lime', label: 'Lime', color: '#65a30d' }, { key: 'pink', label: 'Pink', color: '#db2777' }, { key: 'slate', label: 'Slate', color: '#475569' },
]
export const SIDE_ROLES = [
  { key: 'buy', label: 'Purchase', pair: 'Purchase / Sale' }, { key: 'sell', label: 'Sale', pair: 'Purchase / Sale' },
  { key: 'pay', label: 'Paying', pair: 'Paying / Receiving' }, { key: 'receive', label: 'Receiving', pair: 'Paying / Receiving' },
] as const
export const sideHex = (k: string, fallback: string) => SIDE_COLORS.find((c) => c.key === k)?.color ?? SIDE_COLORS.find((c) => c.key === fallback)!.color

export const FONTS: { key: string; label: string; family: string; google?: string }[] = [
  { key: 'outfit', label: 'Outfit', family: '"Outfit"', google: 'Outfit:wght@400;500;600;700;800' },
  { key: 'jakarta', label: 'Plus Jakarta Sans', family: '"Plus Jakarta Sans"', google: 'Plus+Jakarta+Sans:wght@400;500;600;700;800' },
  { key: 'inter', label: 'Inter', family: '"Inter"', google: 'Inter:wght@400;500;600;700' },
  { key: 'poppins', label: 'Poppins', family: '"Poppins"', google: 'Poppins:wght@400;500;600;700' },
  { key: 'roboto', label: 'Roboto', family: '"Roboto"', google: 'Roboto:wght@400;500;700' },
  { key: 'open-sans', label: 'Open Sans', family: '"Open Sans"', google: 'Open+Sans:wght@400;500;600;700' },
  { key: 'lato', label: 'Lato', family: '"Lato"', google: 'Lato:wght@400;700' },
  { key: 'nunito', label: 'Nunito', family: '"Nunito"', google: 'Nunito:wght@400;600;700' },
  { key: 'montserrat', label: 'Montserrat', family: '"Montserrat"', google: 'Montserrat:wght@400;500;600;700' },
  { key: 'noto-sans', label: 'Noto Sans', family: '"Noto Sans"', google: 'Noto+Sans:wght@400;500;600;700' },
  { key: 'source-sans', label: 'Source Sans', family: '"Source Sans 3"', google: 'Source+Sans+3:wght@400;600;700' },
  { key: 'system', label: 'Device default', family: 'system-ui' },
]
export const SIZES = [{ key: 'small', label: 'Small' }, { key: 'normal', label: 'Normal' }, { key: 'large', label: 'Large' }, { key: 'xlarge', label: 'Extra large' }]
export const DENSITIES = [{ key: 'compact', label: 'Compact' }, { key: 'comfortable', label: 'Comfortable' }, { key: 'spacious', label: 'Spacious' }]
export const THEMES = [
  { key: 'garuda', label: 'Brand colour', color: 'var(--brand-c, #124e78)' }, { key: 'purple', label: 'Purple', color: '#5c2d91' }, { key: 'blue', label: 'Blue', color: '#1d4ed8' }, { key: 'teal', label: 'Teal', color: '#0f766e' },
  { key: 'green', label: 'Green', color: '#15803d' }, { key: 'maroon', label: 'Maroon', color: '#9f1239' }, { key: 'orange', label: 'Orange', color: '#c2410c' },
  { key: 'charcoal', label: 'Charcoal', color: '#334155' },
]
export const MODES = [{ key: 'light', label: 'Light' }, { key: 'dark', label: 'Dark' }, { key: 'system', label: 'Same as device' }]
const FALLBACK = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
export const fontLink = (keys: string[]) => {
  const fams = FONTS.filter((f) => keys.includes(f.key) && f.google).map((f) => `family=${f.google}`)
  return fams.length ? `https://fonts.googleapis.com/css2?${fams.join('&')}&display=swap` : null
}

// ---- Each person's own choices (this browser), shared by every component through a tiny store ----
const KEY = 'm4t.appearance'
const MENU_KEY = 'm4t.menuLayout'
type Own = Partial<Appearance>
function readOwn(): Own {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || '{}') as Own
    const m = localStorage.getItem(MENU_KEY)
    if (m === 'top' || m === 'side') o.menuLayout = m
    return o
  } catch { return {} }
}
let own: Own = readOwn()
const listeners = new Set<() => void>()
function writeOwn(next: Own) {
  own = next
  try {
    const { menuLayout, ...rest } = next
    localStorage.setItem(KEY, JSON.stringify(rest))
    if (menuLayout) localStorage.setItem(MENU_KEY, menuLayout); else localStorage.removeItem(MENU_KEY)
  } catch { /* private window */ }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }

export function useAppearance() {
  const ui = useQuery({ queryKey: ['ui'], queryFn: () => api.get<Appearance>('/ui'), staleTime: 10 * 60_000 })
  const mine = useSyncExternalStore(subscribe, () => own)
  const defaults: Appearance = { ...DEFAULT_APPEARANCE, ...(ui.data ?? {}) }
  const value: Appearance = { ...defaults, ...mine }
  const set = (patch: Own) => writeOwn({ ...own, ...patch })
  const reset = () => writeOwn({})
  return { value, defaults, own: mine, set, reset }
}

export function useMenuLayout() {
  const { value, set } = useAppearance()
  return { layout: value.menuLayout, choose: (v: MenuLayout) => set({ menuLayout: v }) }
}

/** Puts the appearance on the page while the portal is open (removed again on the public website). */
export function useApplyAppearance(a: Appearance) {
  useEffect(() => {
    const el = document.documentElement
    const dark = () => a.mode === 'dark' || (a.mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    const paint = () => { el.dataset.mode = dark() ? 'dark' : 'light' }
    el.dataset.theme = a.theme; el.dataset.size = a.size; el.dataset.density = a.density; el.dataset.sideButtons = a.sideButtons === 'off' ? 'off' : 'on'; el.dataset.model = a.model === '2' ? '2' : '1'; el.dataset.arrow = a.arrow === 'off' ? 'off' : 'on'; el.dataset.motion = a.motion === 'off' ? 'off' : 'on'; paint()
    const f = FONTS.find((x) => x.key === a.font) ?? FONTS[0]
    el.style.setProperty('--font-sans', `${f.family}, ${FALLBACK}`)
    for (const r of SIDE_ROLES) el.style.setProperty(`--side-${r.key}`, sideHex(a[r.key], DEFAULT_APPEARANCE[r.key]))
    let link = document.getElementById('m4t-font') as HTMLLinkElement | null
    const href = fontLink([f.key])
    if (href) {
      if (!link) { link = document.createElement('link'); link.id = 'm4t-font'; link.rel = 'stylesheet'; document.head.appendChild(link) }
      if (link.href !== href) link.href = href
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', paint)
    return () => {
      mq.removeEventListener('change', paint)
      delete el.dataset.theme; delete el.dataset.size; delete el.dataset.density; delete el.dataset.mode; delete el.dataset.sideButtons; delete el.dataset.model; delete el.dataset.arrow; delete el.dataset.motion
      el.style.removeProperty('--font-sans')
      for (const r of SIDE_ROLES) el.style.removeProperty(`--side-${r.key}`)
    }
  }, [a.theme, a.size, a.density, a.mode, a.font, a.buy, a.sell, a.pay, a.receive, a.sideButtons, a.model, a.arrow, a.motion])
}

/** Two-button switch used in the menus. */
export function MenuLayoutSwitch({ layout, onChange, className }: { layout: MenuLayout; onChange: (v: MenuLayout) => void; className?: string }) {
  const opt = (v: MenuLayout, Icon: typeof PanelTop, label: string) => (
    <button type="button" onClick={() => onChange(v)} aria-pressed={layout === v}
      className={cx('flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold', layout === v ? 'bg-white text-brand shadow-sm' : 'text-muted hover:text-ink')}>
      <Icon className="size-3.5" /> {label}
    </button>
  )
  return (
    <div className={cx('hidden lg:block', className)}>
      <p className="mb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">Menu</p>
      <div className="flex gap-1 rounded-lg bg-paper p-1">{opt('top', PanelTop, 'On top')}{opt('side', PanelLeft, 'On the left')}</div>
    </div>
  )
}

/**
 * Quick screen zoom (owner, 30 Nov 2026: "zoom in zoom out"): A− / A+ in the portal header steps the text size (Small → Normal → Large →
 * Extra large, the same setting as Appearance → Text size, kept for this person in this browser). Ctrl / Cmd + "+" / "−" do the same inside
 * the portal (at either end the browser's own zoom takes over), Ctrl / Cmd + 0 goes back to the default size.
 */
export function ZoomControl() {
  const { value, set, own } = useAppearance()
  const i = Math.max(0, SIZES.findIndex((x) => x.key === value.size))
  const step = (d: number) => { const n = i + d; if (n < 0 || n >= SIZES.length) return false; set({ size: SIZES[n].key }); return true }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if ((e.key === '=' || e.key === '+') && step(1)) e.preventDefault()
      else if (e.key === '-' && step(-1)) e.preventDefault()
      else if (e.key === '0' && own.size) { const { size: _s, ...rest } = own; void _s; set({ ...rest, size: undefined }); e.preventDefault() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const btn = 'hx-btn flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm font-semibold hover:bg-paper disabled:opacity-30'
  return (
    <div className="hidden items-center rounded-lg border border-line sm:flex" role="group" aria-label={`Text size: ${SIZES[i].label}`} data-zoom-control={value.size}>
      <button type="button" className={btn} onClick={() => step(-1)} disabled={i === 0} aria-label="Smaller text (zoom out)" data-tip="Zoom out (Ctrl −)" data-zoom-out>A−</button>
      <button type="button" className={btn} onClick={() => step(1)} disabled={i === SIZES.length - 1} aria-label="Bigger text (zoom in)" data-tip="Zoom in (Ctrl +)" data-zoom-in>A+</button>
    </div>
  )
}
