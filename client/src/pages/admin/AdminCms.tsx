import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronRight, Copy, ExternalLink, Eye, EyeOff, FilePlus2, History, ImagePlus, Plus, Rocket, RotateCcw, Save, Trash2, Undo2, Upload,
} from 'lucide-react'
import { api } from '../../lib/api'
import { dateTime, plural } from '../../lib/format'
import { shrinkImage } from '../../lib/images'
import { BLOCKS_OFFERED, BLOCK_MAP, COMMON, DEFAULT_PAGES, DEFAULT_SITE, ICONS, Icon, newId, siteOf, type Block, type Field, type PageContent, type SiteContent } from '../../lib/cms'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Notice, Select, Spinner, Textarea, cx } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'

interface PageRow { slug: string; system: boolean; title: string; status: string; draftAt?: string | null; draftBy?: string | null; publishedAt?: string | null; publishedBy?: string | null; inMenu: boolean; versions: number }
interface PageDto { slug: string; system: boolean; draft: unknown; published: unknown; draftAt?: string | null; draftBy?: string | null; publishedAt?: string | null; publishedBy?: string | null; canPublish: boolean }
interface Version { id: number; publishedAt: string; publishedBy: string; title: string; blocks: number }

const pathOf = (slug: string) => (slug === 'home' ? '/' : DEFAULT_PAGES[slug] ? `/${slug}` : `/page/${slug}`)
const statusTone = (s: string) => (s === 'Published' ? 'green' : s === 'Original' ? 'gray' : 'amber') as 'green' | 'gray' | 'amber'

/** Website (CMS) → Pages: every public page, its status, and "New page". */
export function CmsPages() {
  const [sp, setSp] = useSearchParams()
  const open = sp.get('page')
  const [creating, setCreating] = useState(false)
  const list = useQuery({ queryKey: ['admin', 'cms', 'pages'], queryFn: () => api.get<PageRow[]>('/admin/cms/pages') })
  if (open) return <PageEditor slug={open} onBack={() => setSp((p) => { p.delete('page'); return p })} />
  return (
    <div className="space-y-4">
      <Notice>Edit any page of the public website: add, move, change and delete blocks, then <b>Save draft</b>, <b>Preview</b> and <b>Publish</b> (Super admin). Every publish is kept in History and can be restored. Built-in pages show their original content until you publish them.</Notice>
      <div className="flex justify-end"><Button variant="accent" onClick={() => setCreating(true)}><FilePlus2 className="size-4" /> New page</Button></div>
      <ErrorNote error={list.error} />
      {list.isLoading ? <Spinner /> : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-paper text-left text-xs font-semibold tracking-wide text-muted uppercase"><tr><th className="px-4 py-2">Page</th><th className="px-4 py-2">Address</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Last change</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {(list.data ?? []).map((p) => (
                <tr key={p.slug} className="cursor-pointer hover:bg-paper/60" onClick={() => setSp({ page: p.slug })}>
                  <td className="px-4 py-3 font-semibold">{p.title}{p.inMenu && <Badge tone="brand" className="ml-2">In menu</Badge>}</td>
                  <td className="px-4 py-3 text-muted">{p.slug === '_site' ? 'every page' : pathOf(p.slug)}</td>
                  <td className="px-4 py-3"><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
                  <td className="px-4 py-3 text-xs text-muted">{p.draftAt ? `Draft ${dateTime(p.draftAt)} · ${p.draftBy}` : p.publishedAt ? `Published ${dateTime(p.publishedAt)} · ${p.publishedBy}` : 'Original'}</td>
                  <td className="px-4 py-3 text-right"><span className="font-semibold text-brand">Edit</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && <NewPage onClose={() => setCreating(false)} onCreated={(slug) => { setCreating(false); setSp({ page: slug }) }} />}
    </div>
  )
}

function NewPage({ onClose, onCreated }: { onClose: () => void; onCreated: (slug: string) => void }) {
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [touched, setTouched] = useState(false)
  const auto = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  const create = useMutation({ mutationFn: () => api.post<PageDto>('/admin/cms/pages', { slug: touched ? slug : auto, title }), onSuccess: (p) => onCreated(p.slug) })
  return (
    <Modal open onClose={onClose} title="New page">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.mutate() }}>
        <Input label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Group tours" autoFocus />
        <Input label="Web address" value={touched ? slug : auto} onChange={(e) => { setTouched(true); setSlug(e.target.value) }} hint={`The page will be at /page/${(touched ? slug : auto) || 'name'}`} />
        <ErrorNote error={create.error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={create.isPending}>Create</Button></div>
      </form>
    </Modal>
  )
}

// ---------------- Page editor ----------------
function PageEditor({ slug, onBack }: { slug: string; onBack: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin', 'cms', 'page', slug], queryFn: () => api.get<PageDto>(`/admin/cms/pages/${slug}`) })
  const isSite = slug === '_site'
  const [page, setPage] = useState<PageContent | null>(null)
  const [site, setSite] = useState<SiteContent | null>(null)
  const [dirty, setDirty] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState<number | null>(null)
  const [history, setHistory] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  // Start from the draft, else the published copy, else the original content.
  useEffect(() => {
    if (!q.data) return
    const c = (q.data.draft ?? q.data.published) as PageContent | SiteContent | null
    if (isSite) setSite(siteOf(c))
    else setPage((c as PageContent)?.blocks ? (c as PageContent) : DEFAULT_PAGES[slug]?.() ?? { title: slug, blocks: [] })
    setDirty(false)
  }, [q.data, slug, isSite])
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['admin', 'cms'] }); void qc.invalidateQueries({ queryKey: ['cms'] }) }
  const save = useMutation({
    mutationFn: () => api.put<PageDto>(`/admin/cms/pages/${slug}/draft`, { content: isSite ? site : page }),
    onSuccess: (d) => { qc.setQueryData(['admin', 'cms', 'page', slug], d); setDirty(false); setMsg('Draft saved. Visitors still see the published page.'); refresh() },
  })
  const publish = useMutation({
    mutationFn: async () => { if (dirty) await save.mutateAsync(); return api.post<PageDto>(`/admin/cms/pages/${slug}/publish`) },
    onSuccess: (d) => { qc.setQueryData(['admin', 'cms', 'page', slug], d); setMsg('Published: visitors see it now.'); refresh() },
  })
  const discard = useMutation({ mutationFn: () => api.post<PageDto>(`/admin/cms/pages/${slug}/discard`), onSuccess: (d) => { qc.setQueryData(['admin', 'cms', 'page', slug], d); setMsg('Draft discarded.'); refresh() } })
  const del = useMutation({ mutationFn: () => api.del(`/admin/cms/pages/${slug}`), onSuccess: () => { refresh(); onBack() } })
  const previewNow = async () => {
    if (dirty) await save.mutateAsync()
    window.open(`${pathOf(isSite ? 'home' : slug)}?preview=1`, '_blank')
  }

  if (q.isLoading || (!page && !site)) return <Spinner />
  const d = q.data!
  const changed = d.draft != null && JSON.stringify(d.draft) !== JSON.stringify(d.published)
  const upd = (p: PageContent) => { setPage(p); setDirty(true); setMsg(null) }
  const blocks = page?.blocks ?? []
  const setBlock = (i: number, v: Block) => upd({ ...page!, blocks: blocks.map((x, j) => (j === i ? v : x)) })
  const move = (i: number, by: number) => { const a = [...blocks]; const [x] = a.splice(i, 1); a.splice(i + by, 0, x); upd({ ...page!, blocks: a }) }

  return (
    <div className="space-y-4">
      <div className="sticky top-14 z-20 -mx-1 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white/95 p-3 shadow-sm backdrop-blur">
        <button type="button" onClick={async () => { if (!dirty || await confirmBox('Leave without saving your changes?')) onBack() }} className="rounded-lg p-2 hover:bg-paper" aria-label="Back to pages"><ArrowLeft className="size-4" /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{isSite ? 'Header, footer & contact' : page?.title}</p>
          <p className="text-xs text-muted">
            {dirty ? <span className="font-semibold text-amber-700">Unsaved changes</span> : changed ? 'Draft saved, not published yet' : d.publishedAt ? `Published ${dateTime(d.publishedAt)} by ${d.publishedBy}` : 'Original content (never published)'}
            {!isSite && <> · <a href={pathOf(slug)} target="_blank" rel="noreferrer" className="text-brand hover:underline">{pathOf(slug)} <ExternalLink className="inline size-3" /></a></>}
          </p>
        </div>
        <Button size="sm" variant="outline" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}><Save className="size-4" /> Save draft</Button>
        <Button size="sm" variant="outline" onClick={() => void previewNow()}><Eye className="size-4" /> Preview</Button>
        {d.canPublish && <Button size="sm" variant="accent" loading={publish.isPending} disabled={!dirty && !changed && !!d.publishedAt} onClick={async () => { if (await confirmBox('Publish this page? Visitors will see it at once.')) publish.mutate() }}><Rocket className="size-4" /> Publish</Button>}
        <Button size="sm" variant="ghost" onClick={() => setHistory(true)}><History className="size-4" /> History</Button>
        {changed && <Button size="sm" variant="ghost" loading={discard.isPending} onClick={async () => { if (await confirmBox('Throw away the draft and go back to the published page?')) discard.mutate() }}><Undo2 className="size-4" /> Discard draft</Button>}
        {!d.system && d.canPublish && <Button size="sm" variant="ghost" className="text-red-600" onClick={async () => { if (await confirmBox('Delete this page and its history?')) del.mutate() }}><Trash2 className="size-4" /></Button>}
      </div>
      {!d.canPublish && <Notice tone="amber">You can save drafts and preview them. A Super admin publishes.</Notice>}
      {msg && <Notice tone="green">{msg}</Notice>}
      <ErrorNote error={save.error || publish.error || discard.error || del.error} />

      {isSite ? <SiteEditor site={site!} onChange={(s) => { setSite(s); setDirty(true); setMsg(null) }} /> : (
        <>
          <Card title="Page settings">
            <div className="grid gap-3 md:grid-cols-2">
              <Input label="Page title" value={page!.title} onChange={(e) => upd({ ...page!, title: e.target.value })} />
              <Input label="Title in Google and link previews" value={page!.seo?.title ?? ''} onChange={(e) => upd({ ...page!, seo: { ...page!.seo, title: e.target.value } })} hint="About 60 characters." />
              <Textarea label="Description in Google and link previews" rows={2} value={page!.seo?.description ?? ''} onChange={(e) => upd({ ...page!, seo: { ...page!.seo, description: e.target.value } })} hint={`${(page!.seo?.description ?? '').length} / about 155 characters.`} />
              <ImageField label="Picture for link previews (WhatsApp, Facebook…)" value={page!.seo?.image ?? ''} onChange={(v) => upd({ ...page!, seo: { ...page!.seo, image: v } })} />
              {!d.system && (
                <div className="flex flex-wrap items-end gap-3 md:col-span-2">
                  <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={!!page!.menu?.show} onChange={(e) => upd({ ...page!, menu: { ...page!.menu, show: e.target.checked } })} /> Show in the website menu</label>
                  <Input label="Menu label" value={page!.menu?.label ?? ''} onChange={(e) => upd({ ...page!, menu: { ...page!.menu, label: e.target.value } })} />
                  <Input label="Order" type="number" value={page!.menu?.order ?? 10} onChange={(e) => upd({ ...page!, menu: { ...page!.menu, order: Number(e.target.value) } })} />
                </div>
              )}
            </div>
          </Card>

          <div className="space-y-2">
            {blocks.length === 0 && <Empty title="No blocks yet.">Add the first block.</Empty>}
            {blocks.map((b, i) => {
              const def = BLOCK_MAP[b.type]
              const isOpen = open === b.id
              const summary = String(b.title || b.eyebrow || (Array.isArray(b.items) ? `${plural(b.items.length, 'item')}` : '') || def?.description || '')
              return (
                <div key={b.id}>
                  <InsertBar onClick={() => setAdding(i)} />
                  <div className={cx('rounded-xl border bg-white', isOpen ? 'border-brand shadow-sm' : 'border-line', !!b.hidden && 'opacity-60')}>
                    <div className="flex items-center gap-2 px-3 py-2">
                      <button type="button" onClick={() => setOpen(isOpen ? null : b.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={isOpen}>
                        {isOpen ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                        <Badge tone={def?.group === 'Live' ? 'blue' : def?.group === 'Form' ? 'accent' : 'brand'}>{def?.label ?? b.type}</Badge>
                        <span className="truncate text-sm">{summary}</span>
                        {!!b.hidden && <Badge tone="gray">Hidden</Badge>}
                      </button>
                      <IconBtn label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-4" /></IconBtn>
                      <IconBtn label="Move down" disabled={i === blocks.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-4" /></IconBtn>
                      <IconBtn label={b.hidden ? 'Show' : 'Hide'} onClick={() => setBlock(i, { ...b, hidden: !b.hidden })}>{b.hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</IconBtn>
                      <IconBtn label="Copy" onClick={() => { const a = [...blocks]; a.splice(i + 1, 0, { ...structuredClone(b), id: newId() }); upd({ ...page!, blocks: a }) }}><Copy className="size-4" /></IconBtn>
                      <IconBtn label="Delete" danger onClick={async () => { if (await confirmBox(`Delete this ${def?.label ?? 'block'}?`)) upd({ ...page!, blocks: blocks.filter((_, j) => j !== i) }) }}><Trash2 className="size-4" /></IconBtn>
                    </div>
                    {isOpen && def && (
                      <div className="space-y-3 border-t border-line p-4">
                        <p className="text-xs text-muted">{def.description}</p>
                        <Fields fields={def.fields} value={b} onChange={(v) => setBlock(i, v as Block)} />
                        <details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-sm font-semibold">Look &amp; position</summary>
                          <div className="mt-3"><Fields fields={COMMON} value={b} onChange={(v) => setBlock(i, v as Block)} /></div></details>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
            <InsertBar onClick={() => setAdding(blocks.length)} always />
          </div>
        </>
      )}
      {adding != null && page && (
        <AddBlock onClose={() => setAdding(null)} onPick={(type) => {
          const def = BLOCK_MAP[type]; const nb = { id: newId(), type, ...def.make() } as Block
          const a = [...blocks]; a.splice(adding, 0, nb); upd({ ...page, blocks: a }); setOpen(nb.id); setAdding(null)
        }} />
      )}
      {history && <HistoryBox slug={slug} canRestore={d.canPublish} onClose={() => setHistory(false)} onRestored={(d2) => { qc.setQueryData(['admin', 'cms', 'page', slug], d2); setHistory(false); setMsg('Version restored into the draft. Publish it to make it live.'); refresh() }} />}
    </div>
  )
}

const IconBtn = ({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) => (
  <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick} className={cx('rounded-lg p-1.5 text-muted hover:bg-paper disabled:opacity-30', danger ? 'hover:text-red-600' : 'hover:text-ink')}>{children}</button>
)

const InsertBar = ({ onClick, always }: { onClick: () => void; always?: boolean }) => (
  <div className={cx('group flex h-6 items-center justify-center', always && 'h-auto py-2')}>
    <button type="button" onClick={onClick} className={cx('inline-flex items-center gap-1 rounded-full border border-dashed border-brand/40 px-3 py-0.5 text-xs font-semibold text-brand hover:bg-brand-light', !always && 'opacity-0 group-hover:opacity-100 focus:opacity-100')}>
      <Plus className="size-3.5" /> Add block{always ? '' : ' here'}
    </button>
  </div>
)

function AddBlock({ onClose, onPick }: { onClose: () => void; onPick: (type: string) => void }) {
  return (
    <Modal open onClose={onClose} title="Add a block" size="lg">
      {(['Content', 'Live', 'Form'] as const).map((g) => (
        <div key={g} className="mb-4">
          <p className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{g === 'Live' ? 'Live data' : g === 'Form' ? 'Forms' : 'Content'}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {BLOCKS_OFFERED.filter((x) => x.group === g).map((x) => (
              <button key={x.type} type="button" onClick={() => onPick(x.type)} className="rounded-xl border border-line p-3 text-left hover:border-brand hover:bg-brand-light/40">
                <p className="font-semibold">{x.label}</p><p className="text-xs text-muted">{x.description}</p>
              </button>
            ))}
          </div>
        </div>
      ))}
    </Modal>
  )
}

function HistoryBox({ slug, canRestore, onClose, onRestored }: { slug: string; canRestore: boolean; onClose: () => void; onRestored: (d: PageDto) => void }) {
  const q = useQuery({ queryKey: ['admin', 'cms', 'versions', slug], queryFn: () => api.get<Version[]>(`/admin/cms/pages/${slug}/versions`) })
  const restore = useMutation({ mutationFn: (id: number) => api.post<PageDto>(`/admin/cms/pages/${slug}/versions/${id}/restore`), onSuccess: onRestored })
  return (
    <Modal open onClose={onClose} title="History (published versions)">
      {q.isLoading ? <Spinner /> : !q.data?.length ? <p className="text-sm text-muted">Nothing published yet.</p> : (
        <ul className="divide-y divide-line text-sm">
          {q.data.map((v, i) => (
            <li key={v.id} className="flex items-center justify-between gap-3 py-2">
              <span><b>{dateTime(v.publishedAt)}</b> · {v.publishedBy}{i === 0 && <Badge tone="green" className="ml-2">Live now</Badge>}<br /><span className="text-xs text-muted">{v.title} · {plural(v.blocks, 'block')}</span></span>
              {canRestore && <Button size="sm" variant="outline" loading={restore.isPending} onClick={() => restore.mutate(v.id)}><RotateCcw className="size-4" /> Restore</Button>}
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={restore.error} />
      <p className="mt-3 text-xs text-muted">Restore puts that version into the draft; publish it to make it live again.</p>
    </Modal>
  )
}

// ---------------- Fields ----------------
type Obj = Record<string, unknown>

function Fields({ fields, value, onChange }: { fields: Field[]; value: Obj; onChange: (v: Obj) => void }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v })
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {fields.map((f) => <div key={f.key} className={cx((f.kind === 'list' || f.kind === 'markdown' || f.kind === 'textarea') && 'md:col-span-2')}><FieldInput f={f} v={value[f.key]} set={(v) => set(f.key, v)} /></div>)}
    </div>
  )
}

function FieldInput({ f, v, set }: { f: Field; v: unknown; set: (v: unknown) => void }) {
  const str = typeof v === 'string' ? v : v == null ? '' : String(v)
  switch (f.kind) {
    case 'text': case 'link': return <Input label={f.label} value={str} onChange={(e) => set(e.target.value)} hint={f.hint} />
    case 'textarea': return <Textarea label={f.label} rows={3} value={str} onChange={(e) => set(e.target.value)} hint={f.hint} />
    case 'markdown': return <Textarea label={f.label} rows={8} value={str} onChange={(e) => set(e.target.value)} hint={f.hint} className="font-mono text-xs" />
    case 'image': return <ImageField label={f.label} value={str} onChange={set} />
    case 'icon': return (
      <div>
        <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">{f.label}</span>
        <div className="flex items-center gap-2"><span className="flex size-9 items-center justify-center rounded-lg bg-brand-light text-brand"><Icon name={str} className="size-5" /></span>
          <select className="input" value={str} onChange={(e) => set(e.target.value)}><option value="">None</option>{Object.keys(ICONS).map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
      </div>
    )
    case 'select': return <Select label={f.label} value={str || f.options[0][0]} onChange={(e) => set(e.target.value)} hint={f.hint}>{f.options.map(([val, l]) => <option key={val} value={val}>{l}</option>)}</Select>
    case 'toggle': return <label className="flex items-center gap-2 pt-5 text-sm font-semibold"><input type="checkbox" className="accent-brand" checked={!!v} onChange={(e) => set(e.target.checked)} /> {f.label}</label>
    case 'list': return <ListField f={f} items={Array.isArray(v) ? (v as Obj[]) : []} set={set} />
  }
}

function ListField({ f, items, set }: { f: Extract<Field, { kind: 'list' }>; items: Obj[]; set: (v: unknown) => void }) {
  const move = (i: number, by: number) => { const a = [...items]; const [x] = a.splice(i, 1); a.splice(i + by, 0, x); set(a) }
  return (
    <div className="rounded-lg border border-line bg-paper/40 p-3">
      <p className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{f.label} ({items.length})</p>
      <div className="space-y-2">
        {items.map((it, i) => (
          <div key={i} className="rounded-lg border border-line bg-white p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">{f.itemLabel} {i + 1}</span>
              <span className="flex gap-1">
                <IconBtn label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></IconBtn>
                <IconBtn label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></IconBtn>
                <IconBtn label="Remove" danger onClick={() => set(items.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></IconBtn>
              </span>
            </div>
            <Fields fields={f.item} value={it} onChange={(nv) => set(items.map((x, j) => (j === i ? nv : x)))} />
          </div>
        ))}
      </div>
      <button type="button" onClick={() => set([...items, {}])} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"><Plus className="size-4" /> Add {f.itemLabel.toLowerCase()}</button>
    </div>
  )
}

function ImageField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const upload = async (file?: File) => {
    if (!file) return
    setBusy(true); setError(null)
    try { onChange((await api.upload(await shrinkImage(file, 2000))).url) } catch (e) { setError(e) } finally { setBusy(false) }
  }
  return (
    <div>
      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">{label}</span>
      <div className="flex gap-3">
        <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-paper">
          {value ? <img src={value} alt="" className="size-full object-cover" /> : <ImagePlus className="size-6 text-muted" />}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder="/uploads/… or https://…" aria-label={label} />
          <div className="flex gap-2">
            <label className={cx('inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand', busy && 'opacity-60')}>
              <Upload className="size-4" /> {busy ? 'Uploading…' : 'Upload picture'}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
            </label>
            {value && <button type="button" onClick={() => onChange('')} className="text-sm font-semibold text-muted hover:text-red-600">Remove</button>}
          </div>
        </div>
      </div>
      <ErrorNote error={error} />
    </div>
  )
}

// ---------------- Header, footer & contact ----------------
const LINK_ITEM: Field[] = [{ key: 'label', label: 'Text', kind: 'text' }, { key: 'link', label: 'Goes to', kind: 'link', hint: '/about, /#how, https://…' }]

function SiteEditor({ site, onChange }: { site: SiteContent; onChange: (s: SiteContent) => void }) {
  const v = site as unknown as Obj
  const set = (o: Obj) => onChange(o as unknown as SiteContent)
  const contact: Field[] = [
    { key: 'phone', label: 'Phone', kind: 'text' }, { key: 'email', label: 'Email', kind: 'text' },
    { key: 'whatsapp', label: 'WhatsApp number (with country code, digits only)', kind: 'text', hint: 'e.g. 919047177477' }, { key: 'whatsappMessage', label: 'WhatsApp first message', kind: 'text' },
    { key: 'address', label: 'Address', kind: 'textarea' },
  ]
  const header: Field[] = [
    { key: 'announcement', label: 'Announcement bar (empty = none)', kind: 'text', hint: 'A coloured line above the top bar on every page.' }, { key: 'announcementLink', label: 'Announcement goes to', kind: 'link' },
    { key: 'loginLabel', label: 'Login button', kind: 'text' }, { key: 'ctaLabel', label: 'Orange button', kind: 'text' }, { key: 'ctaLink', label: 'Orange button goes to', kind: 'link' },
    { key: 'headerLinks', label: 'Menu links', kind: 'list', itemLabel: 'Link', item: LINK_ITEM },
  ]
  const footer: Field[] = [
    { key: 'footerAbout', label: 'Text under the logo', kind: 'textarea' },
    { key: 'footerColumns', label: 'Columns', kind: 'list', itemLabel: 'Column', item: [{ key: 'title', label: 'Column title', kind: 'text' }, { key: 'links', label: 'Links', kind: 'list', itemLabel: 'Link', item: LINK_ITEM }] },
    { key: 'social', label: 'Social media', kind: 'list', itemLabel: 'Profile', item: [{ key: 'network', label: 'Network', kind: 'select', options: [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['linkedin', 'LinkedIn'], ['youtube', 'YouTube'], ['x', 'X (Twitter)']] }, { key: 'url', label: 'Profile address', kind: 'link' }] },
    { key: 'copyright', label: '© name', kind: 'text' }, { key: 'poweredByLabel', label: 'Powered by (empty = none)', kind: 'text' }, { key: 'poweredByLink', label: 'Powered by goes to', kind: 'link' },
  ]
  const reset = useMemo(() => async () => { if (await confirmBox('Put back the original header, footer and contact details?')) onChange({ ...DEFAULT_SITE }) }, [onChange])
  return (
    <div className="space-y-4">
      <Card title="Contact details"><p className="mb-3 text-sm text-muted">Used in the top bar, the footer, the WhatsApp button and the Contact page.</p><Fields fields={contact} value={v} onChange={set} /></Card>
      <Card title="Header"><Fields fields={header} value={v} onChange={set} /><p className="mt-2 text-xs text-muted">New pages with "Show in the website menu" are added after these links.</p></Card>
      <Card title="Footer"><Fields fields={footer} value={v} onChange={set} /><p className="mt-2 text-xs text-muted">The phone and email are added under the last column.</p></Card>
      <button type="button" onClick={reset} className="text-sm font-semibold text-muted hover:text-ink"><RotateCcw className="mr-1 inline size-4" /> Put back the original</button>
    </div>
  )
}

/** Link to open a page in the editor (used on the Website (CMS) page tabs). */
export const EditPageLink = ({ slug, children }: { slug: string; children: React.ReactNode }) => <Link to={`/admin/website?tab=pages&page=${slug}`}>{children}</Link>
