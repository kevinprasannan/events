// Gift cards & vouchers (owner, 2 Dec 2026: "gift card sales", "not only gift card, food coupon voucher"): shared pieces for the agency page,
// the admin page and the public card page: the designed card, the card-type form, the issue form (counter / bulk) and the card list.
// Server: Infrastructure/GiftCards.cs.
import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Gift, Mail, MessageCircle, Printer, Search, Ticket, Utensils, X } from 'lucide-react'
import { api } from '../lib/api'
import { date, dateTime, money } from '../lib/format'
import { Badge, Button, Card, Empty, ErrorNote, Input, Modal, Select, Textarea, cx } from './ui'
import { confirmBox, promptBox } from './Dialogs'
import { csvText } from '../lib/csv'
import { brandName } from '../lib/brand'

function downloadCsv(name: string, rows: unknown[][]) {
  const url = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv' }))
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export type GiftKind = 'GiftCard' | 'FoodCoupon' | 'ServiceVoucher'
export interface GiftType {
  id: number; kind: GiftKind; title: string; description?: string | null; unit: 'Money' | 'Uses'; values: number[]; allowCustom: boolean; currency: string; validDays: number
  audience: 'Customers' | 'Agencies'; useAtBooking: boolean; color: string; image?: string | null; terms?: string | null; active: boolean; sold: number; soldValue: number
}
export interface GiftUse { id: number; amount: number; bookingRef?: string | null; note?: string | null; byName?: string | null; at: string; reversedAt?: string | null; reverseNote?: string | null }
export interface GiftCardRow {
  id: number; code: string; typeId: number; kind: GiftKind; unit: 'Money' | 'Uses'; title: string; value: number; balance: number; currency: string; state: string
  holderAgencyId?: number | null; holderAgency?: string | null; holderName?: string | null; holderEmail?: string | null; holderPhone?: string | null; message?: string | null
  soldVia: string; paidHow?: string | null; paymentRef?: string | null; price: number; batchRef?: string | null; expiresAt?: string | null; createdAt: string; createdByName?: string | null
  sentAt?: string | null; cancelReason?: string | null; issuer: string; issuerId: number; color: string; uses?: GiftUse[] | null
  giverName?: string | null; giverEmail?: string | null; giverPhone?: string | null
}

export const KIND_LABEL: Record<GiftKind, string> = { GiftCard: 'Gift card', FoodCoupon: 'Food coupon', ServiceVoucher: 'Service voucher' }
export const KIND_ICON: Record<GiftKind, typeof Gift> = { GiftCard: Gift, FoodCoupon: Utensils, ServiceVoucher: Ticket }
export const STATE_TONE: Record<string, 'green' | 'amber' | 'gray' | 'red' | 'blue'> = { Active: 'green', 'Part used': 'blue', Used: 'gray', Expired: 'amber', Cancelled: 'red' }
export const amountOf = (c: { unit: string; currency: string }, v: number) => c.unit === 'Uses' ? `${v} use${v === 1 ? '' : 's'}` : money(v, c.currency)
export const cardUrl = (code: string) => `${window.location.origin}/gift/${code}`
const COLORS = ['#124e78', '#f29f05', '#0b6e4f', '#1e3a8a', '#9f1239', '#0f172a', '#b45309', '#0e7490']

/** The card as people see it: colour, kind, title, value / balance, code, issuer. */
export function GiftCardVisual({ title, kind, color, issuer, value, balance, unit, currency, code, expiresAt, holder, image, small, from }: {
  title: string; kind: GiftKind; color: string; issuer: string; value: number; balance?: number; unit: string; currency: string; code?: string; expiresAt?: string | null; holder?: string | null; image?: string | null; small?: boolean; from?: string | null
}) {
  const Icon = KIND_ICON[kind] ?? Gift
  return (
    <div className={cx('relative isolate overflow-hidden rounded-2xl text-white shadow-lift', small ? 'aspect-[1.7] w-64 p-4' : 'aspect-[1.7] w-full max-w-md p-6')} style={{ background: `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 55%, #000))` }} data-gift-visual>
      {image && <img src={image} alt="" className="absolute inset-0 -z-10 size-full object-cover opacity-25" />}
      <div className="absolute -end-10 -top-10 -z-10 size-40 rounded-full bg-white/10" aria-hidden />
      <div className="absolute -bottom-16 -start-8 -z-10 size-44 rounded-full bg-white/10" aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold backdrop-blur-sm"><Icon className="size-3.5" />{KIND_LABEL[kind] ?? 'Gift card'}</span>
        <span className="truncate text-end text-xs font-semibold opacity-90">{issuer}</span>
      </div>
      <p className={cx('mt-3 font-bold leading-tight', small ? 'text-base' : 'text-xl')}>{title}</p>
      <p className={cx('font-black tracking-tight', small ? 'mt-1 text-2xl' : 'mt-2 text-4xl')}>{amountOf({ unit, currency }, balance ?? value)}</p>
      {balance != null && balance !== value && <p className="text-xs opacity-80">of {amountOf({ unit, currency }, value)}</p>}
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 px-[inherit] pb-4" style={{ paddingInline: small ? '1rem' : '1.5rem' }}>
        <div className="min-w-0">
          {(holder || from) && <p className="truncate text-xs opacity-90">{holder ? `For ${holder}` : ''}{holder && from ? ' · ' : ''}{from ? `From ${from}` : ''}</p>}
          {code && <p className="font-mono text-sm font-bold tracking-widest" data-gift-code>{code}</p>}
        </div>
        {expiresAt && <p className="shrink-0 text-[11px] opacity-80">Valid until {date(expiresAt)}</p>}
      </div>
    </div>
  )
}

const emptyType = (audience: 'Customers' | 'Agencies'): Partial<GiftType> & { valuesText: string } => ({
  kind: 'FoodCoupon', title: '', description: '', unit: 'Uses', valuesText: '1, 5, 10', allowCustom: false, currency: 'INR', validDays: 365, audience,
  useAtBooking: true, color: '#124e78', terms: '', active: true,
})

/** Create / edit a card type (what the issuer sells). base = '/gift-cards' or '/admin/gift-cards'. */
export function TypeForm({ base, type, onDone, mp4, issuerName }: { base: string; type?: GiftType | null; onDone: () => void; mp4?: boolean; issuerName: string }) {
  const qc = useQueryClient()
  const [f, setF] = useState(() => type ? { ...type, valuesText: type.values.join(', ') } : emptyType(mp4 ? 'Agencies' : 'Customers'))
  useEffect(() => { if (type) setF({ ...type, valuesText: type.values.join(', ') }) }, [type])
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, values: f.valuesText }
      return type ? api.put(`${base}/types/${type.id}`, body) : api.post(`${base}/types`, body)
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['gift'] }); onDone() },
  })
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p })
  const presets: [GiftKind, string, string, string][] = [['FoodCoupon', 'Uses', 'Meal coupon', '1, 5, 10'], ['ServiceVoucher', 'Uses', 'Airport transfer voucher', '1, 2'], ['GiftCard', 'Money', 'Holiday gift card', '2000, 5000, 10000']]
  return (
    <form className="grid gap-4 lg:grid-cols-[1fr_auto]" onSubmit={(e) => { e.preventDefault(); save.mutate() }} data-gift-typeform>
      <div className="space-y-3">
        {!type && (
          <div className="flex flex-wrap gap-2">
            {presets.map(([k, u, t, v]) => (
              <button key={k} type="button" className={cx('rounded-lg border px-3 py-1.5 text-sm font-semibold', f.kind === k ? 'border-brand bg-brand-light text-brand' : 'border-line')}
                onClick={() => set({ kind: k, unit: u as 'Money' | 'Uses', title: f.title || t, valuesText: v })}>{KIND_LABEL[k]}</button>
            ))}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Name" required value={f.title ?? ''} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Lunch coupon, Airport transfer voucher, Holiday gift card" />
          <Select label="What it holds" value={f.unit} onChange={(e) => set({ unit: e.target.value as 'Money' | 'Uses' })}>
            <option value="Money">An amount of money (used in parts)</option>
            <option value="Uses">A number of uses (meals, transfers…)</option>
          </Select>
          <Input label={f.unit === 'Uses' ? 'Uses on offer' : 'Values on offer'} value={f.valuesText} onChange={(e) => set({ valuesText: e.target.value })} hint="Separated by commas, e.g. 1000, 2000, 5000" />
          {f.unit === 'Money' && (
            <Select label="Currency" value={f.currency} onChange={(e) => set({ currency: e.target.value })}>
              {['INR', 'AED', 'USD', 'EUR', 'GBP', 'SAR', 'QAR', 'OMR', 'SGD', 'THB', 'MYR', 'LKR', 'NPR', 'AUD', 'CAD'].map((c) => <option key={c}>{c}</option>)}
            </Select>
          )}
          <Input label="Valid for (days)" type="number" min={0} value={String(f.validDays ?? 365)} onChange={(e) => set({ validDays: Math.max(0, Number(e.target.value) || 0) })} hint="0 = no end date" />
          {!mp4 && (
            <Select label="Sold to" value={f.audience} onChange={(e) => set({ audience: e.target.value as 'Customers' | 'Agencies' })}>
              <option value="Customers">My customers (travellers)</option>
              <option value="Agencies">Other agencies on {brandName()}</option>
            </Select>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={!!f.allowCustom} onChange={(e) => set({ allowCustom: e.target.checked })} /> Any other value may be typed when issuing</label>
        {!mp4 && f.audience === 'Agencies' && f.unit === 'Money' && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={!!f.useAtBooking} onChange={(e) => set({ useAtBooking: e.target.checked })} /> The agency can pay its bookings with me with this card (bookings paid separately)</label>
        )}
        <Textarea label="Description (optional)" rows={2} value={f.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
        <Textarea label="Terms (optional)" rows={2} value={f.terms ?? ''} onChange={(e) => set({ terms: e.target.value })} placeholder="e.g. Not exchangeable for cash. Valid on holidays only." />
        <div>
          <span className="label">Colour</span>
          <div className="mt-1 flex flex-wrap gap-2">{COLORS.map((c) => <button key={c} type="button" aria-label={c} className={cx('size-8 rounded-full ring-offset-2', f.color === c && 'ring-2 ring-ink')} style={{ background: c }} onClick={() => set({ color: c })} />)}</div>
        </div>
        {type && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={!!f.active} onChange={(e) => set({ active: e.target.checked })} /> On sale (off = no new cards; cards already sold still work)</label>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={save.isPending}>{type ? 'Save' : 'Create card type'}</Button>
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <ErrorNote error={save.error} />
        </div>
      </div>
      <div className="lg:w-72">
        <span className="label">Preview</span>
        <div className="mt-1"><GiftCardVisual small title={f.title || 'Your card'} kind={(f.kind ?? 'GiftCard') as GiftKind} color={f.color ?? '#124e78'} issuer={issuerName} value={Number(f.valuesText.split(',')[0]) || 0} unit={f.unit ?? 'Money'} currency={f.currency ?? 'INR'} code="XXXX-XXXX-XXXX" /></div>
      </div>
    </form>
  )
}

interface AgencyPick { id: number; agencyName: string; city?: string | null; handshake: boolean }

/** Issue at the counter (one card for a customer or an agency) or in bulk (many cards, CSV of the codes). */
export function IssueForm({ base, types, issuerName, onIssued }: { base: string; types: GiftType[]; issuerName: string; onIssued?: (cards: GiftCardRow[]) => void }) {
  const qc = useQueryClient()
  const active = types.filter((t) => t.active)
  const [typeId, setTypeId] = useState<number>(active[0]?.id ?? 0)
  const t = active.find((x) => x.id === typeId) ?? active[0]
  const [value, setValue] = useState<string>('')
  const [count, setCount] = useState(1)
  const [holder, setHolder] = useState({ name: '', email: '', phone: '', message: '' })
  const [giver, setGiver] = useState({ name: '', email: '', phone: '' })
  const [agency, setAgency] = useState<AgencyPick | null>(null)
  const [agencyQ, setAgencyQ] = useState('')
  const [paid, setPaid] = useState({ how: 'Cash', ref: '', price: '' })
  const [done, setDone] = useState<GiftCardRow[] | null>(null)
  useEffect(() => { if (t) setValue(String(t.values[0] ?? '')) }, [t?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const agencies = useQuery({ queryKey: ['gift', 'agencies', base, agencyQ], queryFn: () => api.get<AgencyPick[]>(`${base}/agencies?q=${encodeURIComponent(agencyQ)}`), enabled: t?.audience === 'Agencies' })
  const issue = useMutation({
    mutationFn: () => api.post<GiftCardRow[]>(`${base}/issue`, {
      typeId: t!.id, value: Number(value), count, holderAgencyId: agency?.id ?? null, holderName: holder.name || null, holderEmail: holder.email || null, holderPhone: holder.phone || null,
      message: holder.message || null, giverName: giver.name || null, giverEmail: giver.email || null, giverPhone: giver.phone || null, paidHow: paid.how, paymentRef: paid.ref || null, price: paid.price === '' ? null : Number(paid.price), send: true,
    }),
    onSuccess: (cards) => { setDone(cards); onIssued?.(cards); void qc.invalidateQueries({ queryKey: ['gift'] }) },
  })
  if (active.length === 0) return <Empty title="No card type on sale yet">Create a card type first (Card types tab).</Empty>
  if (done) return <IssuedResult cards={done} onMore={() => { setDone(null); setHolder({ name: '', email: '', phone: '', message: '' }); setGiver({ name: '', email: '', phone: '' }); setAgency(null); setCount(1) }} />
  const forAgencies = t?.audience === 'Agencies'
  return (
    <form className="grid gap-4 lg:grid-cols-[1fr_auto]" onSubmit={(e) => { e.preventDefault(); issue.mutate() }} data-gift-issue>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Card type" value={t?.id} onChange={(e) => setTypeId(Number(e.target.value))}>{active.map((x) => <option key={x.id} value={x.id}>{x.title} ({KIND_LABEL[x.kind]})</option>)}</Select>
          {t && (t.allowCustom
            ? <Input label={t.unit === 'Uses' ? 'Uses' : `Value (${t.currency})`} type="number" min={1} step={t.unit === 'Uses' ? 1 : 'any'} required value={value} onChange={(e) => setValue(e.target.value)} list="gift-values" />
            : <Select label={t.unit === 'Uses' ? 'Uses' : `Value (${t.currency})`} value={value} onChange={(e) => setValue(e.target.value)}>{t.values.map((v) => <option key={v} value={v}>{amountOf(t, v)}</option>)}</Select>)}
          <datalist id="gift-values">{t?.values.map((v) => <option key={v} value={v} />)}</datalist>
          {!forAgencies && <Input label="How many cards" type="number" min={1} max={500} value={String(count)} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} hint={count > 1 ? 'Bulk: you get a CSV of the codes' : 'One card at the counter'} />}
        </div>
        {forAgencies ? (
          <div>
            <span className="label">For which agency</span>
            {agency ? (
              <p className="mt-1 flex items-center gap-2 text-sm"><b>{agency.agencyName}</b>{agency.city && <span className="text-muted">{agency.city}</span>}<button type="button" className="text-xs text-brand underline" onClick={() => setAgency(null)}>Change</button></p>
            ) : (
              <div className="mt-1 space-y-2">
                <div className="relative"><Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><input className="input ps-9" placeholder="Search agencies (your handshake buyers show first)" value={agencyQ} onChange={(e) => setAgencyQ(e.target.value)} /></div>
                <div className="flex flex-wrap gap-2">{(agencies.data ?? []).map((a) => (
                  <button key={a.id} type="button" className="rounded-lg border border-line px-2.5 py-1 text-sm hover:border-brand" onClick={() => setAgency(a)}>{a.handshake && '🤝 '}{a.agencyName}{a.city ? ` · ${a.city}` : ''}</button>
                ))}{agencies.data?.length === 0 && <span className="text-sm text-muted">No agency found.</span>}</div>
              </div>
            )}
          </div>
        ) : count === 1 && (
          <div className="space-y-2" data-gift-receiver>
            <p className="text-sm font-semibold">For (who receives it)</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Name" value={holder.name} onChange={(e) => setHolder({ ...holder, name: e.target.value })} />
              <Input label="Email (the card is sent)" type="email" value={holder.email} onChange={(e) => setHolder({ ...holder, email: e.target.value })} />
              <Input label="Mobile (optional)" value={holder.phone} onChange={(e) => setHolder({ ...holder, phone: e.target.value })} />
            </div>
          </div>
        )}
        {!forAgencies && (
          <div className="space-y-2" data-gift-giver>
            <p className="text-sm font-semibold">From (who buys and gives it, optional)</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Name" value={giver.name} onChange={(e) => setGiver({ ...giver, name: e.target.value })} placeholder="Shown on the card: A gift from …" />
              <Input label="Email (gets a copy)" type="email" value={giver.email} onChange={(e) => setGiver({ ...giver, email: e.target.value })} />
              <Input label="Mobile (optional)" value={giver.phone} onChange={(e) => setGiver({ ...giver, phone: e.target.value })} />
            </div>
          </div>
        )}
        <Input label="Message on the card (optional)" value={holder.message} onChange={(e) => setHolder({ ...holder, message: e.target.value })} placeholder="e.g. Happy anniversary!" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Paid by" value={paid.how} onChange={(e) => setPaid({ ...paid, how: e.target.value })}>{['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'Free / promotion'].map((x) => <option key={x}>{x}</option>)}</Select>
          <Input label="Payment reference (optional)" value={paid.ref} onChange={(e) => setPaid({ ...paid, ref: e.target.value })} />
          <Input label="Price received per card (optional)" type="number" min={0} value={paid.price} onChange={(e) => setPaid({ ...paid, price: e.target.value })} hint="Empty = the card's value" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" loading={issue.isPending} disabled={forAgencies && !agency}>{count > 1 ? `Issue ${count} cards` : 'Issue the card'}</Button>
          <ErrorNote error={issue.error} />
        </div>
      </div>
      {t && <div className="lg:w-72"><span className="label">Preview</span><div className="mt-1"><GiftCardVisual small title={t.title} kind={t.kind} color={t.color} issuer={issuerName} value={Number(value) || 0} unit={t.unit} currency={t.currency} code="XXXX-XXXX-XXXX" holder={agency?.agencyName ?? (holder.name || null)} from={giver.name || null} /></div></div>}
    </form>
  )
}

function IssuedResult({ cards, onMore }: { cards: GiftCardRow[]; onMore: () => void }) {
  const c = cards[0]
  if (cards.length > 1) return (
    <div className="space-y-3" data-gift-issued>
      <p className="text-sm"><b>{cards.length} cards issued</b> (batch {c.batchRef}): {c.title}, {amountOf(c, c.value)} each.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => downloadCsv(`gift-cards-${c.batchRef}.csv`, [['Code', 'Card', 'Value', 'Valid until', 'Link'], ...cards.map((x) => [x.code, x.title, amountOf(x, x.value), x.expiresAt ? date(x.expiresAt) : '', cardUrl(x.code)])])}>Download the codes (CSV)</Button>
        <Button variant="outline" onClick={onMore}>Issue more</Button>
      </div>
    </div>
  )
  return (
    <div className="flex flex-wrap items-start gap-5" data-gift-issued>
      <GiftCardVisual title={c.title} kind={c.kind} color={c.color} issuer={c.issuer} value={c.value} unit={c.unit} currency={c.currency} code={c.code} expiresAt={c.expiresAt} holder={c.holderAgency ?? c.holderName} from={c.giverName} />
      <div className="space-y-2 text-sm">
        <p className="font-semibold">Card issued.</p>
        {c.sentAt && <p className="text-muted">Sent to {c.holderEmail}.</p>}
        {c.giverEmail && <p className="text-muted">A copy went to {c.giverName ?? 'the giver'} ({c.giverEmail}).</p>}
        {c.holderAgency && <p className="text-muted">{c.holderAgency} is told and sees it under "Cards I hold".</p>}
        <ShareButtons card={c} />
        <Button variant="outline" onClick={onMore}>Issue another</Button>
      </div>
    </div>
  )
}

export function ShareButtons({ card: c }: { card: GiftCardRow }) {
  const link = cardUrl(c.code)
  const text = `${KIND_LABEL[c.kind]} from ${c.issuer}: ${c.title}, ${amountOf(c, c.balance)}. Code ${c.code}. ${link}`
  const phone = (c.holderPhone ?? '').replace(/[^\d]/g, '')
  return (
    <div className="flex flex-wrap gap-2">
      <a className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand" href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><MessageCircle className="size-4" /> WhatsApp</a>
      <a className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand" href={`/gift/${c.code}`} target="_blank" rel="noreferrer"><Printer className="size-4" /> Open / print</a>
      <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-brand" onClick={() => void navigator.clipboard?.writeText(c.code)}><Copy className="size-4" /> Copy code</button>
    </div>
  )
}

/** Cards an issuer has sold: search, state filter, detail with uses, resend, cancel. */
export function CardList({ base, issuer }: { base: string; issuer?: boolean }) {
  const qc = useQueryClient()
  const [q, setQ] = useState(''), [state, setState] = useState('all')
  const [open, setOpen] = useState<GiftCardRow | null>(null)
  const list = useQuery({ queryKey: ['gift', 'cards', base, q, state], queryFn: () => api.get<GiftCardRow[]>(`${base}/cards?q=${encodeURIComponent(q)}&state=${state}`) })
  const detail = useQuery({ queryKey: ['gift', 'card', open?.id], queryFn: () => api.get<GiftCardRow>(`${base}/cards/${open!.id}`), enabled: !!open && !!issuer })
  const cancel = useMutation({ mutationFn: (x: { id: number; reason: string }) => api.post(`${base}/cards/${x.id}/cancel`, { reason: x.reason }), onSuccess: () => { setOpen(null); void qc.invalidateQueries({ queryKey: ['gift'] }) } })
  const send = useMutation({ mutationFn: (x: { id: number; email: string | null }) => api.post<GiftCardRow>(`${base}/cards/${x.id}/send`, { email: x.email }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['gift'] }) })
  const c = detail.data ?? open
  return (
    <div className="space-y-3" data-gift-cards>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><input className="input ps-9" placeholder="Code, receiver, giver, email, mobile or batch" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="input w-auto" value={state} onChange={(e) => setState(e.target.value)} aria-label="State">{['all', 'Active', 'Part used', 'Used', 'Expired', 'Cancelled'].map((s) => <option key={s} value={s}>{s === 'all' ? 'All cards' : s}</option>)}</select>
        {list.data && list.data.length > 0 && <Button variant="outline" onClick={() => downloadCsv('gift-cards.csv', [['Code', 'Card', 'Kind', 'Value', 'Balance', 'State', 'Holder', 'Email', 'Mobile', 'Sold via', 'Paid by', 'Price', 'Batch', 'Valid until', 'Issued'],
          ...list.data!.map((x) => [x.code, x.title, KIND_LABEL[x.kind], String(x.value), String(x.balance), x.state, x.holderAgency ?? x.holderName ?? '', x.holderEmail ?? '', x.holderPhone ?? '', x.soldVia, x.paidHow ?? '', String(x.price), x.batchRef ?? '', x.expiresAt ? date(x.expiresAt) : '', dateTime(x.createdAt)])])}>CSV</Button>}
      </div>
      {list.data?.length === 0 ? <Empty title="No cards yet">Issue a card on the Issue tab.</Empty> : (
        <div className="divide-y divide-line rounded-xl border border-line bg-white">
          {(list.data ?? []).map((x) => {
            const Icon = KIND_ICON[x.kind] ?? Gift
            return (
              <button key={x.id} type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-paper" onClick={() => setOpen(x)} data-gift-row>
                <span className="grid size-9 shrink-0 place-items-center rounded-lg text-white" style={{ background: x.color }}><Icon className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{x.title} <span className="font-mono text-xs text-muted">{x.code}</span></span>
                  <span className="block truncate text-xs text-muted">{x.holderAgency ?? x.holderName ?? 'No name'} · {x.soldVia} · {date(x.createdAt)}{x.issuerId === 0 ? '' : ''}{!issuer ? ` · ${x.issuer}` : ''}</span>
                </span>
                <span className="shrink-0 text-end"><span className="block text-sm font-bold">{amountOf(x, x.balance)}</span><Badge tone={STATE_TONE[x.state] ?? 'gray'}>{x.state}</Badge></span>
              </button>
            )
          })}
        </div>
      )}
      <ErrorNote error={list.error} />
      <Modal open={!!open} onClose={() => setOpen(null)} title={c ? `${c.title} · ${c.code}` : ''} size="lg">
        {c && (
          <div className="space-y-4">
            <GiftCardVisual title={c.title} kind={c.kind} color={c.color} issuer={c.issuer} value={c.value} balance={c.balance} unit={c.unit} currency={c.currency} code={c.code} expiresAt={c.expiresAt} holder={c.holderAgency ?? c.holderName} from={c.giverName} />
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="label">State</dt><dd><Badge tone={STATE_TONE[c.state] ?? 'gray'}>{c.state}</Badge></dd></div>
              <div><dt className="label">Balance</dt><dd className="font-bold">{amountOf(c, c.balance)} of {amountOf(c, c.value)}</dd></div>
              <div><dt className="label">Holder</dt><dd>{c.holderAgency ?? c.holderName ?? '—'}{c.holderEmail && <span className="block text-xs text-muted">{c.holderEmail}</span>}{c.holderPhone && <span className="block text-xs text-muted">{c.holderPhone}</span>}</dd></div>
              {c.giverName && <div><dt className="label">From (giver)</dt><dd>{c.giverName}{c.giverEmail && <span className="block text-xs text-muted">{c.giverEmail}</span>}{c.giverPhone && <span className="block text-xs text-muted">{c.giverPhone}</span>}</dd></div>}
              <div><dt className="label">Sold</dt><dd>{c.soldVia} · {dateTime(c.createdAt)}{c.createdByName && <span className="block text-xs text-muted">by {c.createdByName}</span>}</dd></div>
              <div><dt className="label">Paid</dt><dd>{c.paidHow ?? '—'}{c.unit === 'Money' && <span className="block text-xs text-muted">{money(c.price, c.currency)}{c.paymentRef ? ` · ${c.paymentRef}` : ''}</span>}</dd></div>
              <div><dt className="label">Valid until</dt><dd>{c.expiresAt ? date(c.expiresAt) : 'No end date'}</dd></div>
            </dl>
            {c.cancelReason && <p className="text-sm text-red-700">Cancelled: {c.cancelReason}</p>}
            {c.uses && (
              <div>
                <h4 className="label">Used</h4>
                {c.uses.length === 0 ? <p className="text-sm text-muted">Not used yet.</p> : (
                  <ul className="mt-1 space-y-1 text-sm">{c.uses.map((u) => (
                    <li key={u.id} className={cx(u.reversedAt && 'text-muted line-through')}>{amountOf(c, u.amount)} · {u.bookingRef ?? u.note ?? 'Used'} · {dateTime(u.at)}{u.byName ? ` · ${u.byName}` : ''}{u.reversedAt && <span className="ms-1 no-underline">({u.reverseNote})</span>}</li>
                  ))}</ul>
                )}
              </div>
            )}
            {issuer && c.state !== 'Cancelled' && (
              <div className="flex flex-wrap gap-2">
                <ShareButtons card={c} />
                {!c.holderAgencyId && <Button variant="outline" loading={send.isPending} onClick={async () => { const e = await promptBox('Send the card to which email?', { okLabel: 'Send', defaultValue: c.holderEmail ?? '' }); if (e) send.mutate({ id: c.id, email: e }) }}><Mail className="size-4" /> Email it</Button>}
                <Button variant="danger" loading={cancel.isPending} onClick={async () => { const r = await promptBox(`Why cancel ${c.code}? ${c.holderAgency ? 'The agency is told.' : ''}`, { okLabel: 'Cancel the card' }); if (r) cancel.mutate({ id: c.id, reason: r }) }}><X className="size-4" /> Cancel card</Button>
              </div>
            )}
            <ErrorNote error={cancel.error ?? send.error} />
          </div>
        )}
      </Modal>
    </div>
  )
}

/** Card types as tiles with sold counts; click = edit. */
export function TypeList({ types, onEdit, empty }: { types: GiftType[]; onEdit: (t: GiftType) => void; empty?: ReactNode }) {
  if (types.length === 0) return <>{empty}</>
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-gift-types>
      {types.map((t) => (
        <button key={t.id} type="button" onClick={() => onEdit(t)} className={cx('card hx-lift p-4 text-start', !t.active && 'opacity-60')}>
          <div className="flex items-center justify-between gap-2"><Badge tone="brand">{KIND_LABEL[t.kind]}</Badge>{!t.active && <Badge tone="gray">Not on sale</Badge>}</div>
          <p className="mt-2 font-bold">{t.title}</p>
          <p className="text-sm text-muted">{t.values.map((v) => amountOf(t, v)).join(' · ')}{t.allowCustom ? ' · any value' : ''}</p>
          <p className="mt-1 text-xs text-muted">{t.audience === 'Agencies' ? 'For agencies' : 'For customers'} · {t.validDays ? `valid ${t.validDays} days` : 'no end date'} · {t.sold} sold</p>
        </button>
      ))}
    </div>
  )
}

/** Small "are you sure" helper for redeeming. */
export async function confirmRedeem(c: GiftCardRow, amount: number) {
  return confirmBox(`Use ${amountOf(c, amount)} from ${c.code}? ${amountOf(c, c.balance - amount)} will be left.`, { okLabel: 'Use it' })
}

export { Card }
