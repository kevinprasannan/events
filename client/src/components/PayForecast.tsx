// Payments follow-up → Forecast (owner, 3 Dec 2026: "payment prediction when i get"): money coming in (To collect) or going out (To pay) per week.
// Each open amount (unpaid instalments of bookings paid separately, open credit bookings with the account's payment terms) has its due date and
// an expected date: the agency's promise, else the due date moved by how late that agency usually pays this one (last 12 months), never before
// today. Server: PaymentFollowUpService.ForecastAsync (GET /api/payfollow/forecast?role=collect|pay).
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, Handshake, TrendingUp } from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { Badge, Empty, ErrorNote, Spinner, cx } from './ui'

interface Row { key: string; kind: string; bookingId?: number | null; connectionId?: number | null; reference?: string | null; title: string; counterpartyId: number; counterparty: string; currency: string; amount: number; due?: string | null; expected?: string | null; basis: 'promise' | 'habit' | 'due' | 'none'; habitDays?: number | null; overdue: boolean; bucket: string }
interface Bucket { key: string; label: string; from?: string | null; amount: number; count: number }
interface Cur { currency: string; total: number; overdue: number; noDate: number; next30: number; buckets: Bucket[] }
interface Agency { id: number; name: string; currency: string; amount: number; overdue: number; nextExpected?: string | null; habitDays?: number | null; samples: number; onTimePct: number }
interface Forecast { role: string; today: string; currencies: Cur[]; agencies: Agency[]; rows: Row[] }

export function habitText(days?: number | null, samples = 0) {
  if (days == null || samples < 2) return 'No history yet'
  if (days === 0) return 'Pays on time'
  return days > 0 ? `Usually ${days} day${days === 1 ? '' : 's'} late` : `Usually ${-days} day${days === -1 ? '' : 's'} early`
}
const BASIS: Record<Row['basis'], string> = { promise: 'Promised', habit: 'By their habit', due: 'Due date', none: 'No date' }

export function PayForecast({ collect }: { collect: boolean }) {
  const role = collect ? 'collect' : 'pay'
  const q = useQuery({ queryKey: ['payfollow', 'forecast', role], queryFn: () => api.get<Forecast>(`/payfollow/forecast?role=${role}`) })
  const [cur, setCur] = useState<string | null>(null)
  const [bucket, setBucket] = useState<string | null>(null)
  const d = q.data
  const c = d?.currencies.find((x) => x.currency === cur) ?? d?.currencies[0]
  const rows = useMemo(() => (d?.rows ?? []).filter((r) => r.currency === c?.currency && (!bucket || r.bucket === bucket)), [d, c, bucket])
  if (q.error) return <ErrorNote error={q.error} />
  if (!d) return <Spinner />
  if (!c) return <div data-pay-forecast="empty"><Empty title={collect ? 'Nothing coming in' : 'Nothing to pay'}>{collect ? 'Unpaid bookings and credit balances from your buyers show here with when they are expected.' : 'What you owe your suppliers shows here with when it is due.'}</Empty></div>
  const side = collect ? 'receive' : 'pay'
  const max = Math.max(1, ...c.buckets.map((b) => b.amount))
  const word = collect ? 'expected in' : 'to pay'
  return (
    <div className="space-y-4" data-pay-forecast>
      {d.currencies.length > 1 && (
        <div className="flex flex-wrap gap-2">{d.currencies.map((x) => (
          <button key={x.currency} type="button" onClick={() => { setCur(x.currency); setBucket(null) }} className={cx('rounded-full border px-3 py-1 text-sm font-medium', x.currency === c.currency ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>{x.currency}</button>
        ))}</div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-fc-tiles>
        <Tile icon={<TrendingUp className="size-4 text-brand" />} label={collect ? 'Total to come in' : 'Total to pay'} value={money(c.total, c.currency)} />
        <Tile icon={<CalendarClock className="size-4 text-amber-600" />} label={collect ? 'Expected in 30 days' : 'Due in 30 days'} value={money(c.next30, c.currency)} hint="incl. overdue" />
        <Tile icon={<AlertTriangle className="size-4 text-red-600" />} label="Overdue now" value={money(c.overdue, c.currency)} tone={c.overdue > 0 ? 'text-red-600' : undefined} />
        <Tile icon={<Handshake className="size-4 text-muted" />} label="No date yet" value={money(c.noDate, c.currency)} hint="credit without payment terms" />
      </div>

      {/* Weekly bars: overdue, this week … 8 weeks, later, no date. One series (this currency); click a bar to list its items. */}
      <section className="card p-4" data-fc-chart>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">{collect ? 'Money coming in' : 'Money going out'}, by week ({c.currency})</h3>
          <p className="text-xs text-muted">By the expected date: a promise, else the due date moved by the agency's usual delay. Click a bar to see its bookings.</p>
        </div>
        <div className="no-scrollbar mt-4 overflow-x-auto">
          <div className="flex h-48 min-w-[36rem] items-end gap-[2px] border-b border-line" role="list">
            {c.buckets.map((b) => {
              const h = b.amount > 0 ? Math.max(3, (b.amount / max) * 100) : 0
              const on = bucket === b.key
              return (
                <button key={b.key} type="button" role="listitem" onClick={() => setBucket(on ? null : b.key)} aria-pressed={on}
                  className="group relative flex h-full flex-1 flex-col items-center justify-end rounded-t px-0.5 hover:bg-paper focus-visible:bg-paper" data-fc-bar={b.key}
                  aria-label={`${b.label}: ${money(b.amount, c.currency)}, ${b.count} item${b.count === 1 ? '' : 's'}`}>
                  <span className="pointer-events-none absolute -top-1 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs text-white shadow-lift group-hover:block group-focus-visible:block">
                    {b.label}: {money(b.amount, c.currency)} · {b.count} item{b.count === 1 ? '' : 's'}
                  </span>
                  {b.amount > 0 && <span className="mb-1 text-[11px] font-semibold tabular-nums text-muted">{compact(b.amount)}</span>}
                  <span className={cx('w-full max-w-10 rounded-t', b.key === 'overdue' ? 'bg-red-500' : b.key === 'nodate' ? 'bg-line' : `side-${side} bg-[var(--s)]`, bucket && !on && 'opacity-40')} style={{ height: `${h}%` }} />
                </button>
              )
            })}
          </div>
          <div className="flex min-w-[36rem] gap-[2px] pt-1">
            {c.buckets.map((b) => <span key={b.key} className={cx('flex-1 text-center text-[11px] leading-tight', b.key === 'overdue' ? 'font-semibold text-red-700' : 'text-muted')}>{b.key === 'overdue' ? '⚠ ' : ''}{b.label}</span>)}
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <section className="card" data-fc-rows>
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h3 className="font-semibold">{bucket ? `${c.buckets.find((b) => b.key === bucket)?.label}: ` : ''}{rows.length} item{rows.length === 1 ? '' : 's'}</h3>
            {bucket && <button type="button" className="text-sm text-brand" onClick={() => setBucket(null)}>Show all</button>}
          </header>
          <ul className="divide-y divide-line">
            {rows.slice(0, 200).map((r) => (
              <li key={r.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm" data-fc-row={r.key}>
                <div className="w-24 shrink-0">
                  <p className={cx('font-semibold', r.overdue && 'text-red-700')}>{r.expected ? date(r.expected) : 'No date'}</p>
                  <p className="text-xs text-muted">{BASIS[r.basis]}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.counterparty}</p>
                  <p className="truncate text-xs text-muted">
                    {r.bookingId ? <Link className="text-brand" to={`/app/${collect ? 'sales' : 'trips'}?booking=${r.bookingId}`}>{r.reference}</Link> : r.reference} {r.title}
                    {r.due ? ` · due ${date(r.due)}` : ''}{r.overdue ? ' (overdue)' : ''}
                  </p>
                </div>
                <span className="font-semibold tabular-nums">{money(r.amount, r.currency)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card self-start" data-fc-agencies>
          <header className="border-b border-line px-4 py-3"><h3 className="font-semibold">{collect ? 'By agency and how they pay' : 'By supplier'}</h3></header>
          <ul className="divide-y divide-line">
            {d.agencies.filter((a) => a.currency === c.currency).slice(0, 30).map((a) => (
              <li key={`${a.id}-${a.currency}`} className="px-4 py-2.5 text-sm" data-fc-agency={a.id}>
                <div className="flex items-center justify-between gap-2"><span className="truncate font-medium">{a.name}</span><span className="font-semibold tabular-nums">{money(a.amount, a.currency)}</span></div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  {a.overdue > 0 && <Badge tone="red">{money(a.overdue, a.currency)} overdue</Badge>}
                  {collect && <Badge tone={a.habitDays == null ? 'gray' : a.habitDays <= 0 ? 'green' : a.habitDays <= 7 ? 'amber' : 'red'}>{habitText(a.habitDays, a.samples)}</Badge>}
                  {collect && a.samples >= 2 && <span>{a.onTimePct}% on time ({a.samples})</span>}
                  {a.nextExpected && <span>next {word} {date(a.nextExpected)}</span>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}

function Tile({ icon, label, value, hint, tone }: { icon: React.ReactNode; label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="card p-4">
      <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted uppercase">{icon} {label}</p>
      <p className={cx('mt-1 text-lg font-bold tabular-nums', tone)}>{value}</p>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  )
}

/** 2.4L, 85k, 1.2M: short amounts over the bars (the full amount is in the tooltip and the list). */
function compact(n: number) {
  if (n >= 1e7) return `${(n / 1e7).toFixed(1)}Cr`
  if (n >= 1e5) return `${(n / 1e5).toFixed(1)}L`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(Math.round(n))
}
