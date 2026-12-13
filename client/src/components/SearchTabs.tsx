import type { CSSProperties } from 'react'
import { categoryIcon } from '../lib/categories'
import { productOn } from '../lib/products'
import type { InventoryCategory } from '../lib/types'
import { cx } from './ui'
import { useT } from '../lib/i18n'

/** A Search page tab: a product (only Events are on). */
export type SearchTab = InventoryCategory
const ALL_SEARCH_TABS: { key: SearchTab; label: string }[] = [{ key: 'Event', label: 'Events' }]
/** The tabs of the products that are on (lib/products.ts). */
export const SEARCH_TABS = ALL_SEARCH_TABS.filter((t) => productOn(t.key))
/** The tab a search opens on when nothing else is asked for. */
export const FIRST_TAB: SearchTab = SEARCH_TABS[0]?.key ?? 'Event'
/**
 * The product tabs as equal tiles, icon above the name (owner, 24 Nov 2026: the one-line strip showed a horizontal scroll bar on laptops):
 * all in one row on wide screens, two rows of up to 6 on narrower ones (container width, so it fits beside the portal menu too),
 * a swipe row without a scroll bar on phones.
 */
export function SearchTabs({ value, onChange, allowed, deck }: { value: SearchTab; onChange: (c: SearchTab) => void; allowed?: (t: SearchTab) => boolean; deck?: boolean }) {
  const { t } = useT()
  const tabWord: Record<string, string> = { Events: t('Events') }
  const tabs = SEARCH_TABS.filter((x) => !allowed || allowed(x.key))
  const vars = { '--n': tabs.length, '--n6': Math.min(tabs.length, 6) } as CSSProperties
  /** TripGaruda search deck (10 Dec 2026): product pills on the navy banner, the chosen one in gold. */
  if (deck) return (
    <div role="tablist" data-search-tabs data-deck hidden={tabs.length < 2} className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
      {tabs.map((tab) => {
        const Icon = categoryIcon(tab.key)
        const on = value === tab.key
        return (
          <button key={tab.key} type="button" role="tab" aria-selected={on} onClick={() => onChange(tab.key)}
            className={cx('inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors',
              on ? 'bg-accent text-deep shadow-[0_8px_18px_-10px_rgb(242_159_5/.95)]' : 'bg-white/[.07] text-white/80 ring-1 ring-white/10 hover:bg-white/15 hover:text-white')}>
            <Icon className={cx('size-4', on ? 'text-deep' : 'text-accent')} /> {tabWord[tab.label] ?? tab.label}
          </button>
        )
      })}
    </div>
  )
  return (
    <div className="@container mb-4">
      <div role="tablist" data-search-tabs style={vars}
        className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 @lg:mx-0 @lg:grid @lg:overflow-visible @lg:px-0 @lg:[grid-template-columns:repeat(var(--n6),minmax(0,1fr))] @5xl:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]">
        {tabs.map((tab) => {
          const Icon = categoryIcon(tab.key)
          const on = value === tab.key
          return (
            <button key={tab.key} type="button" role="tab" aria-selected={on} onClick={() => onChange(tab.key)}
              className={cx('flex min-w-[70px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border px-1.5 py-1.5 text-center text-xs leading-tight font-semibold transition-colors @lg:min-w-0',
                tab.label.includes(' ') ? 'whitespace-normal' : 'whitespace-nowrap',
                on ? 'border-brand bg-brand text-on-brand shadow-card' : 'border-line bg-white text-ink hover:border-brand/50 hover:bg-brand-light/40')}>
              <Icon className="size-[18px]" /> {tabWord[tab.label] ?? tab.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
export const tabFromParams = (sp: URLSearchParams): SearchTab => (SEARCH_TABS.find((t) => t.key === sp.get('cat'))?.key ?? FIRST_TAB)

