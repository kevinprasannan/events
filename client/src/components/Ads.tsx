import { PhoneInput } from './PhoneInput'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ExternalLink, Image as ImageIcon, Megaphone, Upload, X } from 'lucide-react'
import { api } from '../lib/api'
import { shrinkImage } from '../lib/images'
import { date, money, todayIso } from '../lib/format'
import { Badge, Button, ErrorNote, Input, Select, Textarea, cx } from './ui'
import { brandName } from '../lib/brand'

// ---------------- Types (match Infrastructure/Ads.cs) ----------------
export type Placement = 'Ticket' | 'Message' | 'Website' | 'Agent' | 'Public'
export interface AdCampaign {
  id: number; advertiser: string; advertiserId: number; name: string; headline: string; text?: string | null; imageUrl?: string | null; linkUrl: string; placements: Placement[]
  countries: string[]; states: string[]; cities: string[]; startDate: string; endDate: string; pricing: 'Impression' | 'Click' | 'Flat'; rate: number; budget: number; spent: number; paid: number
  impressions: number; clicks: number; ctr: number; status: 'Draft' | 'PendingPayment' | 'PendingApproval' | 'Active' | 'Paused' | 'Rejected' | 'Ended'; rejectReason?: string | null; byAdmin: boolean; createdAt: string
}
export interface AdServe { campaignId: number; headline: string; text?: string | null; imageUrl?: string | null; clickUrl: string; advertiser: string }
export interface AdReport { campaigns: number; active: number; impressions: number; clicks: number; ctr: number; spent: number; paid: number; byPlacement: Record<string, number>; daily: { day: string; impressions: number; clicks: number; cost: number }[]; topLocations: { key: string; impressions: number; clicks: number }[] }

export const PLACEMENTS: { key: Placement; label: string; hint: string }[] = [
  { key: 'Ticket', label: 'E-tickets & vouchers', hint: 'Ticket pages, vouchers and printed tickets travellers keep' },
  { key: 'Message', label: 'Confirmation messages', hint: 'A sponsored line in booking confirmations (WhatsApp / email)' },
  { key: 'Website', label: 'Agency websites', hint: 'Home and product pages of agencies’ own websites (B2C)' },
  { key: 'Public', label: `${brandName()} website`, hint: 'Home page, public search and flights on the network4travel.com' },
  { key: 'Agent', label: 'Agent screens', hint: 'Explore and dashboard inside the agent portal (B2B)' },
]
export const STATUS_LABEL: Record<AdCampaign['status'], string> = { Draft: 'Draft', PendingPayment: 'Waiting for payment', PendingApproval: 'Waiting for approval', Active: 'Live', Paused: 'Paused', Rejected: 'Not approved', Ended: 'Ended' }
export const STATUS_TONE: Record<AdCampaign['status'], 'gray' | 'amber' | 'green' | 'red' | 'blue'> = { Draft: 'gray', PendingPayment: 'amber', PendingApproval: 'amber', Active: 'green', Paused: 'blue', Rejected: 'red', Ended: 'gray' }
const PRICING_LABEL = { Impression: 'Per 1,000 views', Click: 'Per click', Flat: 'Flat (per week)' }

/** A sponsored banner for a slot. Shows nothing when no ad matches. */
export function AdBanner({ placement, booking, ticket, inventory, slug, place, className, fetcher }: {
  placement: Placement; booking?: number; ticket?: string; inventory?: number; slug?: string; place?: string; className?: string; fetcher?: (q: string) => Promise<AdServe | null>
}) {
  const q = new URLSearchParams(Object.entries({ placement, booking, ticket, inventory, slug, place }).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString()
  const ad = useQuery({ queryKey: ['ad', q], queryFn: async () => { try { return (fetcher ? await fetcher(q) : await api.get<AdServe | null>(`/ads/serve?${q}`)) ?? null } catch { return null } }, staleTime: 5 * 60_000, retry: false })
  const a = ad.data
  if (!a || !a.headline) return null
  return <AdCreative headline={a.headline} text={a.text} imageUrl={a.imageUrl} advertiser={a.advertiser} href={a.clickUrl} className={className} />
}

/** How an ad looks: with a picture, a wide banner with the headline over it; without, a compact sponsored card. Also the form preview. */
export function AdCreative({ headline, text, imageUrl, advertiser, href, className }: { headline: string; text?: string | null; imageUrl?: string | null; advertiser?: string; href?: string; className?: string }) {
  const label = `Sponsored${advertiser ? ` · ${advertiser}` : ''}`
  const Tag = href ? 'a' : 'div'
  const link = href ? { href, target: '_blank', rel: 'noopener sponsored' } : {}
  if (imageUrl) return (
    <Tag {...link} className={cx('group relative block overflow-hidden rounded-xl border border-line bg-ink text-left shadow-sm transition hover:shadow-md print:shadow-none', className)}>
      <img src={imageUrl} alt="" className="h-40 w-full object-cover transition duration-500 group-hover:scale-[1.02] sm:h-48" />
      <span className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/40 to-transparent" />
      <span className="absolute inset-0 flex flex-col justify-center gap-1 p-4 text-white sm:p-6">
        <span className="w-fit rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider uppercase backdrop-blur">{label}</span>
        <span className="max-w-xl text-xl leading-tight font-bold drop-shadow sm:text-2xl">{headline}</span>
        {text && <span className="line-clamp-2 max-w-xl text-sm text-white/90">{text}</span>}
        {href && <span className="mt-1 inline-flex w-fit items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-deep print:hidden">Learn more <ExternalLink className="size-3.5" /></span>}
      </span>
    </Tag>
  )
  return (
    <Tag {...link} className={cx('group flex items-stretch overflow-hidden rounded-xl border border-line bg-white text-left shadow-sm transition hover:shadow-md print:shadow-none', className)}>
      <span className="flex w-20 shrink-0 items-center justify-center bg-accent-light"><Megaphone className="size-6 text-accent" /></span>
      <span className="flex min-w-0 flex-1 flex-col justify-center px-3 py-2">
        <span className="text-[10px] font-semibold tracking-wider text-muted uppercase">{label}</span>
        <span className="truncate font-semibold group-hover:underline">{headline}</span>
        {text && <span className="line-clamp-2 text-xs text-muted">{text}</span>}
      </span>
      {href && <span className="flex items-center px-3 text-muted"><ExternalLink className="size-4" /></span>}
    </Tag>
  )
}

// ---------------- Targeting places (Infrastructure/AdPlaces.cs) ----------------
interface PlaceCountry { name: string; states: { name: string; cities: string[] }[]; cities: string[] }
const splitList = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean)

/** Multi-select drop-down with search; anything typed that isn't in the list can be added too. */
function PlacePicker({ label, value, onChange, options, placeholder }: { label: string; value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  const chosen = splitList(value)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h) }, [])
  const has = (x: string) => chosen.some((c) => c.toLowerCase() === x.toLowerCase())
  const add = (x: string) => { const t = x.trim(); if (t && !has(t)) onChange([...chosen, t].join(', ')); setQ('') }
  const remove = (x: string) => onChange(chosen.filter((c) => c !== x).join(', '))
  const list = options.filter((o) => !has(o) && o.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 80)
  return (
    <div ref={box} className="relative">
      <span className="label">{label}</span>
      <div className="input flex min-h-10 flex-wrap items-center gap-1 py-1" onClick={() => setOpen(true)}>
        {chosen.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 rounded-md bg-brand-light px-2 py-0.5 text-xs font-semibold text-brand">{c}
            <button type="button" aria-label={`Remove ${c}`} onClick={(e) => { e.stopPropagation(); remove(c) }}><X className="size-3" /></button></span>
        ))}
        <input className="min-w-20 flex-1 border-0 bg-transparent p-0 text-sm outline-none focus:ring-0" value={q} placeholder={chosen.length ? '' : placeholder}
          onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true) }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(list[0] && q ? list[0] : q) } else if (e.key === 'Backspace' && !q && chosen.length) remove(chosen[chosen.length - 1]) }} />
      </div>
      {open && (list.length > 0 || q.trim()) && (
        <div className="hx-pop absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-line bg-white py-1 shadow-lg">
          {list.map((o) => <button type="button" key={o} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-paper" onClick={() => add(o)}>{o}</button>)}
          {q.trim() && !options.some((o) => o.toLowerCase() === q.trim().toLowerCase()) && <button type="button" className="block w-full px-3 py-1.5 text-left text-sm text-brand hover:bg-paper" onClick={() => add(q)}>Add “{q.trim()}”</button>}
        </div>
      )}
    </div>
  )
}

function Targeting({ d, set }: { d: CampaignDraft; set: (p: Partial<CampaignDraft>) => void }) {
  const places = useQuery({ queryKey: ['ad-places'], queryFn: () => api.get<PlaceCountry[]>('/ads/places'), staleTime: Infinity })
  const tree = places.data ?? []
  const countries = splitList(d.countries).map((x) => x.toLowerCase()), states = splitList(d.states).map((x) => x.toLowerCase())
  const inCountries = countries.length ? tree.filter((c) => countries.includes(c.name.toLowerCase())) : tree
  const stateOpts = inCountries.flatMap((c) => c.states.map((s) => s.name))
  const pickedStates = inCountries.flatMap((c) => c.states).filter((s) => states.includes(s.name.toLowerCase()))
  const cityOpts = [...new Set(pickedStates.length ? pickedStates.flatMap((s) => s.cities) : inCountries.flatMap((c) => [...c.states.flatMap((s) => s.cities), ...c.cities]))].sort()
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        <PlacePicker label="Countries" value={d.countries} onChange={(v) => set({ countries: v })} options={tree.map((c) => c.name)} placeholder="All countries" />
        <PlacePicker label="States" value={d.states} onChange={(v) => set({ states: v })} options={stateOpts} placeholder="All states" />
        <PlacePicker label="Cities" value={d.cities} onChange={(v) => set({ cities: v })} options={cityOpts} placeholder="All cities" />
      </div>
      <p className="mt-1 text-xs text-muted">Leave empty to show everywhere. The ad shows on pages about these places (a city also counts for its state and country) and where the visitor's location isn't known.</p>
    </div>
  )
}

export interface CampaignDraft {
  name: string; headline: string; text: string; imageUrl: string | null; linkUrl: string; placements: Placement[]; countries: string; states: string; cities: string
  startDate: string; endDate: string; pricing: AdCampaign['pricing']; budget: string; rate: string; advertiserId: string; newAdvertiserName: string; newAdvertiserEmail: string; newAdvertiserPhone: string
}
const plus = (d: number) => { const x = new Date(); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10) }
export const newDraft = (): CampaignDraft => ({ name: '', headline: '', text: '', imageUrl: null, linkUrl: 'https://', placements: ['Ticket', 'Website'], countries: '', states: '', cities: '', startDate: todayIso(), endDate: plus(30), pricing: 'Impression', budget: '5000', rate: '', advertiserId: '', newAdvertiserName: '', newAdvertiserEmail: '', newAdvertiserPhone: '' })
export const draftFrom = (c: AdCampaign): CampaignDraft => ({ name: c.name, headline: c.headline, text: c.text ?? '', imageUrl: c.imageUrl ?? null, linkUrl: c.linkUrl, placements: c.placements, countries: c.countries.join(', '), states: c.states.join(', '),
  cities: c.cities.join(', '), startDate: c.startDate.slice(0, 10), endDate: c.endDate.slice(0, 10), pricing: c.pricing, budget: String(c.budget), rate: String(c.rate), advertiserId: String(c.advertiserId), newAdvertiserName: '', newAdvertiserEmail: '', newAdvertiserPhone: '' })
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
export const draftBody = (d: CampaignDraft, admin: boolean) => ({
  name: d.name, headline: d.headline, text: d.text || null, imageUrl: d.imageUrl, linkUrl: d.linkUrl, placements: d.placements, countries: list(d.countries), states: list(d.states), cities: list(d.cities),
  startDate: d.startDate, endDate: d.endDate, pricing: d.pricing, budget: d.budget ? Number(d.budget) : null,
  ...(admin ? { rate: d.rate ? Number(d.rate) : null, advertiserId: d.advertiserId ? Number(d.advertiserId) : null, newAdvertiserName: d.newAdvertiserName || null, newAdvertiserEmail: d.newAdvertiserEmail || null, newAdvertiserPhone: d.newAdvertiserPhone || null } : {}),
})

/** The campaign editor (advertiser or admin): creative, where, which places, dates and pricing, with a live preview and price. */
export function CampaignForm({ value, onChange, admin, advertisers, onSubmit, busy, error, submitLabel }: {
  value: CampaignDraft; onChange: (d: CampaignDraft) => void; admin?: boolean; advertisers?: { id: number; name: string; email: string }[]
  onSubmit: () => void; busy?: boolean; error?: unknown; submitLabel: string
}) {
  const d = value
  const set = (p: Partial<CampaignDraft>) => onChange({ ...d, ...p })
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const uploadPicture = async (f: File) => {
    setUploading(true); setUploadError(null)
    try { set({ imageUrl: (await api.upload(await shrinkImage(f))).url }) } catch (err) { setUploadError(err instanceof Error ? err.message : 'Upload failed. Try another picture.') } finally { setUploading(false) }
  }
  const quote = useMutation({ mutationFn: () => api.post<{ rate: number; amount: number; basis: string }>('/ads/quote', draftBody(d, false)) })
  useEffect(() => { const t = setTimeout(() => quote.mutate(), 300); return () => clearTimeout(t) }, [d.pricing, d.budget, d.countries, d.states, d.cities, d.startDate, d.endDate]) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = (e: FormEvent) => { e.preventDefault(); onSubmit() }
  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        {admin && (
          <div className="grid gap-3 rounded-xl bg-paper p-3 sm:grid-cols-2">
            <Select label="Advertiser" value={d.advertiserId} onChange={(e) => set({ advertiserId: e.target.value })}>
              <option value="">New advertiser…</option>{advertisers?.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.email})</option>)}
            </Select>
            {!d.advertiserId && <>
              <Input label="Company" value={d.newAdvertiserName} onChange={(e) => set({ newAdvertiserName: e.target.value })} required />
              <Input label="Email" type="email" value={d.newAdvertiserEmail} onChange={(e) => set({ newAdvertiserEmail: e.target.value })} required />
              <PhoneInput label="Phone" value={d.newAdvertiserPhone} onChange={(v) => set({ newAdvertiserPhone: v })} />
            </>}
          </div>
        )}
        <Input label="Campaign name (only you see it)" value={d.name} onChange={(e) => set({ name: e.target.value })} required placeholder="e.g. Goa beach shack, December" />
        <Input label="Headline" maxLength={80} value={d.headline} onChange={(e) => set({ headline: e.target.value })} required placeholder="e.g. 20% off seafood dinners in Baga" />
        <Textarea label="Short text (optional)" maxLength={200} rows={2} value={d.text} onChange={(e) => set({ text: e.target.value })} />
        <Input label="Link (https://)" value={d.linkUrl} onChange={(e) => set({ linkUrl: e.target.value })} required />
        <div>
          <span className="label">Banner picture</span>
          <label
            className={cx('relative flex cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border-2 border-dashed text-center text-sm transition', d.imageUrl ? 'h-40 border-line' : 'h-36 border-brand/40 bg-brand-light/40 hover:bg-brand-light')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void uploadPicture(f) }}>
            {d.imageUrl ? <img src={d.imageUrl} alt="Banner" className="absolute inset-0 size-full object-cover" /> : <>
              <Upload className="size-6 text-brand" />
              <b className="text-brand">{uploading ? 'Uploading…' : 'Click or drop a picture here'}</b>
              <span className="text-xs text-muted">JPG, PNG or WEBP · wide picture works best (about 1200 × 400) · large photos are made smaller for you</span>
            </>}
            {d.imageUrl && <span className="absolute right-2 bottom-2 rounded-lg bg-white/90 px-2 py-1 text-xs font-semibold shadow">{uploading ? 'Uploading…' : 'Change picture'}</span>}
            <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void uploadPicture(f) }} />
          </label>
          <div className="mt-1 flex items-center gap-3 text-xs">
            {d.imageUrl && <button type="button" className="font-semibold text-muted hover:text-rose-700" onClick={() => set({ imageUrl: null })}>Remove picture</button>}
            {uploadError && <span className="text-rose-700">{uploadError}</span>}
          </div>
        </div>
        <div>
          <span className="label">Where it appears</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {PLACEMENTS.map((p) => (
              <label key={p.key} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm', d.placements.includes(p.key) ? 'border-brand bg-brand-light' : 'border-line')}>
                <input type="checkbox" className="mt-0.5 accent-brand" checked={d.placements.includes(p.key)} onChange={(e) => set({ placements: e.target.checked ? [...d.placements, p.key] : d.placements.filter((x) => x !== p.key) })} />
                <span><b>{p.label}</b><span className="block text-xs text-muted">{p.hint}</span></span>
              </label>
            ))}
          </div>
        </div>
        <Targeting d={d} set={set} />
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label="From" type="date" value={d.startDate} onChange={(e) => set({ startDate: e.target.value })} required />
          <Input label="To" type="date" min={d.startDate} value={d.endDate} onChange={(e) => set({ endDate: e.target.value })} required />
          <Select label="Pricing" value={d.pricing} onChange={(e) => set({ pricing: e.target.value as AdCampaign['pricing'] })}>
            {(['Impression', 'Click', 'Flat'] as const).map((p) => <option key={p} value={p}>{PRICING_LABEL[p]}</option>)}
          </Select>
          {d.pricing !== 'Flat' && <Input label="Budget (₹)" type="number" min={0} value={d.budget} onChange={(e) => set({ budget: e.target.value })} />}
          {admin && <Input label={d.pricing === 'Flat' ? 'Flat price (₹, blank = rate card)' : 'Rate (₹, blank = rate card)'} type="number" min={0} value={d.pricing === 'Flat' ? d.budget : d.rate} onChange={(e) => (d.pricing === 'Flat' ? set({ budget: e.target.value }) : set({ rate: e.target.value }))} />}
        </div>
        <ErrorNote error={error} />
        <Button type="submit" loading={busy}>{submitLabel}</Button>
      </div>
      <aside className="space-y-3 lg:sticky lg:top-6 lg:self-start">
        <p className="label mb-0">Preview</p>
        <AdCreative headline={d.headline || 'Your headline'} text={d.text} imageUrl={d.imageUrl} />
        {!d.imageUrl && <p className="text-xs text-muted"><ImageIcon className="mr-1 inline size-3.5" />Add a picture for a large banner.</p>}
        <div className="rounded-xl bg-paper p-3 text-sm">
          <p className="text-xs text-muted">Price</p>
          {quote.data ? <><p className="text-2xl font-bold text-brand">{money(quote.data.amount)}</p><p className="text-xs text-muted">{quote.data.basis}</p></> : <p className="text-muted">…</p>}
          {d.pricing !== 'Flat' && <p className="mt-1 text-xs text-muted">You pay the budget up front; the ad stops when it's used up.</p>}
        </div>
      </aside>
    </form>
  )
}

export function StatusBadge({ s }: { s: AdCampaign['status'] }) { return <Badge tone={STATUS_TONE[s]}>{STATUS_LABEL[s]}</Badge> }

export function CampaignRow({ c, children }: { c: AdCampaign; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-3">
      {c.imageUrl ? <img src={c.imageUrl} alt="" className="size-14 rounded-lg object-cover" /> : <span className="flex size-14 items-center justify-center rounded-lg bg-paper"><Megaphone className="size-5 text-muted" /></span>}
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{c.name} <span className="text-xs font-normal text-muted">· {c.advertiser}</span></p>
        <p className="truncate text-sm">{c.headline}</p>
        <p className="text-xs text-muted">{date(c.startDate)} – {date(c.endDate)} · {c.placements.join(', ')} · {[...c.cities, ...c.states, ...c.countries].join(', ') || 'All locations'} · {PRICING_LABEL[c.pricing]}</p>
        {c.status === 'Rejected' && c.rejectReason && <p className="text-xs text-red-700">Reason: {c.rejectReason}</p>}
      </div>
      <div className="text-right text-xs">
        <p><b className="text-sm">{c.impressions.toLocaleString('en-IN')}</b> views · <b className="text-sm">{c.clicks}</b> clicks · {c.ctr}%</p>
        <p className="text-muted">{c.pricing === 'Flat' ? `Flat ${money(c.budget)}` : `${money(c.spent)} of ${money(c.budget)}`}{c.paid > 0 ? ` · paid ${money(c.paid)}` : ''}</p>
      </div>
      <StatusBadge s={c.status} />
      {children}
    </div>
  )
}

export function ReportView({ r }: { r: AdReport }) {
  const max = Math.max(1, ...r.daily.map((d) => d.impressions))
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {([['Views', r.impressions.toLocaleString('en-IN')], ['Clicks', r.clicks], ['Click rate', `${r.ctr}%`], ['Spent', money(r.spent)], ['Paid', money(r.paid)]] as const).map(([l, v]) => (
          <div key={l} className="rounded-xl border border-line bg-white p-3"><p className="text-xs text-muted">{l}</p><p className="text-xl font-bold">{v}</p></div>
        ))}
      </div>
      <div className="rounded-xl border border-line bg-white p-4">
        <p className="mb-2 text-sm font-semibold">Views per day</p>
        {r.daily.length === 0 ? <p className="text-sm text-muted">No views yet.</p> : (
          <div className="flex h-32 items-end gap-1">{r.daily.map((d) => <div key={d.day} title={`${date(d.day)}: ${d.impressions} views, ${d.clicks} clicks`} className="flex-1 rounded-t bg-brand" style={{ height: `${(d.impressions / max) * 100}%`, minHeight: 2 }} />)}</div>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-line bg-white p-4"><p className="mb-2 text-sm font-semibold">By placement</p>{Object.entries(r.byPlacement).map(([k, v]) => <p key={k} className="flex justify-between border-b border-line py-1 text-sm"><span>{PLACEMENTS.find((p) => p.key === k)?.label ?? k}</span><b>{v}</b></p>)}{Object.keys(r.byPlacement).length === 0 && <p className="text-sm text-muted">—</p>}</div>
        <div className="rounded-xl border border-line bg-white p-4"><p className="mb-2 text-sm font-semibold">Top locations</p>{r.topLocations.map((t) => <p key={t.key} className="flex justify-between border-b border-line py-1 text-sm"><span>{t.key}</span><span>{t.impressions} views · {t.clicks} clicks</span></p>)}{r.topLocations.length === 0 && <p className="text-sm text-muted">—</p>}</div>
      </div>
    </div>
  )
}
