// Admin → All settings → Web application firewall (owner, 30 Nov 2026: "WAF level logic need to add"; in the code, attack patterns + rate limits
// per IP + bad bots + levels with monitor mode, "with on and off and with speed also consider"). On / off, each rule Off / Monitor / Block,
// limits, allowed IPs, skipped paths; what it caught since the server started, IPs waiting, the time a check takes, and a dry-run test.
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Gauge, ShieldCheck } from 'lucide-react'
import { api } from '../../lib/api'
import { Button, Card, ErrorNote, Input, Notice, PageHeader, Spinner } from '../../components/ui'
import { brandName } from '../../lib/brand'

type Mode = 'Off' | 'Monitor' | 'Block'
interface S { enabled: boolean; patterns: Mode; probes: Mode; bots: Mode; rate: Mode; perMinute: number; blockMinutes: number; allowIps: string[]; skipPaths: string[] }
interface Ev { at: string; ip: string; rule: string; action: 'Blocked' | 'Monitored'; method: string; path: string; match?: string | null; agent?: string | null }
interface View { settings: S; forcedOff: boolean; stats: { rule: string; monitored: number; blocked: number }[]; events: Ev[]; waiting: { ip: string; until: string; rule: string }[]; checked: number; avgMicros: number; since: string }

const RULES: { key: 'patterns' | 'probes' | 'bots' | 'rate'; title: string; text: string }[] = [
  { key: 'patterns', title: 'Attack patterns', text: 'SQL injection, script injection (XSS), path traversal and command injection in the address, query and small form / JSON bodies.' },
  { key: 'probes', title: 'Scanner probes', text: `Requests for things ${brandName()} doesn’t have that attackers look for: /wp-admin, /.env, /.git, /phpmyadmin, .php pages.` },
  { key: 'bots', title: 'Bad bots', text: 'Attack and scanning tools by their browser signature (sqlmap, nikto, nuclei …), and website pages asked for with no browser signature at all. Search engines pass.' },
  { key: 'rate', title: 'Rate limit per IP', text: 'More requests a minute than the limit from one connection: in Block mode the connection waits the minutes set below.' },
]

export default function AdminWaf() {
  const q = useQuery({ queryKey: ['admin', 'waf'], queryFn: () => api.get<View>('/admin/waf'), refetchInterval: 15_000 })
  const [d, setD] = useState<S | null>(null)
  const s = d ?? q.data?.settings
  const set = (p: Partial<S>) => setD({ ...s!, ...p })
  const save = useMutation({ mutationFn: () => api.put('/admin/waf', s), onSuccess: () => { setD(null); void q.refetch() } })
  const release = useMutation({ mutationFn: (ip: string) => api.post(`/admin/waf/release?ip=${encodeURIComponent(ip)}`), onSuccess: () => void q.refetch() })
  const [t, setT] = useState({ path: '/api/search', query: '', body: '', agent: '' })
  const test = useMutation({ mutationFn: () => api.post<{ rule?: string | null; match?: string | null; verdict: string }>('/admin/waf/test', { method: 'POST', ...t }) })
  const v = q.data
  const seg = (k: RULES_KEY, m: Mode) => (
    <button key={m} type="button" onClick={() => set({ [k]: m } as Partial<S>)} data-waf-mode={`${k}-${m}`}
      className={`px-3 py-1 text-xs font-semibold first:rounded-s-lg last:rounded-e-lg ${s![k] === m ? (m === 'Block' ? 'bg-red-600 text-white' : m === 'Monitor' ? 'bg-amber-500 text-white' : 'bg-gray-500 text-white') : 'bg-white text-ink hover:bg-line-soft dark:bg-white/5'}`}>{m}</button>
  )
  return (
    <div data-admin-waf>
      <PageHeader title="Web application firewall" subtitle={`A security filter in front of every ${brandName()} page and API call: attack patterns, scanner probes, bad bots and too many requests from one connection. Each rule can be Off, Monitor (only logs what it would block) or Block. Start with Monitor, look at what it catches, then switch to Block.`} />
      {!s || !v ? <Spinner /> : (
        <div className="space-y-4">
          {v.forcedOff && <Notice tone="amber">Switched off on this server by its settings file (Waf:Enabled=false).</Notice>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="card p-4"><p className="text-xs text-muted">Firewall</p><p className={`text-2xl font-bold ${s.enabled ? 'text-emerald-700' : 'text-muted'}`} data-waf-state>{s.enabled ? 'On' : 'Off'}</p></div>
            <div className="card p-4"><p className="text-xs text-muted">Blocked since {new Date(v.since).toLocaleString()}</p><p className="text-2xl font-bold text-red-700" data-waf-blocked>{v.stats.reduce((n, x) => n + x.blocked, 0)}</p></div>
            <div className="card p-4"><p className="text-xs text-muted">Would block (Monitor)</p><p className="text-2xl font-bold text-amber-700">{v.stats.reduce((n, x) => n + x.monitored, 0)}</p></div>
            <div className="card p-4"><p className="flex items-center gap-1 text-xs text-muted"><Gauge className="h-3.5 w-3.5" /> Speed: time a check takes</p><p className="text-2xl font-bold" data-waf-speed>{v.avgMicros.toLocaleString()} µs</p><p className="text-xs text-muted">average over {v.checked.toLocaleString()} requests (1,000 µs = 1 ms)</p></div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Rules">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
                <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} data-waf-enabled /> <ShieldCheck className="h-4 w-4 text-brand" /> Firewall on</label>
                {RULES.map((r) => (
                  <div key={r.key} className="rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-bold">{r.title}</p>
                      <div className="inline-flex overflow-hidden rounded-lg border border-line">{(['Off', 'Monitor', 'Block'] as Mode[]).map((m) => seg(r.key, m))}</div>
                    </div>
                    <p className="mt-1 text-xs text-muted">{r.text}</p>
                    {r.key === 'rate' && (
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <Input label="Requests a minute per IP" type="number" min={60} value={s.perMinute} onChange={(e) => set({ perMinute: Number(e.target.value) })} data-waf-perminute />
                        <Input label="Wait (minutes) when over" type="number" min={1} max={1440} value={s.blockMinutes} onChange={(e) => set({ blockMinutes: Number(e.target.value) })} />
                      </div>
                    )}
                  </div>
                ))}
                <label className="block text-sm"><span className="mb-1 block text-xs font-bold">Always allowed IPs (one per line: office, servers, partners)</span>
                  <textarea className="input min-h-16 w-full font-mono text-xs" value={s.allowIps.join('\n')} onChange={(e) => set({ allowIps: e.target.value.split(/\s+/).filter(Boolean) })} /></label>
                <label className="block text-sm"><span className="mb-1 block text-xs font-bold">Paths it doesn’t check (one per line, start with /)</span>
                  <textarea className="input min-h-16 w-full font-mono text-xs" value={s.skipPaths.join('\n')} onChange={(e) => set({ skipPaths: e.target.value.split(/\s+/).filter(Boolean) })} placeholder="/api/partner/hook" />
                  <span className="text-xs text-muted">Always skipped: health checks, payment webhooks, email-in webhook, pictures and site files.</span></label>
                <ErrorNote error={save.error} />
                <Button type="submit" loading={save.isPending} disabled={!d} data-waf-save>Save</Button>
              </form>
            </Card>

            <div className="space-y-4">
              <Card title="Caught since the server started">
                <table className="table w-full text-sm"><thead><tr><th className="text-left">Rule</th><th className="text-right">Would block</th><th className="text-right">Blocked</th></tr></thead>
                  <tbody>{v.stats.map((x) => <tr key={x.rule}><td>{x.rule}</td><td className="text-right">{x.monitored}</td><td className="text-right font-semibold">{x.blocked}</td></tr>)}</tbody></table>
              </Card>
              <Card title={`Connections waiting · ${v.waiting.length}`}>
                {v.waiting.length === 0 ? <p className="text-sm text-muted">None.</p> : (
                  <ul className="space-y-1 text-sm">{v.waiting.map((w) => (
                    <li key={w.ip} className="flex items-center justify-between gap-2"><span className="font-mono">{w.ip}</span><span className="text-xs text-muted">until {new Date(w.until).toLocaleTimeString()}</span>
                      <Button size="sm" variant="outline" onClick={() => release.mutate(w.ip)}>Let in</Button></li>
                  ))}</ul>
                )}
              </Card>
              <Card title="Test a request (nothing is blocked)">
                <div className="space-y-2" data-waf-test>
                  <Input label="Path" value={t.path} onChange={(e) => setT({ ...t, path: e.target.value })} />
                  <Input label="Query" value={t.query} onChange={(e) => setT({ ...t, query: e.target.value })} placeholder="q=..." />
                  <Input label="Body" value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} placeholder='{"name":"..."}' data-waf-test-body />
                  <Input label="Browser signature" value={t.agent} onChange={(e) => setT({ ...t, agent: e.target.value })} />
                  <Button size="sm" variant="outline" onClick={() => test.mutate()} loading={test.isPending} data-waf-test-run>Test</Button>
                  {test.data && <p className={`text-sm font-semibold ${test.data.verdict === 'Clean' ? 'text-emerald-700' : 'text-red-700'}`} data-waf-test-result>{test.data.verdict}{test.data.rule ? `: ${test.data.rule} (“${test.data.match}”)` : ''}</p>}
                </div>
              </Card>
            </div>
          </div>

          <Card title="Latest caught (last 100)">
            {v.events.length === 0 ? <p className="text-sm text-muted">Nothing caught since the server started.</p> : (
              <>
                <div className="max-md:hidden overflow-x-auto">
                  <table className="table w-full text-xs" data-waf-events>
                    <thead><tr><th className="text-left">When</th><th className="text-left">IP</th><th className="text-left">Rule</th><th className="text-left">Action</th><th className="text-left">Request</th><th className="text-left">Matched</th></tr></thead>
                    <tbody>{v.events.map((e, i) => (
                      <tr key={i}><td className="whitespace-nowrap">{new Date(e.at).toLocaleString()}</td><td className="font-mono">{e.ip}</td><td>{e.rule}</td>
                        <td><span className={`rounded-full px-2 py-0.5 font-bold ${e.action === 'Blocked' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>{e.action}</span></td>
                        <td className="max-w-72 truncate font-mono" title={e.agent ?? ''}>{e.method} {e.path}</td><td className="max-w-56 truncate font-mono">{e.match}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
                <ul className="space-y-2 md:hidden">{v.events.map((e, i) => (
                  <li key={i} className="rounded-xl border border-line p-2 text-xs"><b>{e.rule}</b> · {e.action} · <span className="font-mono">{e.ip}</span><br /><span className="font-mono break-all">{e.method} {e.path}</span><br /><span className="text-muted">{new Date(e.at).toLocaleString()}</span></li>
                ))}</ul>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
type RULES_KEY = 'patterns' | 'probes' | 'bots' | 'rate'
