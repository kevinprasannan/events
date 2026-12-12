// Booking rewards (owner, 2 Dec 2026: "when we buy high value holiday we can give some gift voucher … or holiday travel will give food chain gift"):
// brand voucher stock (outside codes uploaded), reward rules (automatic), rewards given, "Give a voucher" on a booking and the offer on a listing.
// Server: Infrastructure/Rewards.cs. base = '/rewards' (agency) or '/admin/rewards' (MP4).
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, Mail, MessageCircle, Plus, Upload } from 'lucide-react'
import { api } from '../lib/api'
import { date, dateTime, money } from '../lib/format'
import { CATEGORIES } from '../lib/categories'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Select, Spinner, Textarea, cx } from './ui'
import { promptBox } from './Dialogs'
import type { GiftType } from './GiftCards'
import { brandName } from '../lib/brand'

export interface RewardPool { id: number; brand: string; title: string; value: number; currency: string; terms?: string | null; howToUse?: string | null; lowAt: number; active: boolean; free: number; given: number; expired: number; nextExpiry?: string | null }
export interface RewardRule {
  id: number; scope: 'Purchases' | 'Sales' | 'Mp4'; title: string; source: 'Pool' | 'Coupon'; poolId?: number | null; poolName?: string | null; couponTypeId?: number | null; couponName?: string | null
  couponValue?: number | null; categories: string[]; listingIds: number[]; minTotal: number; currency: string; trigger: 'Confirmed' | 'Paid'; quantity: number; showOnListing: boolean; active: boolean
  given: number; waiting: number; createdAt: string
}
export interface RewardGrant {
  id: number; ruleId?: number | null; ruleTitle?: string | null; bookingId?: number | null; bookingRef?: string | null; source: string; what: string; brand?: string | null; value?: number | null
  currency?: string | null; code?: string | null; pin?: string | null; validUntil?: string | null; toName?: string | null; toEmail?: string | null; toPhone?: string | null; toAgency?: string | null
  status: string; waitReason?: string | null; sentAt?: string | null; viewedAt?: string | null; createdAt: string; byName?: string | null; link: string; giver: string; mine: boolean
}
interface Overview { rules: RewardRule[]; pools: RewardPool[]; givenThisMonth: number; waiting: number }
const CURRENCIES = ['INR', 'AED', 'USD', 'EUR', 'GBP', 'SAR', 'QAR', 'OMR', 'SGD', 'THB', 'MYR', 'LKR', 'NPR', 'AUD', 'CAD']
const SCOPE: Record<string, string> = { Purchases: 'My travellers (bookings I make)', Sales: 'Buyers of my listings (their traveller)', Mp4: `Agencies (${brandName()} reward)` }
const fullUrl = (path: string) => `${window.location.origin}${path}`

export function useRewards(base: string) {
  return useQuery({ queryKey: ['rewards', base], queryFn: () => api.get<Overview>(base) })
}

/** Brand voucher stock: outside codes (e.g. a food chain's e-vouchers) the owner bought, uploaded as a list. */
export function PoolsPanel({ base }: { base: string }) {
  const qc = useQueryClient()
  const q = useRewards(base)
  const [edit, setEdit] = useState<RewardPool | 'new' | null>(null)
  const [upload, setUpload] = useState<RewardPool | null>(null)
  if (q.isLoading) return <Spinner />
  const pools = q.data?.pools ?? []
  return (
    <div className="space-y-3" data-reward-pools>
      <p className="text-sm text-muted">Vouchers of another brand you bought to give away, e.g. a food chain's ₹500 e-vouchers. Add the stock, paste its codes, and the rules give one per booking.</p>
      <Button onClick={() => setEdit('new')}><Plus className="size-4" /> New brand voucher stock</Button>
      {pools.length === 0 ? <Empty title="No brand vouchers yet" /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {pools.map((p) => (
            <div key={p.id} className={cx('card p-4', !p.active && 'opacity-60')} data-reward-pool>
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-bold">{p.brand}</p><p className="text-sm text-muted">{p.title} · {money(p.value, p.currency)}</p></div>
                {!p.active && <Badge tone="gray">Off</Badge>}
              </div>
              <p className="mt-2 text-sm"><b className={cx(p.free <= p.lowAt ? 'text-red-700' : 'text-emerald-700')}>{p.free} codes left</b> · {p.given} given{p.expired ? ` · ${p.expired} expired` : ''}</p>
              {p.nextExpiry && <p className="text-xs text-muted">Next code expires {date(p.nextExpiry)}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setUpload(p)}><Upload className="size-4" /> Add codes</Button>
                <Button size="sm" variant="outline" onClick={() => setEdit(p)}>Edit</Button>
              </div>
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={q.error} />
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New brand voucher stock' : 'Edit brand voucher stock'}>
        {edit && <PoolForm base={base} pool={edit === 'new' ? null : edit} onDone={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['rewards'] }) }} />}
      </Modal>
      <Modal open={!!upload} onClose={() => setUpload(null)} title={upload ? `Add ${upload.brand} codes` : ''}>
        {upload && <CodesForm base={base} pool={upload} onDone={() => void qc.invalidateQueries({ queryKey: ['rewards'] })} />}
      </Modal>
    </div>
  )
}

function PoolForm({ base, pool, onDone }: { base: string; pool: RewardPool | null; onDone: () => void }) {
  const [f, setF] = useState({ brand: pool?.brand ?? '', title: pool?.title ?? '', value: String(pool?.value ?? ''), currency: pool?.currency ?? 'INR', terms: pool?.terms ?? '', howToUse: pool?.howToUse ?? '', lowAt: String(pool?.lowAt ?? 10), active: pool?.active ?? true })
  const save = useMutation({ mutationFn: () => { const b = { ...f, value: Number(f.value), lowAt: Number(f.lowAt) || 0 }; return pool ? api.put(`${base}/pools/${pool.id}`, b) : api.post(`${base}/pools`, b) }, onSuccess: onDone })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-reward-poolform>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Brand" required value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} placeholder="e.g. Domino's, Starbucks, Saravana Bhavan" />
        <Input label="Name of the voucher" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Domino's ₹500 e-voucher" />
        <Input label="Value" type="number" min={1} required value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
        <Select label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select>
        <Input label="Alert me when codes left reach" type="number" min={0} value={f.lowAt} onChange={(e) => setF({ ...f, lowAt: e.target.value })} />
      </div>
      <Textarea label="How to use it (shown to the traveller)" rows={2} value={f.howToUse} onChange={(e) => setF({ ...f, howToUse: e.target.value })} placeholder="e.g. Order on the brand's app and enter the code at checkout." />
      <Textarea label="Terms (optional)" rows={2} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} />
      {pool && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use</label>}
      <div className="flex items-center gap-2"><Button type="submit" loading={save.isPending}>Save</Button><ErrorNote error={save.error} /></div>
    </form>
  )
}

function CodesForm({ base, pool, onDone }: { base: string; pool: RewardPool; onDone: () => void }) {
  const [text, setText] = useState('')
  const add = useMutation({ mutationFn: () => api.post<{ added: number; skipped: number; problems: string[]; pool: RewardPool }>(`${base}/pools/${pool.id}/codes`, { text }), onSuccess: () => { setText(''); onDone() } })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); add.mutate() }} data-reward-codes>
      <p className="text-sm text-muted">One code per line, as the brand sent them. Optional PIN and valid-until date after a comma: <span className="font-mono">CODE, PIN, 2027-03-31</span>. You can paste straight from Excel.</p>
      <Textarea label={`Codes (${pool.free} left now)`} rows={8} className="font-mono" value={text} onChange={(e) => setText(e.target.value)} required />
      <div className="flex items-center gap-2"><Button type="submit" loading={add.isPending}><Upload className="size-4" /> Add the codes</Button><ErrorNote error={add.error} /></div>
      {add.data && (
        <div className="text-sm">
          <p className="font-semibold text-emerald-700">{add.data.added} codes added{add.data.skipped ? `, ${add.data.skipped} skipped` : ''}. {add.data.pool.free} left now.</p>
          {add.data.problems.map((p) => <p key={p} className="text-xs text-amber-800">{p}</p>)}
        </div>
      )}
    </form>
  )
}

/** Reward rules: what is given, to whom, for which bookings, when. */
export function RulesPanel({ base, couponTypes, mp4, canSell }: { base: string; couponTypes: GiftType[]; mp4?: boolean; canSell?: boolean }) {
  const qc = useQueryClient()
  const q = useRewards(base)
  const [edit, setEdit] = useState<RewardRule | 'new' | null>(null)
  if (q.isLoading) return <Spinner />
  const rules = q.data?.rules ?? []
  return (
    <div className="space-y-3" data-reward-rules>
      <p className="text-sm text-muted">{mp4 ? `Reward agencies for big bookings: a brand voucher or a card from ${brandName()} (it goes into their Wallet & Services).` : 'Give your customers a thank-you automatically, e.g. a free food-chain voucher with every holiday above ₹1,00,000.'}</p>
      <Button onClick={() => setEdit('new')}><Plus className="size-4" /> New reward rule</Button>
      {rules.length === 0 ? <Empty title="No reward rules yet" /> : (
        <div className="divide-y divide-line rounded-xl border border-line bg-white">
          {rules.map((r) => (
            <button key={r.id} type="button" className={cx('flex w-full flex-wrap items-center gap-3 px-4 py-3 text-start hover:bg-paper', !r.active && 'opacity-60')} onClick={() => setEdit(r)} data-reward-rule>
              <Gift className="size-5 shrink-0 text-brand" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{r.title}</span>
                <span className="block text-xs text-muted">{SCOPE[r.scope]} · {r.categories.length ? r.categories.join(', ') : 'every product'}{r.listingIds.length ? ` · ${r.listingIds.length} listing(s)` : ''} · {r.minTotal > 0 ? `from ${money(r.minTotal, r.currency)}` : 'any amount'} · when {r.trigger === 'Paid' ? 'fully paid' : 'confirmed'}{r.quantity > 1 ? ` · ${r.quantity} each` : ''}</span>
              </span>
              <span className="text-end text-xs"><b>{r.given}</b> given{r.waiting ? <span className="block text-amber-700">{r.waiting} waiting</span> : null}</span>
              {!r.active && <Badge tone="gray">Off</Badge>}
            </button>
          ))}
        </div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New reward rule' : 'Edit reward rule'} size="lg">
        {edit && q.data && <RuleForm base={base} rule={edit === 'new' ? null : edit} pools={q.data.pools} couponTypes={couponTypes} mp4={mp4} canSell={canSell} onDone={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['rewards'] }) }} />}
      </Modal>
    </div>
  )
}

function RuleForm({ base, rule, pools, couponTypes, mp4, canSell, onDone }: { base: string; rule: RewardRule | null; pools: RewardPool[]; couponTypes: GiftType[]; mp4?: boolean; canSell?: boolean; onDone: () => void }) {
  const types = couponTypes.filter((t) => t.active && (mp4 ? t.audience === 'Agencies' : t.audience === 'Customers'))
  const [f, setF] = useState({
    scope: rule?.scope ?? (mp4 ? 'Mp4' : 'Purchases'), title: rule?.title ?? '', source: rule?.source ?? (pools.length ? 'Pool' : 'Coupon'), poolId: (rule?.poolId ?? pools.find((p) => p.active)?.id ?? null) as number | null,
    couponTypeId: (rule?.couponTypeId ?? types[0]?.id ?? null) as number | null, couponValue: (rule?.couponValue ?? types[0]?.values[0] ?? null) as number | null, categories: rule?.categories ?? ['Holidays'], listingIds: rule?.listingIds ?? [],
    minTotal: String(rule?.minTotal ?? 100000), currency: rule?.currency ?? 'INR', trigger: rule?.trigger ?? 'Paid', quantity: String(rule?.quantity ?? 1), showOnListing: rule?.showOnListing ?? true, active: rule?.active ?? true,
  })
  const listings = useQuery({ queryKey: ['inventory', 'mine-reward'], queryFn: () => api.get<{ id: number; title: string; status: string; category: string }[]>('/inventory'), enabled: f.scope === 'Sales' })
  const save = useMutation({
    mutationFn: () => { const b = { ...f, minTotal: Number(f.minTotal) || 0, quantity: Number(f.quantity) || 1, title: f.title || null }; return rule ? api.put(`${base}/rules/${rule.id}`, b) : api.post(`${base}/rules`, b) },
    onSuccess: onDone,
  })
  const t = types.find((x) => x.id === f.couponTypeId)
  const toggleCat = (c: string) => setF({ ...f, categories: f.categories.includes(c) ? f.categories.filter((x) => x !== c) : [...f.categories, c] })
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-reward-ruleform>
      {!mp4 && (
        <div>
          <span className="label">Who gets it</span>
          <div className="mt-1 grid gap-2 sm:grid-cols-2">
            {(['Purchases', 'Sales'] as const).map((s) => (
              <button key={s} type="button" disabled={s === 'Sales' && !canSell} onClick={() => setF({ ...f, scope: s })}
                className={cx('rounded-lg border p-3 text-start text-sm disabled:opacity-50', f.scope === s ? 'border-brand bg-brand-light' : 'border-line')}>
                <b>{s === 'Purchases' ? 'My travellers' : 'Buyers of my listings'}</b>
                <span className="block text-xs text-muted">{s === 'Purchases' ? 'When I book for my customer (also my own stock), the traveller gets it.' : 'When an agency books my listing, its traveller gets it. Shown on the listing.'}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <span className="label">What is given</span>
        <div className="mt-1 flex flex-wrap gap-2 text-sm">
          <label className="flex items-center gap-1.5"><input type="radio" className="accent-brand" checked={f.source === 'Pool'} onChange={() => setF({ ...f, source: 'Pool' })} /> A brand voucher (outside codes)</label>
          <label className="flex items-center gap-1.5"><input type="radio" className="accent-brand" checked={f.source === 'Coupon'} onChange={() => setF({ ...f, source: 'Coupon' })} /> {mp4 ? `A card from ${brandName()} (Wallet & Services)` : 'One of my coupons'}</label>
        </div>
        {f.source === 'Pool'
          ? (pools.length === 0 ? <p className="mt-1 text-sm text-amber-800">Add a brand voucher stock first (Brand vouchers tab).</p>
            : <Select className="mt-2" value={f.poolId ?? ''} onChange={(e) => setF({ ...f, poolId: Number(e.target.value) })}>{pools.map((p) => <option key={p.id} value={p.id}>{p.brand} · {money(p.value, p.currency)} · {p.free} left</option>)}</Select>)
          : (types.length === 0 ? <p className="mt-1 text-sm text-amber-800">Create a coupon type {mp4 ? `(${brandName()} card types)` : 'for customers'} first.</p>
            : <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Select value={f.couponTypeId ?? ''} onChange={(e) => { const nt = types.find((x) => x.id === Number(e.target.value)); setF({ ...f, couponTypeId: Number(e.target.value), couponValue: nt?.values[0] ?? null }) }}>{types.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</Select>
                {t && <Select value={f.couponValue ?? ''} onChange={(e) => setF({ ...f, couponValue: Number(e.target.value) })}>{t.values.map((v) => <option key={v} value={v}>{t.unit === 'Uses' ? `${v} uses` : money(v, t.currency)}</option>)}</Select>}
              </div>)}
      </div>
      <div>
        <span className="label">For which products</span>
        <div className="mt-1 flex flex-wrap gap-1.5">{CATEGORIES.map((c) => (
          <button key={c.key} type="button" onClick={() => toggleCat(c.key)} className={cx('rounded-full border px-2.5 py-1 text-xs font-semibold', f.categories.includes(c.key) ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{c.label}</button>
        ))}</div>
        <p className="mt-1 text-xs text-muted">{f.categories.length ? '' : 'None picked = every product.'}</p>
      </div>
      {f.scope === 'Sales' && listings.data && (
        <div>
          <span className="label">Only these listings (optional)</span>
          <select multiple className="input mt-1 h-28" value={f.listingIds.map(String)} onChange={(e) => setF({ ...f, listingIds: [...e.target.selectedOptions].map((o) => Number(o.value)) })}>
            {listings.data.filter((l) => l.status === 'Active' && (!f.categories.length || f.categories.includes(l.category))).map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
          </select>
          <p className="mt-1 text-xs text-muted">Ctrl / Cmd + click to pick several. None = all your listings of the products above.</p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        <Input label="Booking total from" type="number" min={0} value={f.minTotal} onChange={(e) => setF({ ...f, minTotal: e.target.value })} hint="0 = any amount" />
        <Select label="Currency" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select>
        <Select label="Give it when" value={f.trigger} onChange={(e) => setF({ ...f, trigger: e.target.value as 'Paid' | 'Confirmed' })}><option value="Paid">Fully paid</option><option value="Confirmed">Confirmed</option></Select>
        <Input label="Vouchers per booking" type="number" min={1} max={10} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
      </div>
      <Input label="Name shown to buyers" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Free ₹500 Domino's voucher with this holiday" />
      {!mp4 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.showOnListing} onChange={(e) => setF({ ...f, showOnListing: e.target.checked })} /> Show it on the listing ("Free … with this booking")</label>}
      {rule && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Rule on</label>}
      <p className="text-xs text-muted">Bookings confirmed after the rule is made count. A brand code once given stays with the customer, even if the booking is cancelled later; "Fully paid" is the safer choice.</p>
      <div className="flex items-center gap-2"><Button type="submit" loading={save.isPending}>Save rule</Button><ErrorNote error={save.error} /></div>
    </form>
  )
}

/** Every reward given: code, who got it, booking, status; resend, WhatsApp, cancel a waiting one. */
export function GivenPanel({ base }: { base: string }) {
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['rewards', base, 'given', q], queryFn: () => api.get<RewardGrant[]>(`${base}/given?q=${encodeURIComponent(q)}`) })
  const send = useMutation({ mutationFn: (x: { id: number; email: string }) => api.post(`${base}/given/${x.id}/send`, { email: x.email }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['rewards'] }) })
  const cancel = useMutation({ mutationFn: (id: number) => api.post(`${base}/given/${id}/cancel`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ['rewards'] }) })
  return (
    <div className="space-y-3" data-reward-given>
      <input className="input" placeholder="Search name, email, mobile or booking" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.isLoading ? <Spinner /> : !list.data?.length ? <Empty title="No rewards given yet" /> : (
        <div className="divide-y divide-line rounded-xl border border-line bg-white">
          {list.data.map((g) => <GrantRow key={g.id} g={g} onSend={async () => { const e = await promptBox('Send it to which email?', { defaultValue: g.toEmail ?? '', okLabel: 'Send' }); if (e) send.mutate({ id: g.id, email: e }) }} onCancel={() => cancel.mutate(g.id)} />)}
        </div>
      )}
      <ErrorNote error={list.error ?? send.error ?? cancel.error} />
    </div>
  )
}

function GrantRow({ g, onSend, onCancel }: { g: RewardGrant; onSend?: () => void; onCancel?: () => void }) {
  const link = fullUrl(g.link)
  const phone = (g.toPhone ?? '').replace(/[^\d]/g, '')
  return (
    <div className="flex flex-wrap items-start gap-3 px-4 py-3" data-reward-grant>
      <Gift className="mt-0.5 size-5 shrink-0 text-brand" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{g.what}{g.value != null && g.currency ? ` · ${money(g.value, g.currency)}` : ''} <Badge tone={g.status === 'Given' ? 'green' : g.status === 'Waiting' ? 'amber' : 'gray'}>{g.status}</Badge></p>
        <p className="text-xs text-muted">To {g.toAgency ?? g.toName ?? g.toEmail ?? 'traveller'}{g.toEmail && !g.toAgency ? ` (${g.toEmail})` : ''}{g.bookingRef ? ` · booking ${g.bookingRef}` : ''} · {dateTime(g.createdAt)}{g.ruleTitle ? ` · rule "${g.ruleTitle}"` : g.byName ? ` · by ${g.byName}` : ''}{!g.mine ? ` · from ${g.giver}` : ''}</p>
        {g.code && <p className="font-mono text-xs">Code {g.code}{g.pin ? ` · PIN ${g.pin}` : ''}{g.validUntil ? ` · valid until ${date(g.validUntil)}` : ''}</p>}
        {g.waitReason && <p className="text-xs text-amber-800">{g.waitReason}</p>}
        <p className="text-xs text-muted">{g.sentAt ? `Emailed ${dateTime(g.sentAt)}` : 'Not emailed'}{g.viewedAt ? ` · opened ${dateTime(g.viewedAt)}` : ''}</p>
      </div>
      {g.status === 'Given' && (
        <div className="flex flex-wrap gap-1.5">
          <a className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:border-brand" href={`https://wa.me/${phone}?text=${encodeURIComponent(`A gift for you from ${g.giver}: ${g.what}. Open: ${link}`)}`} target="_blank" rel="noreferrer"><MessageCircle className="size-3.5" /> WhatsApp</a>
          <a className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:border-brand" href={g.link} target="_blank" rel="noreferrer">Open</a>
          {g.mine && onSend && <button type="button" className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-semibold hover:border-brand" onClick={onSend}><Mail className="size-3.5" /> Email</button>}
        </div>
      )}
      {g.status === 'Waiting' && g.mine && onCancel && <Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button>}
    </div>
  )
}

/** On a booking: rewards given with it, and "Give a voucher" for the seller / buyer agency. */
export function BookingRewards({ bookingId, canGive }: { bookingId: number; canGive: boolean }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['rewards', 'booking', bookingId], queryFn: () => api.get<RewardGrant[]>(`/rewards/booking/${bookingId}`) })
  const ov = useQuery({ queryKey: ['rewards', '/rewards'], queryFn: () => api.get<Overview>('/rewards'), enabled: canGive })
  const types = useQuery({ queryKey: ['gift', 'overview'], queryFn: () => api.get<{ types: GiftType[]; entitlement: { available: boolean } }>('/gift-cards'), enabled: canGive })
  const [open, setOpen] = useState(false)
  const [f, setF] = useState<{ source: 'Pool' | 'Coupon'; poolId: number | null; couponTypeId: number | null; couponValue: number | null; toName: string; toEmail: string; toPhone: string; note: string }>(
    { source: 'Pool', poolId: null, couponTypeId: null, couponValue: null, toName: '', toEmail: '', toPhone: '', note: '' })
  const give = useMutation({
    mutationFn: () => api.post('/rewards/give', { bookingId, ...f, toName: f.toName || null, toEmail: f.toEmail || null, toPhone: f.toPhone || null, note: f.note || null }),
    onSuccess: () => { setOpen(false); void qc.invalidateQueries({ queryKey: ['rewards'] }) },
  })
  const pools = (ov.data?.pools ?? []).filter((p) => p.active)
  const ctypes = (types.data?.types ?? []).filter((t) => t.active && t.audience === 'Customers')
  const can = canGive && types.data?.entitlement.available && (pools.length > 0 || ctypes.length > 0)
  if (!list.data?.length && !can) return null
  return (
    <section className="rounded-xl border border-line p-4" data-booking-rewards>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="label flex items-center gap-1.5"><Gift className="size-4" /> Rewards with this booking</h4>
        {can && <Button size="sm" variant="outline" onClick={() => { setF({ ...f, poolId: pools[0]?.id ?? null, source: pools.length ? 'Pool' : 'Coupon', couponTypeId: ctypes[0]?.id ?? null, couponValue: ctypes[0]?.values[0] ?? null }); setOpen(true) }}><Plus className="size-4" /> Give a voucher</Button>}
      </div>
      {list.data?.length ? <div className="mt-2 divide-y divide-line">{list.data.map((g) => <GrantRow key={g.id} g={g} />)}</div> : <p className="mt-1 text-xs text-muted">None yet.</p>}
      <Modal open={open} onClose={() => setOpen(false)} title="Give a voucher with this booking">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); give.mutate() }} data-reward-give>
          <div className="flex flex-wrap gap-3 text-sm">
            {pools.length > 0 && <label className="flex items-center gap-1.5"><input type="radio" className="accent-brand" checked={f.source === 'Pool'} onChange={() => setF({ ...f, source: 'Pool' })} /> Brand voucher</label>}
            {ctypes.length > 0 && <label className="flex items-center gap-1.5"><input type="radio" className="accent-brand" checked={f.source === 'Coupon'} onChange={() => setF({ ...f, source: 'Coupon' })} /> My coupon</label>}
          </div>
          {f.source === 'Pool'
            ? <Select value={f.poolId ?? ''} onChange={(e) => setF({ ...f, poolId: Number(e.target.value) })}>{pools.map((p) => <option key={p.id} value={p.id}>{p.brand} · {money(p.value, p.currency)} · {p.free} left</option>)}</Select>
            : <Select value={f.couponTypeId ?? ''} onChange={(e) => { const t = ctypes.find((x) => x.id === Number(e.target.value)); setF({ ...f, couponTypeId: Number(e.target.value), couponValue: t?.values[0] ?? null }) }}>{ctypes.map((t) => <option key={t.id} value={t.id}>{t.title} · {t.unit === 'Uses' ? `${t.values[0]} uses` : money(t.values[0], t.currency)}</option>)}</Select>}
          <p className="text-xs text-muted">Leave the boxes empty to send it to the booking's customer.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Name" value={f.toName} onChange={(e) => setF({ ...f, toName: e.target.value })} />
            <Input label="Email" type="email" value={f.toEmail} onChange={(e) => setF({ ...f, toEmail: e.target.value })} />
            <Input label="Mobile" value={f.toPhone} onChange={(e) => setF({ ...f, toPhone: e.target.value })} />
          </div>
          <Input label="Note (private)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          <div className="flex items-center gap-2"><Button type="submit" loading={give.isPending}><Gift className="size-4" /> Give it</Button><ErrorNote error={give.error} /></div>
        </form>
      </Modal>
    </section>
  )
}

/** On a listing page: "Free … with this booking" (the seller's rules) and the agency's own reward for its traveller. */
export function ListingRewards({ listingId }: { listingId: number }) {
  const q = useQuery({ queryKey: ['rewards', 'listing', listingId], queryFn: () => api.get<{ title: string; what: string; minTotal: number; currency: string; trigger: string; yours: boolean }[]>(`/rewards/listing/${listingId}`), staleTime: 60_000 })
  if (!q.data?.length) return null
  return (
    <div className="space-y-1.5" data-listing-rewards>
      {q.data.map((o, i) => (
        <div key={i} className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <Gift className="mt-0.5 size-4 shrink-0" />
          <p><b>{o.title}</b><span className="block text-xs">{o.what}{o.minTotal > 0 ? ` · on bookings from ${money(o.minTotal, o.currency)}` : ''} · {o.trigger === 'Paid' ? 'once fully paid' : 'once confirmed'}{o.yours ? ' · your own reward for your traveller' : ''}</span></p>
        </div>
      ))}
    </div>
  )
}

export function RewardTiles({ base }: { base: string }) {
  const q = useRewards(base)
  if (!q.data) return null
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Card className="p-4"><p className="text-xs font-semibold text-muted">Reward rules on</p><p className="text-xl font-bold">{q.data.rules.filter((r) => r.active).length}</p></Card>
      <Card className="p-4"><p className="text-xs font-semibold text-muted">Given this month</p><p className="text-xl font-bold">{q.data.givenThisMonth}</p></Card>
      <Card className="p-4"><p className="text-xs font-semibold text-muted">Waiting (no stock)</p><p className={cx('text-xl font-bold', q.data.waiting > 0 && 'text-amber-700')}>{q.data.waiting}</p></Card>
      <Card className="p-4"><p className="text-xs font-semibold text-muted">Brand codes left</p><p className="text-xl font-bold">{q.data.pools.reduce((s, p) => s + p.free, 0)}</p></Card>
    </div>
  )
}
