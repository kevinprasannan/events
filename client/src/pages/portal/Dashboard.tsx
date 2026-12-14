import { CRM_ON, HANDSHAKES_ON, PULSE_ON, featureOn } from '../../lib/products'
import { GettingStarted } from '../../components/Tours'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, ChartLine, CreditCard, Crown, Globe, Handshake, IndianRupee, Package, ReceiptText, ScanLine, Search, Sparkles, Store, Ticket, TrendingUp, Users, Wallet } from 'lucide-react'
import { InvHero, heroBtnGold } from '../../components/InventoryChrome'
import { useAuth } from '../../auth/AuthContext'
import { api } from '../../lib/api'
import { PLAN_NAMES, money, plural, planName } from '../../lib/format'
import { planRank, type Dashboard as DashboardData } from '../../lib/types'
import { Badge, ButtonLink, Card, Notice, Spinner, Stat, Tabs } from '../../components/ui'
import { SalesPulse } from '../../components/SalesPulse'
import { BookingTable } from './Bookings'
import { DealsStrip } from '../../components/Deals'
import { TodoCard } from './Todo'
import { AccountManagerCard } from '../../components/Onboarding'
import { InterestNudge } from '../../components/SignupInterest'
import { DealFeed } from '../../components/Announcements'
import { BusinessTypePrompt, businessLabel, isOrganiserSide } from '../../components/BusinessType'

export default function Dashboard() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = PULSE_ON && params.get('tab') === 'pulse' ? 'pulse' : 'overview'
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<DashboardData>('/dashboard') })
  if (!user) return null
  const seller = planRank(user.plan) >= 2
  const h = new Date().getHours()
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' })
  // Business type (phase 4): organisers, venues and promoters start from their events, website and gate; agencies from search and resale.
  const organiser = isOrganiserSide(user.businessType)
  // No handshakes (14 Dec 2026): every account works from its own events, website and gate; screens that are switched off are left out.
  const quick = (!HANDSHAKES_ON && seller ? [
    { to: '/app/inventory', label: 'My events', icon: Package },
    { to: '/app/sales', label: 'Sales', icon: ReceiptText, badge: data?.pendingSales },
    { to: '/app/websites', label: 'My website', icon: Globe },
    { to: '/app/events/checkin', label: 'Gate check-in', icon: ScanLine },
    { to: '/app/customers', label: 'Customers', icon: Users },
    { to: '/app/platform-fees', label: 'Platform fees', icon: Wallet },
  ] : !HANDSHAKES_ON ? [
    { to: '/app/plans', label: 'Plans', icon: Crown },
    { to: '/app/profile', label: 'My profile', icon: Users },
  ] : organiser && seller ? [
    { to: '/app/inventory', label: 'My events', icon: Package },
    { to: '/app/sales', label: 'Sales', icon: ReceiptText, badge: data?.pendingSales },
    { to: '/app/websites', label: 'My website', icon: Globe },
    { to: '/app/events/checkin', label: 'Gate check-in', icon: ScanLine },
    { to: '/app/network', label: 'Partners', icon: Handshake },
    { to: '/app/payments', label: 'Payments', icon: Wallet, badge: data?.paymentsDue },
  ] : [
    { to: '/app/search', label: 'Search', icon: Search },
    { to: '/app/marketplace', label: 'Explore', icon: Store },
    seller ? { to: '/app/sales', label: 'Sales', icon: ReceiptText, badge: data?.pendingSales } : { to: '/app/trips', label: 'My bookings', icon: Ticket },
    seller ? { to: '/app/inventory', label: 'Inventory', icon: Package } : { to: '/app/upcoming', label: 'Upcoming', icon: CalendarClock },
    ...(CRM_ON ? [{ to: '/app/crm', label: 'CRM', icon: Users }] : []),
    { to: '/app/payments', label: 'Payments', icon: Wallet, badge: data?.paymentsDue },
  ]).filter((q) => featureOn(q.to))

  return (
    <>
      <InvHero eyebrow={today} title={`${greet}, ${user.firstName}`} Icon={Sparkles}
        subtitle={<>{user.agencyName}{user.businessType ? ` · ${businessLabel(user.businessType)}` : ''} · <span className="font-semibold text-accent">{PLAN_NAMES[user.plan]}</span> plan</>}
        right={seller ? <Link to="/app/inventory/new" className={heroBtnGold}><Package className="size-4" /> {organiser ? 'Add an event' : 'Add inventory'}</Link> : <Link to="/app/plans" className={heroBtnGold}><Crown className="size-4" /> See plans</Link>}>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" data-dash-quick>
          {quick.map((q) => (
            <Link key={q.to} to={q.to} className="group flex flex-col items-center gap-1.5 rounded-xl bg-white/[.06] px-2 py-3 text-center ring-1 ring-white/10 transition-colors hover:bg-white/[.12]">
              <span className="relative flex size-9 items-center justify-center rounded-lg bg-white/10 text-accent transition-transform group-hover:-translate-y-0.5"><q.icon className="size-[18px]" />{!!q.badge && <span className="absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-rose-500 px-1 text-[10px] leading-4 font-bold text-white">{q.badge}</span>}</span>
              <span className="text-xs font-semibold text-white/85">{q.label}</span>
            </Link>
          ))}
        </div>
      </InvHero>

      {/* Sales pulse (owner, 26 Nov 2026): a tab here and its own page (/app/sales-pulse). */}
      {PULSE_ON && <Tabs value={tab} onChange={(v) => setParams(v === 'pulse' ? { tab: 'pulse' } : {}, { replace: true })} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'pulse', label: 'Sales pulse' }]} />}
      {tab === 'pulse' ? <SalesPulse scope="agency" canSell={seller} /> : <div className="flex flex-col" data-dash>
      {/* Phones (27 Nov 2026, design review): "Action needed", the to-do and the figures first; Getting started is one row further down. */}
      <div className="mb-6 max-sm:order-2"><BusinessTypePrompt /></div>
      <div className="max-sm:order-3"><InterestNudge /></div>
      <div className="max-sm:order-4"><GettingStarted /></div>
      <div className="max-sm:order-5"><AccountManagerCard compact /></div>
      {HANDSHAKES_ON && <div className="max-sm:order-3"><DealFeed className="mb-6" /></div>}

      {params.get('welcome') && (
        <div className="mb-6">
          <Notice tone="green">
            Your agent account is ready. You can browse and buy from the network now. To add and sell your own inventory, <Link to="/app/plans" className="font-semibold underline">upgrade your plan</Link>.
          </Notice>
        </div>
      )}

      {isLoading || !data ? <Spinner /> : (
        <div className="contents sm:block sm:space-y-6">
          {(data.pendingSales > 0 || (HANDSHAKES_ON && (data.pendingHandshakes > 0 || data.cancellationRequests > 0 || data.paymentsDue > 0))) && (
            <div className="max-sm:order-1 max-sm:mb-4" data-dash-action><Notice tone="amber">
              <span className="font-semibold">Action needed:</span>{' '}
              {[
                HANDSHAKES_ON && data.pendingHandshakes > 0 && <Link key="h" to="/app/network" className="underline">{plural(data.pendingHandshakes, 'handshake request')}</Link>,
                data.pendingSales > 0 && <Link key="s" to="/app/sales" className="underline">{plural(data.pendingSales, 'booking request')} to handle</Link>,
                HANDSHAKES_ON && data.cancellationRequests > 0 && <Link key="c" to="/app/cancellations" className="underline">{plural(data.cancellationRequests, 'cancellation request')}</Link>,
                HANDSHAKES_ON && data.paymentsDue > 0 && <Link key="p" to="/app/trips" className="underline">{plural(data.paymentsDue, 'payment')} requested by sellers</Link>,
              ].filter(Boolean).reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ' · ', el] : [el]), [])}
            </Notice></div>
          )}

          <div className="max-sm:order-2 max-sm:mb-4 empty:hidden" data-dash-todo><TodoCard /></div>
          {HANDSHAKES_ON && <div className="max-sm:order-6 max-sm:mb-6"><DealsStrip /></div>}
          {HANDSHAKES_ON && <div className="max-sm:order-3 max-sm:mb-6" data-dash-kpi>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-deep"><span className="h-4 w-1 rounded-full bg-accent" />As a buyer</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Marketplace listings" value={data.marketplaceListings} icon={<Store className="size-5" />} to="/app/marketplace" />
              <Stat label="Connected suppliers" value={data.suppliers} icon={<Handshake className="size-5" />} to="/app/network" />
              <Stat label="Upcoming events" value={data.upcomingTrips} icon={<CalendarClock className="size-5" />} to="/app/upcoming" />
              <Stat label="Credit available" value={money(data.creditAvailable)} hint={`Used ${money(data.creditUsed)}`} icon={<CreditCard className="size-5" />} />
            </div>
          </div>}

          {seller && (
            <div className="max-sm:order-3 max-sm:mb-6">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-deep"><span className="h-4 w-1 rounded-full bg-accent" />{HANDSHAKES_ON ? 'As a seller' : 'Your events'}</h2>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="My inventory" value={data.myInventory} hint={`${data.myActiveInventory} active`} icon={<Package className="size-5" />} to="/app/inventory" />
                {HANDSHAKES_ON && <Stat label="Connected buyers" value={data.buyers} icon={<Users className="size-5" />} to="/app/network?tab=buyers" />}
                <Stat label="Sales value" value={money(data.salesValue)} hint={HANDSHAKES_ON ? `Markup earned ${money(data.markupEarned)}` : undefined} icon={<TrendingUp className="size-5" />} to="/app/sales" />
                {HANDSHAKES_ON && <Stat label="Receivables" value={money(data.receivables)} hint="Outstanding credit from buyers" icon={<Wallet className="size-5" />} />}
              </div>
              {data.stockAlerts?.length > 0 && (
                <Card className="mt-4" title={<span className="flex items-center gap-2"><AlertTriangle className="size-4 text-amber-600" /> Stock alerts</span>}>
                  <ul className="divide-y divide-line">
                    {data.stockAlerts.map((a) => {
                      const out = !a.useRateCalendar && a.available === 0
                      return (
                        <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                          <div className="min-w-0">
                            <Link to={`/app/inventory/${a.id}/performance`} className="font-semibold hover:text-brand">{a.title}</Link>
                            <p className="text-xs text-muted">{a.useRateCalendar ? `${a.lowDates} date${a.lowDates === 1 ? '' : 's'} running short` : out ? `Sold out (${a.total} ${a.unit}s)` : `Only ${a.available} of ${a.total} ${a.unit}s left`}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge tone={out ? 'red' : 'amber'}>{out ? 'Sold out' : 'Low stock'}</Badge>
                            <Link to={`/app/inventory/${a.id}/performance`} className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"><ChartLine className="size-4" /> Break-even</Link>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </Card>
              )}
            </div>
          )}

          {!seller && (
            <Card className="max-sm:order-7 max-sm:mb-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <IndianRupee className="size-8 rounded-lg bg-accent-light p-1.5 text-accent" />
                  <div>
                    <p className="font-semibold">Have your own inventory?</p>
                    <p className="text-sm text-muted">Upgrade to {planName('BasicPlus')} to list your own events and get your own event website, then share them with partners or the whole network.</p>
                  </div>
                </div>
                <ButtonLink to="/app/plans" variant="accent">View plans</ButtonLink>
              </div>
            </Card>
          )}

          <Card title={<span className="flex items-center gap-2"><ReceiptText className="size-4" /> Recent bookings</span>} className="overflow-hidden max-sm:order-8">
            <div className="-m-5">
              <BookingTable bookings={data.recentBookings} empty={HANDSHAKES_ON ? 'No bookings yet. Browse the network to make your first booking.' : 'No bookings yet. Tickets your customers buy show here.'} bare />
            </div>
          </Card>
        </div>
      )}
      </div>}
    </>
  )
}
