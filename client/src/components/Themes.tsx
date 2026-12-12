// Travel themes (owner, 9 Dec 2026): one theme list the admin edits (Admin → All settings → Travel themes), theme tiles with counts on
// Search and the home page ("Travel by theme"), and the theme picker on holiday / sightseeing / activity listings.
// A listing keeps its themes in the "themes" attribute (comma separated); older free-text values stay and still match.
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useT } from '../lib/i18n'
import { cx } from './ui'

export interface ThemeCount { name: string; emoji?: string | null; count: number; byCategory: Record<string, number> }
export interface ThemesData { enabled: boolean; onHome: boolean; onSearch: boolean; categories: string[]; themes: ThemeCount[] }

/** Theme tiles with counts for whoever is looking (an agency: what it may book; a visitor: the open marketplace). */
export function useThemes(enabled = true) {
  return useQuery({ queryKey: ['themes'], queryFn: () => api.get<ThemesData>('/themes'), staleTime: 5 * 60_000, enabled, retry: false })
}

/** Listing form: pick the listing's themes from the admin's list; values typed before (not on the list) are kept. */
export function ThemePicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const q = useQuery({ queryKey: ['theme-options'], queryFn: () => api.get<{ themes: { name: string; emoji?: string | null }[] }>('/themes/options'), staleTime: 5 * 60_000 })
  const picked = value.split(',').map((s) => s.trim()).filter(Boolean)
  const names = (q.data?.themes ?? []).map((t) => t.name)
  const extra = picked.filter((p) => !names.some((n) => n.toLowerCase() === p.toLowerCase()))
  const has = (n: string) => picked.some((p) => p.toLowerCase() === n.toLowerCase())
  const toggle = (n: string) => onChange((has(n) ? picked.filter((p) => p.toLowerCase() !== n.toLowerCase()) : [...picked, n]).join(', '))
  return (
    <div className="sm:col-span-2 lg:col-span-3" data-theme-picker>
      <span className="label">{label} <span className="font-normal normal-case">· {picked.length} selected · buyers find it under "Travel by theme"</span></span>
      <div className="flex flex-wrap gap-2">
        {[...(q.data?.themes ?? []), ...extra.map((name) => ({ name, emoji: null }))].map((t) => (
          <button type="button" key={t.name} onClick={() => toggle(t.name)} aria-pressed={has(t.name)} data-theme-option={t.name}
            className={cx('rounded-full border px-3 py-1 text-xs font-semibold', has(t.name) ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white text-ink hover:border-brand/50')}>
            {t.emoji ? <span className="mr-1">{t.emoji}</span> : null}{t.name}
          </button>
        ))}
        {q.isLoading && <span className="text-xs text-muted">Loading themes…</span>}
      </div>
    </div>
  )
}

/** "Travel by theme" tiles: only themes with something on sale; the count is for one product, or all of them. */
export function ThemeTiles({ data, category, selected, onPick, dark, limit }: {
  data?: ThemesData; category?: string; selected?: string | null; onPick: (name: string | null) => void; dark?: boolean; limit?: number
}) {
  const { t, tc } = useT()
  if (!data?.enabled) return null
  const rows = data.themes.map((x) => ({ ...x, n: category ? x.byCategory[category] ?? 0 : x.count })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)
  if (rows.length === 0) return null
  const unit = (n: number) => category === 'Holidays' ? (n === 1 ? t('holiday') : t('holidays')) : category === 'Sightseeing' ? (n === 1 ? t('tour') : t('tours'))
    : category === 'Activity' ? (n === 1 ? t('activity') : t('activities')) : n === 1 ? t('tour or activity') : t('tours & activities')
  return (
    <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar sm:flex-wrap" data-theme-tiles>
      {selected && (
        <button type="button" onClick={() => onPick(null)} className={cx('shrink-0 rounded-xl border px-3 py-2 text-xs font-semibold', dark ? 'border-white/30 text-white hover:bg-white/10' : 'border-line bg-white text-muted hover:border-brand/50')}>
          ✕ {t('All themes')}
        </button>
      )}
      {rows.slice(0, limit ?? rows.length).map((x) => (
        <button type="button" key={x.name} onClick={() => onPick(selected === x.name ? null : x.name)} aria-pressed={selected === x.name} data-theme-tile={x.name}
          className={cx('group flex shrink-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition hover:-translate-y-0.5 hover:shadow-card',
            selected === x.name ? 'border-brand bg-brand text-on-brand' : dark ? 'border-white/15 bg-white/10 text-white hover:bg-white/15' : 'border-line bg-white text-ink hover:border-brand/40')}>
          <span className="text-2xl leading-none" aria-hidden>{x.emoji ?? '🧭'}</span>
          <span className="min-w-0">
            <span className="block text-sm font-bold leading-tight">{tc(x.name)}</span>
            <span className={cx('block text-xs', selected === x.name ? 'text-on-brand/80' : dark ? 'text-white/70' : 'text-muted')}>{x.n} {unit(x.n)}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
