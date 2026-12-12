// Cash flow (owner, 3 Dec 2026: "To collect and To pay relation ... another screen both" + "Forecast in Admin for own money"): money in vs
// money out per week, the net and the running balance from today, the items, and per party "they owe me / I owe them / net" (view only).
// Agencies: Payments follow-up → Cash flow (GET /api/payfollow/cashflow). MP4 admin: Payments & payouts → MP4 cash forecast
// (GET /api/admin/payments/cashflow). Server: Infrastructure/CashFlow.cs.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Scale } from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { Badge, Empty, ErrorNote, Spinner, cx } from './ui'
import { brandName } from '../lib/brand'

interface Row { key: string; dir: 'in' | 'out'; kind: string; title: string; reference?: string | null; partyId?: number | null; party: string; currency: string; amount: number; due?: string | null; expected?: string | null; basis: string; overdue: boolean; bucket: string; link?: string | null; maybe: boolean; habitDays?: number | null }
interface Bucket { key: string; label: string; from?: string | null; in: number; out: number; net: number; running: number; countIn: number; countOut: number }
interface Cur { currency: string; in: number; out: number; net: number; overdueIn: number; overdueOut: number; maybeIn: number; next30In: number; next30Out: number; buckets: Bucket[] }
interface Party { id: number; name: string; currency: string; in: number; out: number; net: number; overdueIn: number; overdueOut: number }
interface Flow { today: string; currencies: Cur[]; parties: Party[]; rows: Row[] }

const IN = 'var(--side-receive, #0d9488)', OUT = 'var(--side-pay, #ea580c)'
const BASIS: Record<string, string> = { promise: 'Promised', habit: 'By their habit', due: 'Due date', autorenew: 'Auto-renew', maybe: 'Maybe (no auto-renew)', none: 'No date' }
const KIND: Record<string, string> = { fees: 'Fee bill', plan: 'Plan renewal', paylater: 'Pay later', payout: 'Seller payout', refund: 'Refund', resale: 'Resale payout', booking: 'Booking', credit: 'Credit' }

function compact(n: number) {
  const a = Math.abs(n), s = n < 0 ? '−' : ''
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(1)}Cr`
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(1)}L`
  if (a >= 1e3) return `${s}${Math.round(a / 1e3)}k`
  return `${s}${Math.round(a)}`
}

/** admin: MP4's own money (labels "MP4 receives / MP4 pays"); else an agency's ("I receive / I pay"). */
export function CashFlowView({ admin }: { admin?: boolean }) {
  const q = useQuery({ queryKey: ['cashflow', admin ? 'mp4' : 'me'], queryFn: () => api.get<Flow>(admin ? '/admin/payments/cashflow' : '/payfollow/cashflow') })
  const [cur, setCur] = useState<string | null>(null)
  const [bucket, setBucket] = useState<string | null>(null)
  const [dir, setDir] = useState<'all' | 'in' | 'out'>('all')
  const d = q.data
  const c = d?.currencies.find((x) => x.currency === cur) ?? d?.currencies[0]
  const rows = useMemo(() => (d?.rows ?? []).filter((r) => r.currency === c?.currency && (!bucket || r.bucket === bucket) && (dir === 'all' || r.dir === dir)), [d, c, bucket, dir])
  if (q.error) return <ErrorNote error={q.error} />
  if (!d) return <Spinner />
  if (!c) return <div data-cashflow="empty"><Empty title="Nothing coming in or going out">{admin ? 'Fee bills, plan renewals, payouts and refunds show here with when they are expected.' : 'What agencies owe you and what you owe your suppliers show here, week by week.'}</Empty></div>
  const inWord = admin ? `${brandName()} receives` : 'Money in', outWord = admin ? `${brandName()} pays out` : 'Money out'
  const max = Math.max(1, ...c.buckets.map((b) => Math.max(b.in, b.out)))
  const parties = d.parties.filter((p) => p.currency === c.currency)
  const both = parties.filter((p) => p.in > 0 && p.out > 0)
  return (
    <div className="space-y-4" data-cashflow>
      {d.currencies.length > 1 && (
        <div className="flex flex-wrap gap-2">{d.currencies.map((x) => (
          <button key={x.currency} type="button" onClick={() => { setCur(x.currency); setBucket(null) }} className={cx('rounded-full border px-3 py-1 text-sm font-medium', x.currency === c.currency ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')}>{x.currency}</button>
        ))}</div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-cf-tiles>
        <Tile icon={<ArrowDownLeft className="size-4" style={{ color: IN }} />} label={inWord} value={money(c.in, c.currency)} hint={`${money(c.next30In, c.currency)} in the next 30 days`} />
        <Tile icon={<ArrowUpRight className="size-4" style={{ color: OUT }} />} label={outWord} value={money(c.out, c.currency)} hint={`${money(c.next30Out, c.currency)} in the next 30 days`} />
        <Tile icon={<Scale className="size-4 text-brand" />} label="Net" value={money(c.net, c.currency)} tone={c.net < 0 ? 'text-red-600' : 'text-emerald-700'} hint={c.net < 0 ? 'More going out than coming in' : 'More coming in than going out'} />
        <Tile icon={<AlertTriangle className="size-4 text-red-600" />} label="Overdue" value={`${money(c.overdueIn, c.currency)} in`} hint={`${money(c.overdueOut, c.currency)} out`} tone={c.overdueIn > 0 ? 'text-red-600' : undefined} />
      </div>
      {admin && c.maybeIn > 0 && <p className="text-xs text-muted" data-cf-maybe>Not counted above: <b>{money(c.maybeIn, c.currency)}</b> of plan renewals without auto-renew (maybe). They are in the list, marked "Maybe".</p>}

      <section className="card p-4" data-cf-chart>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{admin ? `${brandName()}'s money` : 'In and out'}, by week ({c.currency})</h3>
          <div className="flex items-center gap-3 text-xs" data-cf-legend>
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: IN }} /> {inWord}</span>
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: OUT }} /> {outWord}</span>
          </div>
        </div>
        <div className="no-scrollbar mt-4 overflow-x-auto">
          <div className="min-w-[40rem]">
            <div className="flex h-44 items-end gap-1 border-b border-line">
              {c.buckets.map((b) => {
                const on = bucket === b.key
                return (
                  <button key={b.key} type="button" onClick={() => setBucket(on ? null : b.key)} aria-pressed={on} data-cf-bar={b.key}
                    aria-label={`${b.label}: in ${money(b.in, c.currency)}, out ${money(b.out, c.currency)}, net ${money(b.net, c.currency)}`}
                    className={cx('group relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-t px-0.5 hover:bg-paper focus-visible:bg-paper', bucket && !on && 'opacity-40')}>
                    <span className="pointer-events-none absolute -top-1 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-ink px-2 py-1 text-left text-xs text-white shadow-lift group-hover:block group-focus-visible:block">
                      {b.label}<br />In {money(b.in, c.currency)} ({b.countIn}) · Out {money(b.out, c.currency)} ({b.countOut})<br />Net {money(b.net, c.currency)}{b.key !== 'nodate' ? ` · balance ${money(b.running, c.currency)}` : ''}
                    </span>
                    <span className="w-1/2 max-w-5 rounded-t" style={{ height: `${b.in ? Math.max(3, (b.in / max) * 100) : 0}%`, background: IN }} />
                    <span className="w-1/2 max-w-5 rounded-t" style={{ height: `${b.out ? Math.max(3, (b.out / max) * 100) : 0}%`, background: OUT }} />
                  </button>
                )
              })}
            </div>
            <div className="flex gap-1 pt-1">
              {c.buckets.map((b) => <span key={b.key} className={cx('flex-1 text-center text-[11px] leading-tight', b.key === 'overdue' ? 'font-semibold text-red-700' : 'text-muted')}>{b.key === 'overdue' ? '⚠ ' : ''}{b.label}</span>)}
            </div>
            <div className="mt-2 flex gap-1 border-t border-line pt-1 text-[11px] tabular-nums" data-cf-net>
              {c.buckets.map((b) => (
                <span key={b.key} className="flex-1 text-center">
                  <span className={cx('block font-semibold', b.net < 0 ? 'text-red-600' : b.net > 0 ? 'text-emerald-700' : 'text-muted')}>{b.net ? `${b.net > 0 ? '+' : ''}${compact(b.net)}` : '·'}</span>
                  {b.key !== 'nodate' && <span className="block text-muted">{compact(b.running)}</span>}
                </span>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted">Top line: net for the week. Second line: running balance from today (in minus out so far).</p>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
        <section className="card" data-cf-rows>
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h3 className="font-semibold">{bucket ? `${c.buckets.find((b) => b.key === bucket)?.label}: ` : ''}{rows.length} item{rows.length === 1 ? '' : 's'}</h3>
            <div className="flex items-center gap-1 text-sm">
              {(['all', 'in', 'out'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setDir(k)} className={cx('rounded-full border px-2.5 py-0.5', dir === k ? 'border-brand bg-brand text-on-brand' : 'border-line bg-white')} data-cf-dir={k}>{k === 'all' ? 'All' : k === 'in' ? 'In' : 'Out'}</button>
              ))}
              {bucket && <button type="button" className="ml-2 text-brand" onClick={() => setBucket(null)}>All weeks</button>}
            </div>
          </header>
          <ul className="divide-y divide-line">
            {rows.slice(0, 250).map((r) => (
              <li key={r.key} className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm', r.maybe && 'opacity-70')} data-cf-row={r.key}>
                <span className="grid size-7 shrink-0 place-items-center rounded-full text-white" style={{ background: r.dir === 'in' ? IN : OUT }} aria-label={r.dir === 'in' ? 'in' : 'out'}>
                  {r.dir === 'in' ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
                </span>
                <div className="w-24 shrink-0">
                  <p className={cx('font-semibold', r.overdue && 'text-red-700')}>{r.expected ? date(r.expected) : 'No date'}</p>
                  <p className="text-xs text-muted">{BASIS[r.basis] ?? r.basis}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.party} <span className="text-xs font-normal text-muted">· {KIND[r.kind] ?? r.kind}</span></p>
                  <p className="truncate text-xs text-muted">
                    {r.link ? <Link className="text-brand" to={r.link}>{r.reference ?? 'Open'}</Link> : r.reference} {r.title}{r.due ? ` · due ${date(r.due)}` : ''}{r.overdue ? ' (overdue)' : ''}
                  </p>
                </div>
                <span className={cx('font-semibold tabular-nums', r.dir === 'out' && 'text-ink')}>{r.dir === 'out' ? '−' : '+'}{money(r.amount, r.currency)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card self-start" data-cf-parties>
          <header className="border-b border-line px-4 py-3">
            <h3 className="font-semibold">{admin ? 'By agency' : 'By agency: they owe me / I owe them'}</h3>
            {!admin && both.length > 0 && <p className="text-xs text-muted">{both.length} agenc{both.length === 1 ? 'y' : 'ies'} on both sides: agree the net with them (payments are still recorded on each side).</p>}
          </header>
          <ul className="divide-y divide-line">
            {parties.slice(0, 40).map((p) => (
              <li key={`${p.id}-${p.currency}`} className="px-4 py-2.5 text-sm" data-cf-party={p.id}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{p.name}</span>
                  <span className={cx('font-semibold tabular-nums', p.net < 0 ? 'text-red-600' : 'text-emerald-700')}>{p.net > 0 ? '+' : ''}{money(p.net, p.currency)}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  {p.in > 0 && <span>{admin ? `Owes ${brandName()}` : 'Owes me'} {money(p.in, p.currency)}</span>}
                  {p.out > 0 && <span>· {admin ? `${brandName()} owes` : 'I owe'} {money(p.out, p.currency)}</span>}
                  {p.in > 0 && p.out > 0 && <Badge tone="brand">Both ways</Badge>}
                  {p.overdueIn + p.overdueOut > 0 && <Badge tone="red">overdue</Badge>}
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
