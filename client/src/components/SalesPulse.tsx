// Sales pulse (owner, 26 Nov 2026: "yesterday highest sale, record sale or low sale, below average or moving based low; if I see today at 12,
// the average sale till 12, good or bad ... all levels ... seller wise ... inventory view count"). One component for MP4 admin (whole
// platform, by seller), sellers (own sales by listing, website / API and in-house lines) and buyers (own purchases by supplier). Used as a tab on
// the admin Overview and the agent Dashboard, and as its own page (/admin/sales-pulse, /app/sales-pulse).
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowDownRight, ArrowUpRight, BellRing, CalendarDays, ChevronDown, ChevronUp, Clock, Eye, Medal, Minus, Moon, Settings2, Trophy, TrendingDown, TrendingUp, X, Zap } from 'lucide-react'
import { api } from '../lib/api'
import { date, money } from '../lib/format'
import { CATEGORY_MAP } from '../lib/categories'
import type { InventoryCategory } from '../lib/types'
import { Badge, Button, Card, ErrorNote, Input, Spinner, cx } from './ui'
import { TargetCards } from './Targets'
import { AXIS } from '../lib/dateFormat'
import { brandName } from '../lib/brand'

interface Verdict { key: string; label: string; tone: 'green' | 'amber' | 'red' | 'slate'; text: string }
interface Day { day: string; value: number; count: number; madeValue: number; made: number }
interface Hour { hour: number; today: number | null; usual: number }
interface Row { key: string; name: string; sub?: string | null; today: number; yesterday: number; last7: number; prev7: number; avg30: number; count30: number; trend: number | null; views7?: number | null; viewsToday?: number | null; quotes7?: number | null; bookings30?: number | null; link?: string | null; change?: 'peak' | 'drop' | 'quiet' | null; base7?: number }
interface ListingViews { id: number; title: string; category: string; seller?: string | null; viewsToday: number; views7: number; views30: number; quotes7: number; bookings30: number; lookToBook: number | null }
export interface PulseReport {
  scope: 'admin' | 'sell' | 'buy'; zone: string; zoneName: string; now: string; currency: string; currencies: string[]; channel: string; channels: string[]; filter?: string | null
  todayValue: number; todayCount: number; todayMadeValue: number; todayMade: number; usualByNow: number; usualSameWeekday: number; usualFullDay: number; projected: number; today: Verdict
  yesterdayDate: string; yesterdayValue: number; yesterdayCount: number; yesterdayMadeValue: number; yesterdayMade: number
  avg30: number; ma7: number; sameWeekdayAvg: number; record: number; recordDate?: string | null; lowest30?: number | null; lowestDate?: string | null
  yesterday: Verdict[]; days: Day[]; hours: Hour[]; bestDays: Day[]
  byChannel: Row[]; byProduct: Row[]; byParty: Row[]; partyLabel: string
  viewsToday: number; views7: number; views30: number; quotes7: number; listings: ListingViews[]
  changes: Change[]; rules: PulseRules; fulfilment: Period[]
}
interface ModeStat { mode: string; label: string; made: number; instant: number; confirmed: number; ticketed: number; waiting: number; rejected: number; expired: number; cancelled: number; confirmedPct: number | null; ticketedPct: number | null; avgAnswerHours: number | null }
interface PreqStat { raised: number; withOffers: number; offers: number; deals: number; open: number; cancelled: number; expired: number; dealPct: number | null; offered?: number | null; won?: number | null; lost?: number | null; declined?: number | null; stillOpen?: number | null }
interface Period { key: string; label: string; modes: ModeStat[]; total: ModeStat; preq: PreqStat }
interface Change { kind: 'peak' | 'drop' | 'quiet' | 'burst'; level: string; name: string; text: string; tone: 'green' | 'amber' | 'red'; key: string; id?: number | null }
export interface PulseRules {
  labels: boolean; peakX: number; dropX: number; minDaily: Record<string, number>; quietDays: number; quietMinSales: number; hourMinBookings: number; hourX: number
  todayFromHour: number; alertAdmins: boolean; alertSellerChanges: boolean; alertAgencies: boolean
  dailyReport?: boolean; dailyHour?: number; weeklyAnalysis?: boolean
}
const CHANGE: Record<string, { label: string; tone: 'green' | 'amber' | 'red'; icon: typeof Zap; color: string }> = {
  peak: { label: 'Sudden peak', tone: 'green', icon: ArrowUp, color: 'text-emerald-600' }, drop: { label: 'Sudden drop', tone: 'red', icon: ArrowDown, color: 'text-red-600' },
  quiet: { label: 'Gone quiet', tone: 'red', icon: Moon, color: 'text-slate-500' }, burst: { label: 'Sudden hour', tone: 'amber', icon: Zap, color: 'text-amber-600' },
}
void TrendingUp; void TrendingDown

/** A change shown as an arrow, not words (owner, 26 Nov 2026): up green, down red; the label is the tooltip. */
function ChangeMark({ kind, className }: { kind: string; className?: string }) {
  const k = CHANGE[kind]; if (!k) return null
  const Icon = k.icon
  return <span className={cx('inline-flex items-center align-middle', k.color, className)} title={k.label} aria-label={k.label} data-change-mark={kind}><Icon className="size-4" strokeWidth={2.5} /></span>
}

/** Change against the average: within ±10% = grey flat line, above = green up arrow, below = red down arrow (owner, 26 Nov 2026). */
export function TrendMark({ pct, newText = 'new' }: { pct: number | null | undefined; newText?: string }) {
  if (pct == null) return <span className="text-xs text-muted">{newText}</span>
  const flat = Math.abs(pct) <= 10
  const Icon = flat ? Minus : pct > 0 ? ArrowUp : ArrowDown
  return (
    <span className={cx('inline-flex items-center gap-0.5 font-semibold', flat ? 'text-slate-500' : pct > 0 ? 'text-emerald-700' : 'text-red-700')} data-trend={flat ? 'flat' : pct > 0 ? 'up' : 'down'}
      title={flat ? 'About the same as before (within ±10%)' : pct > 0 ? 'Up' : 'Down'}>
      <Icon className="size-3.5" strokeWidth={2.5} />{flat ? '' : `${Math.abs(pct)}%`}
    </span>
  )
}

const TONE = { green: 'green', amber: 'amber', red: 'red', slate: 'gray' } as const
const BAND = { green: 'border-emerald-300 bg-emerald-50/60', amber: 'border-amber-300 bg-amber-50/60', red: 'border-red-300 bg-red-50/60', slate: 'border-line bg-paper' }
const CHANNEL: Record<string, string> = { all: 'All sales', market: 'Network', site: 'Website & API', inhouse: 'In-house' }
const day = (d: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', o)
const short = (v: number, cur: string) => {
  const a = Math.abs(v)
  const s = cur === 'INR' ? (a >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : a >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : `${Math.round(v)}`)
    : a >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : `${Math.round(v)}`
  return s.replace('.0', '')
}
const catName = (c: string) => CATEGORY_MAP[c as InventoryCategory]?.label ?? c

export function SalesPulse({ scope, canSell = true }: { scope: 'admin' | 'agency'; canSell?: boolean }) {
  const [side, setSide] = useState<'sell' | 'buy'>(canSell ? 'sell' : 'buy')
  const [currency, setCurrency] = useState('')
  const [channel, setChannel] = useState('all')
  const [id, setId] = useState<number | null>(null)
  const [showChanges, setShowChanges] = useState(false)
  const q =new URLSearchParams({ ...(currency ? { currency } : {}), channel, ...(id ? { id: String(id) } : {}), ...(scope === 'agency' ? { side } : {}) })
  const { data, isLoading, error } = useQuery({
    queryKey: ['sales-pulse', scope, side, currency, channel, id],
    queryFn: () => api.get<PulseReport>(`${scope === 'admin' ? '/admin/sales-pulse' : '/sales-pulse'}?${q}`),
    refetchInterval: 60_000,
  })
  if (error) return <p className="text-sm text-red-700">{(error as Error).message}</p>
  if (isLoading || !data) return <Spinner />
  const cur = data.currency
  const m = (v: number) => money(v, cur)
  const buying = data.scope === 'buy'
  const word = buying ? 'purchases' : 'sales'
  const nowTime = new Date(data.now).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })

  return (
    <div className="space-y-5" data-sales-pulse={data.scope}>
      {/* Sales targets (owner, 26 Nov 2026): the month's targets with their pace, above the pulse. */}
      {(scope === 'admin' || canSell) && <TargetCards scope={scope} hideEmpty={scope === 'agency' && !canSell} />}
      {/* controls */}
      <div className="flex flex-wrap items-center gap-2">
        {scope === 'agency' && canSell && (
          <div className="flex rounded-lg border border-line p-0.5 text-sm" role="tablist">
            {(['sell', 'buy'] as const).map((s) => (
              <button key={s} type="button" role="tab" aria-selected={side === s} onClick={() => { setSide(s); setId(null); setChannel('all') }}
                className={cx('rounded-md px-3 py-1 font-semibold', side === s ? 'bg-brand text-on-brand' : 'text-muted')}>{s === 'sell' ? 'My sales' : 'My purchases'}</button>
            ))}
          </div>
        )}
        {data.currencies.length > 1 && (
          <select className="input w-auto py-1 text-sm" value={cur} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency" data-pulse-currency>
            {data.currencies.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
        {data.channels.length > 1 && data.channels.map((c) => (
          <button key={c} type="button" onClick={() => setChannel(c)} data-pulse-channel={c}
            className={cx('rounded-full border px-3 py-1 text-xs font-semibold', data.channel === c ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{CHANNEL[c] ?? c}</button>
        ))}
        {data.filter && (
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand" data-pulse-filter>
            {data.partyLabel}: {data.filter}
            <button type="button" onClick={() => setId(null)} aria-label="Show all"><X className="size-3.5" /></button>
          </span>
        )}
        <span className="ml-auto text-xs text-muted"><Clock className="mr-1 inline size-3.5" />{data.zoneName} time · {nowTime} · refreshes every minute</span>
      </div>

      {data.changes.length > 0 && (
        <section className="card border-l-4 border-l-amber-500 p-4" data-pulse-changes={showChanges ? 'open' : 'closed'}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="flex items-center gap-2 font-semibold"><Zap className="size-4 text-amber-600" /> Sudden changes ({data.changes.length})</p>
            {(['peak', 'drop', 'quiet', 'burst'] as const).map((kind) => {
              const n = data.changes.filter((c) => c.kind === kind).length
              if (!n) return null
              return <span key={kind} className="inline-flex items-center gap-0.5 rounded-full border border-line px-2 py-0.5 text-xs font-semibold" title={CHANGE[kind].label} data-change-count={kind}><ChangeMark kind={kind} /> {n}</span>
            })}
            <button type="button" onClick={() => setShowChanges(!showChanges)} aria-expanded={showChanges} data-pulse-changes-toggle
              className="ml-auto inline-flex items-center gap-1 rounded-full border border-line px-3 py-1 text-xs font-semibold text-brand hover:bg-brand-light">
              {showChanges ? <><ChevronUp className="size-3.5" /> Hide details</> : <><ChevronDown className="size-3.5" /> Deep analysis</>}
            </button>
          </div>
          {showChanges && (<>
          <ul className="mt-3 space-y-1.5">
            {data.changes.map((c) => {
              const pick = c.id && !data.filter && ['seller', 'listing', 'supplier'].includes(c.level)
              return (
                <li key={c.kind + c.key} className="flex flex-wrap items-center gap-2 text-sm" data-pulse-change={c.kind}>
                  <ChangeMark kind={c.kind} />
                  {pick ? <button type="button" className="text-left text-brand hover:underline" onClick={() => setId(c.id!)}>{c.text}</button> : <span>{c.text}</span>}
                </li>
              )
            })}
          </ul>
          <p className="mt-2 text-xs text-muted">Click a seller, listing or supplier to see its own pulse. The same labels are on the rows in the tables below.</p>
          </>)}
        </section>
      )}

      {/* today + yesterday */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={cx('card border-2 p-4', BAND[data.today.tone])} data-pulse-today={data.today.key}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold tracking-wide text-muted uppercase">Today so far · till {nowTime}</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">{m(data.todayValue)}</p>
              <p className="text-sm text-muted">{data.todayCount} confirmed · {data.todayMade} {buying ? 'bookings made' : 'bookings made / requests'} ({m(data.todayMadeValue)})</p>
            </div>
            <Badge tone={TONE[data.today.tone]} className="text-sm">{data.today.label}</Badge>
          </div>
          <p className="mt-2 text-sm">{data.today.text}</p>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
            <div><dt className="text-xs text-muted">Usual by {nowTime}</dt><dd className="font-semibold tabular-nums">{m(data.usualByNow)}</dd></div>
            <div><dt className="text-xs text-muted">Usual {day(data.now, { weekday: 'long' })}s by now</dt><dd className="font-semibold tabular-nums">{m(data.usualSameWeekday)}</dd></div>
            <div><dt className="text-xs text-muted">On pace for the day</dt><dd className="font-semibold tabular-nums">{m(data.projected)}</dd></div>
          </dl>
          <HourChart hours={data.hours} cur={cur} />
        </section>

        <section className="card p-4" data-pulse-yesterday>
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold tracking-wide text-muted uppercase">Yesterday · {day(data.yesterdayDate, { weekday: 'short', day: 'numeric', month: 'short' })}</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">{m(data.yesterdayValue)}</p>
              <p className="text-sm text-muted">{data.yesterdayCount} confirmed · {data.yesterdayMade} made ({m(data.yesterdayMadeValue)})</p>
            </div>
            {data.yesterday.some((v) => v.key === 'record') && <Badge tone="green" className="text-sm"><Trophy className="size-3.5" /> Record</Badge>}
          </div>
          <ul className="mt-3 space-y-1.5" data-pulse-verdicts>
            {data.yesterday.map((v) => (
              <li key={v.key} className="flex flex-wrap items-center gap-2 text-sm" data-verdict={v.key}><VerdictMark v={v} /><span className="text-muted">{v.text}</span></li>
            ))}
          </ul>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted">30-day average</dt><dd className="font-semibold tabular-nums">{m(data.avg30)}</dd></div>
            <div><dt className="text-xs text-muted">7-day moving average</dt><dd className="font-semibold tabular-nums">{m(data.ma7)}</dd></div>
            <div><dt className="text-xs text-muted">Average {day(data.yesterdayDate, { weekday: 'long' })}</dt><dd className="font-semibold tabular-nums">{m(data.sameWeekdayAvg)}</dd></div>
            <div><dt className="text-xs text-muted">Record day</dt><dd className="font-semibold tabular-nums">{data.record ? <>{m(data.record)} <span className="text-xs font-normal text-muted">{data.recordDate && day(data.recordDate)}</span></> : '—'}</dd></div>
            <div><dt className="text-xs text-muted">Lowest in 30 days</dt><dd className="font-semibold tabular-nums">{data.lowest30 != null ? <>{m(data.lowest30)} <span className="text-xs font-normal text-muted">{data.lowestDate && day(data.lowestDate)}</span></> : '—'}</dd></div>
            <div><dt className="text-xs text-muted">Usual full day</dt><dd className="font-semibold tabular-nums">{m(data.usualFullDay)}</dd></div>
          </dl>
        </section>
      </div>

      {data.scope === 'admin' && <Leaderboard onSeller={(sid) => { setId(sid); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />}

      <Fulfilment periods={data.fulfilment} scope={data.scope} />

      <Card title={<span className="flex items-center gap-2"><CalendarDays className="size-4" /> Last 60 days</span>}>
        <DayChart days={data.days} cur={cur} avg={data.avg30} record={data.recordDate ?? null} />
        {data.bestDays.length > 0 && (
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted"><b className="text-ink">Best days:</b>{data.bestDays.map((d) => <span key={d.day} className="tabular-nums">{day(d.day, { day: 'numeric', month: 'short', year: '2-digit' })} · {m(d.value)}</span>)}</p>
        )}
      </Card>

      {data.byChannel.length > 0 && <Table title="By channel" first="Channel" rows={data.byChannel} cur={cur} />}
      <Table title={`By product`} first="Product" rows={data.byProduct.map((r) => ({ ...r, name: catName(r.name) }))} cur={cur} empty={`No ${word} in the last 30 days.`} />
      <Table title={`By ${data.partyLabel.toLowerCase()}`} first={data.partyLabel} rows={data.byParty} cur={cur} views={!buying} empty={`No ${word} in the last 30 days.`}
        onPick={data.filter ? undefined : (r) => setId(Number(r.key))} pickHint={`Click a ${data.partyLabel.toLowerCase()} to see its own pulse.`} />

      {!buying && (
        <Card title={<span className="flex items-center gap-2"><Eye className="size-4" /> Listing views</span>}>
          <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4" data-pulse-views>
            {[['Views today', data.viewsToday], ['Views, 7 days', data.views7], ['Views, 30 days', data.views30], ['Price checks, 7 days', data.quotes7]].map(([l, v]) => (
              <div key={l as string} className="rounded-lg bg-paper p-3"><p className="text-xs text-muted">{l}</p><p className="text-xl font-bold tabular-nums">{(v as number).toLocaleString('en-IN')}</p></div>
            ))}
          </div>
          <p className="mb-2 text-xs text-muted">Views and price checks by other agents (not your own or {brandName()}'s), counted per UTC day. Look-to-book = views per confirmed booking in 30 days.</p>
          {data.listings.length === 0 ? <p className="text-sm text-muted">No views yet.</p> : (
            <div className="overflow-x-auto">
              <table className="table min-w-[640px]" data-pulse-listings>
                <thead><tr><th>Listing</th>{data.scope === 'admin' && <th>Seller</th>}<th className="text-right">Today</th><th className="text-right">7 days</th><th className="text-right">30 days</th><th className="text-right">Price checks 7d</th><th className="text-right">Bookings 30d</th><th className="text-right">Look-to-book</th></tr></thead>
                <tbody>
                  {data.listings.slice(0, 100).map((l) => (
                    <tr key={l.id}>
                      <td>{data.scope === 'sell' ? <Link to={`/app/inventory/${l.id}`}>{l.title}</Link> : l.title}<div className="text-xs text-muted">{catName(l.category)}</div></td>
                      {data.scope === 'admin' && <td className="text-sm">{l.seller}</td>}
                      <td className="text-right tabular-nums">{l.viewsToday}</td><td className="text-right font-semibold tabular-nums">{l.views7}</td><td className="text-right tabular-nums">{l.views30}</td>
                      <td className="text-right tabular-nums">{l.quotes7}</td><td className="text-right tabular-nums">{l.bookings30}</td>
                      <td className="text-right tabular-nums">{l.lookToBook != null ? `${l.lookToBook} : 1` : l.views30 > 0 ? <span className="text-xs text-amber-700">views, no booking</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {data.scope === 'admin' && <PulseSettingsCard />}
      <p className="text-xs text-muted">Sales are counted on the day they were confirmed (a later cancellation doesn't move them), in {cur} only, on {data.zoneName} time. "Made" = every booking or request created that day. Good / bad compares with the last 28 days at the same time of day.</p>
    </div>
  )
}

function Table({ title, first, rows, cur, views, empty, onPick, pickHint }: { title: string; first: string; rows: Row[]; cur: string; views?: boolean; empty?: string; onPick?: (r: Row) => void; pickHint?: string }) {
  const m = (v: number) => money(v, cur)
  return (
    <Card title={title}>
      {rows.length === 0 ? <p className="text-sm text-muted">{empty ?? 'Nothing yet.'}</p> : (
        <>
          {onPick && pickHint && <p className="mb-2 text-xs text-muted">{pickHint}</p>}
          <div className="overflow-x-auto">
            <table className="table min-w-[640px]" data-pulse-table={first.toLowerCase()}>
              <thead><tr><th>{first}</th><th className="text-right">Today</th><th className="text-right">Yesterday</th><th className="text-right">Last 7 days</th><th className="text-right">Trend vs prev. 7</th><th className="text-right">Daily avg (30d)</th>{views && <th className="text-right">Views 7d</th>}</tr></thead>
              <tbody>
                {rows.map((r) => {
                  const yd = r.avg30 > 0 ? r.yesterday / r.avg30 : null
                  return (
                    <tr key={r.key} className={onPick ? 'cursor-pointer' : undefined} onClick={onPick ? () => onPick(r) : undefined}>
                      <td>{r.link && !onPick ? <Link to={r.link}>{r.name}</Link> : <span className={onPick ? 'font-semibold text-brand' : 'font-semibold'}>{r.name}</span>}{r.change && <ChangeMark kind={r.change} className="ml-1.5" />}{r.sub && <div className="text-xs text-muted">{CATEGORY_MAP[r.sub as InventoryCategory]?.label ?? r.sub}</div>}</td>
                      <td className="text-right font-semibold tabular-nums">{r.today ? m(r.today) : '—'}</td>
                      <td className={cx('text-right tabular-nums', yd != null && yd >= 1.1 && 'text-emerald-700', yd != null && yd < 0.9 && 'text-red-700')}>{r.yesterday ? m(r.yesterday) : '—'}</td>
                      <td className="text-right tabular-nums">{m(r.last7)}</td>
                      <td className="text-right tabular-nums">{r.trend == null ? <span className="text-xs text-muted">{r.last7 > 0 ? 'new' : '—'}</span> : (
                        <TrendMark pct={r.trend} />
                      )}</td>
                      <td className="text-right tabular-nums">{m(r.avg30)}</td>
                      {views && <td className="text-right tabular-nums">{r.views7 ?? '—'}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  )
}

/** Today so far (solid) against the usual day (dashed), adding up hour by hour. */
function HourChart({ hours, cur }: { hours: Hour[]; cur: string }) {
  const W = 480, H = 120, P = 26
  const max = Math.max(1, ...hours.map((h) => Math.max(h.usual, h.today ?? 0)))
  const x = (h: number) => P + ((h) / 24) * (W - P - 6)
  const y = (v: number) => H - 18 - (v / max) * (H - 30)
  const usual = 'M' + [`${x(0)},${y(0)}`, ...hours.map((h) => `${x(h.hour)},${y(h.usual)}`)].join(' L')
  const t = hours.filter((h) => h.today != null)
  const today = t.length ? 'M' + [`${x(0)},${y(0)}`, ...t.map((h) => `${x(h.hour)},${y(h.today!)}`)].join(' L') : ''
  return (
    <figure className="mt-3" aria-label="Today against the usual day, hour by hour">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" data-pulse-hours>
        <line x1={P} x2={W - 6} y1={H - 18} y2={H - 18} stroke="currentColor" className="text-line" />
        {[0, 6, 12, 18, 24].map((h) => <text key={h} x={x(h)} y={H - 4} fontSize="10" textAnchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'} className="fill-current text-muted">{String(h).padStart(2, '0')}:00</text>)}
        <text x={2} y={y(max) + 4} fontSize="10" className="fill-current text-muted">{short(max, cur)}</text>
        <path d={usual} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="5 4" className="text-muted" />
        {today && <path d={today} fill="none" stroke="currentColor" strokeWidth="2.5" className="text-brand" />}
        {t.length > 0 && <circle cx={x(t[t.length - 1].hour)} cy={y(t[t.length - 1].today!)} r="3.5" className="fill-current text-brand" />}
      </svg>
      <figcaption className="flex gap-4 text-xs text-muted"><span><span className="mr-1 inline-block h-0.5 w-4 bg-brand align-middle" />Today</span><span><span className="mr-1 inline-block w-4 border-t-2 border-dashed border-muted align-middle" />Usual day (last 28 days)</span></figcaption>
    </figure>
  )
}

/** Daily confirmed value: bars, the 7-day moving average (line) and the 30-day average (dashed). */
function DayChart({ days, cur, avg, record }: { days: Day[]; cur: string; avg: number; record: string | null }) {
  if (days.length === 0) return <p className="text-sm text-muted">No sales yet.</p>
  const W = 720, H = 180, P = 34
  const ma = days.map((_, i) => { const s = days.slice(Math.max(0, i - 6), i + 1); return s.reduce((a, d) => a + d.value, 0) / s.length })
  const max = Math.max(1, ...days.map((d) => d.value), avg)
  const bw = (W - P - 4) / days.length
  const x = (i: number) => P + i * bw
  const y = (v: number) => H - 20 - (v / max) * (H - 32)
  const last = days.length - 1
  return (
    <figure aria-label="Daily sales, last 60 days">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" data-pulse-days>
        <line x1={P} x2={W - 4} y1={H - 20} y2={H - 20} stroke="currentColor" className="text-line" />
        <text x={2} y={y(max) + 4} fontSize="10" className="fill-current text-muted">{short(max, cur)}</text>
        {days.map((d, i) => {
          const isRecord = record && d.day.slice(0, 10) === record.slice(0, 10)
          return (
            <g key={d.day}>
              <rect x={x(i) + 1} y={y(d.value)} width={Math.max(1, bw - 2)} height={H - 20 - y(d.value)} rx="1.5"
                className={cx('fill-current', isRecord ? 'text-emerald-500' : i === last ? 'text-brand' : i === last - 1 ? 'text-brand/70' : 'text-brand/30')}>
                <title>{`${day(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}: ${money(d.value, cur)} · ${d.count} confirmed · ${d.made} made`}</title>
              </rect>
              {(i === 0 || i === last || i % 10 === 0) && <text x={x(i) + bw / 2} y={H - 6} fontSize="10" textAnchor="middle" className="fill-current text-muted">{day(d.day, { day: 'numeric', month: 'short', ...AXIS })}</text>}
            </g>
          )
        })}
        {avg > 0 && <line x1={P} x2={W - 4} y1={y(avg)} y2={y(avg)} stroke="currentColor" strokeDasharray="5 4" className="text-amber-600" />}
        <path d={'M' + ma.map((v, i) => `${x(i) + bw / 2},${y(v)}`).join(' L')} fill="none" stroke="currentColor" strokeWidth="2" className="text-accent" />
      </svg>
      <figcaption className="flex flex-wrap gap-4 text-xs text-muted">
        <span><span className="mr-1 inline-block size-2.5 rounded-sm bg-brand/30 align-middle" />Confirmed per day</span>
        <span><span className="mr-1 inline-block size-2.5 rounded-sm bg-brand align-middle" />Today</span>
        <span><span className="mr-1 inline-block size-2.5 rounded-sm bg-emerald-500 align-middle" />Record day</span>
        <span><span className="mr-1 inline-block h-0.5 w-4 bg-accent align-middle" />7-day moving average</span>
        <span><span className="mr-1 inline-block w-4 border-t-2 border-dashed border-amber-600 align-middle" />30-day average</span>
      </figcaption>
    </figure>
  )
}

/** Admin: the sudden peak / drop rules and alerts (Super admin saves). */
function PulseSettingsCard() {
  const qc = useQueryClient()
  const open0 = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('settings') === '1'
  const [open, setOpen] = useState(open0)
  const { data } = useQuery({ queryKey: ['pulse-settings'], queryFn: () => api.get<PulseRules>('/admin/sales-pulse/settings') })
  const [f, setF] = useState<PulseRules | null>(null)
  useEffect(() => { if (data && !f) setF(data) }, [data, f])
  const save = useMutation({ mutationFn: () => api.put<PulseRules>('/admin/sales-pulse/settings', f), onSuccess: (r) => { setF(r); void qc.invalidateQueries({ queryKey: ['sales-pulse'] }) } })
  const check = useMutation({ mutationFn: () => api.post<{ message: string }>('/admin/sales-pulse/check-now') })
  const report = useMutation({ mutationFn: (kind: string) => api.post<{ message: string }>(`/admin/sales-pulse/report-now?kind=${kind}`) })
  useEffect(() => { if (open0) document.querySelector('[data-pulse-settings]')?.scrollIntoView({ block: 'start' }) }, [open0, f])
  const num = (k: keyof PulseRules) => (e: { target: { value: string } }) => setF((x) => x && ({ ...x, [k]: Number(e.target.value) }))
  const tick = (k: keyof PulseRules, label: string) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f?.[k]} onChange={(e) => setF((x) => x && ({ ...x, [k]: e.target.checked }))} /> {label}</label>
  )
  return (
    <section className="card p-4" data-pulse-settings>
      <button type="button" className="flex w-full items-center gap-2 text-left font-semibold" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Settings2 className="size-4" /> Sudden-change settings and alerts <span className="ml-auto text-xs font-normal text-muted">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && f && (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Sudden peak: at least … times the usual" type="number" step="0.1" min={1.1} value={f.peakX} onChange={num('peakX')} />
            <Input label="Sudden drop: … % of the usual or less" type="number" min={5} max={95} value={Math.round(f.dropX * 100)} onChange={(e) => setF({ ...f, dropX: Number(e.target.value) / 100 })} />
            <Input label="Judge today's drop from (hour, local)" type="number" min={0} max={23} value={f.todayFromHour} onChange={num('todayFromHour')} hint="A peak is told any time." />
            <Input label="Gone quiet after … days without a sale" type="number" min={1} max={30} value={f.quietDays} onChange={num('quietDays')} />
            <Input label="… if it usually makes … sales in 30 days" type="number" min={1} value={f.quietMinSales} onChange={num('quietMinSales')} />
            <div />
            <Input label="Sudden hour: at least … bookings in an hour" type="number" min={1} value={f.hourMinBookings} onChange={num('hourMinBookings')} />
            <Input label="… and … times the usual for that hour" type="number" step="0.5" min={1.1} value={f.hourX} onChange={num('hourX')} />
          </div>
          <div>
            <span className="label">Smallest usual day to judge (so small sellers don't trigger it)</span>
            <div className="flex flex-wrap gap-3">
              {Object.entries({ INR: 0, AED: 0, USD: 0, ...f.minDaily }).map(([c, v]) => (
                <label key={c} className="flex items-center gap-1 text-sm">{c}<input className="input w-28" type="number" min={0} value={v} onChange={(e) => setF({ ...f, minDaily: { ...f.minDaily, [c]: Number(e.target.value) } })} /></label>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            {tick('labels', 'Show the sudden-change labels on the screens')}
            {tick('alertAdmins', `Alert ${brandName()} admins (bell + email "Sales pulse" group)`)}
            {tick('alertSellerChanges', '… including sellers with a sudden peak, drop or gone quiet')}
            {tick('alertAgencies', 'Alert each agency about its own sales')}
          </div>
          <div className="rounded-xl bg-paper p-3" data-pulse-reports>
            <p className="text-sm font-semibold">Sales reports</p>
            <p className="mb-2 text-xs text-muted">To {brandName()} admins (whole platform) and to every agency that sold in the last 30 days (its own sales, on its own clock): bell, a designed email and WhatsApp for agencies that picked "Sales pulse" in their WhatsApp alerts.</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {tick('dailyReport', 'Daily sales report')}
              <Input label="Sent at (hour, local)" type="number" min={0} max={23} value={f.dailyHour ?? 21} onChange={num('dailyHour')} />
              {tick('weeklyAnalysis', 'Weekly sales analysis (Monday 09:00)')}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => report.mutate('daily')} loading={report.isPending && report.variables === 'daily'}>Send me today's report now</Button>
              <Button size="sm" variant="outline" onClick={() => report.mutate('weekly')} loading={report.isPending && report.variables === 'weekly'}>Send me the weekly analysis now</Button>
              {report.data && <span className="text-sm text-muted">{report.data.message}</span>}
            </div>
          </div>
          <p className="text-xs text-muted"><BellRing className="mr-1 inline size-3.5" />Checked every 15 minutes; each case is told once a day (a sudden hour once). Yesterday's changes are told from 09:00. Agencies can switch the emails off in their email alert groups; the bell always gets them.</p>
          <ErrorNote error={save.error ?? check.error} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => save.mutate()} loading={save.isPending}>Save</Button>
            <Button variant="outline" onClick={() => check.mutate()} loading={check.isPending}>Check and alert now</Button>
            {check.data && <span className="self-center text-sm text-muted">{check.data.message}</span>}
          </div>
        </div>
      )}
    </section>
  )
}

const hrs = (h: number | null) => h == null ? '—' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`

/** Requests & fulfilment: bookings by booking mode and where they stand now, and product requests, per period. */
function Fulfilment({ periods, scope }: { periods: Period[]; scope: 'admin' | 'sell' | 'buy' }) {
  const [key, setKey] = useState('7d')
  const p = periods.find((x) => x.key === key) ?? periods[0]
  if (!p) return null
  const cols: [keyof ModeStat, string, string][] = [
    ['made', 'Made', 'Bookings and requests made in the period'], ['instant', 'Instant', 'Confirmed at once, no seller action'], ['confirmed', 'Confirmed', 'Confirmed (at once or by the seller)'],
    ['ticketed', 'Ticket given', 'PNR / ticket / voucher given'], ['waiting', 'Waiting', 'Still waiting for the seller'], ['rejected', 'Rejected', 'Declined by the seller'],
    ['expired', 'Expired', 'Not answered in time'], ['cancelled', 'Cancelled', 'Cancelled after booking'],
  ]
  const row = (m: ModeStat, total = false) => (
    <tr key={m.mode} className={total ? 'font-semibold' : undefined} data-pulse-mode={m.mode}>
      <td>{m.label}</td>
      {cols.map(([k]) => <td key={k} className={cx('text-right tabular-nums', k === 'waiting' && (m[k] as number) > 0 && 'text-amber-700', (k === 'expired' || k === 'rejected') && (m[k] as number) > 0 && 'text-red-700')}>{(m[k] as number) || '—'}</td>)}
      <td className="text-right tabular-nums">{m.confirmedPct == null ? '—' : <span className={cx('font-semibold', m.confirmedPct >= 80 ? 'text-emerald-700' : m.confirmedPct >= 50 ? 'text-amber-700' : 'text-red-700')}>{m.confirmedPct}%</span>}</td>
      <td className="text-right tabular-nums">{m.ticketedPct == null ? '—' : `${m.ticketedPct}%`}</td>
      <td className="text-right tabular-nums">{hrs(m.avgAnswerHours)}</td>
    </tr>
  )
  const q = p.preq
  const tiles: [string, number | string, string?][] = scope === 'sell'
    ? [['Requests you offered on', q.raised], ['Offers sent', q.offered ?? 0], ['Won (deal)', q.won ?? 0, 'green'], ['Still open', q.stillOpen ?? 0], ['Lost / expired', q.lost ?? 0], ['Declined / withdrawn', q.declined ?? 0], ['Win rate', q.dealPct != null ? `${q.dealPct}%` : '—']]
    : [['Requests raised', q.raised], ['Got offers', q.withOffers], ['Offers received', q.offers], ['Deal closed', q.deals, 'green'], ['Still open', q.open], ['Cancelled', q.cancelled], ['Expired', q.expired], ['Deal rate', q.dealPct != null ? `${q.dealPct}%` : '—']]
  return (
    <Card title="Requests & fulfilment" action={
      <div className="flex flex-wrap gap-1">
        {periods.map((x) => (
          <button key={x.key} type="button" onClick={() => setKey(x.key)} data-pulse-period={x.key}
            className={cx('rounded-full border px-2.5 py-0.5 text-xs font-semibold', x.key === p.key ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{x.label}</button>
        ))}
      </div>
    }>
      <div data-pulse-fulfilment={p.key}>
        <p className="mb-2 text-xs text-muted">{scope === 'buy' ? 'Your bookings and requests to suppliers' : scope === 'sell' ? 'Bookings and requests from other agencies' : 'Bookings and requests between agencies'} made in the period, by the listing's booking mode, and where they stand now. In-house bookings are left out.</p>
        <div className="overflow-x-auto">
          <table className="table min-w-[860px]">
            <thead><tr><th>Booking mode</th>{cols.map(([k, l, t]) => <th key={k} className="text-right" title={t}>{l}</th>)}<th className="text-right" title="Confirmed out of those answered (made − waiting)">Confirmed %</th><th className="text-right" title="Ticket given out of confirmed">Ticketed %</th><th className="text-right" title="Average time to the seller's first answer, where an answer was needed">Answer time</th></tr></thead>
            <tbody>{p.modes.map((m) => row(m))}{row(p.total, true)}</tbody>
          </table>
        </div>
        {(
          <>
            <p className="mt-4 mb-2 text-sm font-semibold">Product requests {scope === 'sell' ? '(your offers)' : ''}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8" data-pulse-preq>
              {tiles.map(([l, v, tone]) => (
                <div key={l} className={cx('rounded-lg p-2.5', tone === 'green' ? 'bg-emerald-50' : 'bg-paper')}><p className="text-xs text-muted">{l}</p><p className="text-lg font-bold tabular-nums">{v}</p></div>
              ))}
            </div>
          </>
        )}
      </div>
    </Card>
  )
}

interface LeaderRow { rank: number; id: number; name: string; sub?: string | null; value: number; count: number; share: number; prevRank?: number | null; move?: number | null; prevValue: number; change?: number | null; sellerId?: number | null }
interface LeaderBoardData {
  key: string; label: string; from: string; to: string; compareLabel: string; prevFrom: string; prevTo: string; currency: string; currencies: string[]
  total: number; count: number; prevTotal: number; activeSellers: number; activeBuyers: number; sellers: LeaderRow[]; buyers: LeaderRow[]; listings: LeaderRow[]
}
const LB_PERIODS: [string, string][] = [['week', 'This week'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month']]
const MEDAL = ['text-amber-500', 'text-slate-400', 'text-orange-700']

/** MP4 admin: weekly / monthly leaderboard of sellers, buyers and listings with the rank change against the period before. */
function Leaderboard({ onSeller }: { onSeller: (id: number) => void }) {
  const [period, setPeriod] = useState('week')
  const [currency, setCurrency] = useState('')
  const [board, setBoard] = useState<'sellers' | 'buyers' | 'listings'>('sellers')
  const { data } = useQuery({
    queryKey: ['pulse-leaderboard', period, currency],
    queryFn: () => api.get<LeaderBoardData>(`/admin/sales-pulse/leaderboard?period=${period}${currency ? `&currency=${currency}` : ''}`),
    refetchInterval: 120_000,
  })
  const rows = data ? data[board] : []
  const m = (v: number) => money(v, data?.currency ?? 'INR')
  const totalChange = data && data.prevTotal > 0 ? Math.round(((data.total - data.prevTotal) / data.prevTotal) * 100) : null
  return (
    <Card title={<span className="flex items-center gap-2"><Trophy className="size-4 text-amber-500" /> Leaderboard</span>} action={
      <div className="flex flex-wrap items-center gap-1">
        {LB_PERIODS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setPeriod(k)} data-lb-period={k}
            className={cx('rounded-full border px-2.5 py-0.5 text-xs font-semibold', period === k ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{l}</button>
        ))}
        {data && data.currencies.length > 1 && (
          <select className="input w-auto py-0.5 text-xs" value={data.currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Leaderboard currency">
            {data.currencies.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
      </div>
    }>
      {!data ? <Spinner /> : (
        <div data-leaderboard={data.key}>
          <p className="mb-3 text-xs text-muted">
            {date(data.from)}{data.from !== data.to && ` – ${date(data.to)}`} · confirmed sales in {data.currency}, India time · rank change against {data.compareLabel} ({date(data.prevFrom)} – {date(data.prevTo)})
          </p>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg bg-paper p-2.5"><p className="text-xs text-muted">Sales</p><p className="text-lg font-bold tabular-nums">{m(data.total)}</p>
              {totalChange != null && <p className={cx('text-xs font-semibold', totalChange >= 0 ? 'text-emerald-700' : 'text-red-700')}>{totalChange >= 0 ? '+' : ''}{totalChange}% vs before</p>}</div>
            <div className="rounded-lg bg-paper p-2.5"><p className="text-xs text-muted">Bookings</p><p className="text-lg font-bold tabular-nums">{data.count}</p></div>
            <div className="rounded-lg bg-paper p-2.5"><p className="text-xs text-muted">Sellers with sales</p><p className="text-lg font-bold tabular-nums">{data.activeSellers}</p></div>
            <div className="rounded-lg bg-paper p-2.5"><p className="text-xs text-muted">Buying agencies</p><p className="text-lg font-bold tabular-nums">{data.activeBuyers}</p></div>
          </div>
          <div className="mb-3 flex rounded-lg border border-line p-0.5 text-sm w-fit" role="tablist">
            {(['sellers', 'buyers', 'listings'] as const).map((b) => (
              <button key={b} type="button" role="tab" aria-selected={board === b} onClick={() => setBoard(b)} data-lb-board={b}
                className={cx('rounded-md px-3 py-1 font-semibold capitalize', board === b ? 'bg-brand text-on-brand' : 'text-muted')}>{b}</button>
            ))}
          </div>
          {rows.length === 0 ? <p className="py-6 text-center text-sm text-muted">No confirmed sales in this period yet.</p> : (
            <ol className="divide-y divide-line-soft" data-lb-rows={board}>
              {rows.map((r) => {
                const sid = board === 'sellers' ? r.id : board === 'listings' ? r.sellerId : null
                const [cat, ...rest] = (r.sub ?? '').split(' · ')
                const sub = board === 'listings' && r.sub ? [catName(cat), ...rest].join(' · ') : r.sub
                return (
                  <li key={r.id} className="flex items-center gap-3 py-2" data-lb-row={r.rank}>
                    <span className="flex w-8 shrink-0 justify-center text-sm font-bold tabular-nums">
                      {r.rank <= 3 ? <Medal className={cx('size-5', MEDAL[r.rank - 1])} aria-label={`#${r.rank}`} /> : `#${r.rank}`}
                    </span>
                    <div className="min-w-0 flex-1">
                      {sid ? <button type="button" className="truncate text-left font-semibold text-brand hover:underline" onClick={() => onSeller(sid)} title="Open this seller's pulse">{r.name}</button>
                        : <p className="truncate font-semibold">{r.name}</p>}
                      {sub && <p className="truncate text-xs text-muted">{sub}</p>}
                      <div className="mt-1 h-1.5 rounded-full bg-paper"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${Math.max(2, Math.min(100, (r.value / (rows[0].value || 1)) * 100))}%` }} /></div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tabular-nums">{m(r.value)}</p>
                      <p className="text-xs text-muted tabular-nums">{r.count} booking{r.count === 1 ? '' : 's'} · {r.share}%</p>
                    </div>
                    <span className="w-14 shrink-0 text-right text-xs font-semibold" data-lb-move={r.move == null ? 'new' : r.move > 0 ? 'up' : r.move < 0 ? 'down' : 'same'}
                      title={r.prevRank ? `Was #${r.prevRank}, ${m(r.prevValue)}${r.change != null ? ` (${r.change >= 0 ? '+' : ''}${r.change}%)` : ''}` : 'No sales in the period before'}>
                      {r.move == null ? <Badge tone="blue">New</Badge>
                        : r.move > 0 ? <span className="inline-flex items-center text-emerald-700"><ArrowUpRight className="size-3.5" />{r.move}</span>
                        : r.move < 0 ? <span className="inline-flex items-center text-red-700"><ArrowDownRight className="size-3.5" />{-r.move}</span>
                        : <span className="inline-flex items-center text-muted"><Minus className="size-3.5" /></span>}
                    </span>
                  </li>
                )
              })}
            </ol>
          )}
          <p className="mt-3 text-xs text-muted">Top 20. A resale chain counts once, at the sale to the end buyer. Website / API orders and in-house bookings count for the seller and listing, not as a buyer. Only {brandName()} admins see this.</p>
        </div>
      )}
    </Card>
  )
}

/** Yesterday against an average as an arrow (owner, 26 Nov 2026): up green, within ±10% grey flat line, down red; a record day = trophy. */
function VerdictMark({ v }: { v: { key: string; label: string; tone: string } }) {
  const [Icon, color] = v.key === 'record' ? [Trophy, 'text-amber-500'] : v.tone === 'green' ? [ArrowUp, 'text-emerald-600'] : v.tone === 'amber' || v.tone === 'red' ? [ArrowDown, v.tone === 'red' ? 'text-red-600' : 'text-amber-600'] : [Minus, 'text-slate-500']
  return <span className={cx('inline-flex w-5 shrink-0 justify-center', color)} title={v.label} aria-label={v.label}><Icon className="size-4" strokeWidth={2.5} /></span>
}
