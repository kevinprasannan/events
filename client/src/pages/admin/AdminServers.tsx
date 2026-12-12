// Servers (owner, 25 Nov 2026: "code based only, enough admin setting based"; docs/load-balancer-plan.md): how agents are spread over
// MP4's servers. Each server reports itself; admin picks the method (round robin, weighted, least busy, by region), weights, regions,
// switches a server off or drains it, pins an agency to a server and names the server that runs the background jobs.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Server } from 'lucide-react'
import { api } from '../../lib/api'
import { date } from '../../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Notice, PageHeader, Select, Spinner, cx } from '../../components/ui'
import { brandName } from '../../lib/brand'

type Node = { id: string; name: string; url: string; startedAt: string; lastSeen: string; alive: boolean; inFlight: number; cpuPercent: number; requestsLastMinute: number; runsJobs: boolean; version: string; weight: number; enabled: boolean; drain: boolean; region: string | null; self: boolean }
type View = { enabled: boolean; selfId: string; method: string; nodes: Node[]; pins: Record<string, string>; jobsNode: string | null; methods: string[]; storedFiles: number }
type NodeSet = { weight: number; enabled: boolean; drain: boolean; region: string | null }
const METHOD: Record<string, string> = { RoundRobin: 'Round robin: one after another', Weighted: 'Weighted: by each server\'s weight', LeastBusy: 'Least busy: fewest running requests and CPU', Region: 'By region: agencies to their market\'s server (else weighted)' }

export default function AdminServers() {
  const q = useQuery({ queryKey: ['admin', 'cluster'], queryFn: () => api.get<View>('/admin/cluster'), refetchInterval: 15_000 })
  const [method, setMethod] = useState('Weighted')
  const [jobs, setJobs] = useState<string>('')
  const [nodes, setNodes] = useState<Record<string, NodeSet>>({})
  const [pins, setPins] = useState<{ agency: string; node: string }[]>([])
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    const v = q.data
    if (!v || loaded) return
    setMethod(v.method); setJobs(v.jobsNode ?? '')
    setNodes(Object.fromEntries(v.nodes.map((n) => [n.id, { weight: n.weight, enabled: n.enabled, drain: n.drain, region: n.region }])))
    setPins(Object.entries(v.pins).map(([agency, node]) => ({ agency, node })))
    setLoaded(true)
  }, [q.data, loaded])
  const save = useMutation({
    mutationFn: () => api.put<View>('/admin/cluster', { method, jobsNode: jobs || null, nodes, pins: Object.fromEntries(pins.filter((p) => p.agency && p.node).map((p) => [Number(p.agency), p.node])) }),
    onSuccess: () => void q.refetch(),
  })
  const v = q.data
  if (!v) return <Spinner />
  const set = (id: string, p: Partial<NodeSet>) => setNodes({ ...nodes, [id]: { ...(nodes[id] ?? { weight: 1, enabled: true, drain: false, region: null }), ...p } })
  return (
    <div className="space-y-4" data-admin-servers>
      <PageHeader title="Servers" subtitle={`How agents are spread over ${brandName()}'s servers. Each agent gets a server when they log in; if it stops answering, they are moved to another one without logging out.`} />
      {!v.enabled ? (
        <Notice tone="amber">This server runs on its own (cluster mode is off). To add servers, set <code>Cluster__Enabled=true</code>, <code>Cluster__NodeName</code> and <code>Cluster__NodeUrl</code> in each server's settings file (see docs/load-balancer-plan.md). They then appear here by themselves.</Notice>
      ) : <Notice>Cluster mode is on. Servers report every 15 seconds; one not heard from for 45 seconds gets no new agents. Files shared between servers: {v.storedFiles}.</Notice>}
      <Card title="Method">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="How agents are spread" value={method} onChange={(e) => setMethod(e.target.value)} data-servers-method>{v.methods.map((m) => <option key={m} value={m}>{METHOD[m] ?? m}</option>)}</Select>
          <Select label="Background jobs run on" value={jobs} onChange={(e) => setJobs(e.target.value)} hint="Bills, reminders, price refresh, mailbox… run on one server only. Automatic = any server that is up." data-servers-jobs>
            <option value="">Automatic</option>{v.nodes.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </Select>
        </div>
      </Card>
      <Card title={<span className="flex items-center gap-2"><Server className="size-4" /> Servers ({v.nodes.length})</span>}>
        {!v.nodes.length ? <p className="text-sm text-muted">No server has reported yet.</p> : (
          <div className="space-y-2" data-servers-list>{v.nodes.map((n) => {
            const s = nodes[n.id] ?? { weight: n.weight, enabled: n.enabled, drain: n.drain, region: n.region }
            return (
              <div key={n.id} className={cx('rounded-xl border p-3', n.alive ? 'border-line' : 'border-red-200 bg-red-50')} data-server={n.id}>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={cx('size-2.5 rounded-full', n.alive ? 'bg-emerald-500' : 'bg-red-500')} /><b>{n.name}</b>
                  {n.self && <Badge>This server</Badge>}{n.runsJobs && <Badge tone="green">Runs the jobs</Badge>}{s.drain && <Badge tone="amber">Draining</Badge>}{!s.enabled && <Badge tone="gray">Off</Badge>}
                  <span className="font-mono text-xs text-muted">{n.url || '(no address set)'}</span>
                  <span className="ml-auto text-xs text-muted">{n.alive ? `${n.requestsLastMinute} req/min · ${n.inFlight} running · CPU ${n.cpuPercent}%` : `Not heard from since ${date(n.lastSeen)}`}</span>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-[90px_120px_auto_auto] sm:items-end">
                  <Input label="Weight" type="number" min={0} max={100} value={s.weight} onChange={(e) => set(n.id, { weight: Number(e.target.value) })} />
                  <Select label="Region" value={s.region ?? ''} onChange={(e) => set(n.id, { region: e.target.value || null })}><option value="">Any</option><option value="IN">India</option><option value="AE">UAE</option><option value="US">US</option></Select>
                  <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="accent-brand" checked={s.enabled} onChange={(e) => set(n.id, { enabled: e.target.checked })} /> Takes agents</label>
                  <label className="flex items-center gap-2 pb-2 text-sm" title="No new agents; current ones move on their next call: use before updating a server"><input type="checkbox" className="accent-brand" checked={s.drain} onChange={(e) => set(n.id, { drain: e.target.checked })} /> Drain (before an update)</label>
                </div>
              </div>
            )
          })}</div>
        )}
      </Card>
      <Card title="Pinned agencies (always on one server)">
        <div className="space-y-2" data-servers-pins>
          {pins.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <input className="input" placeholder="Agency ID" value={p.agency} onChange={(e) => setPins(pins.map((x, j) => (j === i ? { ...x, agency: e.target.value.replace(/\D/g, '') } : x)))} aria-label="Agency ID" />
              <select className="input" value={p.node} onChange={(e) => setPins(pins.map((x, j) => (j === i ? { ...x, node: e.target.value } : x)))} aria-label="Server"><option value="">Server</option>{v.nodes.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select>
              <button type="button" className="px-2 text-sm text-muted hover:text-red-600" onClick={() => setPins(pins.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <button type="button" className="text-xs font-semibold text-brand" onClick={() => setPins([...pins, { agency: '', node: '' }])}>+ Pin an agency</button>
        </div>
      </Card>
      <ErrorNote error={save.error} />
      <Button loading={save.isPending} onClick={() => save.mutate()} data-servers-save>Save</Button>
    </div>
  )
}
