// Accounts settings (owner, 26 Nov 2026: "accounts also need setting based ... give account to the customer or not, enable export also
// which he needs"). BookSettings: an agency's (or MP4's) own books: financial year, tax number and state, voucher prefix, lock date,
// which entries post automatically, opening balances, account names. PlatformAccountsSettings (admin): Accounts on / off and plans,
// exports everyone may use, per-agency access and exports, each country's tax rule, MP4's tax on its own charges, TCS.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import { CATEGORIES } from '../lib/categories'
import { Button, Card, ErrorNote, Input, Select, Spinner } from './ui'
import { brandName } from '../lib/brand'

type Account = { code: string; name: string; type: string; system: boolean; isBank: boolean }
type Opening = { account: string; debit: number; credit: number; party?: string | null }
export type BookSettingsT = { fyStartMonth: number; taxNumber?: string | null; state?: string | null; voucherPrefix: string; lockedUntil?: string | null; names?: Record<string, string> | null; opening?: Opening[] | null; openingDate?: string | null; autoSales: boolean; autoPurchases: boolean; autoPayments: boolean; autoOrders: boolean; autoMp4: boolean }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const EXPORTS: [string, string][] = [['csv', 'Excel / CSV'], ['tally', 'Tally (XML)'], ['zoho', 'Zoho Books'], ['quickbooks', 'QuickBooks']]

/** The book's own settings (agency: /accounts/settings; MP4: /admin/accounts/book-settings). */
export function BookSettings({ base, admin, onSaved }: { base: string; admin: boolean; onSaved?: () => void }) {
  const url = admin ? '/admin/accounts/book-settings' : '/accounts/settings'
  const q = useQuery({ queryKey: ['acct', base, 'book-settings'], queryFn: () => api.get<BookSettingsT>(url) })
  const chart = useQuery({ queryKey: ['acct', base, 'chart'], queryFn: () => api.get<Account[]>(`${base}/chart`) })
  const [f, setF] = useState<BookSettingsT | null>(null)
  useEffect(() => { if (q.data) setF(q.data) }, [q.data])
  const save = useMutation({ mutationFn: () => api.put<BookSettingsT>(url, { ...f, lockedUntil: f?.lockedUntil || null, openingDate: f?.openingDate || null }), onSuccess: (v) => { setF(v); void chart.refetch(); onSaved?.() } })
  if (!f || !chart.data) return <Spinner />
  const set = (p: Partial<BookSettingsT>) => setF({ ...f, ...p })
  const acc = chart.data
  const op = f.opening ?? []
  const dr = op.reduce((n, o) => n + (Number(o.debit) || 0), 0), cr = op.reduce((n, o) => n + (Number(o.credit) || 0), 0)
  const Toggle = ({ k, label }: { k: keyof BookSettingsT; label: string }) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={!!f[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<BookSettingsT>)} /> {label}</label>
  )
  return (
    <div className="space-y-4" data-acct-book-settings>
      <Card title={admin ? `${brandName()}'s books` : 'Your books'}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Financial year starts in" value={f.fyStartMonth} onChange={(e) => set({ fyStartMonth: Number(e.target.value) })}>
            <option value={0}>Automatic (April for INR, else January)</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </Select>
          <Input label="Tax number (GSTIN / TRN / EIN)" value={f.taxNumber ?? ''} onChange={(e) => set({ taxNumber: e.target.value })} />
          <Input label="State (for GST: CGST + SGST or IGST)" placeholder="From your city if empty" value={f.state ?? ''} onChange={(e) => set({ state: e.target.value })} />
          <Input label="Voucher number prefix" placeholder="e.g. CH-" maxLength={10} value={f.voucherPrefix} onChange={(e) => set({ voucherPrefix: e.target.value })} />
          <Input label="Books locked up to" type="date" value={f.lockedUntil?.slice(0, 10) ?? ''} onChange={(e) => set({ lockedUntil: e.target.value || null })} hint="No vouchers on or before this date; late automatic entries are dated the day after." />
        </div>
      </Card>
      {!admin && (
        <Card title="Post automatically">
          <div className="grid gap-2 sm:grid-cols-2" data-acct-auto>
            <Toggle k="autoSales" label="Sales (bookings you sold)" /><Toggle k="autoPurchases" label="Purchases (bookings you bought)" />
            <Toggle k="autoPayments" label="Payments received / paid, refunds, credit-account payments" /><Toggle k="autoOrders" label="Website / API orders (your customers and sub-agents)" />
            <Toggle k="autoMp4" label={`${brandName()} charges (plans, wallet, services, fee bills)`} />
          </div>
          <p className="mt-2 text-xs text-muted">Switch a kind off if you keep it in other books. Entries already posted stay; switching back on posts what was missed.</p>
        </Card>
      )}
      <Card title="Opening balances">
        <div className="space-y-2" data-acct-opening>
          <Input label="As of" type="date" value={f.openingDate?.slice(0, 10) ?? ''} onChange={(e) => set({ openingDate: e.target.value || null })} hint="Empty = the start of this financial year." className="max-w-60" />
          {op.map((o, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1.4fr_auto]">
              <select className="input" value={o.account} onChange={(e) => set({ opening: op.map((x, j) => (j === i ? { ...x, account: e.target.value } : x)) })} aria-label="Account"><option value="">Account</option>{acc.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select>
              <input className="input text-right" type="number" min={0} step="0.01" placeholder="Debit" value={o.debit || ''} onChange={(e) => set({ opening: op.map((x, j) => (j === i ? { ...x, debit: Number(e.target.value) } : x)) })} aria-label="Debit" />
              <input className="input text-right" type="number" min={0} step="0.01" placeholder="Credit" value={o.credit || ''} onChange={(e) => set({ opening: op.map((x, j) => (j === i ? { ...x, credit: Number(e.target.value) } : x)) })} aria-label="Credit" />
              <input className="input" placeholder="Party (optional)" value={o.party ?? ''} onChange={(e) => set({ opening: op.map((x, j) => (j === i ? { ...x, party: e.target.value } : x)) })} aria-label="Party" />
              <button type="button" className="p-2 text-muted hover:text-red-600" onClick={() => set({ opening: op.filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="size-4" /></button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" variant="outline" onClick={() => set({ opening: [...op, { account: '1010', debit: 0, credit: 0 }] })}><Plus className="size-4" /> Add a balance</Button>
            {op.length > 0 && <span className="text-xs text-muted">Debit {dr.toFixed(2)} · Credit {cr.toFixed(2)}{dr !== cr ? ` · the difference ${Math.abs(dr - cr).toFixed(2)} goes to Owner's capital` : ' ✓'}</span>}
          </div>
        </div>
      </Card>
      <Card title="Account names">
        <details><summary className="cursor-pointer text-sm font-semibold text-brand">Rename accounts ({Object.keys(f.names ?? {}).length} renamed)</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2" data-acct-names>{acc.map((a) => (
            <label key={a.code} className="flex items-center gap-2 text-sm"><span className="w-12 shrink-0 font-mono text-xs text-muted">{a.code}</span>
              <input className="input" value={f.names?.[a.code] ?? a.name} onChange={(e) => set({ names: { ...(f.names ?? {}), [a.code]: e.target.value } })} aria-label={`Name of ${a.code}`} /></label>
          ))}</div>
        </details>
      </Card>
      <ErrorNote error={save.error} />
      <Button loading={save.isPending} onClick={() => save.mutate()} data-acct-book-save>Save settings</Button>
    </div>
  )
}

type Rule = { name: string; splitInState: boolean; exempt?: string[] | null }
type Access = { enabled?: boolean | null; exports?: string[] | null }
type Platform = { enabled: boolean; plans: string[]; mp4TaxRate: Record<string, number>; mp4State: string; tcsPercent: number; usStateRates: Record<string, number>; exports: string[]; agencies: Record<string, Access>; taxRules: Record<string, Rule> }
const PLANS = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
const MARKETS: [string, string][] = [['IN', 'India'], ['AE', 'UAE'], ['US', 'United States']]

/** Admin: Accounts for agencies (plans, exports, per-agency access) and the country tax rules. */
export function PlatformAccountsSettings() {
  const q = useQuery({ queryKey: ['acct', 'settings'], queryFn: () => api.get<Platform>('/admin/accounts/settings') })
  const agencies = useQuery({ queryKey: ['admin', 'agencies-for-acct'], queryFn: () => api.get<{ items: { id: number; agencyName: string; role?: string }[] }>('/admin/users?pageSize=500') })
  const [f, setF] = useState<Platform | null>(null)
  const [pick, setPick] = useState('')
  useEffect(() => { if (q.data) setF(q.data) }, [q.data])
  const save = useMutation({ mutationFn: () => api.put<Platform>('/admin/accounts/settings', f), onSuccess: (v) => setF(v) })
  if (!f) return <Spinner />
  const set = (p: Partial<Platform>) => setF({ ...f, ...p })
  const names = Object.fromEntries((agencies.data?.items ?? []).map((a) => [String(a.id), a.agencyName]))
  const setAccess = (id: string, a: Access | null) => { const next = { ...f.agencies }; if (a) next[id] = a; else delete next[id]; set({ agencies: next }) }
  const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x])
  return (
    <div className="space-y-4" data-acct-platform-settings>
      <Card title="Accounts for agencies">
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> <b>Accounts on</b></label>
          <div><p className="label">Plans with Accounts</p><div className="flex flex-wrap gap-3">{PLANS.map((p) => <label key={p} className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-brand" checked={f.plans.includes(p)} onChange={() => set({ plans: toggle(f.plans, p) })} />{p}</label>)}</div></div>
          <div><p className="label">Exports everyone may use</p><div className="flex flex-wrap gap-3" data-acct-exports>{EXPORTS.map(([k, l]) => <label key={k} className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="accent-brand" checked={f.exports.includes(k)} onChange={() => set({ exports: toggle(f.exports, k) })} />{l}</label>)}</div></div>
        </div>
      </Card>
      <Card title="One agency (overrides the plan and exports above)">
        <div className="space-y-2" data-acct-agencies>
          <div className="flex flex-wrap items-end gap-2">
            <Select label="Agency" value={pick} onChange={(e) => setPick(e.target.value)} className="min-w-64"><option value="">Choose an agency</option>{(agencies.data?.items ?? []).filter((a) => a.role !== 'Admin' && !f.agencies[String(a.id)]).map((a) => <option key={a.id} value={a.id}>{a.agencyName}</option>)}</Select>
            <Button type="button" variant="outline" disabled={!pick} onClick={() => { setAccess(pick, { enabled: true, exports: null }); setPick('') }}><Plus className="size-4" /> Add</Button>
          </div>
          {Object.entries(f.agencies).map(([id, a]) => (
            <div key={id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-2 text-sm" data-acct-agency={id}>
              <b className="min-w-40">{names[id] ?? `Agency ${id}`}</b>
              <select className="input w-44" value={a.enabled == null ? '' : a.enabled ? 'on' : 'off'} onChange={(e) => setAccess(id, { ...a, enabled: e.target.value === '' ? null : e.target.value === 'on' })} aria-label="Accounts">
                <option value="">By plan</option><option value="on">Accounts on</option><option value="off">Accounts off</option>
              </select>
              <span className="text-xs text-muted">Exports:</span>
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" className="accent-brand" checked={a.exports == null} onChange={(e) => setAccess(id, { ...a, exports: e.target.checked ? null : [...f.exports] })} /> as everyone</label>
              {a.exports != null && EXPORTS.map(([k, l]) => <label key={k} className="flex items-center gap-1 text-xs"><input type="checkbox" className="accent-brand" checked={a.exports!.includes(k)} onChange={() => setAccess(id, { ...a, exports: toggle(a.exports!, k) })} />{l}</label>)}
              <button type="button" className="ml-auto text-xs text-muted hover:text-red-600" onClick={() => setAccess(id, null)}>Remove</button>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Tax rules by country">
        <div className="space-y-3" data-acct-tax-rules>{MARKETS.map(([m, label]) => {
          const r = f.taxRules[m] ?? { name: m === 'IN' ? 'GST' : m === 'AE' ? 'VAT' : 'Sales tax', splitInState: m === 'IN', exempt: [] }
          const setR = (p: Partial<Rule>) => set({ taxRules: { ...f.taxRules, [m]: { ...r, ...p } } })
          return (
            <div key={m} className="rounded-lg border border-line p-3">
              <div className="grid gap-3 sm:grid-cols-4">
                <div><span className="label">Country</span><p className="py-2 text-sm font-semibold">{label}</p></div>
                <Input label="Tax name" value={r.name} onChange={(e) => setR({ name: e.target.value })} />
                <Input label={`${brandName()}'s tax on its charges (%)`} type="number" min={0} max={50} step="0.01" value={f.mp4TaxRate[m] ?? 0} onChange={(e) => set({ mp4TaxRate: { ...f.mp4TaxRate, [m]: Number(e.target.value) } })} />
                {m === 'IN' && <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" className="accent-brand" checked={r.splitInState} onChange={(e) => setR({ splitInState: e.target.checked })} /> CGST + SGST in one state, IGST across</label>}
              </div>
              <p className="label mt-2">Tax-free products</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">{CATEGORIES.map((c) => <label key={c.key} className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="accent-brand" checked={(r.exempt ?? []).includes(c.key)} onChange={() => setR({ exempt: toggle(r.exempt ?? [], c.key) })} />{c.label}</label>)}</div>
            </div>
          )
        })}</div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Input label={`${brandName()}'s state (India GST)`} value={f.mp4State} onChange={(e) => set({ mp4State: e.target.value })} />
          <Input label="TCS on overseas packages (%)" type="number" min={0} max={30} step="0.01" value={f.tcsPercent} onChange={(e) => set({ tcsPercent: Number(e.target.value) })} />
        </div>
        <p className="mt-2 text-xs text-muted">Sales use each listing's own "GST % (included)"; a tax-free product posts no tax. Changes apply to entries posted from now on.</p>
      </Card>
      <ErrorNote error={save.error} />
      <Button loading={save.isPending} onClick={() => save.mutate()} data-acct-platform-save>Save</Button>
    </div>
  )
}
