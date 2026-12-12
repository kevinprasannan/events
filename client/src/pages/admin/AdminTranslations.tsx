// Admin → All settings → Translations (owner, 29 Nov 2026: multilingual, Arabic / Chinese (Simplified) / Hindi; chose AI draft + a reviewer).
// Every text per language: screen texts (from the build), website pages (collected here from the CMS), listings (translated on first view).
// "Translate missing with AI" writes drafts; the reviewer corrects them and marks them reviewed. Visitors see AI drafts until reviewed.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Languages, Sparkles } from 'lucide-react'
import { api } from '../../lib/api'
import { DEFAULT_PAGES, DEFAULT_SITE } from '../../lib/cms'
import { setLang, type Lang } from '../../lib/i18n'
import { Button, Card, ErrorNote, Notice, PageHeader, Select, Spinner } from '../../components/ui'

interface Row { id: number; lang: string; kind: 'ui' | 'page' | 'listing'; source: string; text?: string | null; status: 'missing' | 'ai' | 'reviewed'; updatedAt: string; updatedBy?: string | null }
interface Counts { total: number; missing: number; ai: number; reviewed: number }
interface Page { items: Row[]; total: number; counts: Record<string, Counts>; aiOn: boolean; aiWhy?: string | null }
const LANGS: { code: Lang; name: string; native: string; rtl: boolean }[] = [
  { code: 'ar', name: 'Arabic', native: 'العربية', rtl: true }, { code: 'zh', name: 'Chinese (Simplified)', native: '简体中文', rtl: false }, { code: 'hi', name: 'Hindi', native: 'हिन्दी', rtl: false },
]
const KIND: Record<string, string> = { ui: 'Screen', page: 'Website page', listing: 'Listing' }
const STATUS: Record<string, { label: string; cls: string }> = {
  missing: { label: 'Missing', cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' },
  ai: { label: 'AI draft', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200' },
  reviewed: { label: 'Reviewed', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' },
}
// Keys in CMS blocks / site settings that hold no visible words.
const NOT_TEXT = new Set(['id', 'type', 'link', 'href', 'url', 'image', 'src', 'icon', 'bg', 'anchor', 'hidden', 'slug', 'whatsapp', 'phone', 'email', 'style', 'layout', 'align', 'columns', 'kind', 'variant', 'productsLook', 'seo', 'image2', 'video', 'map', 'logo'])

/** Every visible text of a page / the site settings (strings with letters, not links or codes). */
function textsOf(node: unknown, key = '', out = new Set<string>()): Set<string> {
  if (typeof node === 'string') {
    const s = node.trim()
    if (s.length >= 2 && /\p{L}/u.test(s) && !/^(https?:|\/|mailto:|tel:|#)/.test(s) && !NOT_TEXT.has(key)) out.add(s)
  } else if (Array.isArray(node)) node.forEach((x) => textsOf(x, key, out))
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) if (!NOT_TEXT.has(k)) textsOf(v, k, out)
  return out
}

interface Settings { autoFill: boolean; notice: Record<string, boolean>; freeUrl?: string | null; freeKeySet: boolean; freeOn: boolean; aiOn: boolean; aiWhy?: string | null }

/**
 * How texts get translated (owner, 29 Nov 2026: "disclaimer ok, develop all without cost"): AI first, a free translator (LibreTranslate,
 * open source, on our own server) when the AI can't; missing texts filled automatically; the "translated automatically" note per language.
 */
function TranslationSettings() {
  const q = useQuery({ queryKey: ['admin', 'i18n-settings'], queryFn: () => api.get<Settings>('/admin/i18n/settings') })
  const [d, setD] = useState<(Settings & { freeKey?: string; clearFreeKey?: boolean }) | null>(null)
  const s = d ?? q.data
  const set = (p: Partial<Settings & { freeKey?: string; clearFreeKey?: boolean }>) => setD({ ...s!, ...p })
  const save = useMutation({ mutationFn: () => api.put('/admin/i18n/settings', { autoFill: s!.autoFill, notice: s!.notice, freeUrl: s!.freeUrl ?? null, freeKey: d?.freeKey ?? null, clearFreeKey: !!d?.clearFreeKey, freeOn: s!.freeOn }),
    onSuccess: () => { setD(null); void q.refetch() } })
  const test = useMutation({ mutationFn: () => api.post<{ message: string }>('/admin/i18n/settings/test?lang=ar') })
  if (!s) return null
  return (
    <Card title="How texts are translated">
      <div className="grid gap-4 md:grid-cols-2" data-i18n-settings>
        <div className="space-y-2 text-sm">
          <p><b>1. AI</b> (Admin → AI → “AI translation”): {s.aiOn ? <span className="text-emerald-700">available</span> : <span className="text-amber-700">not available: {s.aiWhy}</span>}</p>
          <p><b>2. Free translator</b> when the AI can't (off, over its daily limit, failed): LibreTranslate, open source, installed on our own server; no cost per text.</p>
          <label className="flex gap-2"><input type="checkbox" checked={s.freeOn} onChange={(e) => set({ freeOn: e.target.checked })} /> Use the free translator as backup</label>
          <input className="input w-full" placeholder="Free translator address, e.g. http://127.0.0.1:5000" value={s.freeUrl ?? ''} onChange={(e) => set({ freeUrl: e.target.value })} data-i18n-free-url />
          <input className="input w-full" type="password" autoComplete="off" placeholder={s.freeKeySet ? 'Key saved (type to replace)' : 'Key (only if your server asks for one)'} value={d?.freeKey ?? ''} onChange={(e) => set({ freeKey: e.target.value })} />
          <label className="flex gap-2"><input type="checkbox" checked={s.autoFill} onChange={(e) => set({ autoFill: e.target.checked })} data-i18n-autofill /> Fill missing texts automatically (every 30 minutes)</label>
        </div>
        <div className="space-y-2 text-sm">
          <p><b>Disclaimer</b>: a thin bar on translated pages, “This page was translated automatically. If anything differs, the English version applies.”, until every text on the page is reviewed. Terms, Privacy and Disclaimer always say the English version is binding.</p>
          {LANGS.map((l) => (
            <label key={l.code} className="flex gap-2"><input type="checkbox" checked={s.notice[l.code] ?? true} onChange={(e) => set({ notice: { ...s.notice, [l.code]: e.target.checked } })} data-i18n-notice={l.code} /> Show the note in {l.name}</label>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!d} data-i18n-settings-save>Save</Button>
        <Button variant="outline" onClick={() => test.mutate()} loading={test.isPending} disabled={!s.freeUrl}>Test the free translator</Button>
        {test.data && <span className="text-sm text-emerald-700" data-i18n-free-test>{test.data.message}</span>}
      </div>
      <ErrorNote error={save.error ?? test.error} />
    </Card>
  )
}

export default function AdminTranslations() {
  const qc = useQueryClient()
  const [lang, setL] = useState<Lang>('ar')
  const [status, setStatus] = useState('')
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [edits, setEdits] = useState<Record<number, string>>({})
  const params = new URLSearchParams({ lang, page: String(page), ...(status ? { status } : {}), ...(kind ? { kind } : {}), ...(search ? { q: search } : {}) }).toString()
  const list = useQuery({ queryKey: ['admin', 'i18n', params], queryFn: () => api.get<Page>(`/admin/i18n?${params}`), placeholderData: (p) => p })
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin', 'i18n'] })
  const save = useMutation({ mutationFn: (x: { id: number; text: string; reviewed: boolean }) => api.put<Row>(`/admin/i18n/${x.id}`, { text: x.text, reviewed: x.reviewed }),
    onSuccess: (_, x) => { setEdits((e) => { const n = { ...e }; delete n[x.id]; return n }); refresh() } })
  const run = useMutation({ mutationFn: () => api.post<{ translated: number; left: number; error?: string | null }>('/admin/i18n/translate', { lang, kind: kind || null, max: 200 }), onSuccess: refresh })
  const collect = useMutation({
    mutationFn: async () => {
      const texts = new Set<string>()
      textsOf(DEFAULT_SITE, '', texts)
      for (const make of Object.values(DEFAULT_PAGES)) textsOf(make(), '', texts)
      const rows = await api.get<{ slug: string }[]>('/admin/cms/pages').catch(() => [])
      for (const r of rows) {
        const p = await api.get<{ published?: unknown }>(`/admin/cms/pages/${r.slug}`).catch(() => null)
        if (p?.published) textsOf(p.published, '', texts)
      }
      return api.post<{ added: number }>('/admin/i18n/collect', { kind: 'page', texts: [...texts].slice(0, 5000) })
    },
    onSuccess: refresh,
  })
  const d = list.data
  const cur = LANGS.find((l) => l.code === lang)!
  const c = d?.counts[lang]
  return (
    <div data-admin-translations>
      <PageHeader title="Translations" subtitle="The public website, agency websites and traveller pages in Arabic, Chinese (Simplified) and Hindi. AI writes a draft; your reviewer corrects it and marks it reviewed. Visitors see the AI draft until then, and English where a text has no translation yet." />
      <div className="mb-4 flex flex-wrap gap-2" data-i18n-langs>
        {LANGS.map((l) => {
          const n = d?.counts[l.code]
          return (
            <button key={l.code} type="button" onClick={() => { setL(l.code); setPage(1) }} data-i18n-lang={l.code}
              className={`card px-4 py-2 text-start ${lang === l.code ? 'ring-2 ring-brand' : ''}`}>
              <p className="font-semibold">{l.native} <span className="text-xs font-normal text-muted">{l.name}</span></p>
              {n && <p className="text-xs text-muted">{n.reviewed} reviewed · {n.ai} AI draft · {n.missing} missing</p>}
            </button>
          )
        })}
      </div>
      {!d ? <Spinner /> : (
        <div className="space-y-4">
          <TranslationSettings />
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => run.mutate()} loading={run.isPending} disabled={!d.aiOn || !c?.missing} data-i18n-run><Sparkles className="h-4 w-4" /> Translate missing with AI (200)</Button>
              <Button variant="outline" onClick={() => collect.mutate()} loading={collect.isPending} data-i18n-collect><Languages className="h-4 w-4" /> Collect website texts</Button>
              <a href="/" target="_blank" rel="noopener noreferrer" onClick={() => setLang(lang)} className="text-sm font-semibold text-brand" data-i18n-preview>Open the website in {cur.name}</a>
              {c && <span className="ms-auto text-sm text-muted"><b className="text-ink">{c.total ? Math.round(((c.ai + c.reviewed) / c.total) * 100) : 0}%</b> translated · <b className="text-ink">{c.total ? Math.round((c.reviewed / c.total) * 100) : 0}%</b> reviewed</span>}
            </div>
            {!d.aiOn && <div className="mt-3"><Notice tone="amber">AI translation is not available: {d.aiWhy} You can still translate by hand below. (Admin → AI → “AI translation”.)</Notice></div>}
            {run.data && <p className="mt-2 text-sm" data-i18n-run-result>{run.data.translated} translated, {run.data.left} still missing.{run.data.error ? ` ${run.data.error}` : ''}</p>}
            {collect.data && <p className="mt-2 text-sm">{collect.data.added} new website texts added for translation.</p>}
            <ErrorNote error={run.error ?? collect.error ?? save.error} />
          </Card>
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-40">
              <option value="">All</option><option value="missing">Missing</option><option value="ai">AI draft (to review)</option><option value="reviewed">Reviewed</option>
            </Select>
            <Select aria-label="Kind" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1) }} className="w-44">
              <option value="">Screens, pages and listings</option><option value="ui">Screen texts</option><option value="page">Website pages</option><option value="listing">Listings</option>
            </Select>
            <form onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); setPage(1) }} className="min-w-0 flex-1 basis-48">
              <input className="input w-full" placeholder="Search English or translation (Enter)" value={q} onChange={(e) => setQ(e.target.value)} />
            </form>
            <span className="text-sm text-muted">{d.total.toLocaleString()} texts</span>
          </div>
          <div className="space-y-2" data-i18n-rows>
            {d.items.length === 0 && <p className="py-6 text-center text-sm text-muted">Nothing here. Use “Collect website texts” or open the website in this language once.</p>}
            {d.items.map((r) => {
              const val = edits[r.id] ?? r.text ?? ''
              const changed = edits[r.id] !== undefined
              return (
                <div key={r.id} className="card grid gap-2 p-3 md:grid-cols-2" data-i18n-row={r.id}>
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className={`rounded-full px-2 py-0.5 font-bold ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                      <span className="text-muted">{KIND[r.kind]}</span>
                      {r.updatedBy && <span className="text-muted">· {r.updatedBy}</span>}
                    </div>
                    <p className="text-sm whitespace-pre-line break-words">{r.source}</p>
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <textarea dir={cur.rtl ? 'rtl' : 'ltr'} lang={lang} className="input min-h-16 w-full text-sm" value={val} placeholder="Translation" onChange={(e) => setEdits({ ...edits, [r.id]: e.target.value })} data-i18n-text />
                    <div className="flex flex-wrap justify-end gap-2">
                      {changed && <Button size="sm" variant="outline" onClick={() => save.mutate({ id: r.id, text: val, reviewed: false })}>Save draft</Button>}
                      {(changed || r.status !== 'reviewed') && val.trim() && <Button size="sm" onClick={() => save.mutate({ id: r.id, text: val, reviewed: true })} data-i18n-review><Check className="h-3.5 w-3.5" /> {changed ? 'Save & mark reviewed' : 'Mark reviewed'}</Button>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {d.total > 100 && (
            <div className="flex items-center justify-center gap-3">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span className="text-sm text-muted">Page {page} of {Math.ceil(d.total / 100)}</span>
              <Button size="sm" variant="outline" disabled={page * 100 >= d.total} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
