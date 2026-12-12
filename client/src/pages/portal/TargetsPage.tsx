// Sales targets page (owner, 26 Nov 2026): /admin/targets (MP4: per product, per account manager, overall; Super admin and Finance set) and
// /app/targets (agency: per own product, per staff login, overall; owner and Manager set, Staff and Read-only see). Month picker, the
// tracking cards, and the table to set a month's targets (sales value and / or bookings count per row, one currency at a time), copy last month.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, ChevronRight, Copy, Info, Plus, Save } from 'lucide-react'
import { api } from '../../lib/api'
import { Button, Card, ErrorNote, PageHeader, Spinner, cx } from '../../components/ui'
import { TargetGrid, type TargetsReport } from '../../components/Targets'

const shift = (month: string, by: number) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + by, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` }
type Row = { kind: string; refId: number; name: string; sub?: string | null; value: string; count: string; note: string }

export default function TargetsPage({ admin }: { admin?: boolean }) {
  const qc = useQueryClient()
  const [month, setMonth] = useState('')
  const base = admin ? '/admin/targets' : '/targets'
  const { data, isLoading, error } = useQuery({
    queryKey: ['targets', admin ? 'admin' : 'agency', month || 'current', false],
    queryFn: () => api.get<TargetsReport>(`${base}${month ? `?month=${month}` : ''}`),
  })
  if (error) return <><PageHeader title="Sales targets" /><ErrorNote error={error} /></>
  if (isLoading || !data) return <Spinner />
  const m = data.month
  const refresh = () => qc.invalidateQueries({ queryKey: ['targets'] })
  return (
    <>
      <PageHeader title="Sales targets" subtitle={admin
        ? 'Monthly targets per product, per account manager and for the whole platform: sales value and / or bookings, with the pace to stay in control.'
        : 'Your monthly targets per product, per staff login and overall: sales value and / or bookings, with the pace to stay in control.'} />
      <div className="mb-4 flex flex-wrap items-center gap-2" data-target-month={m}>
        <Button variant="outline" size="sm" onClick={() => setMonth(shift(m, -1))} aria-label="Previous month"><ChevronLeft className="size-4" /></Button>
        <span className="min-w-36 text-center font-semibold text-ink">{data.monthLabel}</span>
        <Button variant="outline" size="sm" onClick={() => setMonth(shift(m, 1))} aria-label="Next month" data-target-next><ChevronRight className="size-4" /></Button>
        <span className="text-xs text-muted">{data.phase === 'current' ? `Day ${data.day} of ${data.daysInMonth}` : data.phase === 'past' ? 'Month ended' : 'Coming month'} · {data.zone === 'Asia/Kolkata' ? 'India time' : data.zone}</span>
      </div>
      <div className="space-y-6">
        <TargetGrid report={data} emptyText={<p className="text-sm text-muted" data-target-empty>No targets for {data.monthLabel}.{data.canEdit ? ' Set them below.' : ''}</p>} />
        {data.canEdit && <Editor report={data} base={base} onSaved={refresh} />}
        <Card title={<span className="flex items-center gap-2"><Info className="size-4 text-brand" />How the actuals are counted</span>}>
          <ul className="space-y-1.5 text-sm text-ink/80" data-target-rules>
            {Object.entries(data.rules).map(([k, v]) => <li key={k}><b className="capitalize">{k === 'pace' ? 'Pace' : k === 'manager' ? 'Account manager' : k === 'staff' ? 'Staff login' : k === 'total' ? 'Overall' : 'Product'}:</b> {v}</li>)}
            <li><b>Counting:</b> a sale counts on the day it was confirmed (a later cancellation doesn't move it); rejected bookings never. Each currency has its own targets.</li>
          </ul>
        </Card>
      </div>
    </>
  )
}

function Editor({ report, base, onSaved }: { report: TargetsReport; base: string; onSaved: () => void }) {
  const admin = report.scope === 'admin'
  const [cur, setCur] = useState(report.homeCurrency)
  const build = useMemo(() => (c: string): Row[] => {
    const find = (kind: string, refId: number) => report.targets.find((t) => t.kind === kind && t.refId === refId && t.currency === c)
    const row = (kind: string, refId: number, name: string, sub?: string | null): Row => {
      const t = find(kind, refId)
      return { kind, refId, name, sub, value: t?.value ? String(t.value.target) : '', count: t?.count ? String(t.count.target) : '', note: t?.note ?? '' }
    }
    return [
      row('total', 0, admin ? 'Whole platform' : 'All my sales', 'Overall'),
      ...report.products.map((p) => row('product', p.id, p.name, 'Product')),
      ...report.people.map((p) => row(admin ? 'manager' : 'staff', p.id, p.name, p.sub)),
    ]
  }, [report, admin])
  const [rows, setRows] = useState<Row[]>(() => build(cur))
  useEffect(() => { setRows(build(cur)) }, [build, cur])
  const set = (i: number, k: 'value' | 'count' | 'note', v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const save = useMutation({
    mutationFn: () => api.put(base, {
      month: report.month, replace: false,
      items: rows.map((r) => ({ kind: r.kind, refId: r.refId, currency: cur, valueTarget: r.value ? Number(r.value) : null, countTarget: r.count ? Math.round(Number(r.count)) : null, note: r.note || null })),
    }),
    onSuccess: onSaved,
  })
  const copy = useMutation({ mutationFn: () => api.post(`${base}/copy?from=${shift(report.month, -1)}&to=${report.month}`), onSuccess: onSaved })
  // Accordion per group (27 Nov 2026, design review: 17 products × 3 fields stacked on a phone): only rows with a target show, plus
  // "+ Add a … target" to bring one in; the Save bar sticks to the bottom of the screen. Rows already shown stay shown until the
  // month / currency changes, so clearing a row and saving removes its target as before.
  const keyOf = (r: Row) => `${r.kind}:${r.refId}`
  const [shown, setShown] = useState<Set<string>>(new Set())
  useEffect(() => { setShown(new Set(build(cur).filter((r) => r.kind === 'total' || r.value || r.count || r.note).map(keyOf))) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [report.month, cur, report])
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const add = (key: string) => {
    if (!key) return
    setShown((x) => new Set(x).add(key))
    setTimeout(() => (document.querySelector(`[data-target-row="${key}"] [data-target-input="value"]`) as HTMLInputElement | null)?.focus(), 50)
  }
  const section = (kind: string) => rows.map((r, i) => ({ r, i })).filter((x) => x.r.kind === kind)
  const groups = [
    { id: 'total', title: 'Overall', items: section('total'), add: '' },
    { id: 'product', title: 'Per product', items: section('product'), add: 'Add a product target' },
    { id: 'people', title: admin ? 'Per account manager' : 'Per staff login', items: section(admin ? 'manager' : 'staff'), add: admin ? 'Add an account manager target' : 'Add a staff login target' },
  ]
  const setCount = rows.filter((r) => r.value || r.count).length
  return (
    <Card title={`Set targets for ${report.monthLabel}`} action={
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto py-1 text-sm" value={cur} onChange={(e) => setCur(e.target.value)} aria-label="Currency" data-target-currency>
          {report.currencies.map((c) => <option key={c}>{c}</option>)}
        </select>
        <Button size="sm" variant="outline" onClick={() => copy.mutate()} disabled={copy.isPending} data-target-copy><Copy className="size-4" /> Copy last month</Button>
      </div>}>
      <p className="-mt-1 mb-3 text-xs text-muted">Fill a sales value, a bookings count or both; leave both empty for no target. Targets in other currencies are kept.</p>
      <div className="space-y-3" data-target-editor>
        {groups.map((g) => {
          if (!g.items.length) return null
          const visible = g.items.filter(({ r }) => shown.has(keyOf(r)))
          const hidden = g.items.filter(({ r }) => !shown.has(keyOf(r)))
          const open = !closed[g.id]
          const withTarget = g.items.filter(({ r }) => r.value || r.count).length
          return (
            <section key={g.id} className="rounded-xl border border-line-soft" data-target-group={g.id}>
              <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left" aria-expanded={open} onClick={() => setClosed((c) => ({ ...c, [g.id]: open }))} data-target-group-toggle={g.id}>
                <span className="text-sm font-semibold text-ink">{g.title} <span className="ml-1 rounded-full bg-paper px-2 text-xs font-bold text-muted tabular-nums">{withTarget}{g.id !== 'total' ? ` of ${g.items.length}` : ''}</span></span>
                <ChevronDown className={cx('size-4 text-muted transition-transform', open && 'rotate-180')} />
              </button>
              {open && (
                <div className="border-t border-line-soft">
                  {visible.length === 0 && <p className="px-3 py-2.5 text-xs text-muted">No targets here yet.</p>}
                  <div className="divide-y divide-line-soft">
                    {visible.map(({ r, i }) => (
                      <div key={keyOf(r)} className={cx('grid grid-cols-2 items-center gap-2 p-2.5 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1.2fr)]', (r.value || r.count) && 'bg-brand-light/30')} data-target-row={keyOf(r)}>
                        <div className="col-span-2 min-w-0 sm:col-span-1">
                          <p className="truncate text-sm font-medium text-ink">{r.name}</p>
                          {r.sub && <p className="truncate text-xs text-muted">{r.sub}</p>}
                        </div>
                        <label className="text-xs text-muted">Sales ({cur})
                          <input className="input mt-0.5 w-full py-1 text-sm" type="number" min={0} inputMode="decimal" value={r.value} onChange={(e) => set(i, 'value', e.target.value)} data-target-input="value" />
                        </label>
                        <label className="text-xs text-muted">Bookings
                          <input className="input mt-0.5 w-full py-1 text-sm" type="number" min={0} inputMode="numeric" value={r.count} onChange={(e) => set(i, 'count', e.target.value)} data-target-input="count" />
                        </label>
                        <label className="col-span-2 text-xs text-muted sm:col-span-1">Note
                          <input className="input mt-0.5 w-full py-1 text-sm" maxLength={300} value={r.note} onChange={(e) => set(i, 'note', e.target.value)} placeholder="Optional" />
                        </label>
                      </div>
                    ))}
                  </div>
                  {g.add && hidden.length > 0 && (
                    <div className="flex items-center gap-2 border-t border-line-soft p-2.5">
                      <Plus className="size-4 shrink-0 text-brand" />
                      <select className="input w-full py-1 text-sm sm:w-auto" value="" onChange={(e) => add(e.target.value)} aria-label={g.add} data-target-add={g.id}>
                        <option value="">{g.add}…</option>
                        {hidden.map(({ r }) => <option key={keyOf(r)} value={keyOf(r)}>{r.name}{r.sub && g.id === 'people' ? ` (${r.sub})` : ''}</option>)}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </section>
          )
        })}
        <div className="m4t-sticky-save sticky z-10 -mx-5 flex items-center justify-between gap-3 border-t border-line bg-white px-5 py-3 shadow-[0_-6px_16px_-10px_rgb(0_0_0_/_0.25)]" data-target-savebar>
          <span className="text-xs text-muted">{setCount === 0 ? 'No targets yet' : `${setCount} target${setCount === 1 ? '' : 's'} in ${cur}`}</span>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-target-save><Save className="size-4" /> Save targets</Button>
        </div>
      </div>
    </Card>
  )
}
