import { ShowOnHomeToggle } from '../../components/HomeShowcase'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Armchair, Boxes, CalendarDays, ChartLine, Copy, Eye, FileSpreadsheet, Globe2, Lock, MoreHorizontal, Pause, Pencil, Play, Plus, Search, Trash2, Users, Megaphone } from 'lucide-react'
import { api, qs } from '../../lib/api'
import { CATEGORIES, CATEGORY_MAP, categoryIcon } from '../../lib/categories'
import { VISIBILITY_LABELS, date, money, plural } from '../../lib/format'
import type { Inventory, InventoryCategory, InventoryStatus, Visibility } from '../../lib/types'
import { Badge, Button, ButtonLink, Empty, ErrorNote, Spinner, cx } from '../../components/ui'
import { InvHero, InvTabs, heroBtn, heroBtnGold } from '../../components/InventoryChrome'
import { confirmBox } from '../../components/Dialogs'
import { SeatsModal } from '../../components/Seats'

const visIcon: Record<Visibility, typeof Lock> = { Private: Lock, SelectedAgents: Users, Marketplace: Globe2 }
const STATUS_TEXT: Record<string, string> = { Active: 'Active', Paused: 'Paused', SoldOut: 'Sold out', Draft: 'Draft', Expired: 'Expired' }

export default function MyInventory() {
  const [category, setCategory] = useState<InventoryCategory | ''>('')
  const [status, setStatus] = useState<InventoryStatus | ''>('')
  const [q, setQ] = useState('')
  const qc = useQueryClient()
  const nav = useNavigate()
  const [seats, setSeats] = useState<number | null>(null)

  const { data, isLoading, error } = useQuery({
    queryKey: ['inventory', status, q],
    queryFn: () => api.get<Inventory[]>(`/inventory${qs({ status, q })}`),
  })
  const all = data ?? []
  const rows = category ? all.filter((i) => i.category === category) : all
  const counts = all.reduce<Record<string, number>>((m, i) => ({ ...m, [i.category]: (m[i.category] ?? 0) + 1 }), {})

  const setStatusM = useMutation({
    mutationFn: ({ id, s }: { id: number; s: InventoryStatus }) => api.patch(`/inventory/${id}/status`, { status: s }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['inventory'] }),
  })
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/inventory/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['inventory'] }),
  })

  // Phones (27 Nov 2026, design review): Edit and Seats stay as labelled buttons, the rest sits behind "⋯ More" with labels.
  const phoneActions = (i: NonNullable<typeof data>[number]) => {
    const item = (label: string, icon: React.ReactNode, onClick: () => void, cls = '', attrs: Record<string, string | number> = {}) => (
      <button type="button" title={label} {...attrs} className={cx('flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-paper', cls)} onClick={(e) => { (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); onClick() }}>{icon}{label}</button>
    )
    return (
      <div className="flex items-center justify-end gap-1.5" data-phone-actions>
        {!i.resale && <Button size="sm" variant="outline" onClick={() => setSeats(i.id)} data-seats-open={i.id} title="Seats: add, reduce, block"><Armchair className="size-4 text-brand" /> Seats</Button>}
        <Button size="sm" onClick={() => nav(`/app/inventory/${i.id}`)} title="Edit"><Pencil className="size-4" /> Edit</Button>
        <details className="relative" data-more-menu>
          <summary className="hx-btn inline-flex cursor-pointer list-none items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold [&::-webkit-details-marker]:hidden" aria-label="More actions"><MoreHorizontal className="size-4" /> More</summary>
          <div className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-line bg-white p-1 shadow-float">
            {item('Book in-house / preview', <Eye className="size-4" />, () => nav(`/app/marketplace/${i.id}`))}
            {i.useRateCalendar && !i.resale && item('Rate calendar', <CalendarDays className="size-4 text-brand" />, () => nav(`/app/inventory/${i.id}/rates`))}
            {!i.resale && i.status === 'Active' && i.visibility !== 'Private' && item('Announce this deal', <Megaphone className="size-4 text-accent-dark" />, () => nav(`/app/announcements?listing=${i.id}`), '', { 'data-announce-open': i.id })}
            {item('Sales & break-even', <ChartLine className="size-4 text-brand" />, () => nav(`/app/inventory/${i.id}/performance`))}
            {!i.resale && item('Duplicate', <Copy className="size-4" />, () => nav(`/app/inventory/new?from=${i.id}`))}
            {i.status === 'Active' ? item('Pause', <Pause className="size-4" />, () => setStatusM.mutate({ id: i.id, s: 'Paused' }))
              : i.status !== 'SoldOut' && item('Activate', <Play className="size-4" />, () => setStatusM.mutate({ id: i.id, s: 'Active' }))}
            {i.bookingsCount === 0 && item('Delete', <Trash2 className="size-4" />, async () => { if (await confirmBox(`Delete "${i.title}"?`)) del.mutate(i.id) }, 'text-red-700')}
          </div>
        </details>
      </div>
    )
  }

  const active = all.filter((i) => i.status === 'Active').length
  const low = all.filter((i) => i.lowStock).length
  const booked = all.reduce((n, i) => n + i.bookingsCount, 0)

  return (
    <>
      <InvHero eyebrow="Sell · your stock" title="My Inventory" Icon={Boxes}
        subtitle={<>{plural(all.length, 'listing')} · {active} active{low ? <> · <span className="font-semibold text-rose-300">{low} low on stock</span></> : null} · {plural(booked, 'booking')}</>}
        right={<div className="flex flex-wrap gap-2">
          <Link to="/app/inventory/import" className={heroBtn}><FileSpreadsheet className="size-4" /> Bulk upload</Link>
          <Link to="/app/inventory/new" className={heroBtnGold}><Plus className="size-4" /> Add inventory</Link>
        </div>} />
      <InvTabs />

      <div className="mb-3 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-2.5 left-3 size-4 text-muted" />
          <input type="search" enterKeyHint="search" className="input rounded-full pl-9" placeholder="Search title or route" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto rounded-full" value={status} onChange={(e) => setStatus(e.target.value as InventoryStatus)} aria-label="Status">
          <option value="">All statuses</option>
          {['Active', 'Paused', 'SoldOut', 'Draft', 'Expired'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <div className="no-scrollbar mb-5 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Category" data-inv-cats>
        <button type="button" onClick={() => setCategory('')} aria-pressed={!category}
          className={cx('flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold ring-1 transition-colors', !category ? 'bg-deep text-white ring-deep' : 'bg-white text-ink ring-line hover:ring-brand/40')}>
          All <span className={cx('rounded-full px-1.5 text-[10px]', !category ? 'bg-accent text-deep' : 'bg-paper text-muted')}>{all.length}</span>
        </button>
        {CATEGORIES.filter((c) => counts[c.key]).map((c) => (
          <button key={c.key} type="button" onClick={() => setCategory(c.key)} aria-pressed={category === c.key}
            className={cx('flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold ring-1 transition-colors', category === c.key ? 'bg-deep text-white ring-deep' : 'bg-white text-ink ring-line hover:ring-brand/40')}>
            <c.icon className="size-3.5" /> {c.label} <span className={cx('rounded-full px-1.5 text-[10px]', category === c.key ? 'bg-accent text-deep' : 'bg-paper text-muted')}>{counts[c.key]}</span>
          </button>
        ))}
      </div>

      <ErrorNote error={error || setStatusM.error || del.error} />

      {isLoading ? <Spinner /> : !rows.length ? (
        <Empty title={all.length ? 'Nothing matches' : 'No inventory yet'} action={<ButtonLink to="/app/inventory/new" variant="accent">Add your first inventory</ButtonLink>}>
          Add flights, hotels, holidays, bus, car, visa, activities, sightseeing, helicopter or cruise inventory.
        </Empty>
      ) : (
        <div className="space-y-2" data-inv-list>
          {rows.map((i) => {
            const Icon = categoryIcon(i.category)
            const VIcon = visIcon[i.visibility]
            const pct = i.totalQuantity ? Math.round((i.availableQuantity / i.totalQuantity) * 100) : 0
            const out = i.availableQuantity === 0 && !i.useRateCalendar
            return (
              <article key={i.id} className="tg-inv-row card" data-inv-row={i.id}>
                <div className="grid gap-3 px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_150px_140px_auto] md:items-center md:gap-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-xl', i.status === 'Active' ? 'bg-brand-light text-brand' : 'bg-paper text-muted')}><Icon className="size-5" /></span>
                    <div className="min-w-0">
                      <Link to={`/app/inventory/${i.id}`} className="line-clamp-1 font-semibold text-deep hover:text-brand" title={i.title}>{i.title}</Link>
                      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                        <span className={cx('inline-flex items-center gap-1 font-semibold', i.status === 'Active' ? 'text-emerald-700' : i.status === 'Paused' ? 'text-amber-700' : 'text-muted')}><span className="size-1.5 rounded-full bg-current" />{STATUS_TEXT[i.status] ?? i.status}</span>
                        <span>·</span><span className="inline-flex items-center gap-1"><VIcon className="size-3" />{VISIBILITY_LABELS[i.visibility]}{i.visibility === 'SelectedAgents' ? ` (${i.selectedAgents.length})` : ''}</span>
                        <span>·</span><span>{CATEGORY_MAP[i.category].label}{(i.origin || i.destination) && `: ${[i.origin, i.destination].filter(Boolean).join(' → ')}`}</span>
                        <span>·</span><span>{date(i.startDate)}{i.endDate && i.endDate !== i.startDate ? ` – ${date(i.endDate)}` : ''}</span>
                        {i.apiDistribution && <><span>·</span><span>API</span></>}
                        {i.resale && <Badge tone={i.resale.chainOk ? 'blue' : 'red'}>{i.resale.chainOk ? `Resale · ${i.resale.supplierName}` : 'Resale · supply chain broken'}</Badge>}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-baseline gap-2 pl-13 md:block md:pl-0 md:text-right" title={`My agent ${money(i.prices.myAgent, i.currency)} · Handshake ${money(i.prices.handshake, i.currency)} · Open ${money(i.prices.open, i.currency)}`}>
                    <p className="font-bold whitespace-nowrap text-deep tabular-nums">{(i.useRateCalendar || i.resale) && <span className="text-xs font-normal text-muted">{i.resale ? 'cost ' : 'from '}</span>}{money(i.netPrice, i.currency)}<span className="text-xs font-normal text-muted"> /{i.unit}{i.isPerNight ? (i.category === 'Car' ? '/day' : '/night') : ''}</span></p>
                    <p className="text-[11px] text-muted">{i.bookingMode === 'Online' ? 'Instant confirm' : 'Seller confirms'}</p>
                  </div>
                  <div className="pl-13 md:pl-0">
                    <div className="flex justify-between gap-2 text-xs"><span className="font-semibold tabular-nums">{i.availableQuantity} left</span>{i.lowStock && <span className="font-semibold text-red-700">{out ? 'Sold out' : 'Low'}</span>}</div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-paper"><div className={cx('h-full rounded-full', out ? 'bg-red-500' : i.lowStock ? 'bg-accent' : 'bg-emerald-500')} style={{ width: `${pct}%` }} /></div>
                    <p className="mt-1 truncate text-[11px] text-muted">of {i.totalQuantity} · {plural(i.bookingsCount, 'booking')}{!!i.blockedQuantity && <span className="text-amber-700" data-blocked-count> · {i.blockedQuantity} blocked</span>}</p>
                  </div>
                  <div className="pl-13 md:pl-0">{phoneActions(i)}</div>
                </div>
              </article>
            )
          })}
        </div>
      )}
      <div className="mt-6"><ShowOnHomeToggle /></div>
      {seats != null && <SeatsModal inventoryId={seats} onClose={() => setSeats(null)} />}
    </>
  )
}
