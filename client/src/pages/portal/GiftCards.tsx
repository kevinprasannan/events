// Sell → Gift cards & vouchers (owner, 2 Dec 2026: "gift card sales", "not only gift card, food coupon voucher"): the agency's own card types
// (gift card, food / meal coupon, service voucher), issuing at the counter or in bulk (code by email / WhatsApp), redeeming at the counter,
// the cards it sold, and the cards it holds from its suppliers and MP4 (MP4 cards go into Wallet & Services). Server: Infrastructure/GiftCards.cs.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, Plus, Wallet } from 'lucide-react'
import { api } from '../../lib/api'
import { date, dateTime, money } from '../../lib/format'
import { useAuth } from '../../auth/AuthContext'
import { Badge, Button, Card, Empty, ErrorNote, Input, Notice, PageHeader, Spinner, Tabs } from '../../components/ui'
import { GivenPanel, PoolsPanel, RewardTiles, RulesPanel } from '../../components/Rewards'
import { planRank } from '../../lib/types'
import { CardList, GiftCardVisual, IssueForm, KIND_LABEL, STATE_TONE, TypeForm, TypeList, amountOf, confirmRedeem, type GiftCardRow, type GiftType } from '../../components/GiftCards'
import { brandName } from '../../lib/brand'

interface Overview {
  entitlement: { available: boolean; whyNot?: string | null; settings: { feePerCard: number; note?: string | null } }
  types: GiftType[]; active: number; activeBalance: number; soldThisMonth: number; soldValueThisMonth: number; currency?: string | null
}
type Tab = 'cards' | 'issue' | 'redeem' | 'types' | 'held' | 'rewards' | 'pools' | 'given'

export default function GiftCardsPage() {
  const { user } = useAuth()
  const [sp, setSp] = useSearchParams()
  const ov = useQuery({ queryKey: ['gift', 'overview'], queryFn: () => api.get<Overview>('/gift-cards') })
  const can = ov.data?.entitlement.available ?? false
  const tab = (sp.get('tab') as Tab) || (can ? 'cards' : 'held')
  const setTab = (t: Tab) => { sp.set('tab', t); setSp(sp, { replace: true }) }
  const issuerName = user?.agencyName ?? 'Your agency'
  const [editing, setEditing] = useState<GiftType | 'new' | null>(null)
  if (ov.isLoading) return <Spinner />
  if (!ov.data) return <ErrorNote error={ov.error} />
  const o = ov.data
  const tabs: { value: Tab; label: string }[] = can
    ? [{ value: 'cards', label: 'Cards sold' }, { value: 'issue', label: 'Issue / sell' }, { value: 'redeem', label: 'Redeem' }, { value: 'types', label: `Card types (${o.types.length})` },
       { value: 'rewards', label: 'Booking rewards' }, { value: 'pools', label: 'Brand vouchers' }, { value: 'given', label: 'Rewards given' }, { value: 'held', label: 'Cards I hold' }]
    : [{ value: 'held', label: 'Cards I hold' }]
  return (
    <>
      <PageHeader title="Coupons & vouchers" subtitle="Sell your own food / meal coupons, service vouchers and gift cards: to your customers or to other agencies. They are used only with you." />
      {!can && <Notice tone="amber">{o.entitlement.whyNot} You can still use cards other agencies and {brandName()} give you, under "Cards I hold".</Notice>}
      {can && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-gift-tiles>
          <Tile label="Active cards" value={String(o.active)} />
          <Tile label="Balance outstanding" value={o.currency ? money(o.activeBalance, o.currency) : '—'} hint="Still to be used" />
          <Tile label="Sold this month" value={String(o.soldThisMonth)} />
          <Tile label="Value sold this month" value={o.currency ? money(o.soldValueThisMonth, o.currency) : '—'} />
        </div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      <div className="mt-4">
        {tab === 'cards' && <CardList base="/gift-cards" issuer />}
        {tab === 'issue' && <Card title="Issue or sell a card">{o.entitlement.settings.feePerCard > 0 && <p className="mb-3 text-xs text-muted">{brandName()} charges ₹{o.entitlement.settings.feePerCard} per card from Wallet & Services.</p>}<IssueForm base="/gift-cards" types={o.types} issuerName={issuerName} /></Card>}
        {tab === 'redeem' && <Redeem />}
        {tab === 'types' && (editing
          ? <Card title={editing === 'new' ? 'New card type' : `Edit: ${editing.title}`}><TypeForm base="/gift-cards" type={editing === 'new' ? null : editing} issuerName={issuerName} onDone={() => setEditing(null)} /></Card>
          : <div className="space-y-3">
              <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New card type</Button>
              <TypeList types={o.types} onEdit={setEditing} empty={<Empty title="No card types yet">Create one: a food / meal coupon, a service voucher (e.g. 1 airport transfer) or a gift card (money).</Empty>} />
            </div>)}
        {tab === 'held' && <Held />}
        {tab === 'rewards' && <div className="space-y-4"><RewardTiles base="/rewards" /><RulesPanel base="/rewards" couponTypes={o.types} canSell={!!user && planRank(user.plan) >= 2} /></div>}
        {tab === 'pools' && <PoolsPanel base="/rewards" />}
        {tab === 'given' && <GivenPanel base="/rewards" />}
      </div>
    </>
  )
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="card p-4"><p className="text-xs font-semibold text-muted">{label}</p><p className="mt-1 text-xl font-bold">{value}</p>{hint && <p className="text-xs text-muted">{hint}</p>}</div>
}

/** At the counter: type or paste the code, see the card, use an amount / a number of uses. */
function Redeem() {
  const qc = useQueryClient()
  const [code, setCode] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [card, setCard] = useState<GiftCardRow | null>(null)
  const look = useMutation({ mutationFn: () => api.get<GiftCardRow>(`/gift-cards/lookup?code=${encodeURIComponent(code)}`), onSuccess: (c) => { setCard(c); setAmount(String(c.unit === 'Uses' ? 1 : c.balance)) } })
  const use = useMutation({ mutationFn: () => api.post<GiftCardRow>('/gift-cards/redeem', { code: card!.code, amount: Number(amount), note: note || null }), onSuccess: (c) => { setCard(c); setNote(''); void qc.invalidateQueries({ queryKey: ['gift'] }) } })
  return (
    <Card title="Redeem a card">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setCard(null); look.mutate() }} data-gift-redeem>
        <Input label="Card code" className="font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-EFGH-JKLM" required />
        <Button type="submit" loading={look.isPending}>Check</Button>
      </form>
      <ErrorNote error={look.error} />
      {card && (
        <div className="mt-4 flex flex-wrap items-start gap-5" data-gift-found>
          <GiftCardVisual title={card.title} kind={card.kind} color={card.color} issuer={card.issuer} value={card.value} balance={card.balance} unit={card.unit} currency={card.currency} code={card.code} expiresAt={card.expiresAt} holder={card.holderAgency ?? card.holderName} />
          <div className="min-w-64 flex-1 space-y-3">
            <p><Badge tone={STATE_TONE[card.state] ?? 'gray'}>{card.state}</Badge> <span className="ms-1 text-sm">Left: <b>{amountOf(card, card.balance)}</b></span></p>
            {['Active', 'Part used'].includes(card.state) && (
              <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await confirmRedeem(card, Number(amount))) use.mutate() }}>
                <Input label={card.unit === 'Uses' ? 'Uses' : `Amount (${card.currency})`} type="number" min={card.unit === 'Uses' ? 1 : 0.01} step={card.unit === 'Uses' ? 1 : 'any'} max={card.balance} value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Lunch, table 4" />
                <Button type="submit" variant="success" loading={use.isPending}>Use</Button>
              </form>
            )}
            <ErrorNote error={use.error} />
            {card.uses && card.uses.length > 0 && (
              <ul className="space-y-1 text-sm">{card.uses.slice(0, 8).map((u) => <li key={u.id} className={u.reversedAt ? 'text-muted line-through' : ''}>{amountOf(card, u.amount)} · {u.bookingRef ?? u.note ?? 'Used'} · {dateTime(u.at)}</li>)}</ul>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}

/** Cards this agency holds (from suppliers and MP4). */
function Held() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['gift', 'held'], queryFn: () => api.get<GiftCardRow[]>('/gift-cards/held') })
  const wallet = useMutation({ mutationFn: (id: number) => api.post<GiftCardRow>(`/gift-cards/held/${id}/wallet`, {}), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['gift'] }); void qc.invalidateQueries({ queryKey: ['billing'] }) } })
  if (q.isLoading) return <Spinner />
  if (!q.data?.length) return <Empty title="No cards yet">Cards your suppliers or {brandName()} give your agency show here.</Empty>
  return (
    <div className="grid gap-4 md:grid-cols-2" data-gift-held>
      {q.data.map((c) => (
        <div key={c.id} className="card space-y-3 p-4">
          <GiftCardVisual title={c.title} kind={c.kind} color={c.color} issuer={c.issuer} value={c.value} balance={c.balance} unit={c.unit} currency={c.currency} code={c.code} expiresAt={c.expiresAt} />
          <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={STATE_TONE[c.state] ?? 'gray'}>{c.state}</Badge><span className="text-muted">{KIND_LABEL[c.kind]} from {c.issuer} · {date(c.createdAt)}</span></p>
          {c.message && <p className="text-sm italic">"{c.message}"</p>}
          {['Active', 'Part used'].includes(c.state) && (c.issuerId === 0
            ? <Button size="sm" loading={wallet.isPending} onClick={() => wallet.mutate(c.id)}><Wallet className="size-4" /> Add {amountOf(c, c.balance)} to Wallet & Services</Button>
            : <p className="text-xs text-muted"><Gift className="me-1 inline size-3.5" />{c.unit === 'Money' ? `Pay bookings with ${c.issuer}: pick this card in the booking window (pay separately).` : `Show the code to ${c.issuer} to use it.`}</p>)}
          {c.uses && c.uses.length > 0 && <ul className="text-xs text-muted">{c.uses.slice(0, 4).map((u) => <li key={u.id} className={u.reversedAt ? 'line-through' : ''}>{amountOf(c, u.amount)} · {u.bookingRef ?? u.note} · {date(u.at)}</li>)}</ul>}
        </div>
      ))}
      <ErrorNote error={wallet.error} />
    </div>
  )
}
