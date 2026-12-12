// Accounts (owner, 25 Nov 2026: "small accounting software, all levels: admin different, buyer, buyer and seller, website white label, all
// country logics"): double-entry books that fill themselves from bookings, payments, fee bills, wallet and website orders, plus manual
// vouchers. One screen for an agency's own books and for MP4's books (admin). Reports: overview, day book, ledgers (cash & bank, any
// account, any party), receivables / payables with ageing, profit & loss, balance sheet, trial balance, tax (GST / VAT / sales tax, TCS).
// Every table downloads as CSV; the day book exports to Tally (XML), Zoho Books and QuickBooks (CSV).
// Zoom in / zoom out (owner, 30 Nov 2026): every report line opens what makes it up, like Tally: profit & loss / balance sheet / trial
// balance / tax line → that account's ledger; a receivable / payable party → its ledger; a ledger or day-book line → the voucher; the voucher
// → the booking, order, payment, bill or charge it came from. The view lives in the address (tab, account, party, entry, z, trail), so the
// browser's Back and the "Zoom out" button go one level up; the breadcrumb jumps back several.
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, BookOpen, ChevronRight, Download, ExternalLink, FileSpreadsheet, Plus, Search, Trash2 } from 'lucide-react'
import { api, getToken } from '../../lib/api'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { BookSettings, EXPORTS, PlatformAccountsSettings } from '../../components/AccountsSettings'
import { date, money } from '../../lib/format'
import { csvText } from '../../lib/csv'
import { confirmBox } from '../../components/Dialogs'
import { Badge, Button, Card, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Tabs, cx } from '../../components/ui'
import { brandName } from '../../lib/brand'

type AType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'
type Account = { code: string; name: string; type: AType; system: boolean; isBank: boolean }
type Row = { code: string; name: string; type: AType; debit: number; credit: number; balance: number }
type Line = { account: string; accountName: string; debit: number; credit: number; partyId: number | null; partyName: string | null; taxLabel: string | null }
type Entry = { id: number; number: string; date: string; kind: string; narration: string; currency: string; reference: string | null; manual: boolean; lines: Line[] }
type Summary = { currency: string; currencies: string[]; income: number; expense: number; profit: number; receivable: number; payable: number; cashBank: number; taxPayable: number; entries: number; lastEntry: string | null; allowed: boolean; whyNot: string | null; book: string; exports?: string[] | null; fyStartMonth?: number; lockedUntil?: string | null }
type Age = { partyId: number | null; party: string; balance: number; d0_30: number; d31_60: number; d61_90: number; d90: number }
type Tab = 'overview' | 'daybook' | 'ledger' | 'receivables' | 'payables' | 'pl' | 'bs' | 'trial' | 'tax' | 'voucher' | 'settings'
/** Zoom in one level: the new view's address params and its name for the breadcrumb; keep = stay on this view (open a voucher over it). */
type Zoom = (params: Record<string, string>, label: string, keep?: boolean) => void
type EntryDetail = { entry: Entry; sourceKey: string | null; source: string | null; link: string | null }

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
/** The financial year start: 1 April for INR books (India), else 1 January. */
const fyStart = (cur: string, month?: number) => { const m = month && month >= 1 ? month : cur === 'INR' ? 4 : 1; const d = new Date(); const y = d.getMonth() + 1 >= m ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${String(m).padStart(2, '0')}-01` }

function csv(name: string, head: string[], rows: (string | number | null | undefined)[][]) {
  const blob = new Blob([csvText([head, ...rows])], { type: 'text/csv' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
}
const CsvButton = ({ onClick }: { onClick: () => void }) => <Button size="sm" variant="outline" onClick={onClick} data-acct-csv><Download className="size-4" /> CSV</Button>

export default function Accounts({ admin = false }: { admin?: boolean }) {
  const base = admin ? '/admin/accounts' : '/accounts'
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  const tab = ((sp.get('tab') as Tab) || 'overview')
  const z = Number(sp.get('z') || 0)
  const trail = (sp.get('trail') ?? '').split('›').filter(Boolean)
  // A tab = a fresh start (no zoom history); zooming in adds a level (Back / "Zoom out" goes up one).
  const setTab = (t: Tab) => setSp(t === 'overview' ? {} : { tab: t })
  const tabLabel = (t: Tab) => ({ overview: 'Overview', daybook: 'Day book', ledger: 'Ledger', receivables: 'Receivables', payables: 'Payables', pl: 'Profit & loss', bs: 'Balance sheet', trial: 'Trial balance', tax: 'Tax', voucher: 'New voucher', settings: 'Settings' } as Record<Tab, string>)[t]
  const zoom: Zoom = (params, label, keep) => {
    const n = new URLSearchParams(keep ? sp : undefined)
    if (!keep) n.set('tab', params.tab ?? tab)
    for (const [k, v] of Object.entries(params)) n.set(k, v)
    n.set('z', String(z + 1))
    n.set('trail', [...(trail.length ? trail : [tabLabel(tab)]), label].join('›'))
    setSp(n)
  }
  const entry = Number(sp.get('entry') || 0)
  const [cur, setCur] = useState<string>('')
  const sum = useQuery({ queryKey: ['acct', admin, 'summary', cur], queryFn: () => api.get<Summary>(`${base}/summary${cur ? `?currency=${cur}` : ''}`) })
  const currency = cur || sum.data?.currency || 'INR'
  const [from, setFrom] = useState('')
  const [to, setTo] = useState(iso(new Date()))
  const f = from || fyStart(currency, sum.data?.fyStartMonth)
  const qs = `currency=${currency}&from=${f}&to=${to}`
  if (sum.isLoading) return <Spinner />
  const s = sum.data
  if (s && !s.allowed) return <div><PageHeader title="Accounts" /><Notice tone="amber">{s.whyNot}</Notice></div>
  const tabs: { value: Tab; label: string }[] = [
    { value: 'overview', label: 'Overview' }, { value: 'daybook', label: 'Day book' }, { value: 'ledger', label: 'Ledgers & cash / bank' },
    { value: 'receivables', label: 'Receivables' }, { value: 'payables', label: 'Payables' }, { value: 'pl', label: 'Profit & loss' },
    { value: 'bs', label: 'Balance sheet' }, { value: 'trial', label: 'Trial balance' }, { value: 'tax', label: 'Tax' }, { value: 'voucher', label: 'New voucher' },
    { value: 'settings' as Tab, label: 'Settings' },
  ]
  return (
    <div data-accounts={admin ? 'mp4' : 'agency'}>
      <PageHeader title={admin ? `Accounts (${brandName()})` : 'Accounts'} subtitle={admin ? `${brandName()}'s own books: plans, platform fees, services, ads and money collected for sellers. Posted automatically, plus your vouchers.` : `Your books, filled automatically from your sales, purchases, payments, website orders and ${brandName()} charges. Add expenses and other entries as vouchers.`} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Select label="Currency" value={currency} onChange={(e) => setCur(e.target.value)} className="w-28" data-acct-currency>{(s?.currencies ?? [currency]).map((c) => <option key={c}>{c}</option>)}</Select>
        <Input label="From" type="date" value={f} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        <ExportMenu base={base} qs={qs} currency={currency} allowed={s?.exports ?? null} />
        {s?.lockedUntil && <span className="text-xs font-semibold text-amber-800" data-acct-locked>🔒 Locked up to {new Date(s.lockedUntil).toLocaleDateString()}</span>}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {z > 0 && trail.length > 1 && (
        <nav className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-line-soft bg-white px-3 py-2 text-sm" aria-label="Zoom path" data-acct-zoom={z}>
          <Button size="sm" variant="outline" onClick={() => nav(-1)} data-acct-zoom-out><ArrowLeft className="size-4" /> Zoom out</Button>
          {trail.map((t, i) => (
            <span key={i} className="flex items-center gap-1.5">
              {i > 0 && <ChevronRight className="size-3.5 text-muted" />}
              {i < trail.length - 1 ? <button type="button" className="font-medium text-brand hover:underline" onClick={() => nav(-(trail.length - 1 - i))}>{t}</button> : <span className="font-semibold">{t}</span>}
            </span>
          ))}
        </nav>
      )}
      {tab === 'overview' && s && <Overview s={s} currency={currency} zoom={zoom} />}
      {tab === 'daybook' && <DayBook base={base} qs={qs} currency={currency} zoom={zoom} />}
      {tab === 'ledger' && <Ledger base={base} qs={qs} currency={currency} zoom={zoom} account={sp.get('account') ?? '1010'} party={sp.get('party') ?? ''}
        onPick={(k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }} />}
      {(tab === 'receivables' || tab === 'payables') && <Ageing base={base} kind={tab} currency={currency} to={to} zoom={zoom} />}
      {tab === 'pl' && <ProfitLoss base={base} qs={qs} currency={currency} zoom={zoom} />}
      {tab === 'bs' && <BalanceSheet base={base} qs={qs} currency={currency} to={to} zoom={zoom} />}
      {tab === 'trial' && <Trial base={base} qs={qs} currency={currency} zoom={zoom} />}
      {tab === 'tax' && <Tax base={base} qs={qs} currency={currency} zoom={zoom} />}
      {entry > 0 && <EntryPanel base={base} id={entry} currency={currency} zoom={zoom} onClose={() => { if (z > 0) nav(-1); else { const n = new URLSearchParams(sp); n.delete('entry'); setSp(n, { replace: true }) } }} />}
      {tab === 'voucher' && <Voucher base={base} currency={currency} onDone={() => setTab('daybook')} />}
      {tab === 'settings' && (admin ? <div className="space-y-6"><PlatformAccountsSettings /><BookSettings base={base} admin onSaved={() => void sum.refetch()} /></div> : <BookSettings base={base} admin={false} onSaved={() => void sum.refetch()} />)}
    </div>
  )
}

function ExportMenu({ base, qs, currency, allowed }: { base: string; qs: string; currency: string; allowed: string[] | null }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const get = async (fmt: string) => {
    setBusy(fmt); setErr(null)
    try {
      const r = await fetch(`/api${base}/export/${fmt}?${qs}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.message ?? 'Export failed')
      const name = /filename="?([^";]+)/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? `${fmt}-${currency}`
      const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; a.click(); URL.revokeObjectURL(a.href)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Export failed') } finally { setBusy(null) }
  }
  return (
    <div className="ml-auto flex flex-wrap items-center gap-2" data-acct-export>
      <span className="text-xs text-muted">Export the day book:</span>
      {EXPORTS.filter(([k]) => !allowed || allowed.includes(k)).map(([k, l]) => (
        <Button key={k} size="sm" variant="outline" loading={busy === k} onClick={() => void get(k)} data-acct-export-fmt={k}><FileSpreadsheet className="size-4" /> {l}</Button>
      ))}
      {err && <span className="text-xs text-red-700">{err}</span>}
    </div>
  )
}

function Stat({ label, value, tone, onClick }: { label: string; value: string; tone?: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cx('card hx-lift p-4 text-left', !onClick && 'cursor-default')}>
      <p className="text-xs text-muted">{label}</p><p className={cx('mt-1 text-xl font-bold', tone)}>{value}</p>
    </button>
  )
}
function Overview({ s, currency, zoom }: { s: Summary; currency: string; zoom: Zoom }) {
  const go = (t: Tab, label: string, extra: Record<string, string> = {}) => zoom({ tab: t, ...extra }, label)
  return (
    <div className="space-y-4" data-acct-overview>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Income (all time)" value={money(s.income, currency)} onClick={() => go('pl', 'Profit & loss')} />
        <Stat label="Expenses (all time)" value={money(s.expense, currency)} onClick={() => go('pl', 'Profit & loss')} />
        <Stat label="Profit" value={money(s.profit, currency)} tone={s.profit >= 0 ? 'text-emerald-700' : 'text-red-700'} onClick={() => go('pl', 'Profit & loss')} />
        <Stat label="Cash & bank" value={money(s.cashBank, currency)} onClick={() => go('ledger', 'Ledger: Bank', { account: '1010' })} />
        <Stat label="To receive" value={money(s.receivable, currency)} onClick={() => go('receivables', 'Receivables')} />
        <Stat label="To pay" value={money(s.payable, currency)} onClick={() => go('payables', 'Payables')} />
        <Stat label="Tax payable (output − input)" value={money(s.taxPayable, currency)} onClick={() => go('tax', 'Tax')} />
        <Stat label="Entries" value={String(s.entries)} onClick={() => go('daybook', 'Day book')} />
      </div>
      <Notice>Sales and purchases post when a booking is confirmed (each agency in its own books), payments when they are received or paid, cancellations reverse them. Website orders, {brandName()} plans, fee bills and wallet charges post too. Add expenses, salaries, rent or anything else as a <button type="button" className="font-semibold underline" onClick={() => go('voucher', 'New voucher')}>voucher</button>.</Notice>
    </div>
  )
}

function Table({ head, children, foot }: { head: string[]; children: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-white">
      <table className="table w-full text-sm"><thead><tr>{head.map((h, i) => <th key={h} className={cx('px-3 py-2 text-left', i >= head.length - 3 && h !== '' && 'text-right')}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>{foot && <tfoot className="border-t border-line font-semibold">{foot}</tfoot>}</table>
    </div>
  )
}
const Num = ({ v, c }: { v: number; c: string }) => <td className="px-3 py-1.5 text-right tabular-nums">{v ? money(v, c) : ''}</td>

function DayBook({ base, qs, currency, zoom }: { base: string; qs: string; currency: string; zoom: Zoom }) {
  const qc = useQueryClient()
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const d = useQuery({ queryKey: ['acct', base, 'daybook', qs, kind, q], queryFn: () => api.get<Entry[]>(`${base}/report/daybook?${qs}${kind ? `&type=${kind}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`) })
  const del = useMutation({ mutationFn: (id: number) => api.del(`${base}/vouchers/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['acct'] }) })
  const rows = d.data ?? []
  return (
    <Card title={<span className="flex items-center gap-2"><BookOpen className="size-4" /> Day book</span>} action={<CsvButton onClick={() => csv(`day-book-${currency}.csv`, ['Date', 'Number', 'Type', 'Narration', 'Account', 'Party', 'Tax', 'Debit', 'Credit'], rows.flatMap((e) => e.lines.map((l) => [e.date.slice(0, 10), e.number, e.kind, e.narration, `${l.account} ${l.accountName}`, l.partyName, l.taxLabel, l.debit, l.credit])))} />}>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select value={kind} onChange={(e) => setKind(e.target.value)} className="w-40" aria-label="Type"><option value="">All types</option>{['Sale', 'Purchase', 'Receipt', 'Payment', 'Expense', 'Income', 'Journal', 'Contra', 'Fee', 'Plan', 'Wallet', 'Service', 'Reversal'].map((k) => <option key={k}>{k}</option>)}</Select>
        <Input type="search" enterKeyHint="search" placeholder="Search narration, reference, party" value={q} onChange={(e) => setQ(e.target.value)} className="w-72" />
      </div>
      {d.isLoading ? <Spinner /> : !rows.length ? <p className="text-sm text-muted">No entries in this period.</p> : (
        <div className="space-y-2" data-acct-daybook>{rows.map((e) => (
          <div key={e.id} className="rounded-lg border border-line-soft p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-xs text-muted">{date(e.date)}</span><button type="button" className="font-mono text-xs text-brand hover:underline" onClick={() => zoom({ entry: String(e.id) }, `Voucher ${e.number}`, true)} data-acct-open-entry>{e.number}</button><Badge>{e.kind}</Badge>
              <span className="flex-1">{e.narration}</span>
              {e.manual && <button type="button" className="text-muted hover:text-red-600" aria-label="Delete voucher" onClick={async () => { if (await confirmBox(`Delete voucher ${e.number}?`, { okLabel: 'Delete', danger: true })) del.mutate(e.id) }}><Trash2 className="size-4" /></button>}
            </div>
            <table className="mt-1 w-full text-xs"><tbody>{e.lines.map((l, i) => (
              <tr key={i}><td className={cx('py-0.5', l.credit > 0 && 'pl-6')}>{l.accountName}{l.partyName ? <span className="text-muted"> · {l.partyName}</span> : ''}{l.taxLabel ? <span className="text-muted"> · {l.taxLabel}</span> : ''}</td>
                <td className="w-32 text-right tabular-nums">{l.debit ? money(l.debit, currency) : ''}</td><td className="w-32 text-right tabular-nums">{l.credit ? money(l.credit, currency) : ''}</td></tr>
            ))}</tbody></table>
          </div>
        ))}</div>
      )}
      <ErrorNote error={del.error} />
    </Card>
  )
}

function Ledger({ base, qs, currency, zoom, account, party, onPick }: { base: string; qs: string; currency: string; zoom: Zoom; account: string; party: string; onPick: (k: 'account' | 'party', v: string) => void }) {
  const chart = useQuery({ queryKey: ['acct', base, 'chart'], queryFn: () => api.get<Account[]>(`${base}/chart`) })
  const parties = useQuery({ queryKey: ['acct', base, 'parties', currency], queryFn: () => api.get<{ partyId: number | null; partyName: string }[]>(`${base}/report/parties?currency=${currency}`) })
  const p = (parties.data ?? []).find((x) => `${x.partyId ?? ''}|${x.partyName}` === party)
  const pq = p ? (p.partyId != null ? `&partyId=${p.partyId}` : `&partyName=${encodeURIComponent(p.partyName)}`) : ''
  const d = useQuery({ queryKey: ['acct', base, 'ledger', qs, account, party], queryFn: () => api.get<{ opening: number; closing: number; rows: { entryId: number; number: string; date: string; kind: string; narration: string; party: string | null; debit: number; credit: number; balance: number }[] }>(`${base}/report/ledger?${qs}&account=${account}${pq}`) })
  const acc = chart.data ?? []
  return (
    <Card title="Ledger" action={d.data && <CsvButton onClick={() => csv(`ledger-${account}-${currency}.csv`, ['Date', 'Number', 'Type', 'Narration', 'Party', 'Debit', 'Credit', 'Balance'], d.data!.rows.map((r) => [r.date.slice(0, 10), r.number, r.kind, r.narration, r.party, r.debit, r.credit, r.balance]))} />}>
      <div className="mb-3 flex flex-wrap gap-2" data-acct-ledger>
        <Select value={account} onChange={(e) => onPick('account', e.target.value)} className="w-72" aria-label="Account">
          <optgroup label="Cash & bank">{acc.filter((a) => a.isBank).map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</optgroup>
          {(['Asset', 'Liability', 'Equity', 'Income', 'Expense'] as AType[]).map((t) => <optgroup key={t} label={t}>{acc.filter((a) => a.type === t && !a.isBank).map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</optgroup>)}
        </Select>
        <Select value={party} onChange={(e) => onPick('party', e.target.value)} className="w-72" aria-label="Party"><option value="">All parties</option>{(parties.data ?? []).map((x) => <option key={`${x.partyId ?? ''}|${x.partyName}`} value={`${x.partyId ?? ''}|${x.partyName}`}>{x.partyName}</option>)}</Select>
      </div>
      {d.isLoading ? <Spinner /> : d.data && (
        <Table head={['Date', 'Number', 'Narration', 'Debit', 'Credit', 'Balance']} foot={<tr><td className="px-3 py-2" colSpan={5}>Closing balance</td><td className="px-3 py-2 text-right">{money(d.data.closing, currency)}</td></tr>}>
          <tr><td className="px-3 py-1.5 text-muted" colSpan={5}>Opening balance</td><td className="px-3 py-1.5 text-right">{money(d.data.opening, currency)}</td></tr>
          {d.data.rows.map((r, i) => <tr key={i} className="cursor-pointer hover:bg-brand-light/40" onClick={() => zoom({ entry: String(r.entryId) }, `Voucher ${r.number}`, true)} data-acct-ledger-row><td className="px-3 py-1.5 whitespace-nowrap">{date(r.date)}</td><td className="px-3 py-1.5 font-mono text-xs">{r.number}</td><td className="px-3 py-1.5">{r.narration}{r.party ? <span className="text-muted"> · {r.party}</span> : ''}</td><Num v={r.debit} c={currency} /><Num v={r.credit} c={currency} /><td className="px-3 py-1.5 text-right tabular-nums">{money(r.balance, currency)}</td></tr>)}
        </Table>
      )}
    </Card>
  )
}

function Ageing({ base, kind, currency, to, zoom }: { base: string; kind: 'receivables' | 'payables'; currency: string; to: string; zoom: Zoom }) {
  const d = useQuery({ queryKey: ['acct', base, kind, currency, to], queryFn: () => api.get<Age[]>(`${base}/report/${kind}?currency=${currency}&to=${to}`) })
  const rows = d.data ?? []
  const t = (k: keyof Age) => rows.reduce((n, r) => n + (r[k] as number), 0)
  return (
    <Card title={kind === 'receivables' ? 'Receivables: who owes you' : 'Payables: whom you owe'} action={<CsvButton onClick={() => csv(`${kind}-${currency}.csv`, ['Party', 'Balance', '0-30 days', '31-60', '61-90', '90+'], rows.map((r) => [r.party, r.balance, r.d0_30, r.d31_60, r.d61_90, r.d90]))} />}>
      {d.isLoading ? <Spinner /> : !rows.length ? <p className="text-sm text-muted">Nothing outstanding.</p> : (
        <div data-acct-ageing={kind}><Table head={['Party', '0–30 days', '31–60', '61–90', '90+', 'Balance']} foot={<tr><td className="px-3 py-2">Total</td>{(['d0_30', 'd31_60', 'd61_90', 'd90', 'balance'] as const).map((k) => <td key={k} className="px-3 py-2 text-right">{money(t(k), currency)}</td>)}</tr>}>
          {rows.map((r) => <tr key={`${r.partyId}-${r.party}`} className="cursor-pointer hover:bg-brand-light/40" onClick={() => zoom({ tab: 'ledger', account: kind === 'receivables' ? '1100' : '2000', party: `${r.partyId ?? ''}|${r.party}` }, r.party)} data-acct-party-row><td className="px-3 py-1.5 font-medium text-brand">{r.party}</td><Num v={r.d0_30} c={currency} /><Num v={r.d31_60} c={currency} /><Num v={r.d61_90} c={currency} /><td className={cx('px-3 py-1.5 text-right tabular-nums', r.d90 > 0 && 'font-semibold text-red-700')}>{r.d90 ? money(r.d90, currency) : ''}</td><td className="px-3 py-1.5 text-right font-semibold tabular-nums">{money(r.balance, currency)}</td></tr>)}
        </Table></div>
      )}
    </Card>
  )
}

function RowsTable({ title, rows, currency, total, zoom }: { title: string; rows: Row[]; currency: string; total: number; zoom?: Zoom }) {
  return (
    <div><p className="label">{title}</p>
      <Table head={['Account', '', 'Amount']} foot={<tr><td className="px-3 py-2" colSpan={2}>Total {title.toLowerCase()}</td><td className="px-3 py-2 text-right">{money(total, currency)}</td></tr>}>
        {rows.map((r) => <tr key={r.code || r.name} className={cx(zoom && r.code && 'cursor-pointer hover:bg-brand-light/40')} onClick={zoom && r.code ? () => zoom({ tab: 'ledger', account: r.code }, `Ledger: ${r.name}`) : undefined} data-acct-zoom-row={r.code || undefined}><td className={cx('px-3 py-1.5', zoom && r.code && 'font-medium text-brand')}>{r.name}</td><td className="px-3 py-1.5 text-xs text-muted">{r.code}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(r.balance, currency)}</td></tr>)}
      </Table>
    </div>
  )
}
function ProfitLoss({ base, qs, currency, zoom }: { base: string; qs: string; currency: string; zoom: Zoom }) {
  const d = useQuery({ queryKey: ['acct', base, 'pl', qs], queryFn: () => api.get<{ income: Row[]; expenses: Row[]; totalIncome: number; totalExpenses: number; profit: number }>(`${base}/report/pl?${qs}`) })
  if (!d.data) return <Spinner />
  const v = d.data
  return (
    <Card title="Profit & loss" action={<CsvButton onClick={() => csv(`profit-loss-${currency}.csv`, ['Section', 'Code', 'Account', 'Amount'], [...v.income.map((r) => ['Income', r.code, r.name, r.balance]), ...v.expenses.map((r) => ['Expenses', r.code, r.name, r.balance]), ['', '', 'Net profit', v.profit]])} />}>
      <div className="grid gap-4 lg:grid-cols-2" data-acct-pl>
        <RowsTable title="Income" rows={v.income} currency={currency} total={v.totalIncome} zoom={zoom} />
        <RowsTable title="Expenses" rows={v.expenses} currency={currency} total={v.totalExpenses} zoom={zoom} />
      </div>
      <p className={cx('mt-4 text-right text-lg font-bold', v.profit >= 0 ? 'text-emerald-700' : 'text-red-700')}>{v.profit >= 0 ? 'Net profit' : 'Net loss'}: {money(Math.abs(v.profit), currency)}</p>
    </Card>
  )
}
function BalanceSheet({ base, qs, currency, to, zoom }: { base: string; qs: string; currency: string; to: string; zoom: Zoom }) {
  const d = useQuery({ queryKey: ['acct', base, 'bs', qs], queryFn: () => api.get<{ assets: Row[]; liabilities: Row[]; equity: Row[]; profit: number; totalAssets: number; totalLiabilities: number; totalEquity: number }>(`${base}/report/bs?${qs}`) })
  if (!d.data) return <Spinner />
  const v = d.data
  const eq: Row[] = [...v.equity, { code: '', name: 'Profit to date', type: 'Equity', debit: 0, credit: 0, balance: v.profit }]
  const balanced = Math.abs(v.totalAssets - v.totalLiabilities - v.totalEquity) < 0.01
  return (
    <Card title={`Balance sheet as of ${date(to)}`} action={<CsvButton onClick={() => csv(`balance-sheet-${currency}.csv`, ['Section', 'Code', 'Account', 'Amount'], [...v.assets.map((r) => ['Assets', r.code, r.name, r.balance]), ...v.liabilities.map((r) => ['Liabilities', r.code, r.name, r.balance]), ...eq.map((r) => ['Equity', r.code, r.name, r.balance])])} />}>
      <div className="grid gap-4 lg:grid-cols-2" data-acct-bs>
        <RowsTable title="Assets" rows={v.assets} currency={currency} total={v.totalAssets} zoom={zoom} />
        <div className="space-y-4"><RowsTable title="Liabilities" rows={v.liabilities} currency={currency} total={v.totalLiabilities} zoom={zoom} /><RowsTable title="Equity" rows={eq} currency={currency} total={v.totalEquity} zoom={zoom} /></div>
      </div>
      <p className={cx('mt-3 text-sm', balanced ? 'text-emerald-700' : 'text-red-700')} data-acct-balanced={balanced}>{balanced ? '✓ Assets = liabilities + equity' : 'Not balanced: check the manual vouchers.'}</p>
    </Card>
  )
}
function Trial({ base, qs, currency, zoom }: { base: string; qs: string; currency: string; zoom: Zoom }) {
  const d = useQuery({ queryKey: ['acct', base, 'trial', qs], queryFn: () => api.get<Row[]>(`${base}/report/trial?${qs}`) })
  const rows = d.data ?? []
  const dr = rows.reduce((n, r) => n + r.debit, 0), cr = rows.reduce((n, r) => n + r.credit, 0)
  return (
    <Card title="Trial balance" action={<CsvButton onClick={() => csv(`trial-balance-${currency}.csv`, ['Code', 'Account', 'Type', 'Debit', 'Credit'], rows.map((r) => [r.code, r.name, r.type, r.debit, r.credit]))} />}>
      {d.isLoading ? <Spinner /> : <div data-acct-trial={Math.abs(dr - cr) < 0.01 ? 'balanced' : 'off'}><Table head={['Account', 'Type', 'Debit', 'Credit']} foot={<tr><td className="px-3 py-2" colSpan={2}>Total</td><td className="px-3 py-2 text-right">{money(dr, currency)}</td><td className="px-3 py-2 text-right">{money(cr, currency)}</td></tr>}>
        {rows.map((r) => <tr key={r.code} className="cursor-pointer hover:bg-brand-light/40" onClick={() => zoom({ tab: 'ledger', account: r.code }, `Ledger: ${r.name}`)} data-acct-zoom-row={r.code}><td className="px-3 py-1.5 font-medium text-brand">{r.code} {r.name}</td><td className="px-3 py-1.5 text-xs text-muted">{r.type}</td><Num v={r.debit} c={currency} /><Num v={r.credit} c={currency} /></tr>)}
      </Table></div>}
    </Card>
  )
}
function Tax({ base, qs, currency, zoom }: { base: string; qs: string; currency: string; zoom: Zoom }) {
  const d = useQuery({ queryKey: ['acct', base, 'tax', qs], queryFn: () => api.get<{ rows: { label: string; side: string; taxable: number; tax: number; entries: number }[]; tcs: { reference: string; confirmedAt: string; buyer: string; destination: string; totalAmount: number; tcs: number }[]; tcsPercent: number }>(`${base}/report/tax?${qs}`) })
  if (!d.data) return <Spinner />
  const out = d.data.rows.filter((r) => r.side.startsWith('Output')).reduce((n, r) => n + r.tax, 0), inp = d.data.rows.filter((r) => r.side.startsWith('Input')).reduce((n, r) => n + r.tax, 0)
  return (
    <div className="space-y-4" data-acct-tax>
      <Card title="Tax summary (GST / VAT / sales tax)" action={<CsvButton onClick={() => csv(`tax-${currency}.csv`, ['Side', 'Tax', 'Taxable value', 'Tax', 'Entries'], d.data!.rows.map((r) => [r.side, r.label, r.taxable, r.tax, r.entries]))} />}>
        {!d.data.rows.length ? <p className="text-sm text-muted">No tax in this period.</p> : <Table head={['Side', 'Tax', 'Taxable value', 'Tax', 'Entries']} foot={<tr><td className="px-3 py-2" colSpan={3}>Net payable (output − input)</td><td className="px-3 py-2 text-right">{money(out - inp, currency)}</td><td /></tr>}>
          {d.data.rows.map((r) => <tr key={r.side + r.label} className="cursor-pointer hover:bg-brand-light/40" onClick={() => zoom({ tab: 'ledger', account: r.side.startsWith('Output') ? '2100' : '1200' }, `Ledger: ${r.side} ${r.label}`)}><td className="px-3 py-1.5 text-brand">{r.side}</td><td className="px-3 py-1.5 font-semibold">{r.label}</td><Num v={r.taxable} c={currency} /><Num v={r.tax} c={currency} /><td className="px-3 py-1.5 text-right">{r.entries}</td></tr>)}
        </Table>}
        <p className="mt-2 text-xs text-muted">India: CGST + SGST when the buyer is in your state, IGST across states and abroad (from each agency's city). UAE: VAT. US: sales tax ({brandName()} sets the rates). Prices are tax-inclusive, as entered on each listing ("GST % (included)"). Check the figures with your accountant before filing.</p>
      </Card>
      {!!d.data.tcs.length && (
        <Card title={`TCS on overseas tour packages (${d.data.tcsPercent}%)`} action={<CsvButton onClick={() => csv('tcs.csv', ['Reference', 'Date', 'Buyer', 'Destination', 'Amount', 'TCS'], d.data!.tcs.map((r) => [r.reference, r.confirmedAt.slice(0, 10), r.buyer, r.destination, r.totalAmount, r.tcs]))} />}>
          <Table head={['Booking', 'Buyer', 'Destination', 'Amount', 'TCS']}>{d.data.tcs.map((r) => <tr key={r.reference}><td className="px-3 py-1.5 font-mono text-xs">{r.reference}</td><td className="px-3 py-1.5">{r.buyer}</td><td className="px-3 py-1.5">{r.destination}</td><Num v={r.totalAmount} c="INR" /><Num v={r.tcs} c="INR" /></tr>)}</Table>
          <p className="mt-2 text-xs text-muted">Shown, not posted: TCS applies to overseas packages sold to Indian customers above the limits in force; post it with a journal voucher when you collect it.</p>
        </Card>
      )}
    </div>
  )
}

type VLine = { account: string; debit: string; credit: string; partyName: string }
function Voucher({ base, currency, onDone }: { base: string; currency: string; onDone: () => void }) {
  const qc = useQueryClient()
  const chart = useQuery({ queryKey: ['acct', base, 'chart'], queryFn: () => api.get<Account[]>(`${base}/chart`) })
  const [kind, setKind] = useState('Expense')
  const [dt, setDt] = useState(iso(new Date()))
  const [narration, setNarration] = useState('')
  const [reference, setReference] = useState('')
  const [lines, setLines] = useState<VLine[]>([{ account: '5900', debit: '', credit: '', partyName: '' }, { account: '1010', debit: '', credit: '', partyName: '' }])
  const [newAcc, setNewAcc] = useState({ name: '', type: 'Expense' as AType, isBank: false })
  const dr = lines.reduce((n, l) => n + (Number(l.debit) || 0), 0), cr = lines.reduce((n, l) => n + (Number(l.credit) || 0), 0)
  const save = useMutation({
    mutationFn: () => api.post(`${base}/vouchers`, { date: dt, kind, narration, currency, reference: reference || null, lines: lines.map((l) => ({ account: l.account, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, partyName: l.partyName || null })) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['acct'] }); onDone() },
  })
  const add = useMutation({ mutationFn: () => api.post<Account>(`${base}/chart`, newAcc), onSuccess: () => { setNewAcc({ name: '', type: 'Expense', isBank: false }); void chart.refetch() } })
  // Quick start per voucher type: the usual two accounts.
  const preset = (k: string) => {
    setKind(k)
    const pair: Record<string, [string, string]> = { Expense: ['5900', '1010'], Income: ['1010', '4100'], Receipt: ['1010', '1100'], Payment: ['2000', '1010'], Contra: ['1010', '1000'], Journal: ['', ''] }
    const [a, b] = pair[k] ?? ['', '']
    setLines([{ account: a, debit: '', credit: '', partyName: '' }, { account: b, debit: '', credit: '', partyName: '' }])
  }
  const acc = useMemo(() => chart.data ?? [], [chart.data])
  const set = (i: number, p: Partial<VLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)))
  return (
    <div className="space-y-4">
      <Card title="New voucher">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-acct-voucher>
          <div className="grid gap-3 sm:grid-cols-4">
            <Select label="Type" value={kind} onChange={(e) => preset(e.target.value)}>{['Expense', 'Income', 'Receipt', 'Payment', 'Contra', 'Journal'].map((k) => <option key={k}>{k}</option>)}</Select>
            <Input label="Date" type="date" value={dt} onChange={(e) => setDt(e.target.value)} />
            <Input label="Reference" placeholder="Bill / receipt no." value={reference} onChange={(e) => setReference(e.target.value)} />
            <div><span className="label">Currency</span><p className="py-2 text-sm font-semibold">{currency}</p></div>
          </div>
          <Input label="Narration" required placeholder="e.g. Office rent for November" value={narration} onChange={(e) => setNarration(e.target.value)} />
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1.5fr_auto]">
                <select className="input" value={l.account} onChange={(e) => set(i, { account: e.target.value })} aria-label="Account">
                  <option value="">Choose account</option>{acc.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}
                </select>
                <input className="input text-right" type="number" min={0} step="0.01" placeholder="Debit" value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} aria-label="Debit" />
                <input className="input text-right" type="number" min={0} step="0.01" placeholder="Credit" value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} aria-label="Credit" />
                <input className="input" placeholder="Party (optional)" value={l.partyName} onChange={(e) => set(i, { partyName: e.target.value })} aria-label="Party" />
                <button type="button" className="p-2 text-muted hover:text-red-600" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line"><Trash2 className="size-4" /></button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => setLines([...lines, { account: '', debit: '', credit: '', partyName: '' }])}><Plus className="size-3.5" /> Add a line</button>
              <span className={cx('ml-auto text-sm', dr === cr && dr > 0 ? 'text-emerald-700' : 'text-amber-800')} data-acct-diff>Debit {money(dr, currency)} · Credit {money(cr, currency)}{dr !== cr ? ` · difference ${money(Math.abs(dr - cr), currency)}` : ' ✓'}</span>
            </div>
          </div>
          <ErrorNote error={save.error} />
          <Button type="submit" loading={save.isPending} disabled={dr !== cr || dr === 0}>Save voucher</Button>
        </form>
      </Card>
      <Card title="Add an account (expense head, bank account …)">
        <form className="grid gap-2 sm:grid-cols-[2fr_1fr_auto_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); add.mutate() }} data-acct-newaccount>
          <Input label="Name" placeholder="e.g. HDFC current account, Marketing" value={newAcc.name} onChange={(e) => setNewAcc({ ...newAcc, name: e.target.value })} />
          <Select label="Type" value={newAcc.type} onChange={(e) => setNewAcc({ ...newAcc, type: e.target.value as AType })}>{['Asset', 'Liability', 'Equity', 'Income', 'Expense'].map((t) => <option key={t}>{t}</option>)}</Select>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="accent-brand" checked={newAcc.isBank} disabled={newAcc.type !== 'Asset'} onChange={(e) => setNewAcc({ ...newAcc, isBank: e.target.checked })} /> Cash / bank</label>
          <Button type="submit" variant="outline" loading={add.isPending} disabled={newAcc.name.trim().length < 2}><Plus className="size-4" /> Add</Button>
        </form>
        <ErrorNote error={add.error} />
      </Card>
    </div>
  )
}

/** One voucher (zoom in from a ledger / day-book line): its lines (each account opens its ledger) and what it came from. */
function EntryPanel({ base, id, currency, zoom, onClose }: { base: string; id: number; currency: string; zoom: Zoom; onClose: () => void }) {
  const d = useQuery({ queryKey: ['acct', base, 'entry', id], queryFn: () => api.get<EntryDetail>(`${base}/entries/${id}`) })
  const e = d.data?.entry
  const dr = e?.lines.reduce((n, l) => n + l.debit, 0) ?? 0, cr = e?.lines.reduce((n, l) => n + l.credit, 0) ?? 0
  return (
    <Modal open onClose={onClose} title={e ? `Voucher ${e.number}` : 'Voucher'} size="lg">
      {d.isLoading ? <Spinner /> : d.error ? <ErrorNote error={d.error} /> : e && (
        <div className="space-y-4" data-acct-entry={e.id}>
          <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">{date(e.date)}</span><Badge>{e.kind}</Badge>{e.reference && <span className="font-mono text-xs">{e.reference}</span>}</div>
          <p className="text-sm">{e.narration}</p>
          <Table head={['Account', 'Party', 'Debit', 'Credit']} foot={<tr><td className="px-3 py-2" colSpan={2}>Total</td><td className="px-3 py-2 text-right">{money(dr, currency)}</td><td className="px-3 py-2 text-right">{money(cr, currency)}</td></tr>}>
            {e.lines.map((l, i) => (
              <tr key={i}>
                <td className="px-3 py-1.5"><button type="button" className="text-left font-medium text-brand hover:underline" onClick={() => zoom({ tab: 'ledger', account: l.account, ...(l.partyName ? { party: `${l.partyId ?? ''}|${l.partyName}` } : {}) }, `Ledger: ${l.accountName}${l.partyName ? ` · ${l.partyName}` : ''}`)} data-acct-entry-account={l.account}>{l.account} {l.accountName}</button>{l.taxLabel && <span className="text-xs text-muted"> · {l.taxLabel}</span>}</td>
                <td className="px-3 py-1.5 text-muted">{l.partyName}</td><Num v={l.debit} c={currency} /><Num v={l.credit} c={currency} />
              </tr>
            ))}
          </Table>
          <div className="rounded-xl border border-line-soft p-3 text-sm" data-acct-entry-source>
            <p className="text-xs text-muted">Came from</p>
            <p className="font-semibold">{d.data?.source ?? (e.manual ? 'Manual voucher' : 'Automatic entry')}</p>
            {d.data?.link && <Link to={d.data.link} className="mt-2 inline-flex items-center gap-1.5 font-semibold text-brand hover:underline" data-acct-entry-link><ExternalLink className="size-4" /> Open it</Link>}
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted"><Search className="size-3.5" /> Click an account to see its ledger; Back or "Zoom out" goes up a level.</p>
        </div>
      )}
    </Modal>
  )
}
