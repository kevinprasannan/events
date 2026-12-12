// Deal announcements (owner, 29 Nov 2026: "announce an inventory if it's a better deal: my agent level, handshake level or open, some message ad";
// paid from the Wallet & Services wallet, plan-based with daily limits, target by product + place, agents can mute).
// AnnounceForm = the seller's form (preview of who gets it + the cost, then Send); DealFeed = "Deals from your suppliers" for agents.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellOff, Megaphone, X } from 'lucide-react'
import { api } from '../lib/api'
import { money, date } from '../lib/format'
import { CATEGORY_MAP } from '../lib/categories'
import type { Inventory, InventoryCategory } from '../lib/types'
import { Badge, Button, ErrorNote, Select, Textarea } from './ui'
import { PlaceInput } from './PlaceInput'
import { brandName } from '../lib/brand'

export interface AnnounceLevel { key: string; label: string; allowed: boolean; why?: string | null; price: number }
export interface AnnounceRow { id: number; inventoryId: number; listing: string; message: string; level: string; places?: string | null; pastBuyersOnly: boolean; email: boolean; whatsApp: boolean
  recipients: number; seen: number; clicked: number; emailCount: number; whatsAppCount: number; cost: number; free: boolean; createdAt: string; expiresAt: string; active: boolean; cancelReason?: string | null; seller?: string | null; sellerId: number }
export interface AnnounceMine { items: AnnounceRow[]; levels: AnnounceLevel[]; freeLeft: number; sentToday: number; perDay: number; maxDays: number; pricePerEmail: number; pricePerWhatsApp: number; wallet: number; enabled: boolean }
interface Preview { recipients: number; emails: number; whatsApps: number; lines: { label: string; count: number; price: number; amount: number }[]; total: number; freeLeft: number; freeUsed: boolean; wallet: number; canSend: boolean; why?: string | null; muted: number }
export interface FeedItem { id: number; sellerId: number; seller: string; sellerCity?: string | null; inventoryId: number; title: string; category: InventoryCategory; image?: string | null; place?: string | null
  startDate?: string | null; endDate?: string | null; message: string; level: string; createdAt: string; expiresAt: string; price?: number | null; currency: string; tier: string }

export const LEVEL_HINT: Record<string, string> = {
  myagents: 'Agents you marked as your own agents (My agent).',
  handshake: 'Every agent with an accepted handshake (My agent + Handshake).',
  open: `Every active agency on ${brandName()} (the listing must be on the open network).`,
}
const inr = (v: number) => money(v, 'INR')

export function AnnounceForm({ inventoryId, onSent }: { inventoryId?: number; onSent?: () => void }) {
  const qc = useQueryClient()
  const mine = useQuery({ queryKey: ['announcements'], queryFn: () => api.get<AnnounceMine>('/announcements') })
  const listings = useQuery({ queryKey: ['inventory', 'announce'], queryFn: () => api.get<Inventory[]>('/inventory?status=Active') })
  const [inv, setInv] = useState<number>(inventoryId ?? 0)
  const [level, setLevel] = useState('handshake')
  const [places, setPlaces] = useState<string[]>([])
  const [place, setPlace] = useState('')
  const [past, setPast] = useState(false)
  const [email, setEmail] = useState(false)
  const [wa, setWa] = useState(false)
  const [msg, setMsg] = useState('')
  const [days, setDays] = useState(7)
  const body = { inventoryId: inv, level, places: places.join(', ') || null, pastBuyersOnly: past, email, whatsApp: wa, message: msg, days }
  const key = JSON.stringify({ ...body, message: '' })
  const pv = useQuery({ queryKey: ['announce-preview', key], enabled: inv > 0, retry: false, queryFn: () => api.post<Preview>('/announcements/preview', body) })
  const send = useMutation({
    mutationFn: () => api.post('/announcements', body),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['announcements'] }); setMsg(''); onSent?.() },
  })
  useEffect(() => { if (inventoryId) setInv(inventoryId) }, [inventoryId])
  const lv = mine.data?.levels ?? []
  useEffect(() => { const cur = lv.find((l) => l.key === level); if (cur && !cur.allowed) { const ok = lv.find((l) => l.allowed); if (ok) setLevel(ok.key) } }, [lv.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const active = (listings.data ?? []).filter((i) => !i.resale && i.status === 'Active')
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate() }} data-announce-form>
      <Select label="Listing to announce" value={inv} onChange={(e) => setInv(Number(e.target.value))} required data-announce-listing>
        <option value={0}>Pick one of your listings on sale…</option>
        {active.map((i) => <option key={i.id} value={i.id}>{CATEGORY_MAP[i.category]?.label} · {i.title}</option>)}
      </Select>
      <div>
        <p className="mb-1.5 text-sm font-semibold">Who gets it</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {lv.map((l) => (
            <label key={l.key} className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-3 text-sm ${level === l.key ? 'border-brand bg-brand/5 ring-1 ring-brand' : 'border-line'} ${l.allowed ? '' : 'cursor-not-allowed opacity-55'}`} data-announce-level={l.key}>
              <span className="flex items-center gap-2"><input type="radio" name="level" disabled={!l.allowed} checked={level === l.key} onChange={() => setLevel(l.key)} /><b>{l.label}</b></span>
              <span className="text-xs text-muted">{l.allowed ? LEVEL_HINT[l.key] : l.why}</span>
              <span className="text-xs font-semibold">{l.price > 0 ? `${inr(l.price)} per announcement` : 'Free'}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <PlaceInput mode="city" label="Only agencies in (optional)" hint="City, state or country; empty = everywhere." value={place} onChange={setPlace}
            onPick={(v) => { if (v && !places.includes(v)) setPlaces([...places, v]); setPlace('') }} />
          {place.trim() && <button type="button" className="mt-1 text-xs font-semibold text-brand" onClick={() => { if (!places.includes(place.trim())) setPlaces([...places, place.trim()]); setPlace('') }}>+ Add “{place.trim()}”</button>}
          <div className="mt-1.5 flex flex-wrap gap-1.5" data-announce-places>{places.map((p) => <span key={p} className="inline-flex items-center gap-1 rounded-full bg-paper px-2 py-0.5 text-xs">{p}<button type="button" aria-label={`Remove ${p}`} onClick={() => setPlaces(places.filter((x) => x !== p))}><X className="size-3" /></button></span>)}</div>
        </div>
        <div className="space-y-2 pt-6 text-sm">
          <label className="flex gap-2"><input type="checkbox" checked={past} onChange={(e) => setPast(e.target.checked)} data-announce-past /> Only agencies that already buy or sell this product</label>
          <label className="flex gap-2"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} data-announce-email /> Also by email ({inr(mine.data?.pricePerEmail ?? 0)} each)</label>
          <label className="flex gap-2"><input type="checkbox" checked={wa} onChange={(e) => setWa(e.target.checked)} data-announce-wa /> Also by WhatsApp ({inr(mine.data?.pricePerWhatsApp ?? 0)} each; only agencies that get WhatsApp alerts)</label>
        </div>
      </div>
      <Textarea label="Your message" rows={3} maxLength={500} required value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Why it's a better deal: e.g. 10 seats released at ₹4,200 for 5–12 Dec, instant confirmation." data-announce-msg
        hint={`${msg.length} / 500 · plain text. Everyone sees the price at their own level.`} />
      <Select label="Show it in their deal feed for" value={days} onChange={(e) => setDays(Number(e.target.value))}>
        {[1, 2, 3, 5, 7, 10, 14, 21, 30].filter((d) => d <= (mine.data?.maxDays ?? 14)).map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''} (or until the listing ends)</option>)}
      </Select>
      {inv > 0 && (
        <div className="rounded-xl border border-line bg-paper/60 p-3 text-sm" data-announce-preview>
          {pv.isLoading ? 'Working out who gets it…' : pv.error ? <ErrorNote error={pv.error} /> : pv.data && <>
            <p><b data-announce-count>{pv.data.recipients}</b> {pv.data.recipients === 1 ? 'agency' : 'agencies'} will get it{pv.data.emails > 0 && <>, {pv.data.emails} by email</>}{pv.data.whatsApps > 0 && <>, {pv.data.whatsApps} by WhatsApp</>}{pv.data.muted > 0 && <span className="text-muted"> · {pv.data.muted} muted your deals</span>}.</p>
            <table className="mt-2 w-full text-xs"><tbody>
              {pv.data.lines.map((l) => <tr key={l.label}><td className="py-0.5">{l.label}{l.count > 1 && ` × ${l.count}`}</td><td className="text-right">{inr(l.amount)}</td></tr>)}
              <tr className="border-t border-line font-bold"><td className="pt-1">Total from your wallet</td><td className="pt-1 text-right" data-announce-total>{inr(pv.data.total)}</td></tr>
            </tbody></table>
            <p className="mt-1 text-xs text-muted">Wallet: {inr(pv.data.wallet)} · free announcements left this month: {pv.data.freeLeft}{mine.data && ` · sent today ${mine.data.sentToday} of ${mine.data.perDay || '∞'}`}</p>
            {!pv.data.canSend && <p className="mt-1 font-semibold text-red-700" data-announce-why>{pv.data.why} {/wallet/i.test(pv.data.why ?? '') && <Link className="underline" to="/app/price-service">Top up</Link>}</p>}
          </>}
        </div>
      )}
      <ErrorNote error={send.error} />
      <Button type="submit" loading={send.isPending} disabled={!inv || msg.trim().length < 5 || !pv.data?.canSend} data-announce-send><Megaphone className="size-4" /> Send announcement{pv.data ? ` · ${inr(pv.data.total)}` : ''}</Button>
    </form>
  )
}

/** "Deals from your suppliers" (Dashboard + Marketplace): live announcements this agency got, priced at its own level. */
export function DealFeed({ className }: { className?: string }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['deal-feed'], queryFn: () => api.get<FeedItem[]>('/deal-feed'), staleTime: 60_000 })
  const muteSeller = useMutation({ mutationFn: (id: number) => api.post(`/deal-feed/mute/${id}`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['deal-feed'] }) })
  const muteAll = useMutation({ mutationFn: () => api.put('/deal-feed/mute', { all: true, sellers: [] }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['deal-feed'] }) })
  const items = q.data ?? []
  if (!items.length) return null
  return (
    <section className={`card p-4 ${className ?? ''}`} data-deal-feed>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-bold"><Megaphone className="size-4 text-accent" /> Deals from your suppliers <Badge tone="amber">{items.length}</Badge></h2>
        <button type="button" className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink" onClick={() => muteAll.mutate()} data-deal-mute-all><BellOff className="size-3.5" /> Mute all deal announcements</button>
      </div>
      <div className="no-scrollbar -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1">
        {items.map((d) => {
          const Icon = CATEGORY_MAP[d.category]?.icon
          return (
            <article key={d.id} className="relative flex w-72 shrink-0 snap-start flex-col rounded-xl border border-line bg-white" data-deal-item={d.id}>
              <Link to={`/app/marketplace/${d.inventoryId}`} onClick={() => void api.post(`/deal-feed/${d.id}/click`)} className="flex flex-1 flex-col">
                {d.image ? <img src={d.image} alt="" className="h-24 w-full rounded-t-xl object-cover" /> : <div className="flex h-16 items-center justify-center rounded-t-xl bg-mist">{Icon && <Icon className="size-6 text-brand" />}</div>}
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <p className="text-xs text-muted">{CATEGORY_MAP[d.category]?.label} · {d.seller}{d.sellerCity ? `, ${d.sellerCity}` : ''}</p>
                  <h3 className="line-clamp-1 text-sm font-bold">{d.title}</h3>
                  <p className="line-clamp-3 text-xs">{d.message}</p>
                  <div className="mt-auto flex items-end justify-between pt-1">
                    <span className="text-xs text-muted">Until {date(d.expiresAt)}</span>
                    {d.price != null && <span className="text-sm font-bold text-brand">{money(d.price, d.currency)}</span>}
                  </div>
                </div>
              </Link>
              <button type="button" className="absolute right-1.5 top-1.5 rounded-full bg-white/90 p-1 text-muted shadow hover:text-ink" title={`Mute ${d.seller}'s deals`} aria-label={`Mute ${d.seller}'s deals`} onClick={() => muteSeller.mutate(d.sellerId)} data-deal-mute={d.sellerId}><BellOff className="size-3.5" /></button>
            </article>
          )
        })}
      </div>
    </section>
  )
}

/** Small row of the seller's announcements with seen / clicked counts. */
export function AnnounceTable({ items, onStop, admin, onTakeDown }: { items: AnnounceRow[]; onStop?: (id: number) => void; admin?: boolean; onTakeDown?: (id: number) => void }) {
  if (!items.length) return <p className="text-sm text-muted">No announcements yet.</p>
  return (
    <div className="space-y-2" data-announce-list>
      {items.map((a) => (
        <div key={a.id} className="rounded-xl border border-line p-3 text-sm" data-announce-row={a.id}>
          <div className="flex flex-wrap items-center gap-2">
            <b className="line-clamp-1">{a.listing}</b>
            <Badge tone={a.level === 'open' ? 'amber' : 'blue'}>{a.level === 'myagents' ? 'My agents' : a.level === 'handshake' ? 'Handshake' : 'Open'}</Badge>
            {a.active ? <Badge tone="green">Live</Badge> : <Badge tone="gray">{a.cancelReason ? 'Stopped' : 'Ended'}</Badge>}
            {admin && a.seller && <span className="text-xs text-muted">by {a.seller}</span>}
            <span className="ml-auto text-xs text-muted">{date(a.createdAt, true)}</span>
          </div>
          <p className="mt-1 text-xs">{a.message}</p>
          <p className="mt-1 text-xs text-muted">
            Sent to <b>{a.recipients}</b> · seen {a.seen} · opened {a.clicked}{a.emailCount > 0 && ` · ${a.emailCount} emails`}{a.whatsAppCount > 0 && ` · ${a.whatsAppCount} WhatsApp`}
            {a.places && ` · ${a.places}`} · {a.cost > 0 ? money(a.cost, 'INR') : 'free'}{a.free && a.cost > 0 && ' (announcement free)'} · until {date(a.expiresAt)}
            {a.cancelReason && <span className="text-red-700"> · {a.cancelReason}</span>}
          </p>
          {a.active && (onStop || onTakeDown) && (
            <div className="mt-2">{onStop && <Button size="sm" variant="outline" onClick={() => onStop(a.id)} data-announce-stop={a.id}>Stop showing it</Button>}
              {onTakeDown && <Button size="sm" variant="outline" onClick={() => onTakeDown(a.id)} data-announce-takedown={a.id}>Take down</Button>}</div>
          )}
        </div>
      ))}
    </div>
  )
}


