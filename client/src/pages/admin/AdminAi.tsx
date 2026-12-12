import { useEffect, useState, type ChangeEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, KeyRound, Save, Sparkles } from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime, money } from '../../lib/format'
import { Badge, Button, Card, ErrorNote, Input, Notice, PageHeader, Select, Spinner } from '../../components/ui'
import { brandName } from '../../lib/brand'

interface Feature { key: string; label: string; description: string; enabled: boolean; provider: 'Gemini' | 'Claude' | 'OpenAI'; model: string; perAgencyDaily: number; totalDaily: number; usedToday: number }
interface Settings { features: Feature[]; claudeKeySet: boolean; claudeKeyLast4?: string | null; geminiKeySet: boolean; geminiKeyLast4?: string | null; openAiKeySet?: boolean; openAiKeyLast4?: string | null; simulated: boolean }
interface Usage { at: string; feature: string; provider: string; model: string; ok: boolean; inputTokens: number; outputTokens: number; agency?: string | null; error?: string | null; paidWith?: string | null }
interface Credits { enabled: boolean; freePerDay: number; creditsPerBooking: number; countInHouse: boolean; expiryDays: number; pricePerRequest: number; costPer1kTokens: number }
interface TopRow { agencyId: number; agency: string; requests: number; free: number; credit: number; wallet: number; charged: number; tokens: number; costEstimate: number; creditsLeft: number }

/** Admin → System → AI: provider and model per AI feature, limits, the Claude key, and every AI call. */
export default function AdminAi() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'ai'], queryFn: () => api.get<Settings>('/admin/ai/settings') })
  const usage = useQuery({ queryKey: ['admin', 'ai-usage'], queryFn: () => api.get<Usage[]>('/admin/ai/usage') })
  const [s, setS] = useState<Settings | null>(null)
  const [key, setKey] = useState('')
  const [gkey, setGkey] = useState('')
  const [okey, setOkey] = useState('')
  useEffect(() => { if (q.data) setS(q.data) }, [q.data])
  const save = useMutation({
    mutationFn: (clear?: 'claude' | 'gemini' | 'openai') => api.put<Settings>('/admin/ai/settings', { features: s!.features, claudeKey: key || null, clearClaudeKey: clear === 'claude', geminiKey: gkey || null, clearGeminiKey: clear === 'gemini', openAiKey: okey || null, clearOpenAiKey: clear === 'openai' }),
    onSuccess: (d) => { setS(d); setKey(''); setGkey(''); setOkey(''); void qc.invalidateQueries({ queryKey: ['ai-status'] }) },
  })
  if (!s) return <Spinner />
  const set = (k: string, p: Partial<Feature>) => setS({ ...s, features: s.features.map((f) => (f.key === k ? { ...f, ...p } : f)) })
  return (
    <div>
      <PageHeader title="AI" subtitle={`AI features in ${brandName()}: choose Gemini, Claude or ChatGPT and the model for each, and how much each agency may use per day.`}
        action={<Button loading={save.isPending} onClick={() => save.mutate(undefined)}><Save className="size-4" /> Save</Button>} />
      {s.simulated && <Notice tone="amber">Test mode: AI answers come from simple rules (Ai:Simulated), no provider is called.</Notice>}
      <Card className="mb-4" title={<span className="flex items-center gap-2"><KeyRound className="size-4 text-brand" /> Keys</span>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Input label={`Claude (Anthropic) API key ${s.claudeKeySet ? `· saved, ends …${s.claudeKeyLast4}` : '· not set'}`} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" hint="Stored encrypted. Leave empty to keep the saved key." />
            {s.claudeKeySet && <button type="button" className="mt-1 text-xs font-semibold text-red-700" onClick={() => save.mutate('claude')}>Remove the Claude key</button>}
          </div>
          <div>
            <Input label={`Google Gemini API key ${s.geminiKeySet ? `· saved, ends …${s.geminiKeyLast4}` : '· not set'}`} type="password" autoComplete="off" value={gkey} onChange={(e) => setGkey(e.target.value)} placeholder="AIza…"
              hint="Checked with Google before saving. Also used by the document scanner and Payment help AI answers." />
            {s.geminiKeySet && <button type="button" className="mt-1 text-xs font-semibold text-red-700" onClick={() => save.mutate('gemini')}>Remove the Gemini key</button>}
          </div>
          <div>
            <Input label={`ChatGPT (OpenAI) API key ${s.openAiKeySet ? `· saved, ends …${s.openAiKeyLast4}` : '· not set'}`} type="password" autoComplete="off" value={okey} onChange={(e) => setOkey(e.target.value)} placeholder="sk-…" hint="Stored encrypted. Leave empty to keep the saved key." />
            {s.openAiKeySet && <button type="button" className="mt-1 text-xs font-semibold text-red-700" onClick={() => save.mutate('openai')}>Remove the ChatGPT key</button>}
          </div>
        </div>
      </Card>
      <div className="space-y-3">
        {s.features.map((f) => (
          <Card key={f.key} title={<span className="flex items-center gap-2"><Sparkles className="size-4 text-brand" /> {f.label} {f.key !== 'search' && <Badge tone="gray">coming next</Badge>}</span>}
            action={<Badge tone="brand">{f.usedToday} today</Badge>}>
            <p className="mb-3 text-sm text-muted">{f.description}</p>
            <div className="grid gap-3 sm:grid-cols-5">
              <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={f.enabled} onChange={(e) => set(f.key, { enabled: e.target.checked })} /> On</label>
              <Select label="Provider" value={f.provider} onChange={(e) => set(f.key, { provider: e.target.value as Feature['provider'], model: '' })}><option value="Gemini">Gemini (Google)</option><option value="Claude">Claude (Anthropic)</option><option value="OpenAI">ChatGPT (OpenAI)</option></Select>
              <Input label="Model (empty = default)" value={f.model} placeholder={f.provider === 'Claude' ? 'claude-opus-5-5' : f.provider === 'OpenAI' ? 'gpt-4o-mini' : 'gemini-2.5-flash'} onChange={(e) => set(f.key, { model: e.target.value.trim() })}
                hint={f.provider === 'Claude' ? 'e.g. claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5 (cheapest)' : f.provider === 'OpenAI' ? 'e.g. gpt-4o-mini, gpt-4o' : 'e.g. gemini-2.5-flash'} />
              <Input label="Per agency per day" type="number" min={0} value={f.perAgencyDaily} onChange={(e) => set(f.key, { perAgencyDaily: Number(e.target.value) })} />
              <Input label="Whole platform per day" type="number" min={0} value={f.totalDaily} onChange={(e) => set(f.key, { totalDaily: Number(e.target.value) })} />
            </div>
          </Card>
        ))}
      </div>
      <ErrorNote error={save.error} />
      <AiCreditsCard />
      <h2 className="mt-8 mb-2 font-semibold">Latest AI calls</h2>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>When</th><th>Feature</th><th>Agency</th><th>Provider / model</th><th>Tokens in / out</th><th>Paid with</th><th>Result</th></tr></thead>
          <tbody>
            {(usage.data ?? []).map((u, i) => (
              <tr key={i}><td className="whitespace-nowrap">{dateTime(u.at)}</td><td>{u.feature}</td><td>{u.agency ?? '-'}</td><td className="text-sm">{u.provider} · {u.model}</td>
                <td className="tabular-nums">{u.inputTokens} / {u.outputTokens}</td><td className="text-sm">{u.paidWith ?? '-'}</td><td>{u.ok ? <Badge tone="green">ok</Badge> : <Badge tone="red">{u.error ?? 'failed'}</Badge>}</td></tr>
            ))}
            {usage.data?.length === 0 && <tr><td colSpan={7} className="text-muted">No AI calls yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/**
 * AI cost: bookings earn free AI (owner, 26 Nov 2026). Off = AI is free within the daily limits above (as before).
 * On: free requests a day per agency → credits from confirmed bookings → a charge from the Wallet & Services wallet.
 */
function AiCreditsCard() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'ai-credits'], queryFn: () => api.get<Credits>('/admin/ai/credits') })
  const top = useQuery({ queryKey: ['admin', 'ai-credits-top'], queryFn: () => api.get<TopRow[]>('/admin/ai/credits/top') })
  const [c, setC] = useState<Credits | null>(null)
  useEffect(() => { if (q.data) setC(q.data) }, [q.data])
  const save = useMutation({
    mutationFn: () => api.put<Credits>('/admin/ai/credits', c),
    onSuccess: (d) => { setC(d); void qc.invalidateQueries({ queryKey: ['admin', 'ai-credits-top'] }) },
  })
  if (!c) return null
  const num = (k: keyof Credits) => (e: ChangeEvent<HTMLInputElement>) => setC({ ...c, [k]: Number(e.target.value) })
  return (
    <Card className="mt-6" tour="ai-credits" title={<span className="flex items-center gap-2"><Gift className="size-4 text-brand" /> AI for agencies: free quota and booking credits</span>}
      action={<Button size="sm" loading={save.isPending} onClick={() => save.mutate()}><Save className="size-4" /> Save</Button>}>
      <label className="mb-2 flex items-start gap-2 text-sm font-semibold">
        <input type="checkbox" className="mt-0.5 accent-brand" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} />
        <span>Bookings earn free AI<br /><span className="text-xs font-normal text-muted">Off: AI is free for agencies within the daily limits above. On: each agency gets free requests a day, earns credits with every confirmed booking it makes or sells, and pays from its Wallet & Services wallet beyond that. Admins are never charged.</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Input label="Free requests a day" type="number" min={0} value={c.freePerDay} onChange={num('freePerDay')} hint="All AI features together" />
        <Input label="Credits per confirmed booking" type="number" min={0} value={c.creditsPerBooking} onChange={num('creditsPerBooking')} hint="Buyer and seller each" />
        <Input label="Credits expire after (days)" type="number" min={0} value={c.expiryDays} onChange={num('expiryDays')} hint="0 = never" />
        <Input label="Price per request beyond (₹)" type="number" min={0} step="0.5" value={c.pricePerRequest} onChange={num('pricePerRequest')} hint="From the wallet; 0 = free" />
        <Input label="Your AI cost per 1,000 tokens (₹)" type="number" min={0} step="0.01" value={c.costPer1kTokens} onChange={num('costPer1kTokens')} hint="For the estimate below" />
        <label className="flex items-center gap-2 self-center text-sm"><input type="checkbox" className="accent-brand" checked={c.countInHouse} onChange={(e) => setC({ ...c, countInHouse: e.target.checked })} /> Count in-house bookings</label>
      </div>
      <p className="mt-2 text-xs text-muted">Order for each request: today's free requests → credits (oldest first) → wallet. Only answers that work are counted. A booking earns its credits once, when confirmed; a later cancellation does not take them back.</p>
      <ErrorNote error={save.error} />
      <h3 className="mt-4 mb-2 text-sm font-semibold">Top agencies by AI use this month</h3>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Agency</th><th className="text-right">Requests</th><th className="text-right">Free</th><th className="text-right">Credits</th><th className="text-right">Wallet</th><th className="text-right">Charged</th><th className="text-right">Tokens</th><th className="text-right">Cost (est.)</th><th className="text-right">Credits left</th></tr></thead>
          <tbody>
            {(top.data ?? []).map((r) => (
              <tr key={r.agencyId}><td>{r.agency}</td><td className="text-right tabular-nums">{r.requests}</td><td className="text-right tabular-nums">{r.free}</td><td className="text-right tabular-nums">{r.credit}</td>
                <td className="text-right tabular-nums">{r.wallet}</td><td className="text-right tabular-nums">{money(r.charged)}</td><td className="text-right tabular-nums">{r.tokens.toLocaleString('en-IN')}</td>
                <td className="text-right tabular-nums">{money(r.costEstimate)}</td><td className="text-right tabular-nums">{c.enabled ? r.creditsLeft : '-'}</td></tr>
            ))}
            {top.data?.length === 0 && <tr><td colSpan={9} className="text-muted">No AI use by agencies this month.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
