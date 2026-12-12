// Admin → All settings → Support help (AI answers) (owner, 30 Nov 2026: "RAG concept for support free-text reply"). What the assistant answers
// from (built-in help, your FAQ, website pages, past tickets), where it answers (support chat, tickets, Payment help, website bubble), a box to
// try a question, and every question asked (the ones it couldn't answer first → add an FAQ).
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, MessageCircleQuestion, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { api } from '../../lib/api'
import { DEFAULT_PAGES } from '../../lib/cms'
import { Button, Card, ErrorNote, Input, Modal, Notice, PageHeader, Select, Spinner, Tabs, Textarea } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'
import { brandName } from '../../lib/brand'

interface Settings { chat: boolean; tickets: boolean; payHelp: boolean; public: boolean; publicPerIpDaily: number; agencyDaily: number }
interface Article { id: number; kind: string; title: string; audience: 'public' | 'agency' | 'admin'; source?: string | null; active: boolean; chunks: number; embedded: number; updatedAt: string; updatedBy?: string | null; body: string; keywords?: string | null }
interface View { settings: Settings; articles: Article[]; chunks: number; embedded: number; aiOn: boolean; aiWhy?: string | null; asked: Record<string, number> }
interface Question { id: number; at: string; channel: string; who?: string | null; question: string; answer?: string | null; confident: boolean; sources?: string | null; helpful?: boolean | null }
interface Answer { answer: string; confident: boolean; sources: { id: number; title: string; kind: string }[]; ai: boolean }
const KIND: Record<string, string> = { guide: 'Training guide', article: 'Help article', faq: 'Your FAQ', doc: 'Uploaded document', page: 'Website page', ticket: 'From a ticket' }
const AUD: Record<string, string> = { public: 'Everyone (website too)', agency: 'Agencies', admin: `${brandName()} staff` }
const CHANNEL: Record<string, string> = { chat: 'Support chat', complaint: 'Technical complaint', ticket: 'Support ticket', payhelp: 'Ask Vimal (payments)', public: 'Website', draft: 'Admin draft', try: 'Admin try' }
const NOT_TEXT = new Set(['id', 'type', 'link', 'href', 'url', 'image', 'src', 'icon', 'bg', 'anchor', 'hidden', 'slug', 'whatsapp', 'phone', 'email', 'style', 'layout', 'align', 'columns', 'kind', 'variant', 'productsLook', 'seo', 'image2', 'video', 'map', 'logo'])
function textOf(node: unknown, key = '', out: string[] = []): string[] {
  if (typeof node === 'string') { const s = node.trim(); if (s.length > 1 && /\p{L}/u.test(s) && !/^(https?:|\/|mailto:|tel:|#)/.test(s) && !NOT_TEXT.has(key)) out.push(s) }
  else if (Array.isArray(node)) node.forEach((x) => textOf(x, key, out))
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) if (!NOT_TEXT.has(k)) textOf(v, k, out)
  return out
}

export default function AdminKnowledge() {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'articles' | 'documents' | 'questions' | 'settings' | 'sitechat'>(() => (new URLSearchParams(window.location.search).get('tab') as 'sitechat') || 'articles')
  const q = useQuery({ queryKey: ['admin', 'knowledge'], queryFn: () => api.get<View>('/admin/knowledge') })
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin', 'knowledge'] })
  const reindex = useMutation({ mutationFn: () => api.post('/admin/knowledge/reindex'), onSuccess: refresh })
  const pages = useMutation({
    mutationFn: async () => {
      const list: { slug: string; title: string; text: string }[] = []
      for (const [slug, make] of Object.entries(DEFAULT_PAGES)) { const pg = make(); list.push({ slug, title: pg.title, text: textOf(pg.blocks).join('\n\n') }) }
      const rows = await api.get<{ slug: string; title: string }[]>('/admin/cms/pages').catch(() => [])
      for (const r of rows) {
        const pg = await api.get<{ published?: { title?: string; blocks?: unknown } }>(`/admin/cms/pages/${r.slug}`).catch(() => null)
        if (pg?.published) { const i = list.findIndex((x) => x.slug === r.slug); const item = { slug: r.slug, title: pg.published.title ?? r.title, text: textOf(pg.published.blocks).join('\n\n') }; if (i >= 0) list[i] = item; else list.push(item) }
      }
      return api.post('/admin/knowledge/pages', { pages: list.filter((x) => x.slug !== '_site' && x.text.length > 40) })
    },
    onSuccess: refresh,
  })
  const v = q.data
  return (
    <div data-admin-knowledge>
      <PageHeader title="Support help (AI answers)" subtitle={`Agencies and website visitors type a question; the assistant answers at once from ${brandName()}'s own help (training guide, help articles, your FAQ, website pages and past tickets you keep), shows what it used, and hands over to ${brandName()} support when the help doesn't cover it.`} />
      {!v ? <Spinner /> : (
        <div className="space-y-4">
          {!v.aiOn && <Notice tone="amber">AI answers are not available: {v.aiWhy} The assistant then quotes the best matching article. (Admin → AI → “AI support answers”.)</Notice>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="card p-4"><p className="text-xs text-muted">Articles in the help</p><p className="text-2xl font-bold" data-kb-articles>{v.articles.filter((a) => a.active).length}</p></div>
            <div className="card p-4"><p className="text-xs text-muted">Indexed by meaning</p><p className="text-2xl font-bold">{v.chunks ? Math.round((v.embedded / v.chunks) * 100) : 0}%</p><p className="text-xs text-muted">{v.embedded} of {v.chunks} parts</p></div>
            <div className="card p-4"><p className="text-xs text-muted">Answered (30 days)</p><p className="text-2xl font-bold text-emerald-700">{v.asked.answered ?? 0}</p></div>
            <div className="card p-4"><p className="text-xs text-muted">Not covered by the help (30 days)</p><p className="text-2xl font-bold text-amber-700">{v.asked.notAnswered ?? 0}</p></div>
          </div>
          <TryBox />
          <Tabs value={tab} onChange={setTab} tabs={[{ value: 'articles', label: 'Help articles' }, { value: 'documents', label: 'Documents (PDF / Word)' }, { value: 'questions', label: 'Questions asked' }, { value: 'settings', label: 'Where it answers' }, { value: 'sitechat', label: 'Agency website chat (add-on)' }]} />
          {tab === 'articles' && <Articles v={v} refresh={refresh} reindex={() => reindex.mutate()} reindexing={reindex.isPending} importPages={() => pages.mutate()} importing={pages.isPending} error={reindex.error ?? pages.error} />}
          {tab === 'documents' && <Documents refresh={refresh} />}
          {tab === 'questions' && <Questions refresh={refresh} />}
          {tab === 'settings' && <SettingsCard s={v.settings} refresh={refresh} />}
          {tab === 'sitechat' && <SiteChatAdmin />}
        </div>
      )}
    </div>
  )
}

function TryBox() {
  const [text, setText] = useState('')
  const ask = useMutation({ mutationFn: () => api.post<Answer>('/support-ai/ask?channel=try', { question: text }) })
  return (
    <Card title="Try a question">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) ask.mutate() }}>
        <input className="input min-w-0 flex-1 basis-64" placeholder="e.g. How do I give an agent credit?" value={text} onChange={(e) => setText(e.target.value)} data-kb-try />
        <Button type="submit" loading={ask.isPending} data-kb-try-ask><MessageCircleQuestion className="h-4 w-4" /> Ask</Button>
      </form>
      <ErrorNote error={ask.error} />
      {ask.data && (
        <div className="mt-3 space-y-2 rounded-xl border border-line p-3 text-sm" data-kb-try-answer={ask.data.confident ? 'confident' : 'unsure'}>
          <p className="whitespace-pre-line">{ask.data.answer}</p>
          <p className="text-xs text-muted">{ask.data.confident ? '✅ Answered from the help' : '⚠️ The help doesn’t fully cover this: add an FAQ'}{ask.data.sources.length ? ` · From: ${ask.data.sources.map((s) => s.title).join(' · ')}` : ''}</p>
        </div>
      )}
    </Card>
  )
}

function Articles({ v, refresh, reindex, reindexing, importPages, importing, error }: { v: View; refresh: () => void; reindex: () => void; reindexing: boolean; importPages: () => void; importing: boolean; error: unknown }) {
  const [kind, setKind] = useState('')
  const [find, setFind] = useState('')
  const [edit, setEdit] = useState<Partial<Article> | null>(null)
  const toggle = useMutation({ mutationFn: (a: Article) => api.put(`/admin/knowledge/articles/${a.id}`, { title: a.title, body: a.body, audience: a.audience, keywords: a.keywords, active: !a.active }), onSuccess: refresh })
  const del = useMutation({ mutationFn: (id: number) => api.del(`/admin/knowledge/articles/${id}`), onSuccess: refresh })
  const rows = v.articles.filter((a) => (!kind || a.kind === kind) && (!find || `${a.title} ${a.body}`.toLowerCase().includes(find.toLowerCase())))
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button onClick={() => setEdit({ audience: 'agency', active: true })} data-kb-add><Plus className="h-4 w-4" /> Add an FAQ</Button>
        <Button variant="outline" onClick={importPages} loading={importing} data-kb-pages><BookOpen className="h-4 w-4" /> Import website pages</Button>
        <Button variant="outline" onClick={reindex} loading={reindexing} data-kb-reindex><RefreshCw className="h-4 w-4" /> Update the help</Button>
        <Select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} className="w-44"><option value="">All kinds</option>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
        <input className="input min-w-0 flex-1 basis-40" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      <ErrorNote error={error} />
      <ul className="divide-y divide-line-soft" data-kb-list>
        {rows.map((a) => (
          <li key={a.id} className={`flex flex-wrap items-start justify-between gap-2 py-2 ${a.active ? '' : 'opacity-50'}`}>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{a.title}</p>
              <p className="text-xs text-muted">{KIND[a.kind] ?? a.kind} · {AUD[a.audience]} · {a.chunks} parts{a.chunks ? `, ${a.embedded === a.chunks ? 'indexed' : `${a.embedded} indexed`}` : ''}{a.updatedBy ? ` · ${a.updatedBy}` : ''}</p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              {(a.kind === 'faq' || a.kind === 'ticket' || a.kind === 'page') && <Button size="sm" variant="outline" onClick={() => setEdit(a)}>Edit</Button>}
              <Button size="sm" variant="outline" onClick={() => toggle.mutate(a)}>{a.active ? 'Switch off' : 'Switch on'}</Button>
              {(a.kind === 'faq' || a.kind === 'ticket') && <Button size="sm" variant="outline" onClick={async () => { if (await confirmBox(`Delete “${a.title}”?`, { okLabel: 'Delete' })) del.mutate(a.id) }}>Delete</Button>}
            </div>
          </li>
        ))}
        {rows.length === 0 && <li className="py-6 text-center text-sm text-muted">Nothing here.</li>}
      </ul>
      {edit && <EditArticle a={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </Card>
  )
}

function EditArticle({ a, onClose, onSaved }: { a: Partial<Article>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ title: a.title ?? '', body: a.body ?? '', audience: a.audience ?? 'agency', keywords: a.keywords ?? '', active: a.active ?? true })
  const save = useMutation({ mutationFn: () => (a.id ? api.put(`/admin/knowledge/articles/${a.id}`, f) : api.post('/admin/knowledge/articles', f)), onSuccess: onSaved })
  return (
    <Modal open onClose={onClose} title={a.id ? 'Edit help article' : 'Add an FAQ'} size="lg">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-kb-edit>
        <Input label="Question / title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="How do I …?" required />
        <Textarea label="Answer (plain text; steps as 1. 2. 3.; menu paths like My inventory → Deal announcements)" rows={8} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required />
        <div className="grid gap-2 sm:grid-cols-2">
          <Select label="Who may see it" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value as Article['audience'] })}>{Object.entries(AUD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Input label="Other words people use (optional)" value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} placeholder="refund, money back, cancel" />
        </div>
        <ErrorNote error={save.error} />
        <Button type="submit" loading={save.isPending}>Save</Button>
      </form>
    </Modal>
  )
}

function Questions({ refresh }: { refresh: () => void }) {
  const [unanswered, setUnanswered] = useState(true)
  const q = useQuery({ queryKey: ['admin', 'knowledge', 'questions', unanswered], queryFn: () => api.get<Question[]>(`/admin/knowledge/questions?unanswered=${unanswered}`) })
  const [edit, setEdit] = useState<Partial<Article> | null>(null)
  return (
    <Card title="What people asked" action={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unanswered} onChange={(e) => setUnanswered(e.target.checked)} /> Only those the help didn’t cover</label>}>
      {!q.data ? <Spinner /> : q.data.length === 0 ? <p className="py-6 text-center text-sm text-muted">No questions yet.</p> : (
        <ul className="divide-y divide-line-soft" data-kb-questions>
          {q.data.map((x) => (
            <li key={x.id} className="space-y-1 py-2 text-sm">
              <p className="text-xs text-muted">{new Date(x.at).toLocaleString()} · {CHANNEL[x.channel] ?? x.channel}{x.who ? ` · ${x.who}` : ''} · {x.confident ? '✅ answered' : '⚠️ not covered'}{x.helpful === true ? ' · 👍' : x.helpful === false ? ' · 👎' : ''}</p>
              <p className="font-semibold">{x.question}</p>
              {x.answer && <p className="line-clamp-3 whitespace-pre-line text-muted">{x.answer}</p>}
              <button type="button" className="text-xs font-semibold text-brand" onClick={() => setEdit({ title: x.question, body: '', audience: x.channel === 'public' ? 'public' : 'agency', active: true })}><Sparkles className="inline h-3 w-3" /> Add an FAQ for this</button>
            </li>
          ))}
        </ul>
      )}
      {edit && <EditArticle a={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); void q.refetch() }} />}
    </Card>
  )
}

function SettingsCard({ s, refresh }: { s: Settings; refresh: () => void }) {
  const [f, setF] = useState(s)
  const save = useMutation({ mutationFn: () => api.put('/admin/knowledge/settings', f), onSuccess: refresh })
  const box = (k: keyof Settings, label: string, text: string) => (
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={f[k] as boolean} onChange={(e) => setF({ ...f, [k]: e.target.checked })} data-kb-set={k} /> <span><b>{label}</b><br /><span className="text-xs text-muted">{text}</span></span></label>
  )
  return (
    <Card title="Where the assistant answers">
      <div className="space-y-3">
        {box('chat', 'Support chat and technical complaints', `Answers the agency at once in “${brandName()} technical support” and on technical complaints; says when a person from ${brandName()} support will follow up.`)}
        {box('tickets', 'Support tickets', `When the help covers the question, the ticket gets an answer at once (it stays open for ${brandName()} support).`)}
        {box('payHelp', 'Ask Vimal (payment assistant)', 'How-to questions the payment rules don’t cover are answered from the help.')}
        {box('public', 'Help bubble on the public website', 'Visitors (not logged in) ask; only help marked “Everyone” is used.')}
        <div className="grid max-w-md grid-cols-2 gap-2">
          <Input label="Questions a day per visitor IP" type="number" min={0} value={f.publicPerIpDaily} onChange={(e) => setF({ ...f, publicPerIpDaily: Number(e.target.value) })} hint="0 = no limit" />
          <Input label="Questions a day per agency (Ask Vimal)" type="number" min={0} value={f.agencyDaily} onChange={(e) => setF({ ...f, agencyDaily: Number(e.target.value) })} hint="0 = no limit" />
        </div>
        <ErrorNote error={save.error} />
        <Button onClick={() => save.mutate()} loading={save.isPending} data-kb-save>Save</Button>
      </div>
    </Card>
  )
}

interface SiteChatSettings { enabled: boolean; plans: string[]; freePerMonth: Record<string, number>; pricePerChat: number; availability: boolean; enquiry: boolean; bookingCheck: boolean }
interface SiteChatAdminView { settings: SiteChatSettings; agenciesSwitchedOn: number; revenueThisMonth: number; chargedChats: number; conversationsThisMonth: number; allPlans: string[] }
const PLAN_NAMES: Record<string, string> = { Basic: 'Basic', BasicPlus: 'Basic Plus', Premium: 'Premium', PremiumPlus: 'Premium Plus', PremiumPlusApi: 'Premium Plus API' }

/** The chat on agency websites as an add-on (30 Nov 2026): plans, free conversations a month per plan, price per conversation, what visitors can do. */
function SiteChatAdmin() {
  const q = useQuery({ queryKey: ['admin-site-chat'], queryFn: () => api.get<SiteChatAdminView>('/admin/site-chat') })
  const [f, setF] = useState<SiteChatSettings | null>(null)
  const save = useMutation({ mutationFn: (s: SiteChatSettings) => api.put('/admin/site-chat', s), onSuccess: () => void q.refetch() })
  if (!q.data) return <Spinner />
  const s = f ?? q.data.settings
  const set = (x: Partial<SiteChatSettings>) => setF({ ...s, ...x })
  const tick = (label: string, k: 'enabled' | 'availability' | 'enquiry' | 'bookingCheck') => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s[k]} onChange={(e) => set({ [k]: e.target.checked })} /> {label}</label>
  )
  return (
    <div className="space-y-4" data-admin-site-chat>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[['Agencies switched on', String(q.data.agenciesSwitchedOn)], ['Conversations this month', String(q.data.conversationsThisMonth)], ['Charged conversations', String(q.data.chargedChats)], ['Revenue this month', `₹${q.data.revenueThisMonth.toLocaleString('en-IN')}`]].map(([l, v]) => (
          <Card key={l}><p className="text-xs text-muted">{l}</p><p className="text-xl font-bold">{v}</p></Card>
        ))}
      </div>
      <Card title="Agency website chat (add-on)">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(s) }}>
          <p className="text-sm text-muted">Travellers chat on an agency's own website: its listings as cards, a date check, an enquiry in the chat and “check my booking”. A conversation = one visitor on one day. Over the plan's free conversations each new one is taken from the agency's Wallet & Services wallet; when the wallet is empty the chat only takes enquiries. Each agency switches it on / off on My Portal → Website chat (on by default when its plan has free conversations). Prices are placeholders until set.</p>
          {tick('Website chat on (platform)', 'enabled')}
          <div>
            <p className="mb-1 text-sm font-semibold">Plans and free conversations a month</p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {q.data.allPlans.map((p) => (
                <div key={p} className="flex items-center gap-2 rounded-lg border border-line-soft px-3 py-2">
                  <label className="flex flex-1 items-center gap-2 text-sm"><input type="checkbox" checked={s.plans.includes(p)} onChange={(e) => set({ plans: e.target.checked ? [...s.plans, p] : s.plans.filter((x) => x !== p) })} /> {PLAN_NAMES[p] ?? p}</label>
                  <input type="number" min={0} className="input w-24" value={s.freePerMonth[p] ?? 0} onChange={(e) => set({ freePerMonth: { ...s.freePerMonth, [p]: Math.max(0, Number(e.target.value) || 0) } })} aria-label={`Free conversations for ${PLAN_NAMES[p] ?? p}`} data-free-plan={p} />
                </div>
              ))}
            </div>
          </div>
          <Input label="Price per conversation over the free amount (INR)" type="number" min={0} step="0.01" value={s.pricePerChat} onChange={(e) => set({ pricePerChat: Number(e.target.value) || 0 })} />
          <div className="space-y-1.5">
            <p className="text-sm font-semibold">Visitors can</p>
            {tick("Check availability for a date (the website's own prices and dates)", 'availability')}
            {tick("Send an enquiry in the chat (goes to the agency's CRM)", 'enquiry')}
            {tick('Check their booking (reference + the mobile or email they booked with)', 'bookingCheck')}
          </div>
          <ErrorNote error={save.error} />
          <Button type="submit" loading={save.isPending} data-admin-site-chat-save>Save</Button>
        </form>
      </Card>
    </div>
  )
}

interface DocRow { key: string; title: string; audience: string; fileName?: string | null; parts: number; characters: number; active: boolean; updatedAt: string; updatedBy?: string | null }

/** Uploaded PDF / Word documents (30 Nov 2026): read into the help (split into parts, indexed like articles); the file itself is not kept. */
function Documents({ refresh }: { refresh: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-kb-docs'], queryFn: () => api.get<DocRow[]>('/admin/knowledge/documents') })
  const [file, setFile] = useState<File | null>(null)
  const [f, setF] = useState({ title: '', audience: 'agency', keywords: '' })
  const [inputKey, setInputKey] = useState(0)
  const done = () => { void qc.invalidateQueries({ queryKey: ['admin-kb-docs'] }); refresh() }
  const up = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', file!); fd.append('title', f.title); fd.append('audience', f.audience); fd.append('keywords', f.keywords); return api.post('/admin/knowledge/documents', fd) },
    onSuccess: () => { setFile(null); setF({ title: '', audience: f.audience, keywords: '' }); setInputKey((k) => k + 1); done() },
  })
  const toggle = useMutation({ mutationFn: (d: DocRow) => api.put(`/admin/knowledge/documents/${d.key}`, { active: !d.active }), onSuccess: done })
  const del = useMutation({ mutationFn: (key: string) => api.del(`/admin/knowledge/documents/${key}`), onSuccess: done })
  return (
    <div className="space-y-4" data-kb-documents>
      <Card title="Upload a document">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (file) up.mutate() }}>
          <p className="text-sm text-muted">PDF, Word (.docx), text or Markdown: policies, SOPs, product guides, price rules, FAQs. The text is read, split into parts and used by the AI answers for the people you pick. The file itself is not kept. Uploading again with the same title replaces it. Scanned PDFs (pictures only) can't be read: upload the original Word file instead.</p>
          <input key={inputKey} type="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
            onChange={(e) => { const x = e.target.files?.[0] ?? null; setFile(x); if (x && !f.title) setF({ ...f, title: x.name.replace(/\.[^.]+$/, '') }) }} className="block text-sm" data-kb-doc-file />
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Cancellation policy 2026" data-kb-doc-title />
            <Select label="Who may see it" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>
              <option value="public">Everyone (website visitors too)</option><option value="agency">Agencies (logged in)</option><option value="admin">{brandName()} admins only</option>
            </Select>
            <Input label="Keywords (optional)" value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} placeholder="refund, cancel, policy" />
          </div>
          <ErrorNote error={up.error} />
          <Button type="submit" loading={up.isPending} disabled={!file} data-kb-doc-upload>Upload and add to the help</Button>
        </form>
      </Card>
      <Card title={`Documents · ${q.data?.length ?? 0}`}>
        {!q.data ? <Spinner /> : q.data.length === 0 ? <p className="py-4 text-sm text-muted">No documents yet.</p> : (
          <ul className="divide-y divide-line-soft">
            {q.data.map((d) => (
              <li key={d.key} className={`flex flex-wrap items-start justify-between gap-2 py-2.5 ${d.active ? '' : 'opacity-50'}`} data-kb-doc={d.key}>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{d.title}</p>
                  <p className="text-xs text-muted">{AUD[d.audience] ?? d.audience} · {d.parts} part{d.parts === 1 ? '' : 's'} · {d.characters.toLocaleString()} characters{d.fileName ? ` · ${d.fileName}` : ''} · {new Date(d.updatedAt).toLocaleString()}{d.updatedBy ? ` · ${d.updatedBy}` : ''}</p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => toggle.mutate(d)}>{d.active ? 'Switch off' : 'Switch on'}</Button>
                  <Button size="sm" variant="outline" onClick={async () => { if (await confirmBox(`Remove “${d.title}” from the help?`, { okLabel: 'Remove', danger: true })) del.mutate(d.key) }} data-kb-doc-remove>Remove</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <ErrorNote error={toggle.error ?? del.error} />
      </Card>
    </div>
  )
}
