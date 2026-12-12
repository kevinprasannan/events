import { useContext, type ComponentType, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { CalendarDays, ChartLine, FileSpreadsheet, LayoutList, Pencil, Plus } from 'lucide-react'
import { PageTag, cx } from './ui'

/**
 * TripGaruda inventory screens (10 Dec 2026): one navy banner and one tab row for
 * My Inventory, Add / Edit listing, Bulk upload, Rate calendar and Performance.
 */
export function InvHero({ eyebrow, title, subtitle, Icon, right, children }: {
  eyebrow?: string; title: string; subtitle?: ReactNode; Icon: ComponentType<{ className?: string }>; right?: ReactNode; children?: ReactNode
}) {
  const tag = useContext(PageTag)
  return (
    <div className="relative mb-4 overflow-hidden rounded-2xl bg-deep px-5 py-5 text-white shadow-panel sm:px-7" data-page-header data-inv-hero>
      <svg aria-hidden viewBox="0 0 200 120" className="pointer-events-none absolute -right-6 -bottom-10 h-48 text-accent/10">
        <path d="M10 110 C 60 20, 140 20, 190 110" fill="none" stroke="currentColor" strokeWidth="14" />
        <path d="M40 110 C 75 50, 125 50, 160 110" fill="none" stroke="currentColor" strokeWidth="10" />
      </svg>
      <div className="relative flex flex-wrap items-center gap-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-accent text-deep sm:size-12"><Icon className="size-5 sm:size-6" /></span>
        <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.5rem)]">
          {eyebrow && <p className="truncate text-[11px] font-bold tracking-[.16em] text-accent uppercase">{eyebrow}</p>}
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-extrabold tracking-tight sm:text-2xl" data-page-title>{title}{tag && <span className="text-sm font-semibold">{tag}</span>}</h1>
          {subtitle && <p className="mt-0.5 line-clamp-2 text-sm text-white/65">{subtitle}</p>}
        </div>
        {right && <div className="flex flex-wrap gap-2 max-sm:w-full">{right}</div>}
      </div>
      {children && <div className="relative mt-5">{children}</div>}
    </div>
  )
}

/** A figure tile inside the banner. */
export function InvStat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'gold' | 'red' | 'green' }) {
  return (
    <div className="rounded-xl bg-white/[.06] px-4 py-3 ring-1 ring-white/10">
      <p className={cx('text-2xl leading-none font-extrabold tabular-nums', tone === 'gold' ? 'text-accent' : tone === 'red' ? 'text-rose-300' : tone === 'green' ? 'text-emerald-300' : 'text-white')}>{value}</p>
      <p className="mt-1 text-xs font-medium text-white/60">{label}</p>
    </div>
  )
}

/** Light button for the navy banner. */
export const heroBtn = 'inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/20 transition-colors hover:bg-white/15'
/** Gold main button for the navy banner (navy text on gold). */
export const heroBtnGold = 'inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm font-bold text-deep shadow-[0_8px_20px_-10px_rgb(242_159_5/.9)] transition-transform hover:-translate-y-0.5'

/** Tabs under the banner: the inventory area, or one listing's own pages. */
export function InvTabs({ listingId, rates }: { listingId?: number; rates?: boolean }) {
  const items = listingId
    ? [
        { to: `/app/inventory/${listingId}`, label: 'Edit listing', icon: Pencil, end: true },
        ...(rates ? [{ to: `/app/inventory/${listingId}/rates`, label: 'Rate calendar', icon: CalendarDays, end: false }] : []),
        { to: `/app/inventory/${listingId}/performance`, label: 'Sales & break-even', icon: ChartLine, end: false },
        { to: '/app/inventory', label: 'All listings', icon: LayoutList, end: true },
      ]
    : [
        { to: '/app/inventory', label: 'My listings', icon: LayoutList, end: true },
        { to: '/app/inventory/new', label: 'Add a listing', icon: Plus, end: true },
        { to: '/app/inventory/import', label: 'Bulk upload', icon: FileSpreadsheet, end: true },
      ]
  return (
    <nav className="no-scrollbar mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Inventory" data-inv-tabs>
      {items.map((it) => (
        <NavLink key={it.to} to={it.to} end={it.end}
          className={({ isActive }) => cx('relative -mb-px flex shrink-0 items-center gap-2 border-b-[3px] px-3 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors',
            isActive ? 'border-accent text-deep' : 'border-transparent text-muted hover:text-deep')}>
          <it.icon className="size-4" /> {it.label}
        </NavLink>
      ))}
    </nav>
  )
}
