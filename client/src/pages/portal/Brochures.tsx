// Brochures (owner, 27 Nov 2026: "need to create holiday, sightseeing and activities brochure"): agencies make a full brochure, a one-page
// flyer or a catalogue of several trips from their own listings or ones they can book, with their own branding (the supplier is never named),
// the price they choose (none / from / exact + their markup), and share it as PDF (print), a link with an enquiry form (= CRM lead) or an image.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, BookOpen, Copy, Download, ExternalLink, FileText, ImagePlus, LayoutTemplate, Plus, Printer, Search, Share2, Trash2, X } from 'lucide-react'
import { api } from '../../lib/api'
import { date, money } from '../../lib/format'
import { Badge, Button, ButtonLink, Card, Empty, ErrorNote, Input, PageHeader, Spinner, Textarea, cx } from '../../components/ui'
import { confirmBox } from '../../components/Dialogs'
import { BrochureDoc, type BrochureView, type FlyerFormat } from '../../components/BrochureDoc'
import { downloadImage } from '../../lib/brochureImage'

type Row = { id: number; kind: string; title: string; items: number; token: string; views: number; enquiries: number; updatedAt: string; cover: string | null; by: string | null }
type Listing = { id: number; category: string; title: string; image: string | null; places: string | null; duration: string | null; own: boolean; supplier: string | null; price: number | null; currency: string }
type Form = { kind: 'Full' | 'Flyer' | 'Catalogue'; title: string; subtitle: string; intro: string; inventoryIds: number[]; priceMode: 'None' | 'From' | 'Exact'; markupPercent: number; markupAmount: number; theme: string; coverImage: string; footer: string }

const KINDS: { key: Form['kind']; label: string; text: string; icon: typeof BookOpen }[] = [
  { key: 'Full', label: 'Full brochure', text: 'Cover, about, day by day, hotels, inclusions, price and contact: 3–6 pages.', icon: BookOpen },
  { key: 'Flyer', label: 'One-page flyer', text: 'Photo, highlights, price and contact. Also as a square or story picture.', icon: FileText },
  { key: 'Catalogue', label: 'Catalogue', text: 'Several trips in one brochure with a contents page.', icon: LayoutTemplate },
]
const THEMES = ['#124e78', '#f29f05', '#0f766e', '#1d4ed8', '#be123c', '#15803d', '#7c2d12', '#0e7490', '#1f2937']
const CATS: [string, string][] = [['', 'All'], ['Holidays', 'Holidays'], ['Sightseeing', 'Sightseeing'], ['Activity', 'Activities']]
const shareText = (title: string, link: string) => `${title}\n${link}`
const absolute = (link: string) => (link.startsWith('http') ? link : `${window.location.origin}${link}`)

export default function Brochures() {
  const q = useQuery({ queryKey: ['brochures'], queryFn: () => api.get<Row[]>('/brochures') })
  const qc = useQueryClient()
  const del = useMutation({ mutationFn: (id: number) => api.del(`/brochures/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['brochures'] }) })
  return (
    <div className="space-y-4" data-brochures>
      <PageHeader title="Brochures" subtitle="Make a brochure, flyer or catalogue of your holidays, sightseeing and activities, with your own name and price, and send it to customers as a PDF, a link or a picture."
        action={<ButtonLink to="/app/brochures/new"><Plus className="size-4" /> New brochure</ButtonLink>} />
      {q.isLoading ? <Spinner /> : !q.data?.length ? (
        <Empty title="No brochures yet" action={<ButtonLink to="/app/brochures/new"><Plus className="size-4" /> New brochure</ButtonLink>}>Pick a holiday, sightseeing tour or activity (yours or one you can book) and the brochure is designed for you.</Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{q.data.map((b) => {
          const link = absolute(`/b/${b.token}`)
          return (
            <Card key={b.id} className="overflow-hidden p-0" data-brochure-row>
              <Link to={`/app/brochures/${b.id}`} className="block">
                {b.cover ? <img src={b.cover} alt="" className="h-36 w-full object-cover" /> : <div className="h-36 bg-gradient-to-br from-brand to-accent" />}
              </Link>
              <div className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2"><Link to={`/app/brochures/${b.id}`} className="font-bold hover:underline">{b.title}</Link><Badge>{KINDS.find((k) => k.key === b.kind)?.label ?? b.kind}</Badge></div>
                <p className="text-xs text-muted">{b.items} trip{b.items === 1 ? '' : 's'} · {b.views} view{b.views === 1 ? '' : 's'} · {b.enquiries} enquir{b.enquiries === 1 ? 'y' : 'ies'} · {date(b.updatedAt)}{b.by ? ` · ${b.by}` : ''}</p>
                <div className="flex flex-wrap gap-1.5">
                  <a href={`/b/${b.token}`} target="_blank" rel="noreferrer" className="hx-btn inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold"><ExternalLink className="size-3.5" /> Open</a>
                  <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(link)}><Copy className="size-3.5" /> Link</Button>
                  <a href={`https://wa.me/?text=${encodeURIComponent(shareText(b.title, link))}`} target="_blank" rel="noreferrer" className="hx-btn inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold"><Share2 className="size-3.5" /> WhatsApp</a>
                  <Button size="sm" variant="ghost" onClick={async () => { if (await confirmBox('Its link stops working for everyone you sent it to.', { title: 'Delete this brochure?', danger: true, okLabel: 'Delete' })) del.mutate(b.id) }}><Trash2 className="size-3.5" /></Button>
                </div>
              </div>
            </Card>
          )
        })}</div>
      )}
    </div>
  )
}

const empty = (): Form => ({ kind: 'Full', title: '', subtitle: '', intro: '', inventoryIds: [], priceMode: 'From', markupPercent: 0, markupAmount: 0, theme: '', coverImage: '', footer: '' })

export function BrochureEditor() {
  const { id } = useParams()
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const editing = id ? Number(id) : null
  const [f, setF] = useState<Form>(empty)
  const [loaded, setLoaded] = useState(!editing)
  const [savedId, setSavedId] = useState<number | null>(editing)
  const [token, setToken] = useState<string | null>(null)
  const existing = useQuery({ queryKey: ['brochure', editing], queryFn: () => api.get<BrochureView>(`/brochures/${editing}`), enabled: !!editing })
  useEffect(() => {
    const v = existing.data
    if (!v || loaded) return
    setF({ kind: v.kind, title: v.title, subtitle: v.subtitle ?? '', intro: v.intro ?? '', inventoryIds: v.items.map((x) => x.id), priceMode: v.priceMode as Form['priceMode'],
      markupPercent: 0, markupAmount: 0, theme: v.theme, coverImage: v.cover ?? '', footer: v.footer ?? '' })
    setToken(v.token); setLoaded(true)
  }, [existing.data, loaded])
  // Markups are not in the view (they are the agency's own numbers): read them from the list call's sibling, the saved request.
  const raw = useQuery({ queryKey: ['brochure-raw', editing], queryFn: () => api.get<{ markupPercent: number; markupAmount: number } | null>(`/brochures/${editing}/settings`), enabled: !!editing })
  useEffect(() => { if (raw.data) setF((x) => ({ ...x, markupPercent: raw.data!.markupPercent, markupAmount: raw.data!.markupAmount })) }, [raw.data])

  // Start from a listing ("Make a brochure" on a listing page).
  const fromListing = Number(sp.get('listing')) || null
  useEffect(() => { if (fromListing && !editing) setF((x) => (x.inventoryIds.length ? x : { ...x, inventoryIds: [fromListing] })) }, [fromListing, editing])

  const [search, setSearch] = useState(''); const [cat, setCat] = useState('')
  const listings = useQuery({ queryKey: ['brochure-listings', search, cat], queryFn: () => api.get<Listing[]>(`/brochures/listings?q=${encodeURIComponent(search)}&category=${cat}`) })
  const byId = useMemo(() => new Map((listings.data ?? []).map((l) => [l.id, l])), [listings.data])

  // Live preview (debounced).
  const [debounced, setDebounced] = useState(f)
  useEffect(() => { const t = setTimeout(() => setDebounced(f), 450); return () => clearTimeout(t) }, [f])
  const body = (x: Form) => ({ ...x, title: x.title || 'My brochure', theme: x.theme || null, coverImage: x.coverImage || null, subtitle: x.subtitle || null, intro: x.intro || null, footer: x.footer || null })
  const preview = useQuery({ queryKey: ['brochure-preview', debounced], queryFn: () => api.post<BrochureView>('/brochures/preview', body(debounced)), enabled: debounced.inventoryIds.length > 0, placeholderData: (p) => p })

  // First trip picked: title / subtitle filled from it.
  const first = preview.data?.items[0]
  useEffect(() => {
    if (!first || f.title) return
    setF((x) => ({ ...x, title: x.kind === 'Catalogue' ? 'Our favourite trips' : first.title, subtitle: x.subtitle || [first.duration, first.places].filter(Boolean).join(' · ') }))
  }, [first, f.title])

  const save = useMutation({
    mutationFn: () => savedId ? api.put<{ id: number; token: string }>(`/brochures/${savedId}`, body(f)) : api.post<{ id: number; token: string }>('/brochures', body(f)),
    onSuccess: (r) => { setSavedId(r.id); setToken(r.token); void qc.invalidateQueries({ queryKey: ['brochures'] }); if (!editing) nav(`/app/brochures/${r.id}`, { replace: true }) },
  })
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }))
  const add = (lid: number) => set({ inventoryIds: f.kind === 'Catalogue' ? [...f.inventoryIds.filter((x) => x !== lid), lid] : [lid] })
  const move = (k: number, d: number) => { const l = [...f.inventoryIds]; const t = l[k + d]; if (t == null) return; l[k + d] = l[k]; l[k] = t; set({ inventoryIds: l }) }
  const docRef = useRef<HTMLDivElement>(null)
  const [format, setFormat] = useState<FlyerFormat>('a4')
  const [busyImg, setBusyImg] = useState(false)
  const link = token ? absolute(`/b/${token}`) : null
  const images = Array.from(new Set((preview.data?.items ?? []).flatMap((x) => x.images))).slice(0, 12)
  const upload = useMutation({ mutationFn: (file: File) => api.upload(file), onSuccess: (r) => set({ coverImage: r.url }) })

  if (editing && !loaded) return existing.error ? <ErrorNote error={existing.error} /> : <Spinner />
  return (
    <div className="space-y-4" data-brochure-editor>
      <PageHeader title={editing ? 'Edit brochure' : 'New brochure'} subtitle="Your name, logo and contact go on it; the supplier is never shown." action={<ButtonLink to="/app/brochures" variant="outline">All brochures</ButtonLink>} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title="1. What kind">
            <div className="grid gap-2">{KINDS.map((k) => (
              <button key={k.key} type="button" onClick={() => set({ kind: k.key, inventoryIds: k.key === 'Catalogue' ? f.inventoryIds : f.inventoryIds.slice(0, 1) })}
                className={cx('flex items-start gap-3 rounded-xl border p-3 text-left', f.kind === k.key ? 'border-brand bg-brand-light' : 'border-line')} data-bro-kind={k.key}>
                <k.icon className="mt-0.5 size-5 text-brand" /><span><b className="text-sm">{k.label}</b><span className="block text-xs text-muted">{k.text}</span></span>
              </button>
            ))}</div>
          </Card>
          <Card title={f.kind === 'Catalogue' ? '2. Trips (2 to 20)' : '2. The trip'}>
            {f.inventoryIds.length > 0 && (
              <ol className="mb-3 space-y-1.5">{f.inventoryIds.map((lid, k) => {
                const l = byId.get(lid); const it = preview.data?.items.find((x) => x.id === lid)
                return (
                  <li key={lid} className="flex items-center gap-2 rounded-lg bg-paper p-2 text-sm" data-bro-picked={lid}>
                    <span className="min-w-0 flex-1 truncate font-semibold">{l?.title ?? it?.title ?? `Listing ${lid}`}</span>
                    {f.kind === 'Catalogue' && <><button type="button" onClick={() => move(k, -1)} aria-label="Up"><ArrowUp className="size-4" /></button><button type="button" onClick={() => move(k, 1)} aria-label="Down"><ArrowDown className="size-4" /></button></>}
                    <button type="button" onClick={() => set({ inventoryIds: f.inventoryIds.filter((x) => x !== lid) })} aria-label="Remove"><X className="size-4" /></button>
                  </li>
                )
              })}</ol>
            )}
            <div className="flex gap-2">
              <div className="relative flex-1"><Search className="absolute top-2.5 left-2.5 size-4 text-muted" /><input className="input pl-8" placeholder="Search trips" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              <select className="input w-32" value={cat} onChange={(e) => setCat(e.target.value)}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </div>
            <div className="mt-2 max-h-72 space-y-1 overflow-y-auto" data-bro-listings>
              {listings.isLoading ? <Spinner /> : !listings.data?.length ? <p className="p-2 text-sm text-muted">No holidays, sightseeing or activities found.</p> : listings.data.map((l) => (
                <button key={l.id} type="button" onClick={() => add(l.id)} disabled={f.inventoryIds.includes(l.id)}
                  className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left hover:bg-paper disabled:opacity-50" data-bro-listing={l.id}>
                  {l.image ? <img src={l.image} alt="" className="size-10 shrink-0 rounded-md object-cover" /> : <span className="size-10 shrink-0 rounded-md bg-paper" />}
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{l.title}</span>
                    <span className="block truncate text-xs text-muted">{l.own ? 'Your listing' : `From ${l.supplier}`} · {[l.duration, l.places].filter(Boolean).join(' · ')}</span></span>
                  {l.price != null && <span className="shrink-0 text-xs font-semibold">{money(l.price, l.currency)}</span>}
                </button>
              ))}
            </div>
          </Card>
          <Card title="3. Words">
            <div className="space-y-3">
              <Input label="Title" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={200} data-bro-title-input />
              <Input label="Subtitle" value={f.subtitle} onChange={(e) => set({ subtitle: e.target.value })} maxLength={300} />
              {f.kind !== 'Flyer' && <Textarea label="Your welcome note (optional)" rows={3} value={f.intro} onChange={(e) => set({ intro: e.target.value })} maxLength={2000} />}
              <Input label="Small print (optional)" value={f.footer} onChange={(e) => set({ footer: e.target.value })} maxLength={500} placeholder="Prices and availability are subject to confirmation at the time of booking." />
            </div>
          </Card>
          <Card title="4. Price">
            <div className="grid grid-cols-3 gap-2">{(['None', 'From', 'Exact'] as const).map((m) => (
              <button key={m} type="button" onClick={() => set({ priceMode: m })} className={cx('rounded-lg border px-2 py-2 text-sm font-semibold', f.priceMode === m ? 'border-brand bg-brand-light text-brand' : 'border-line')} data-bro-price-mode={m}>
                {m === 'None' ? 'No price' : m === 'From' ? '"From" price' : 'Exact price'}</button>
            ))}</div>
            {f.priceMode !== 'None' && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Input label="Your markup %" type="number" min={0} max={500} value={f.markupPercent} onChange={(e) => set({ markupPercent: Number(e.target.value) || 0 })} data-bro-markup />
                <Input label="+ amount per person" type="number" min={0} value={f.markupAmount} onChange={(e) => set({ markupAmount: Number(e.target.value) || 0 })} />
                <p className="col-span-2 text-xs text-muted">Shown price = what you pay (your own price on your own listings) + your markup, rounded up. Your buying price is never shown.</p>
              </div>
            )}
          </Card>
          <Card title="5. Look">
            <p className="label">Colour</p>
            <div className="flex flex-wrap gap-2">{['', ...THEMES].map((t) => (
              <button key={t || 'brand'} type="button" onClick={() => set({ theme: t })} title={t ? t : 'My website colour'}
                className={cx('size-8 rounded-full border-2', (f.theme || '') === t ? 'border-ink' : 'border-white shadow')} style={{ background: t || preview.data?.brand.color || '#124e78' }} />
            ))}</div>
            <p className="label mt-3">Cover picture</p>
            <div className="flex flex-wrap gap-2">
              {images.map((src) => <button key={src} type="button" onClick={() => set({ coverImage: src })} className={cx('size-14 overflow-hidden rounded-lg border-2', f.coverImage === src || (!f.coverImage && preview.data?.cover === src) ? 'border-brand' : 'border-transparent')}><img src={src} alt="" className="size-full object-cover" /></button>)}
              <label className="grid size-14 cursor-pointer place-items-center rounded-lg border-2 border-dashed border-line text-muted" title="Upload a picture">
                <ImagePlus className="size-5" /><input type="file" accept="image/*" className="hidden" onChange={(e) => { const fl = e.target.files?.[0]; if (fl) upload.mutate(fl) }} /></label>
            </div>
            <ErrorNote error={upload.error} />
          </Card>
          <div className="sticky bottom-2 z-10 space-y-2 rounded-2xl bg-white/95 p-3 shadow-panel backdrop-blur">
            <ErrorNote error={save.error} />
            <Button className="w-full" loading={save.isPending} disabled={!f.inventoryIds.length || (f.kind === 'Catalogue' && f.inventoryIds.length < 2)} onClick={() => save.mutate()} data-bro-save>
              {savedId ? 'Save changes' : 'Save and get the link'}
            </Button>
            {f.kind === 'Catalogue' && f.inventoryIds.length < 2 && <p className="text-xs text-muted">A catalogue needs at least 2 trips.</p>}
            {link && (
              <div className="flex flex-wrap gap-1.5" data-bro-share>
                <a href={link} target="_blank" rel="noreferrer" className="hx-btn inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold"><ExternalLink className="size-3.5" /> Open</a>
                <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(link)}><Copy className="size-3.5" /> Copy link</Button>
                <a href={`https://wa.me/?text=${encodeURIComponent(shareText(f.title, link))}`} target="_blank" rel="noreferrer" className="hx-btn inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold"><Share2 className="size-3.5" /> WhatsApp</a>
                <a href={`${link}?print=1`} target="_blank" rel="noreferrer" className="hx-btn inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold"><Printer className="size-3.5" /> PDF</a>
              </div>
            )}
          </div>
        </div>
        <div className="min-w-0">
          <div className="sticky top-2 mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-white/95 p-2 shadow-card backdrop-blur">
            <span className="text-sm font-semibold">Preview</span>
            {f.kind === 'Flyer' && (['a4', 'square', 'story'] as const).map((x) => (
              <button key={x} type="button" onClick={() => setFormat(x)} className={cx('rounded-full px-3 py-1 text-xs font-semibold', format === x ? 'bg-brand text-on-brand' : 'bg-paper')}>{x === 'a4' ? 'A4 page' : x === 'square' ? 'Square post' : 'Story'}</button>
            ))}
            {f.kind === 'Flyer' && preview.data && (
              <Button size="sm" variant="outline" className="ml-auto" loading={busyImg} onClick={async () => { if (!docRef.current) return; setBusyImg(true); try { await downloadImage(docRef.current, `${f.title || 'flyer'}-${format}`) } finally { setBusyImg(false) } }} data-bro-image>
                <Download className="size-3.5" /> Download picture
              </Button>
            )}
            {preview.isFetching && <span className="text-xs text-muted">Updating…</span>}
          </div>
          <ErrorNote error={preview.error} />
          <div ref={docRef}>{preview.data ? <BrochureDoc v={{ ...preview.data, link: link ?? preview.data.link }} format={f.kind === 'Flyer' ? format : 'a4'} /> : <p className="rounded-xl bg-paper p-10 text-center text-sm text-muted">Pick a trip to see your brochure here.</p>}</div>
        </div>
      </div>
    </div>
  )
}
