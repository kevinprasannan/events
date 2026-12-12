import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Plus, RefreshCw, Save, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Button, Card, ErrorNote, Input, Notice, PageHeader, Spinner, Textarea } from '../../components/ui'

/** Match Infrastructure/Roe.cs */
interface Pair { from: string; to: string; rate: number }
interface AgencyRate extends Pair { userId: number; note?: string | null }
interface Settings { auto: boolean; sourceUrl: string; marginPercent: number; manual: Pair[]; agency: AgencyRate[]; disclaimer: string }
interface Row { currency: string; perUsd?: number | null; perInr?: number | null; inrPer?: number | null; day?: string | null }
interface AdminRoe { settings: Settings; market: Row[]; lastFetch?: string | null; lastSource?: string | null; currencies: string[]; agencyNames: Record<number, string> }
interface Point { day: string; rate: number }

const fmt = (v?: number | null, d = 4) => (v == null ? '-' : v.toLocaleString('en-IN', { maximumFractionDigits: d }))

/** Admin → Exchange rates (ROE): daily market rates, margin, fixed rates, rates for an agency, disclaimer. */
export default function AdminRoe() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-roe'], queryFn: () => api.get<AdminRoe>('/admin/roe') })
  const agents = useQuery({ queryKey: ['admin', 'agents', 'roe'], queryFn: () => api.get<{ items: { id: number; agencyName: string; role?: string }[] }>('/admin/users?pageSize=200') })
  const [s, setS] = useState<Settings | null>(null)
  const [pair, setPair] = useState({ from: 'AED', to: 'INR' })
  useEffect(() => { if (q.data) setS(q.data.settings) }, [q.data])
  const save = useMutation({ mutationFn: (v: Settings) => api.put<Settings>('/admin/roe', v), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-roe'] }) })
  const fetchNow = useMutation({ mutationFn: () => api.post<{ message: string }>('/admin/roe/fetch'), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-roe'] }) })
  const hist = useQuery({ queryKey: ['roe-history', pair], queryFn: () => api.get<Point[]>(`/roe/history?from=${pair.from}&to=${pair.to}&days=30`) })
  if (!q.data || !s) return <Spinner />
  const cur = q.data.currencies
  const set = (p: Partial<Settings>) => setS({ ...s, ...p })
  const fixedFor = (c: string) => s.manual.find((m) => (m.from === c && m.to === 'INR'))
  const setFixed = (c: string, v: string) => {
    const rest = s.manual.filter((m) => !(m.from === c && m.to === 'INR'))
    set({ manual: v === '' ? rest : [...rest, { from: c, to: 'INR', rate: Number(v) }] })
  }
  const agencyList = (agents.data?.items ?? []).filter((a) => a.role !== 'Admin')
  const pts = hist.data ?? []
  const min = Math.min(...pts.map((p) => p.rate)), max = Math.max(...pts.map((p) => p.rate))

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Exchange rates (ROE)" subtitle="Common rates for showing prices in each agency's currency. Bookings are always priced and paid in the supplier's currency." />
      <ErrorNote error={save.error ?? fetchNow.error} />
      {fetchNow.isSuccess && <Notice tone="green">{fetchNow.data.message}</Notice>}

      <Card title="Daily rates" className="mb-6" action={<Button size="sm" variant="outline" loading={fetchNow.isPending} onClick={() => fetchNow.mutate()}><RefreshCw className="size-4" /> Fetch today's rates</Button>}>
        <div className="space-y-4 p-5">
          <p className="text-sm text-muted">Last update: {q.data.lastFetch ? `${date(q.data.lastFetch, true)} from ${q.data.lastSource}` : 'not yet'}. Rates are fetched automatically once a day; if the source fails the last rates stay and admins get an alert.</p>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={s.auto} onChange={(e) => set({ auto: e.target.checked })} /> Update automatically every day</label>
            <Input label="Margin on market rates (%)" type="number" step="0.1" min={-10} max={20} value={s.marginPercent} onChange={(e) => set({ marginPercent: Number(e.target.value) })} hint="Added to converted amounts, e.g. 1.5" />
            <Input label="Rate source (https, free, no key)" value={s.sourceUrl} onChange={(e) => set({ sourceUrl: e.target.value })} />
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Currency</th><th className="text-right">Market: 1 = ? INR</th><th className="text-right">1 INR = ?</th><th>Fixed rate (1 = ? INR, overrides market)</th></tr></thead>
              <tbody>{q.data.market.filter((r) => r.currency !== 'INR').map((r) => (
                <tr key={r.currency}>
                  <td className="font-semibold">{r.currency}</td>
                  <td className="text-right tabular-nums">{fmt(r.inrPer)}</td>
                  <td className="text-right tabular-nums">{fmt(r.perInr, 6)}</td>
                  <td><input className="input w-36" type="number" min={0} step="0.0001" placeholder="market" value={fixedFor(r.currency)?.rate ?? ''} onChange={(e) => setFixed(r.currency, e.target.value)} aria-label={`Fixed rate for ${r.currency}`} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {s.manual.filter((m) => m.to !== 'INR').length > 0 && <p className="text-xs text-muted">Other fixed pairs: {s.manual.filter((m) => m.to !== 'INR').map((m) => `1 ${m.from} = ${m.rate} ${m.to}`).join(' · ')}</p>}
        </div>
      </Card>

      <Card title="Rates for an agency" className="mb-6">
        <div className="space-y-3 p-5">
          <p className="text-sm text-muted">A special rate for one agency (e.g. a large AED buyer). It wins over the fixed and market rates for that agency only. The agency can still choose to view prices with its own rates.</p>
          {s.agency.map((a, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-2">
              <label className="min-w-56 flex-1 text-sm"><span className="label">Agency</span>
                <select className="input" value={a.userId} onChange={(e) => set({ agency: s.agency.map((x, j) => (j === i ? { ...x, userId: Number(e.target.value) } : x)) })}>
                  <option value={0}>Choose…</option>
                  {agencyList.map((g) => <option key={g.id} value={g.id}>{g.agencyName} (#{g.id})</option>)}
                </select></label>
              <span className="pb-2 text-sm">1</span>
              <select className="input w-24" value={a.from} onChange={(e) => set({ agency: s.agency.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} aria-label="From">{cur.map((c) => <option key={c}>{c}</option>)}</select>
              <span className="pb-2 text-sm">=</span>
              <input className="input w-32" type="number" min={0} step="0.0001" value={a.rate} onChange={(e) => set({ agency: s.agency.map((x, j) => (j === i ? { ...x, rate: Number(e.target.value) } : x)) })} aria-label="Rate" />
              <select className="input w-24" value={a.to} onChange={(e) => set({ agency: s.agency.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })} aria-label="To">{cur.map((c) => <option key={c}>{c}</option>)}</select>
              <input className="input min-w-40 flex-1" placeholder="Note (optional)" value={a.note ?? ''} onChange={(e) => set({ agency: s.agency.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)) })} />
              <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ agency: s.agency.filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <button type="button" className="flex items-center gap-1 text-sm font-semibold text-brand" onClick={() => set({ agency: [...s.agency, { userId: 0, from: 'AED', to: 'INR', rate: q.data.market.find((r) => r.currency === 'AED')?.inrPer ?? 1, note: '' }] })}>
            <Plus className="size-4" /> Add agency rate
          </button>
        </div>
      </Card>

      <Card title="Disclaimer" className="mb-6">
        <div className="p-5"><Textarea rows={3} value={s.disclaimer} onChange={(e) => set({ disclaimer: e.target.value })} /><p className="mt-1 text-xs text-muted">Shown with converted prices, in booking forms and in currency settings.</p></div>
      </Card>

      <div className="mb-8 flex items-center gap-3">
        <Button loading={save.isPending} onClick={() => save.mutate({ ...s, agency: s.agency.filter((a) => a.userId > 0) })}><Save className="size-4" /> Save rates and settings</Button>
        {save.isSuccess && <span className="flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="size-4" /> Saved</span>}
      </div>

      <Card title="Last 30 days (market)">
        <div className="p-5">
          <div className="mb-3 flex items-center gap-2 text-sm">
            1 <select className="input w-24" value={pair.from} onChange={(e) => setPair({ ...pair, from: e.target.value })} aria-label="From">{cur.map((c) => <option key={c}>{c}</option>)}</select>
            = ? <select className="input w-24" value={pair.to} onChange={(e) => setPair({ ...pair, to: e.target.value })} aria-label="To">{cur.map((c) => <option key={c}>{c}</option>)}</select>
          </div>
          {!pts.length ? <p className="text-sm text-muted">No history yet: rates build up one day at a time.</p> : (
            <div className="table-wrap max-h-72 overflow-y-auto">
              <table className="table"><thead><tr><th>Day</th><th className="text-right">Rate</th><th className="w-1/2"></th></tr></thead>
                <tbody>{[...pts].reverse().map((p) => (
                  <tr key={p.day}><td>{date(p.day)}</td><td className="text-right tabular-nums">{fmt(p.rate, 6)}</td>
                    <td><div className="h-2 rounded-full bg-paper"><div className="h-full rounded-full bg-brand" style={{ width: `${max > min ? 15 + ((p.rate - min) / (max - min)) * 85 : 100}%` }} /></div></td></tr>
                ))}</tbody></table>
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
