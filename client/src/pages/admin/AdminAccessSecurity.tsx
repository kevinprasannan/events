// Access & IP security (owner, 26 Nov 2026: "check user IP based country wise log, who is doing abnormal, suspicious"; Super admin only):
// suspicious activity (impossible travel, new country, admin login abroad, password guessing, one IP many accounts, VPN / data centre,
// code-request limits), logins by country, the latest logins with IP / country / city / network, IP and country blocks (manual and
// automatic), "sign out everywhere" for an account, and the lookup service settings.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Ban, LogOut, RefreshCw, ShieldAlert } from 'lucide-react'
import { api } from '../../lib/api'
import { date, plural } from '../../lib/format'
import { promptBox } from '../../components/Dialogs'
import { Badge, Button, Card, ErrorNote, Input, PageHeader, Select, Spinner, Tabs, cx } from '../../components/ui'

type Sus = { key: string; severity: 'High' | 'Medium' | 'Low'; kind: string; title: string; detail: string; userId: number | null; account: string | null; ip: string | null; country: string | null; at: string }
type Country = { code: string; country: string; logins: number; failed: number; accounts: number; ips: number; last: string }
type Login = { at: string; ok: boolean; action: string; userId: number | null; account: string | null; role: string | null; ip: string | null; countryCode: string | null; country: string | null; city: string | null; org: string | null; proxy: boolean | null; browser: string | null }
type Block = { id: number; kind: string; value: string; reason: string; until: string | null; auto: boolean; by: string; at: string; active: boolean }
type Settings = { lookup: boolean; provider: string; providers: string[]; keySet: boolean; alerts: boolean; autoBlock: boolean; failedLimit: number; failedMinutes: number; blockHours: number; adminCountries: string[]; travelHours: number; sharedIpAccounts: number; flagNewCountry: boolean; flagProxy: boolean }
type View = { days: number; suspicious: Sus[]; countries: Country[]; logins: Login[]; blocks: Block[]; settings: Settings; unresolved: number }
type Tab = 'suspicious' | 'countries' | 'logins' | 'blocks' | 'settings'
const SEV: Record<string, 'red' | 'amber' | 'gray'> = { High: 'red', Medium: 'amber', Low: 'gray' }
const flag = (cc: string | null) => cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '🌐'

export default function AdminAccessSecurity() {
  const [days, setDays] = useState(7)
  const [tab, setTab] = useState<Tab>('suspicious')
  const q = useQuery({ queryKey: ['admin', 'access-security', days], queryFn: () => api.get<View>(`/admin/access-security?days=${days}`), refetchInterval: 60_000 })
  const block = useMutation({ mutationFn: (b: { kind: string; value: string; reason: string; hours: number | null }) => api.post('/admin/access-security/blocks', b), onSuccess: () => void q.refetch() })
  const unblock = useMutation({ mutationFn: (id: number) => api.del(`/admin/access-security/blocks/${id}`), onSuccess: () => void q.refetch() })
  const signout = useMutation({ mutationFn: (x: { id: number; reason: string }) => api.post(`/admin/access-security/signout/${x.id}`, { reason: x.reason }) })
  const resolve = useMutation({ mutationFn: () => api.post('/admin/access-security/resolve', {}), onSuccess: () => void q.refetch() })
  const v = q.data
  const askBlock = async (kind: 'Ip' | 'Country', value: string) => {
    const reason = await promptBox(`Block ${kind === 'Ip' ? 'IP' : 'country'} ${value}? Give the reason (${kind === 'Ip' ? 'every call from it is refused' : 'logins from it are refused'}):`)
    if (reason?.trim()) block.mutate({ kind, value, reason: reason.trim(), hours: null })
  }
  const askSignOut = async (id: number, who: string) => {
    const reason = await promptBox(`End every session of ${who} now (also its staff logins)? Give the reason:`)
    if (reason?.trim()) signout.mutate({ id, reason: reason.trim() })
  }
  if (!v) return q.error ? <ErrorNote error={q.error} /> : <Spinner />
  const high = v.suspicious.filter((s) => s.severity === 'High').length
  return (
    <div className="space-y-4" data-access-security>
      <PageHeader title="Access & IP security" subtitle="Logins by country and IP, suspicious activity, blocks. Super admins only."
        action={<div className="flex gap-2"><Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">{[1, 7, 30, 90].map((d) => <option key={d} value={d}>Last {d} day{d > 1 ? 's' : ''}</option>)}</Select>
          <Button variant="outline" size="sm" loading={resolve.isPending} onClick={() => resolve.mutate()}><RefreshCw className="size-4" /> Look up new IPs</Button></div>} />
      <div className={cx('flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm', high ? 'border-red-200 bg-red-50' : v.suspicious.length ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50')} data-sec-overall>
        <ShieldAlert className="size-5" /><b>{high ? `${high} high-risk event(s)` : v.suspicious.length ? `${plural(v.suspicious.length, 'thing')} to check` : 'Nothing suspicious'}</b>
        <span className="text-muted">{v.countries.reduce((n, c) => n + c.logins, 0)} logins from {v.countries.filter((c) => c.code.length === 2).length} countries · {v.blocks.filter((b) => b.active).length} active blocks{v.unresolved ? ` · ${plural(v.unresolved, 'IP')} not looked up yet` : ''}</span>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'suspicious', label: `Suspicious (${v.suspicious.length})` }, { value: 'countries', label: 'By country' }, { value: 'logins', label: 'Logins' }, { value: 'blocks', label: `Blocks (${v.blocks.filter((b) => b.active).length})` }, { value: 'settings', label: 'Settings' }]} />
      <ErrorNote error={block.error || unblock.error || signout.error || resolve.error} />
      {signout.isSuccess && <p className="text-sm text-emerald-700">Signed out everywhere.</p>}

      {tab === 'suspicious' && (
        <div className="space-y-2" data-sec-suspicious>{!v.suspicious.length ? <Card><p className="text-sm text-muted">Nothing suspicious in this period.</p></Card> : v.suspicious.map((s) => (
          <div key={s.key} className="rounded-xl border border-line bg-white p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={SEV[s.severity]}>{s.severity}</Badge><b>{s.kind}</b><span className="text-xs text-muted">{date(s.at)}</span>{s.ip && <span className="font-mono text-xs">{flag(s.country)} {s.ip}</span>}</div>
            <p className="mt-1 text-sm">{s.title}</p><p className="text-xs text-muted">{s.detail}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {s.ip && <Button size="sm" variant="outline" onClick={() => void askBlock('Ip', s.ip!)}><Ban className="size-4" /> Block IP</Button>}
              {s.country && s.country.length === 2 && <Button size="sm" variant="outline" onClick={() => void askBlock('Country', s.country!)}><Ban className="size-4" /> Block country</Button>}
              {s.userId != null && <Button size="sm" variant="outline" onClick={() => void askSignOut(s.userId!, s.account ?? 'this account')}><LogOut className="size-4" /> Sign out everywhere</Button>}
            </div>
          </div>
        ))}</div>
      )}

      {tab === 'countries' && (
        <Card title="Logins by country"><div className="overflow-x-auto" data-sec-countries><table className="table w-full text-sm"><thead><tr><th className="px-3 py-2 text-left">Country</th><th className="px-3 text-right">Logins</th><th className="px-3 text-right">Failed</th><th className="px-3 text-right">Accounts</th><th className="px-3 text-right">IPs</th><th className="px-3 text-left">Last</th><th /></tr></thead>
          <tbody>{v.countries.map((c) => <tr key={c.code}><td className="px-3 py-1.5">{flag(c.code)} {c.country}</td><td className="px-3 text-right">{c.logins}</td><td className={cx('px-3 text-right', c.failed > c.logins && c.failed > 3 && 'font-semibold text-red-700')}>{c.failed}</td><td className="px-3 text-right">{c.accounts}</td><td className="px-3 text-right">{c.ips}</td><td className="px-3 text-xs text-muted">{date(c.last)}</td>
            <td className="px-3 text-right">{c.code.length === 2 && <button type="button" className="text-xs font-semibold text-red-700 hover:underline" onClick={() => void askBlock('Country', c.code)}>Block</button>}</td></tr>)}</tbody></table></div></Card>
      )}

      {tab === 'logins' && (
        <Card title="Latest logins and failed attempts"><div className="overflow-x-auto" data-sec-logins><table className="table w-full text-xs"><thead><tr><th className="px-2 py-2 text-left">When</th><th className="px-2 text-left">Result</th><th className="px-2 text-left">Account</th><th className="px-2 text-left">IP</th><th className="px-2 text-left">Where</th><th className="px-2 text-left">Network</th><th className="px-2 text-left">Browser</th><th /></tr></thead>
          <tbody>{v.logins.map((l, i) => <tr key={i}><td className="px-2 py-1 whitespace-nowrap">{new Date(l.at).toLocaleString()}</td><td className="px-2">{l.ok ? <Badge tone="green">OK</Badge> : <Badge tone={l.action === 'auth.login_failed' ? 'red' : 'amber'}>{l.action === 'auth.login_failed' ? 'Failed' : l.action.replace('auth.', '')}</Badge>}</td>
            <td className="max-w-[200px] truncate px-2" title={l.account ?? ''}>{l.account}</td><td className="px-2 font-mono">{l.ip}</td><td className="px-2">{flag(l.countryCode)} {l.city ? `${l.city}, ` : ''}{l.country ?? '—'}</td><td className="max-w-[180px] truncate px-2" title={l.org ?? ''}>{l.org}{l.proxy ? ' · VPN / DC' : ''}</td><td className="px-2">{l.browser}</td>
            <td className="px-2 whitespace-nowrap">{l.ip && <button type="button" className="font-semibold text-red-700 hover:underline" onClick={() => void askBlock('Ip', l.ip!)}>Block IP</button>}{l.userId != null && <button type="button" className="ml-2 font-semibold text-brand hover:underline" onClick={() => void askSignOut(l.userId!, l.account ?? 'this account')}>Sign out</button>}</td></tr>)}</tbody></table></div></Card>
      )}

      {tab === 'blocks' && <Blocks v={v} onAdd={(k, val) => void askBlock(k, val)} onRemove={(id) => unblock.mutate(id)} />}
      {tab === 'settings' && <SettingsCard s={v.settings} onSaved={() => void q.refetch()} />}
    </div>
  )
}

function Blocks({ v, onAdd, onRemove }: { v: View; onAdd: (k: 'Ip' | 'Country', value: string) => void; onRemove: (id: number) => void }) {
  const [kind, setKind] = useState<'Ip' | 'Country'>('Ip'); const [value, setValue] = useState('')
  return (
    <div className="space-y-3" data-sec-blocks>
      <Card title="Block an IP or a country">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onAdd(kind, value.trim()) }}>
          <Select label="What" value={kind} onChange={(e) => setKind(e.target.value as 'Ip' | 'Country')}><option value="Ip">IP address (every call refused)</option><option value="Country">Country (logins refused)</option></Select>
          <Input label={kind === 'Ip' ? 'IP address' : 'Country code (2 letters)'} placeholder={kind === 'Ip' ? '203.0.113.7' : 'RU'} value={value} onChange={(e) => setValue(e.target.value)} />
          <Button type="submit"><Ban className="size-4" /> Block</Button>
        </form>
      </Card>
      <Card title="Blocks">{!v.blocks.length ? <p className="text-sm text-muted">No blocks.</p> : (
        <div className="divide-y divide-line-soft text-sm">{v.blocks.map((b) => (
          <div key={b.id} className={cx('flex flex-wrap items-center gap-2 py-2', !b.active && 'opacity-50')}>
            <Badge tone={b.active ? 'red' : 'gray'}>{b.active ? 'Active' : 'Ended'}</Badge><b className="font-mono">{b.kind === 'Country' ? `${flag(b.value)} ${b.value}` : b.value}</b>{b.auto && <Badge>Automatic</Badge>}
            <span className="min-w-0 flex-1 text-xs text-muted">{b.reason} · by {b.by} · {date(b.at)}{b.until ? ` · until ${new Date(b.until).toLocaleString()}` : ' · no end'}</span>
            {b.active && <Button size="sm" variant="outline" onClick={() => onRemove(b.id)}>Unblock</Button>}
          </div>
        ))}</div>
      )}</Card>
    </div>
  )
}

function SettingsCard({ s, onSaved }: { s: Settings; onSaved: () => void }) {
  const [f, setF] = useState({ ...s, apiKey: '', adminCountriesText: s.adminCountries.join(', ') })
  useEffect(() => { setF({ ...s, apiKey: '', adminCountriesText: s.adminCountries.join(', ') }) }, [s])
  const save = useMutation({ mutationFn: () => api.put('/admin/access-security/settings', { ...f, apiKey: f.apiKey || null, adminCountries: f.adminCountriesText.split(',').map((x) => x.trim()).filter(Boolean) }), onSuccess: onSaved })
  const n = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) })
  return (
    <Card title="Settings"><div className="space-y-3" data-sec-settings>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.lookup} onChange={(e) => setF({ ...f, lookup: e.target.checked })} /> Look up the country of each new IP</label>
        <Select label="Lookup service" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}>{f.providers.map((p) => <option key={p}>{p}</option>)}</Select>
        <Input label={f.keySet ? 'API key (saved; type to change)' : 'API key (optional for free plans)'} type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} />
      </div>
      <p className="text-xs text-muted">Each IP is sent to the service once and the answer kept. ipapi.co: about 1,000 free a day; ipinfo.io: free token, VPN / hosting flags on paid plans; ip-api.com: free only for non-commercial use (the key = paid "pro").</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.alerts} onChange={(e) => setF({ ...f, alerts: e.target.checked })} /> Alert Super admins (high risk)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.autoBlock} onChange={(e) => setF({ ...f, autoBlock: e.target.checked })} /> Block bad IPs automatically</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.flagNewCountry} onChange={(e) => setF({ ...f, flagNewCountry: e.target.checked })} /> Flag a new country for an account</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.flagProxy} onChange={(e) => setF({ ...f, flagProxy: e.target.checked })} /> Flag VPN / data-centre networks</label>
      </div>
      <div className="grid gap-3 sm:grid-cols-6">
        <Input label="Failed logins" type="number" value={f.failedLimit} onChange={n('failedLimit')} hint="…from one IP" />
        <Input label="Within (minutes)" type="number" value={f.failedMinutes} onChange={n('failedMinutes')} />
        <Input label="Block for (hours)" type="number" value={f.blockHours} onChange={n('blockHours')} />
        <Input label="Impossible travel (hours)" type="number" value={f.travelHours} onChange={n('travelHours')} />
        <Input label="Accounts on one IP" type="number" value={f.sharedIpAccounts} onChange={n('sharedIpAccounts')} />
        <Input label="Admin countries" value={f.adminCountriesText} onChange={(e) => setF({ ...f, adminCountriesText: e.target.value })} hint="e.g. IN, AE" />
      </div>
      <ErrorNote error={save.error} />
      <Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
    </div></Card>
  )
}
