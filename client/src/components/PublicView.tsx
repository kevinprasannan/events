import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EyeOff, Lock, ShieldCheck } from 'lucide-react'
import { api } from '../lib/api'
import { CATEGORY_MAP } from '../lib/categories'
import type { InventoryCategory } from '../lib/types'
import { useAuth } from '../auth/AuthContext'
import { Button, ButtonLink, Card, cx } from './ui'
import { productOn } from '../lib/products'

/**
 * What visitors who are not logged in may see (owner, 21 Nov 2026: restrict the open front screen, "Teaser + admin control"):
 * per category Off / Teaser / Full. Teaser = the top few results with a "from" price; suppliers, availability and full details
 * are for registered agents, so buyers and suppliers connect on the platform.
 */
export type PublicViewMode = 'Off' | 'Teaser' | 'Full'
export interface PublicViewSettings { categories: { category: InventoryCategory; mode: PublicViewMode }[]; teaserResults: number; dealsOnHome: number }

export function usePublicView() {
  return useQuery({ queryKey: ['public-view'], queryFn: () => api.get<PublicViewSettings>('/public/search/view'), staleTime: 300_000 })
}
export const publicMode = (v: PublicViewSettings | undefined, c: InventoryCategory): PublicViewMode =>
  v?.categories.find((x) => x.category === c)?.mode ?? 'Teaser'

/** Wraps a public search so the page knows whether the answer was a teaser and how many more an agent would see. */
export function useTeaser<Q, R extends { teaser?: boolean; more?: number }>(fn: (q: Q) => Promise<R>, resetKey: unknown) {
  const [info, setInfo] = useState<{ teaser: boolean; more: number } | null>(null)
  useEffect(() => setInfo(null), [resetKey])
  const search = (q: Q) => fn(q).then((r) => { setInfo({ teaser: !!r.teaser, more: r.more ?? 0 }); return r })
  return { search, info }
}

/** Under the results: why only a few are shown, and the way in. */
export function TeaserNote({ info, shown }: { info: { teaser: boolean; more: number } | null; shown?: number }) {
  const { user, openLogin } = useAuth()
  if (!info?.teaser || user) return null
  return (
    <div className="mt-6 flex flex-col gap-4 rounded-xl border border-brand/20 bg-brand-light/40 p-5 sm:flex-row sm:items-center">
      <Lock className="size-8 shrink-0 text-brand" />
      <div className="flex-1 text-sm">
        <b className="block text-base">
          {info.more > 0 ? `${info.more} more option${info.more === 1 ? '' : 's'} for registered agents` : 'Full details are for registered agents'}
        </b>
        <span className="text-muted">
          {shown ? `You are seeing the top ${shown}. ` : ''}Verified suppliers, their ratings and answer times, live availability, your own trade price,
          itineraries and policies are shown after you log in. Book directly with good suppliers across the network.
        </span>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button variant="outline" onClick={openLogin}>Log in</Button>
        <ButtonLink to="/become-an-agent">Become an agent</ButtonLink>
      </div>
    </div>
  )
}

const MODES: { v: PublicViewMode; label: string }[] = [{ v: 'Off', label: 'Off' }, { v: 'Teaser', label: 'Teaser' }, { v: 'Full', label: 'Full' }]

/** Admin: Off / Teaser / Full per category, teaser length and deals on the public home page. */
export function PublicViewAdminCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-public-view'], queryFn: () => api.get<PublicViewSettings>('/admin/public-view') })
  const [s, setS] = useState<PublicViewSettings | null>(null)
  useEffect(() => { if (q.data) setS(q.data) }, [q.data])
  const save = useMutation({
    mutationFn: (v: PublicViewSettings) => api.put<PublicViewSettings>('/admin/public-view', v),
    onSuccess: (d) => { qc.setQueryData(['admin-public-view'], d); qc.invalidateQueries({ queryKey: ['public-view'] }); setS(d) },
  })
  if (!s) return null
  const set = (c: InventoryCategory, mode: PublicViewMode) => setS({ ...s, categories: s.categories.map((x) => (x.category === c ? { ...x, mode } : x)) })
  const dirty = JSON.stringify(s) !== JSON.stringify(q.data)
  return (
    <Card title={<span className="flex items-center gap-2"><EyeOff className="size-4 text-brand" /> What the public sees</span>} className="mt-6">
      <div className="p-5">
        <p className="mb-4 text-sm text-muted">
          For visitors who are not logged in (the network4Travel website and its search). <b>Teaser</b>: only the top results with a "from" price,
          no supplier, no stock left, no seat maps, itineraries, documents or policies. <b>Off</b>: "log in to search". <b>Full</b>: everything except the supplier.
          Agents always see everything they may book.
        </p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {s.categories.filter((c) => productOn(c.category)).map((c) => (
            <div key={c.category} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
              <span className="text-sm font-semibold">{CATEGORY_MAP[c.category]?.label ?? c.category}{c.category === 'Car' ? ' + transfers' : ''}</span>
              <div className="flex overflow-hidden rounded-md border border-line text-xs">
                {MODES.map((m) => (
                  <button key={m.v} type="button" onClick={() => set(c.category, m.v)}
                    className={cx('px-2.5 py-1 font-semibold', c.mode === m.v ? (m.v === 'Off' ? 'bg-ink text-white' : 'bg-brand text-on-brand') : 'bg-white hover:bg-paper')}>
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-4">
          <label className="text-sm">
            <span className="mb-1 block font-semibold">Results shown per search (teaser)</span>
            <input type="number" min={1} max={20} className="input w-28" value={s.teaserResults} onChange={(e) => setS({ ...s, teaserResults: Number(e.target.value) || 1 })} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-semibold">Deals on the home page</span>
            <input type="number" min={0} max={24} className="input w-28" value={s.dealsOnHome} onChange={(e) => setS({ ...s, dealsOnHome: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <Button disabled={!dirty || save.isPending} onClick={() => save.mutate(s)}><ShieldCheck className="size-4" /> Save</Button>
          {save.isSuccess && !dirty && <span className="text-sm text-green-700">Saved</span>}
        </div>
      </div>
    </Card>
  )
}
