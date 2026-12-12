import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BubbleMap, type Spot as Bubble } from '../../components/BubbleMap'
import { ArrowLeft, Maximize2 } from 'lucide-react'
import { api } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP } from '../../lib/categories'
import { COUNTRIES, placeOf, type Place } from '../../lib/geo'
import type { InventoryCategory } from '../../lib/types'
import { Button, Card, PageHeader, Spinner, cx } from '../../components/ui'

interface Row { place?: string | null; country?: string | null; market: string; category: InventoryCategory; total: number; active: number; marketplace: number; suppliers: number }
interface Spot { key: string; label: string; at: [number, number]; known: boolean; country: string; total: number; active: number; marketplace: number; byCat: Partial<Record<InventoryCategory, number>> }

const BUBBLE = '#1d6a9e'
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Admin: where the inventory is. World view = one bubble per country; click a country for its cities. Counts only. */
export default function AdminInventoryMap() {
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'inventory-map'], queryFn: () => api.get<Row[]>('/admin/inventory-map') })
  const [cats, setCats] = useState<InventoryCategory[]>([])
  const [activeOnly, setActiveOnly] = useState(true)
  const [country, setCountry] = useState<string | null>(null)

  // Every row resolved to a place (city when known, else the country).
  const places = useMemo(() => (data ?? []).filter((r) => !cats.length || cats.includes(r.category)).map((r) => ({ r, p: placeOf(r.place, r.market, r.country) as Place })), [data, cats])
  const count = (r: Row) => (activeOnly ? r.active : r.total)
  const add = (m: Map<string, Spot>, key: string, label: string, at: [number, number], known: boolean, cc: string, r: Row) => {
    const s = m.get(key) ?? { key, label, at, known, country: cc, total: 0, active: 0, marketplace: 0, byCat: {} }
    s.total += r.total; s.active += r.active; s.marketplace += r.marketplace; s.byCat[r.category] = (s.byCat[r.category] ?? 0) + count(r)
    m.set(key, s)
  }
  const countries = useMemo(() => {
    const m = new Map<string, Spot>()
    for (const { r, p } of places) { const c = COUNTRIES[p.country]; add(m, p.country, c?.name ?? p.country, c?.at ?? p.at, true, p.country, r) }
    return [...m.values()].filter((s) => (activeOnly ? s.active : s.total) > 0).sort((a, b) => (activeOnly ? b.active - a.active : b.total - a.total))
  }, [places, activeOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  const cities = useMemo(() => {
    if (!country) return []
    const m = new Map<string, Spot>()
    for (const { r, p } of places.filter((x) => x.p.country === country)) add(m, p.key, p.label, p.at, p.known, p.country, r)
    return [...m.values()].filter((s) => (activeOnly ? s.active : s.total) > 0).sort((a, b) => (activeOnly ? b.active - a.active : b.total - a.total))
  }, [places, country, activeOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  const spots = country ? cities : countries
  const totals = useMemo(() => ({ listings: (data ?? []).reduce((t, r) => t + count(r), 0), countries: countries.length, places: new Set(places.filter((x) => count(x.r) > 0).map((x) => x.p.key)).size }), [data, countries, places, activeOnly]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- map (Google Maps or OpenStreetMap, see BubbleMap) ----
  const [fitKey, setFitKey] = useState(0)
  const bubbles = useMemo<Bubble[]>(() => spots.map((s) => {
    const n = activeOnly ? s.active : s.total
    const top = Object.entries(s.byCat).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).filter(([, v]) => v).map(([k, v]) => `${CATEGORY_MAP[k as InventoryCategory]?.label ?? k}: ${v}`).join('<br>')
    return { key: s.key, label: s.label, at: s.at, n, light: !s.known, tip: `<b>${esc(s.label)}</b><br>${n} listing${n === 1 ? '' : 's'}${activeOnly ? ' (active)' : ''} · ${s.marketplace} on the network<br><span style="color:#7b756b">${top}</span>${country ? '' : '<br><i>Click for cities</i>'}` }
  }), [spots, activeOnly, country])

  if (isLoading || !data) return <Spinner />
  const cName = country ? COUNTRIES[country]?.name ?? country : null
  return (
    <>
      <PageHeader title="Inventory map" subtitle="Where the listings are: countries, then cities. Click a country on the map or in the list." />
      <div className="mb-4 grid grid-cols-3 gap-3">
        {[['Listings' + (activeOnly ? ' (active)' : ''), totals.listings], ['Countries', totals.countries], ['Cities / places', totals.places]].map(([l, v]) => (
          <div key={l} className="rounded-xl border border-line bg-white px-4 py-3"><p className="text-xs text-muted">{l}</p><p className="text-xl font-bold tabular-nums">{v}</p></div>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setCats([])} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', !cats.length ? 'border-brand bg-brand text-on-brand' : 'border-line text-muted')}>All products</button>
        {CATEGORIES.map((c) => {
          const on = cats.includes(c.key)
          return <button key={c.key} type="button" onClick={() => setCats((x) => (on ? x.filter((y) => y !== c.key) : [...x, c.key]))} className={cx('rounded-full border px-3 py-1 text-xs font-semibold', on ? 'border-brand bg-brand-light text-brand' : 'border-line text-muted')}>{c.label}</button>
        })}
        <label className="ml-auto flex items-center gap-2 text-xs font-semibold"><input type="checkbox" className="accent-brand" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> Active listings only</label>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="relative h-[560px] overflow-hidden rounded-xl border border-line bg-white">
          <BubbleMap spots={bubbles} color={BUBBLE} zoomIn={country ? 4 : 2} fitKey={`${country}-${fitKey}`} onSpotClick={country ? undefined : (b) => setCountry(spots.find((x) => x.key === b.key)?.country ?? null)} />
          <div className="absolute top-2 right-2 z-[500] flex gap-1">
            {country && <Button size="sm" variant="outline" className="bg-white" onClick={() => setCountry(null)}><ArrowLeft className="size-4" /> World</Button>}
            <Button size="sm" variant="outline" className="bg-white" onClick={() => setFitKey((k) => k + 1)}><Maximize2 className="size-4" /> Fit</Button>
          </div>
          <div className="absolute bottom-6 left-2 z-[500] rounded-lg border border-line bg-white/95 px-3 py-2 text-[11px]">
            {country ? <><b>{cName}</b>: listings per city · lighter bubble = city not on our list</> : 'Listings per country · click a bubble for its cities'}
          </div>
        </div>
        <Card className="max-h-[560px] overflow-y-auto" title={country ? <span className="flex items-center gap-2"><button type="button" className="text-brand" onClick={() => setCountry(null)} aria-label="Back to countries"><ArrowLeft className="size-4" /></button>{cName}</span> : 'Countries'}>
          {!spots.length ? <p className="text-sm text-muted">No listings for these filters.</p> : (
            <ul className="divide-y divide-line text-sm">
              {spots.map((s) => {
                const n = activeOnly ? s.active : s.total
                const max = Math.max(...spots.map((x) => (activeOnly ? x.active : x.total)), 1)
                return (
                  <li key={s.key}>
                    <button type="button" disabled={!!country} onClick={() => setCountry(s.country)} className="w-full py-2 text-left disabled:cursor-default">
                      <span className="flex items-center justify-between gap-2"><span className={cx('font-semibold', !country && 'hover:underline')}>{s.label}</span><b className="tabular-nums">{n}</b></span>
                      <span className="mt-1 block h-1.5 rounded-full bg-paper"><span className="block h-full rounded-full" style={{ width: `${(n / max) * 100}%`, background: BUBBLE }} /></span>
                      <span className="mt-0.5 block text-[11px] text-muted">{Object.entries(s.byCat).filter(([, v]) => v).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).slice(0, 4).map(([k, v]) => `${CATEGORY_MAP[k as InventoryCategory]?.label ?? k} ${v}`).join(' · ')}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  )
}
