// Admin → All settings → Travel themes (owner, 9 Dec 2026): the one theme list sellers pick from on holiday / sightseeing / activity
// listings, shown as "Travel by theme" tiles with counts on the home page and on Search. Super admin saves.
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { CATEGORIES } from '../../lib/categories'
import { Button, Card, ErrorNote, PageHeader, Spinner } from '../../components/ui'
import type { ThemesData } from '../../components/Themes'

interface ThemeDef { name: string; emoji?: string | null; on: boolean }
interface S { enabled: boolean; themes: ThemeDef[]; categories: string[]; onHome: boolean; onSearch: boolean }
interface V { settings: S; counts: ThemesData; defaults: ThemeDef[] }

export default function AdminThemes() {
  const q = useQuery({ queryKey: ['admin', 'themes'], queryFn: () => api.get<V>('/admin/themes') })
  const [d, setD] = useState<S | null>(null)
  const s = d ?? q.data?.settings
  const set = (p: Partial<S>) => setD({ ...s!, ...p })
  const setTheme = (i: number, p: Partial<ThemeDef>) => set({ themes: s!.themes.map((t, k) => (k === i ? { ...t, ...p } : t)) })
  const move = (i: number, by: number) => { const a = [...s!.themes]; const j = i + by; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ themes: a }) }
  const save = useMutation({ mutationFn: () => api.put('/admin/themes', s), onSuccess: () => { setD(null); void q.refetch() } })
  const count = (name: string) => q.data?.counts.themes.find((t) => t.name === name)?.count ?? 0
  return (
    <div data-admin-themes>
      <PageHeader title="Travel themes" subtitle="One theme list for holidays, sightseeing and activities. Sellers tick themes on their listings; buyers see “Travel by theme” tiles with counts on the home page and on Search." />
      {!s ? (q.error ? <ErrorNote error={q.error} /> : <Spinner />) : (
        <form className="grid gap-4 lg:grid-cols-[1.4fr_1fr]" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <Card title="Themes" action={<Button type="button" size="sm" variant="outline" onClick={() => set({ themes: [...s.themes, { name: '', emoji: '', on: true }] })}><Plus className="size-4" /> Add a theme</Button>}>
            <p className="mb-3 text-sm text-muted">The order here is the order sellers see. Counts = listings on the open network now (what visitors see). Names can't contain commas.</p>
            <div className="space-y-2">
              {s.themes.map((t, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-2" data-theme-row>
                  <input className="input w-16 text-center text-lg" value={t.emoji ?? ''} onChange={(e) => setTheme(i, { emoji: e.target.value })} placeholder="🧭" aria-label="Emoji" />
                  <input className="input min-w-0 flex-1" value={t.name} onChange={(e) => setTheme(i, { name: e.target.value.replace(/,/g, ' ') })} placeholder="Theme name" aria-label="Theme name" required />
                  <span className="w-16 text-right text-xs text-muted">{count(t.name)} on sale</span>
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={t.on} onChange={(e) => setTheme(i, { on: e.target.checked })} /> On</label>
                  <button type="button" className="rounded p-1 text-muted hover:text-brand" onClick={() => move(i, -1)} aria-label="Up"><ArrowUp className="size-4" /></button>
                  <button type="button" className="rounded p-1 text-muted hover:text-brand" onClick={() => move(i, 1)} aria-label="Down"><ArrowDown className="size-4" /></button>
                  <button type="button" className="rounded p-1 text-muted hover:text-red-600" onClick={() => set({ themes: s.themes.filter((_, k) => k !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted">Removing or renaming a theme doesn't change listings: a listing keeps the words its seller ticked.</p>
          </Card>
          <div className="space-y-4">
            <Card title="Where themes show">
              <div className="space-y-2 text-sm">
                <label className="flex gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} data-themes-enabled /> <b>Travel themes on</b></label>
                <label className="flex gap-2"><input type="checkbox" checked={s.onHome} onChange={(e) => set({ onHome: e.target.checked })} /> “Travel by theme” on the home page (above the packages)</label>
                <label className="flex gap-2"><input type="checkbox" checked={s.onSearch} onChange={(e) => set({ onSearch: e.target.checked })} /> Theme tiles + filter on Search (agents and the public website)</label>
              </div>
            </Card>
            <Card title="Products with themes">
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((c) => (
                  <label key={c.key} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm">
                    <input type="checkbox" checked={s.categories.includes(c.key)} onChange={(e) => set({ categories: e.target.checked ? [...s.categories, c.key] : s.categories.filter((x) => x !== c.key) })} /> {c.label}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-muted">The theme picker is on holiday, sightseeing and activity listings. Other products count only if their listings carry a “themes” value (e.g. from bulk upload).</p>
            </Card>
            <Card title="Save">
              <ErrorNote error={save.error} />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" loading={save.isPending} disabled={!d}>Save</Button>
                <Button type="button" variant="outline" onClick={() => set({ themes: q.data!.defaults.map((t) => ({ ...t })) })}>Back to the default list</Button>
              </div>
            </Card>
          </div>
        </form>
      )}
    </div>
  )
}
