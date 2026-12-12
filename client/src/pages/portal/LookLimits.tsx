import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gauge, RotateCcw } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money, plural } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Notice, Spinner, Tabs, cx } from '../../components/ui'
import { brandName } from '../../lib/brand'

export interface LookRow { kind: string; key: string; name: string; owner?: string | null; looks: number; books: number; ratio?: number | null; limit?: number | null; status: string; detail?: string | null }
export interface LookPlanRule { dailyLooks: number; freeLooks: number; maxRatio: number; action: 'Warn' | 'BlockDay' | 'BlockUntilBooking'; channelDailyLooks: number; channelFreeLooks: number; channelMaxRatio: number }
interface MyLook {
  enabled: boolean; plan: string; rule: LookPlanRule; own: LookRow; channel: LookRow
  portalLimits: { subAgentDailyLooks?: number | null; subAgentMaxRatio?: number | null; visitorDailyLooks?: number | null }
  defaultSubAgentDailyLooks: number; defaultSubAgentMaxRatio: number; defaultVisitorDailyLooks: number; defaultPartnerDailyLooks: number; defaultPartnerMaxRatio: number
  rows: LookRow[]
}

export const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'gray'> = { OK: 'green', 'Near limit': 'amber', 'Over (warned)': 'amber', Blocked: 'red' }
export const KIND_LABEL: Record<string, string> = { Agent: 'Agency', Channel: 'Website + API', SubAgent: 'Sub-agent', Visitor: 'Website visitor', Partner: 'API partner', Public: 'Public visitor' }
const lim = (n: number) => (n > 0 ? n.toLocaleString('en-IN') : 'No limit')

/** Usage bar: looks against the allowed number today. */
export function UsageBar({ r }: { r: LookRow }) {
  const pct = r.limit ? Math.min(100, Math.round((r.looks / r.limit) * 100)) : null
  return (
    <div className="min-w-36">
      <p className="text-sm"><b>{r.looks.toLocaleString('en-IN')}</b>{r.limit ? <span className="text-muted"> / {r.limit.toLocaleString('en-IN')}</span> : null} <span className="text-xs text-muted">searches</span></p>
      {pct != null && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-paper"><div className={cx('h-full rounded-full', pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${Math.max(3, pct)}%` }} /></div>}
    </div>
  )
}

export function LookTable({ rows, onReset }: { rows: LookRow[]; onReset?: (r: LookRow) => void }) {
  if (!rows.length) return <Empty title="No searches yet">Searches appear here as people use the site.</Empty>
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Who</th><th>Searches</th><th className="text-right">Bookings</th><th className="text-right">Searches per booking</th><th>Status</th>{onReset && <th />}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.kind + r.key}>
            <td><b>{r.name}</b><span className="block text-xs text-muted">{KIND_LABEL[r.kind] ?? r.kind}{r.owner ? ` · ${r.owner}` : ''}</span></td>
            <td><UsageBar r={r} />{r.detail && <span className="block text-[11px] text-muted">{r.detail}</span>}</td>
            <td className="text-right tabular-nums">{r.books}</td>
            <td className="text-right tabular-nums">{r.ratio ?? (r.books === 0 && r.looks > 0 ? '∞' : '—')}</td>
            <td><Badge tone={STATUS_TONE[r.status] ?? 'gray'}>{r.status}</Badge></td>
            {onReset && <td className="text-right">{r.looks > 0 && <Button size="sm" variant="ghost" onClick={() => onReset(r)}><RotateCcw className="size-3.5" /> Clear today</Button>}</td>}
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

/** My Portal → Search limits: the agency's own limits from the admin, its usage, and the limits it sets for its portal. */
export function LimitsTab({ hasPortal }: { hasPortal: boolean }) {
  const qc = useQueryClient()
  const [days, setDays] = useState<'1' | '7' | '30'>('1')
  const q = useQuery({ queryKey: ['my-portal', 'look', days], queryFn: () => api.get<MyLook>(`/my-portal/look-to-book?days=${days}`) })
  const [f, setF] = useState({ sub: '', ratio: '', visitor: '' })
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (q.data) setF({ sub: q.data.portalLimits.subAgentDailyLooks?.toString() ?? '', ratio: q.data.portalLimits.subAgentMaxRatio?.toString() ?? '', visitor: q.data.portalLimits.visitorDailyLooks?.toString() ?? '' })
  }, [q.data])
  const save = useMutation({
    mutationFn: () => api.put('/my-portal/look-limits', { subAgentDailyLooks: f.sub === '' ? null : Number(f.sub), subAgentMaxRatio: f.ratio === '' ? null : Number(f.ratio), visitorDailyLooks: f.visitor === '' ? null : Number(f.visitor) }),
    onSuccess: () => { setSaved(true); void qc.invalidateQueries({ queryKey: ['my-portal', 'look'] }) },
  })
  if (q.isLoading) return <Spinner />
  if (!q.data) return <ErrorNote error={q.error} />
  const d = q.data
  return (
    <div className="space-y-5">
      {!d.enabled && <Notice>Search limits are switched off by {brandName()} right now. Usage is still shown.</Notice>}
      <div className="grid gap-4 md:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><Gauge className="size-4" /> Your own searches today</span>}>
          <UsageBar r={d.own} />
          <p className="mt-2 text-sm">{plural(d.own.books, 'booking')} today · <Badge tone={STATUS_TONE[d.own.status] ?? 'gray'}>{d.own.status}</Badge></p>
          <p className="mt-2 text-xs text-muted">{d.plan} plan: {lim(d.rule.dailyLooks)} a day{d.rule.maxRatio > 0 ? `, ${d.rule.freeLooks} free then ${d.rule.maxRatio} per booking` : ''}. Over the limit: {d.rule.action === 'Warn' ? 'a warning' : d.rule.action === 'BlockDay' ? 'search stops for the day' : 'search stops until you book'}.</p>
        </Card>
        <Card title="Your website + API (all your sub-agents, visitors and partners)">
          <UsageBar r={d.channel} />
          <p className="mt-2 text-sm">{plural(d.channel.books, 'order')} today · <Badge tone={STATUS_TONE[d.channel.status] ?? 'gray'}>{d.channel.status}</Badge></p>
          <p className="mt-2 text-xs text-muted">Your plan's cap: {lim(d.rule.channelDailyLooks)} a day{d.rule.channelMaxRatio > 0 ? `, ${d.rule.channelFreeLooks} free then ${d.rule.channelMaxRatio} per order` : ''}. The limits you set below can't be higher.</p>
        </Card>
      </div>

      {hasPortal && (
        <Card title="Limits for your website">
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); setSaved(false); save.mutate() }}>
            <Input label="Sub-agent searches a day" type="number" min={0} value={f.sub} onChange={(e) => setF({ ...f, sub: e.target.value })} placeholder={`Default ${lim(d.defaultSubAgentDailyLooks)}`} hint="Each agent; you can change one agent in Agents (B2B)" />
            <Input label="Sub-agent searches per booking" type="number" min={0} value={f.ratio} onChange={(e) => setF({ ...f, ratio: e.target.value })} placeholder={`Default ${lim(d.defaultSubAgentMaxRatio)}`} hint="After a few free searches" />
            <Input label="Visitor searches a day (per device)" type="number" min={0} value={f.visitor} onChange={(e) => setF({ ...f, visitor: e.target.value })} placeholder={`Default ${lim(d.defaultVisitorDailyLooks)}`} hint="Travellers who aren't logged in" />
            <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
              <Button type="submit" loading={save.isPending}>Save limits</Button>
              <span className="text-xs text-muted">Leave empty to use the default. API partners: set each partner's limit on the Partner API page (default {lim(d.defaultPartnerDailyLooks)} a day).</span>
            </div>
            <div className="sm:col-span-3"><ErrorNote error={save.error} />{saved && <Notice tone="green">Limits saved.</Notice>}</div>
          </form>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">Who is searching on your website and API</p>
        <Tabs value={days} onChange={setDays} tabs={[{ value: '1', label: 'Today' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} />
      </div>
      <LookTable rows={d.rows} />
    </div>
  )
}

interface Statement { mode: string; balance: number; currency: string; creditLimit: number; creditUsed: number; statement: { id: number; kind: string; amount: number; balanceAfter: number; currency: string; orderReference?: string | null; reference?: string | null; note?: string | null; createdBy: string; createdAt: string }[] }

/** Agency view of one sub-agent's prepaid balance: top up / take back, and the statement. */
export function BalancePanel({ customerId }: { customerId: number }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['my-portal', 'balance', customerId], queryFn: () => api.get<Statement>(`/my-portal/customers/${customerId}/balance`) })
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const top = useMutation({
    mutationFn: (sign: 1 | -1) => api.post(`/my-portal/customers/${customerId}/balance`, { amount: sign * Number(amount || 0), reference: reference || null, note: null }),
    onSuccess: () => { setAmount(''); setReference(''); void qc.invalidateQueries({ queryKey: ['my-portal', 'balance', customerId] }); void qc.invalidateQueries({ queryKey: ['my-portal', 'customers'] }) },
  })
  if (!q.data) return <Spinner />
  const d = q.data
  return (
    <div className="space-y-3 rounded-lg border border-line p-3">
      <p className="text-sm">Balance <b className="text-lg">{money(d.balance, d.currency)}</b></p>
      <div className="grid grid-cols-2 gap-2">
        <Input label="Amount" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Input label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / receipt" />
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="success" disabled={!Number(amount)} loading={top.isPending} onClick={() => top.mutate(1)}>Add to balance</Button>
        <Button type="button" size="sm" variant="outline" disabled={!Number(amount)} onClick={() => top.mutate(-1)}>Take back</Button>
      </div>
      <ErrorNote error={top.error} />
      {d.statement.length > 0 && (
        <div className="max-h-48 overflow-y-auto text-xs">
          {d.statement.map((e) => (
            <div key={e.id} className="flex justify-between gap-2 border-t border-line/60 py-1">
              <span>{date(e.createdAt, true)} · {e.kind === 'TopUp' ? 'Top-up' : e.kind === 'Order' ? 'Booking' : e.kind}{e.orderReference ? ` ${e.orderReference}` : e.reference ? ` (${e.reference})` : ''}</span>
              <span className={cx('tabular-nums', e.amount < 0 ? 'text-red-700' : 'text-emerald-700')}>{e.amount > 0 ? '+' : ''}{money(e.amount, e.currency)} → {money(e.balanceAfter, e.currency)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
