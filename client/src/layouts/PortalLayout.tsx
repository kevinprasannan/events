import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { pageOn, featureOn, HANDSHAKES_ON } from '../lib/products'
import { useIdleLogout } from '../components/IdleLogout'
import { alertBox } from '../components/Dialogs'
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { areaOfRoute, levelOfRoute, useAccess } from '../lib/access'
import { useQuery } from '@tanstack/react-query'
import {
  BadgePercent, BarChart3, Timer, MapPinned, BookOpen, Globe, Ticket, Wallet, IndianRupee, CalendarClock, Crown, Handshake, Headphones, LayoutDashboard, Lock, LogOut,
  History, Menu, Package, UserCog, Receipt, ReceiptText, ShieldCheck, MessageSquareReply, PencilLine, MessageSquareWarning, Store, User as UserIcon, Users, X, XCircle, type LucideIcon,
  Waypoints, Gift, HandCoins, ChevronDown, Search, KanbanSquare, Radar , Palette , Activity, UsersRound, MessageSquarePlus, Compass, FilePlus2, Settings as SettingsIcon, PanelLeftClose, PanelLeftOpen, Calculator, HeartPulse, ShieldAlert, Coins, TrendingUp, UserRoundCheck, Crosshair, Plug, Eye, Megaphone, LayoutGrid, Puzzle , Rocket, ClipboardCheck } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { api } from '../lib/api'
import { PLAN_NAMES } from '../lib/format'

const STAFF_ROLE = { Manager: 'Manager', Staff: 'Staff', ReadOnly: 'Read-only' } as const
import { planRank, type Dashboard, type PlanTier } from '../lib/types'
import { PlanExpiryBanner } from '../components/Subscriptions'
import { TodoChecklist } from '../components/TodoChecklist'
import { LookWarningBanner } from '../components/LookWarning'
import { ActingBanner, SwitchAgencyMenu } from '../components/SwitchAgency'
import { Button, Modal, PageTag, Spinner, cx } from '../components/ui'
import { SECTION_SIDE, SIDE, SIDE_TEXT, SideChip, pageSide } from '../components/BookingSide'
import { Logo } from './PublicLayout'
import { NotificationBell } from '../components/NotificationBell'
import { CelebrationButton } from '../components/Celebrations'
import { GuideButton, TourAutoStart } from '../components/Tours'
import { InstallBar, InstallMenuButton, useMainApp } from '../components/InstallApp'
import { LastLoginNote } from '../components/LastLogin'
import { AdminAssistant } from '../components/AdminAssistant'
import { PayAssistant } from '../components/PayAssistant'
import { ZoomControl, MenuLayoutSwitch, useAppearance, useApplyAppearance } from '../components/MenuLayout'
import { hubLinks } from '../pages/portal/SettingsHub'
import { isOrganiserSide } from '../components/BusinessType'

interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean; minPlan?: PlanTier; badge?: number; superOnly?: boolean }
interface NavSection { section: string; items: NavItem[] }

// Menu groups the user folded away, remembered per browser (admin and agent menus separately).
function readClosed(key: string): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {} } catch { return {} }
}

function isActivePath(pathname: string, it: NavItem) {
  return it.end ? pathname === it.to : pathname === it.to || pathname.startsWith(it.to + '/')
}

export default function PortalLayout({ admin = false }: { admin?: boolean }) {
  const { user, loading, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [find, setFind] = useState('')
  const closedKey = admin ? 'm4t.nav.closed.admin' : 'm4t.nav.closed.agent'
  const [closed, setClosed] = useState<Record<string, boolean>>(() => readClosed(closedKey))
  // Left menu shrunk to icons only (owner, 25 Nov 2026: "left layout menu hide, I mean shrink and open"); remembered per browser.
  const [narrow, setNarrow] = useState(() => { try { return localStorage.getItem('m4t.nav.mini') === '1' } catch { return false } })
  const setNarrowKeep = (v: boolean) => { setNarrow(v); try { localStorage.setItem('m4t.nav.mini', v ? '1' : '0') } catch { /* private window */ } }
  const loc = useLocation()
  const side = admin ? null : pageSide(loc.pathname)
  const nav = useNavigate()
  useMainApp()
  // Admins are logged out after 30 minutes without activity (VAPT, 25 Nov 2026).
  const idleOut = useCallback(() => { signOut('idle'); nav('/'); void alertBox('You were logged out after 30 minutes without activity. Please log in again.', { title: 'Logged out' }) }, [signOut, nav])
  useIdleLogout(user?.role === 'Admin', 30, idleOut)
  const look = useAppearance()
  useApplyAppearance(look.value)
  const layout = look.value.menuLayout
  const choose = (v: typeof layout) => look.set({ menuLayout: v })
  const top = layout === 'top'
  // Top menu bar: which drop-down is open (closes on page change and on a click outside).
  const [drop, setDrop] = useState<string | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const accRef = useRef<HTMLDivElement>(null)
  // A short grace time before a hover menu closes, so moving the mouse diagonally to an item (e.g. the Settings gear menu, which opens to the left) doesn't close it.
  const closeTimer = useRef<number | undefined>(undefined)
  const setRef = useRef<HTMLDivElement>(null) // the Settings gear menu (a click inside it must not close it before the link opens)
  useEffect(() => { setDrop(null) }, [loc.pathname])
  useEffect(() => {
    if (!drop) return
    const onDown = (e: MouseEvent) => { const t = e.target as Node; if (!barRef.current?.contains(t) && !accRef.current?.contains(t) && !setRef.current?.contains(t)) setDrop(null) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrop(null) }
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [drop])

  const { data: dash } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<Dashboard>('/dashboard'),
    enabled: !!user && !admin,
    refetchInterval: 60_000,
  })
  const { data: crm } = useQuery({
    queryKey: ['crm', 'summary'],
    queryFn: () => api.get<{ open: number; overdue: number; dueToday: number }>('/crm/summary'),
    enabled: !!user && !admin,
    refetchInterval: 60_000,
  })

  // Roles & screen access: a custom role hides Off screens and marks View-only ones (built-in roles: nothing changes).
  const { data: access } = useAccess(!!user)

  const { data: pay } = useQuery({
    queryKey: ['payfollow', 'summary'],
    queryFn: () => api.get<{ collectOverdue: number; collectProofs: number; payOverdue: number; payWeek: number; payConfirm?: number }>('/payfollow/summary'),
    enabled: !!user && !admin,
    refetchInterval: 120_000,
  })


  if (loading) return <Spinner />
  if (!user) return <Navigate to="/" replace state={{ from: loc.pathname }} />
  if (user.role === 'Advertiser') return <Navigate to="/ads" replace />
  if (admin && user.role !== 'Admin') return <Navigate to="/app" replace />
  // Admin login = admin work only (owner, 25 Nov 2026: "admin login no need agent portal, admin does admin job only"): an admin never sees the
  // agent portal; to look at agency content a Super admin uses "Switch to agency" (that token is the agency's, so it is not an Admin here).
  if (!admin && user.role === 'Admin') return <Navigate to={loc.pathname.startsWith('/app/profile') ? '/admin/profile' : loc.pathname.startsWith('/app/todo') ? '/admin/todo' : '/admin'} replace />
  // Features switched off for now (14 Dec 2026, lib/products.ts FEATURES_OFF): their addresses go back to the dashboard.
  if (!featureOn(loc.pathname)) return <Navigate to={admin ? '/admin' : '/app'} replace />

  const toggle = (section: string) => setClosed((c) => {
    const next = { ...c, [section]: !c[section] }
    try { localStorage.setItem(closedKey, JSON.stringify(next)) } catch { /* private window */ }
    return next
  })

  const agentNav: NavSection[] = [
    { section: 'Overview', items: [
      { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/app/sales-pulse', label: 'Sales pulse', icon: TrendingUp },
      { to: '/app/targets', label: 'Sales targets', icon: Crosshair },
      { to: '/app/crm', label: 'CRM', icon: KanbanSquare, badge: (crm?.overdue ?? 0) + (crm?.dueToday ?? 0) },
    ] },
    { section: 'Search & book', items: [
      { to: '/app/marketplace', label: 'Explore', icon: Store },
      { to: '/app/search', label: 'Search', icon: Search },
      { to: '/app/product-requests', label: 'Product requests', icon: MessageSquarePlus },
      { to: '/app/suppliers', label: 'Suppliers', icon: Users },
      { to: '/app/tickets', label: 'Ticket resale', icon: Ticket },
    ] },
    { section: 'My bookings', items: [
      { to: '/app/trips', label: 'My Tickets', icon: Ticket },
      { to: '/app/upcoming', label: 'Upcoming Events', icon: CalendarClock },
      { to: '/app/before-travel', label: 'Before the event', icon: ClipboardCheck },
      { to: '/app/cancellations', label: 'My Cancellations', icon: XCircle, badge: dash?.cancellationRequests },
      { to: '/app/customers', label: 'Customers', icon: UsersRound },
      { to: '/app/supplier-requests', label: 'Requests to suppliers', icon: MessageSquareReply },
    ] },
    { section: 'My inventory', items: [
      { to: '/app/inventory', label: 'My events', icon: Package, minPlan: 'BasicPlus' },
      { to: '/app/sales', label: 'Sales', icon: ReceiptText, minPlan: 'BasicPlus', badge: dash?.pendingSales },
      { to: '/app/duty-of-care', label: 'Duty of care', icon: ShieldCheck, minPlan: 'BasicPlus' },
      { to: '/app/manual-booking', label: 'Manual booking', icon: FilePlus2, minPlan: 'BasicPlus' },
      { to: '/app/offers', label: 'Offers & vouchers', icon: BadgePercent, minPlan: 'BasicPlus' },
      { to: '/app/gift-cards', label: 'Coupons & vouchers', icon: Gift },
      { to: '/app/announcements', label: 'Deal announcements', icon: Megaphone, minPlan: 'BasicPlus' },
    ] },
    { section: 'Network & channels', items: [
      { to: '/app/network', label: 'Handshakes', icon: Handshake, badge: dash?.pendingHandshakes, end: true },
      { to: '/app/websites', label: 'My websites', icon: Globe },
      { to: '/app/network/api', label: 'API & partners', icon: Plug },
    ] },
    { section: 'Money', items: [
      { to: '/app/payments', label: 'Payments follow-up', icon: HandCoins, badge: (pay?.collectOverdue ?? 0) + (pay?.collectProofs ?? 0) + (pay?.payOverdue ?? 0) + (pay?.payConfirm ?? 0) },
      { to: '/app/platform-fees', label: 'Platform fees', icon: Receipt },
      { to: '/app/price-service', label: 'Wallet & Services', icon: Wallet },
      { to: '/app/addons', label: 'My add-ons', icon: Puzzle },
      { to: '/app/accounts', label: 'Accounts', icon: Calculator },
    ] },
    { section: 'Help', items: [
      { to: '/app/complaints', label: 'Complaints (technical)', icon: MessageSquareWarning },
      { to: '/app/support', label: 'Support', icon: Headphones },
      { to: '/app/tours', label: 'Guided tours', icon: Compass },
    ] },
    { section: 'Account', items: [
      { to: '/app/plans', label: 'Plans & Status', icon: Crown },
      { to: '/app/productivity', label: 'Productivity', icon: Activity },
    ] },
    // Settings (owner, 25 Nov 2026: Appearance hidden under Account for agencies, under System in admin's top bar: "not feel good"):
    // one gear button at the top right for both, next to the bell; in the side menu it is its own section.
    // Settings & integrations (owner, 25 Nov 2026, from the manager: "too many integrations ... can't go here and there"): one page with every
    // setup screen (WhatsApp alerts, email, staff, gateways, portal, APIs ...); the menu keeps only the most used ones.
    { section: 'Settings', items: [
      { to: '/app/settings', label: 'All settings', icon: SettingsIcon },
      { to: '/app/profile', label: 'My Profile', icon: UserIcon },
      { to: '/app/appearance', label: 'Appearance', icon: Palette },
      { to: '/app/currency', label: 'Currency & ROE', icon: Coins },
    ] },
  ]

  const adminNav: NavSection[] = [
    { section: 'Overview', items: [
      { to: '/admin', label: 'Overview', icon: BarChart3, end: true },
      { to: '/admin/sales-pulse', label: 'Sales pulse', icon: TrendingUp },
      { to: '/admin/targets', label: 'Sales targets', icon: Crosshair },
      { to: '/admin/crm', label: 'CRM usage', icon: KanbanSquare },
      { to: '/admin/live-monitor', label: 'Live Monitor', icon: Radar },
      // Server, load and access security: Super admins only (owner, 26 Nov 2026).
      { to: '/admin/health', label: 'Health monitor', icon: HeartPulse, superOnly: true },
      { to: '/admin/access-security', label: 'Access & IP security', icon: ShieldAlert, superOnly: true },
      { to: '/admin/network', label: 'Network', icon: Waypoints },
      { to: '/admin/inventory-map', label: 'Inventory map', icon: MapPinned },
      { to: '/admin/audit', label: 'Audit Log', icon: History },
    ] },
    { section: 'Agents & plans', items: [
      { to: '/admin/agents', label: 'Agents', icon: Users },
      { to: '/admin/plan-requests', label: 'Plan Requests', icon: Crown },
      { to: '/admin/productivity', label: 'User productivity', icon: Activity },
      { to: '/admin/onboarding', label: 'Account managers', icon: UserRoundCheck },
      { to: '/admin/signup-interest', label: 'Sign-up interest', icon: Rocket },
      { to: '/admin/agency-usage', label: 'Agency usage', icon: LayoutGrid },
    ] },
    { section: 'Listings & rules', items: [
      { to: '/admin/inventory', label: 'Events', icon: Package },
      { to: '/admin/bookings', label: 'Bookings', icon: BookOpen },
      { to: '/admin/corrections', label: 'Booking corrections', icon: PencilLine },
      { to: '/admin/before-travel', label: 'Before the event', icon: ClipboardCheck },
      { to: '/admin/product-requests', label: 'Product requests', icon: MessageSquarePlus },
      { to: '/admin/insurance', label: 'Insurance licences', icon: ShieldCheck },
      { to: '/admin/tickets', label: 'Ticket Resale', icon: Ticket },
      { to: '/admin/product-health', label: 'Content health', icon: Activity },
    ] },
    { section: 'Quality & support', items: [
      { to: '/admin/escalation', label: 'Complaints & SLA', icon: MessageSquareWarning },
      { to: '/admin/sla', label: 'SLA & Reviews', icon: Timer },
      { to: '/admin/trust', label: 'Supplier Trust', icon: ShieldCheck },
      { to: '/admin/support', label: 'Support & Contact', icon: Headphones },
    ] },
    { section: 'Money', items: [
      { to: '/admin/payments', label: 'Payments & Payouts', icon: IndianRupee },
      { to: '/admin/platform-fees', label: 'Platform Fees', icon: Receipt },
      { to: '/admin/accounts', label: 'Accounts', icon: Calculator },
    ] },
    // Settings & integrations (owner, 25 Nov 2026, from the manager: "too many integrations: products, payment, AI tokens, WhatsApp, email,
    // billing ... can't go here and there, especially on admin"): every setup screen (keys, fees, AI, WhatsApp, price APIs, rules, website ...)
    // opens from one page; the menu keeps the daily work above.
    { section: 'Settings', items: [
      { to: '/admin/settings', label: 'All settings', icon: SettingsIcon },
      { to: '/admin/appearance', label: 'Appearance', icon: Palette },
      { to: '/admin/team', label: 'Admin Team', icon: UserCog },
    ] },
    { section: 'Account', items: [
      { to: '/admin/profile', label: 'My Profile', icon: UserIcon },
    ] },
  ]

  // Super admin only items (Health monitor, Access & IP security) are left out for Finance / Support / Read-only admins.
  const isSuper = user.role === 'Admin' && (!user.adminRole || user.adminRole === 'SuperAdmin')
  for (const sec of adminNav) sec.items = sec.items.filter((it) => !it.superOnly || isSuper)
  // Pages of products that are off (lib/products.ts) are left out of the menus.
  // Business type (EventGaruda phase 4): organisers, venues and promoters see their own events first, agencies search & book first.
  if (isOrganiserSide(user?.businessType)) {
    const i = agentNav.findIndex((x) => x.section === 'My inventory')
    if (i > 1) agentNav.splice(1, 0, ...agentNav.splice(i, 1))
  }
  for (const sec of [...adminNav, ...agentNav]) sec.items = sec.items.filter((it) => pageOn(it.to))
  if (access?.custom) for (const sec of [...adminNav, ...agentNav]) sec.items = sec.items.filter((it) => levelOfRoute(access, it.to) !== 'Off')
  const pageArea = areaOfRoute(access, loc.pathname)
  const pageLevel = pageArea ? (access?.levels[pageArea.key] ?? 'Off') : 'Full'
  const q = find.trim().toLowerCase()
  // Pages that open from Settings & integrations, not from the menu: "Find a page" lists them too, and "All settings" is marked while one is open.
  const navAll = (admin ? adminNav : agentNav).flatMap((s) => s.items)
  const hubTo = admin ? '/admin/settings' : '/app/settings'
  const hubOnly = hubLinks(admin).filter((h, i, a) => !navAll.some((it) => it.to === h.path) && a.findIndex((x) => x.path === h.path) === i && levelOfRoute(access, h.path) !== 'Off')
  const inHub = !navAll.some((it) => isActivePath(loc.pathname, it)) && hubOnly.some((h) => loc.pathname === h.path || loc.pathname.startsWith(h.path + '/'))
  const markHub = (it: NavItem, isActive: boolean) => isActive || (it.to === hubTo && inHub)
  const hubHits: NavItem[] = q ? hubOnly.filter((h) => `${h.label} ${h.words}`.toLowerCase().includes(q)).map((h) => ({ to: h.to, label: h.label, icon: h.icon, minPlan: h.minPlan })) : []
  const sections = [...(admin ? adminNav : agentNav), ...(hubHits.length ? [{ section: 'All settings', items: hubHits }] : [])]
    .map((s) => ({ ...s, items: q && s.section !== 'All settings' ? s.items.filter((it) => it.label.toLowerCase().includes(q) || s.section.toLowerCase().includes(q)) : s.items }))
    .filter((s) => s.items.length > 0)

  // Bottom tabs on phones (4 + Menu).
  const allItems = (admin ? adminNav : agentNav).flatMap((s) => s.items)
  const tabs: NavItem[] = admin
    ? [{ to: '/admin', label: 'Overview', icon: BarChart3, end: true }, ...(featureOn('/admin/live-monitor') ? [{ to: '/admin/live-monitor', label: 'Live', icon: Radar }] : [{ to: '/admin/inventory', label: 'Events', icon: Package }]), { to: '/admin/agents', label: 'Agents', icon: Users }, { to: '/admin/bookings', label: 'Bookings', icon: BookOpen }]
    : !HANDSHAKES_ON
      // No handshakes (14 Dec 2026): nothing to search or buy from other agencies; the organiser's own work instead.
      ? [{ to: '/app', label: 'Home', icon: LayoutDashboard, end: true }, { to: '/app/inventory', label: 'Events', icon: Package },
        { to: '/app/sales', label: 'Sales', icon: ReceiptText, badge: dash?.pendingSales }, { to: '/app/websites', label: 'Website', icon: Globe }]
      : [{ to: '/app', label: 'Home', icon: LayoutDashboard, end: true }, { to: '/app/search', label: 'Search', icon: Search }, { to: '/app/marketplace', label: 'Explore', icon: Store },
      planRank(user.plan) >= planRank('BasicPlus') ? { to: '/app/sales', label: 'Sales', icon: ReceiptText, badge: dash?.pendingSales } : { to: '/app/trips', label: 'Tickets', icon: Ticket }]
  if (access?.custom) tabs.splice(0, tabs.length, ...tabs.filter((t) => levelOfRoute(access, t.to) !== 'Off'))
  const menuBadge = allItems.filter((it) => !tabs.some((t) => t.to === it.to)).reduce((n, it) => n + (it.badge ?? 0), 0)

  const sidebarFor = (mini: boolean) => (
    <nav className="tg-side flex h-full flex-col" data-side-menu={mini ? 'mini' : 'full'}>
      {mini ? (
        <div className="flex justify-center px-2 py-4">
          <button onClick={() => setNarrowKeep(false)} className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white" title="Open the menu" aria-label="Open the menu" data-side-toggle><PanelLeftOpen className="size-5" /></button>
        </div>
      ) : (
        <div className="flex items-center justify-between px-4 py-4">
          <Link to="/" className="min-w-0 rounded-xl bg-white px-2.5 py-1.5 shadow-sm"><Logo className="h-8 max-w-[165px]" /></Link>
          <button className="rounded p-1 text-white/80 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
          <button onClick={() => setNarrowKeep(true)} className="hidden rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white lg:block" title="Shrink the menu" aria-label="Shrink the menu" data-side-toggle><PanelLeftClose className="size-5" /></button>
        </div>
      )}
      {!mini && <>
      <div className="mx-3 mb-3 flex items-center gap-2.5 rounded-xl bg-white/[.07] px-3 py-2.5 ring-1 ring-white/10"><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-sm font-extrabold text-deep">{(user.agencyName || '?').trim().slice(0, 1).toUpperCase()}</span><div className="min-w-0">
        <p className="truncate text-sm font-semibold text-white">{user.agencyName}</p>
        <p className="flex items-center gap-1 text-xs text-accent">
          {user.role === 'Admin' ? <><ShieldCheck className="size-3.5" /> Administrator</> : <><Crown className="size-3.5" /> {PLAN_NAMES[user.plan]}</>}
        </p>
        {user.staff && <p className="mt-1 flex items-center gap-1 truncate text-xs text-white/70"><UsersRound className="size-3.5 shrink-0" /> {user.staff.name} · {access?.custom ? access.roleName : STAFF_ROLE[user.staff.role]}</p>}
      </div></div>
      <div className="mx-3 mb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-white/50" />
          <input
            value={find}
            onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setFind('') }}
            placeholder="Find a page"
            aria-label="Find a page in the menu"
            className="w-full rounded-lg border border-white/15 bg-white/10 py-1.5 pr-7 pl-8 text-sm text-white outline-none placeholder:text-white/45 focus:border-accent"
          />
          {find && <button onClick={() => setFind('')} className="absolute top-1/2 right-2 -translate-y-1/2 text-white/60 hover:text-white" aria-label="Clear search"><X className="size-3.5" /></button>}
        </div>
      </div>
      </>}
      <div className={cx('flex-1 space-y-1 overflow-y-auto pb-4', mini ? 'no-scrollbar px-2' : 'px-3')}>
        {q && sections.length === 0 && <p className="px-3 py-2 text-sm text-white/60">No page matches "{find}".</p>}
        {sections.map((s) => {
          const single = s.section === 'Overview' && s.items.length === 1
          const hasActive = s.items.some((it) => isActivePath(loc.pathname, it))
          const badgeSum = s.items.reduce((n, it) => n + (it.badge ?? 0), 0)
          // A group stays open while searching, while it holds the current page, or unless the user folded it.
          const fixedOpen = !!q || single || hasActive
          const isOpen = mini || fixedOpen || !closed[s.section]
          return (
            <div key={s.section} className={cx('pt-1', mini && !single && 'mt-1 border-t border-white/10')}>
              {!single && !mini && (
                <button
                  onClick={() => !fixedOpen && toggle(s.section)}
                  data-tour-section={s.section}
                  aria-expanded={isOpen}
                  className={cx('mt-2 flex w-full items-center gap-1.5 rounded px-3 py-1 text-[11px] font-bold tracking-[.14em] text-white/45 uppercase', fixedOpen ? 'cursor-default' : 'hover:text-white')}
                >
                  {!admin && SECTION_SIDE[s.section] && <span className={cx('size-1.5 rounded-full bg-current', SIDE_TEXT[SECTION_SIDE[s.section]])} />}<span className="flex-1 text-left">{s.section}</span>
                  {!isOpen && badgeSum > 0 && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{badgeSum}</span>}
                  {!fixedOpen && <ChevronDown className={cx('size-3.5 transition-transform', !isOpen && '-rotate-90')} />}
                </button>
              )}
              {isOpen && s.items.map((it) => {
                const locked = it.minPlan && planRank(user.plan) < planRank(it.minPlan)
                return (
                  <NavLink
                    key={it.to}
                    to={locked ? '/app/plans' : it.to}
                    end={it.end}
                    onClick={() => { setOpen(false); setFind('') }}
                    className={({ isActive }) => cx(
                      'hx-nav flex items-center rounded-lg py-2 text-sm font-medium transition-colors',
                      mini ? 'relative justify-center px-0' : 'hx-nav-side gap-3 px-3',
                      markHub(it, isActive) && !locked ? 'bg-accent font-semibold text-deep shadow-[0_6px_18px_-8px_rgb(242_159_5/.7)]' : 'text-white/75 hover:bg-white/10 hover:text-white',
                      locked && 'opacity-60',
                    )}
                    title={locked ? `${it.label}: needs ${PLAN_NAMES[it.minPlan!]} plan` : mini ? it.label + (it.badge ? ` (${it.badge})` : '') : undefined}
                    aria-label={mini ? it.label : undefined}
                  >
                    <it.icon className={cx('shrink-0', mini ? 'size-[18px]' : 'size-4')} />
                    {mini ? (!locked && !!it.badge && <span className="absolute top-1 right-1.5 size-2 rounded-full bg-rose-500" />) : <>
                    <span className="flex-1">{it.label}</span>
                    {locked ? <Lock className="size-3.5" /> : !!it.badge && <span className="rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">{it.badge}</span>}
                    </>}
                  </NavLink>
                )
              })}
            </div>
          )
        })}
      </div>
      {mini ? (
        <div className="border-t border-white/10 p-2">
          <button onClick={() => setConfirmLogout(true)} title="Logout" aria-label="Logout" className="hx-nav flex w-full items-center justify-center rounded-lg py-2 text-white/60 hover:bg-white/10 hover:text-white"><LogOut className="size-4" /></button>
        </div>
      ) : (
      <div className="border-t border-white/10 p-3">
        <MenuLayoutSwitch layout={layout} onChange={choose} className="mb-2 px-1" />
        <InstallMenuButton className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-accent hover:bg-white/10" />
        <button onClick={() => setConfirmLogout(true)} className="hx-nav flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-white/60 hover:bg-white/10 hover:text-white">
          <LogOut className="size-4" /> Logout
        </button>
      </div>
      )}
    </nav>
  )

  // ---------- Top menu bar (computers) ----------
  const SHORT: Record<string, string> = { 'Network & channels': 'Network', 'Quality & support': 'Quality', 'Channels & APIs': 'Channels', 'Agents & plans': 'Agents', 'Search & book': 'Book', 'My inventory': 'Inventory' }
  const inAccount = (s: string) => s === 'Account' || s === 'Help'
  const itemLink = (it: NavItem, inDrop: boolean) => {
    const locked = it.minPlan && planRank(user.plan) < planRank(it.minPlan)
    return (
      <NavLink key={it.to} to={locked ? '/app/plans' : it.to} end={it.end} onClick={() => { setDrop(null); setFind('') }}
        title={locked ? `Needs ${PLAN_NAMES[it.minPlan!]} plan` : undefined}
        className={({ isActive }) => cx('hx-nav group flex items-center rounded-xl text-sm font-medium whitespace-nowrap transition-colors',
          inDrop ? 'gap-3 px-2.5 py-2' : 'tg-top-item relative px-2.5 py-2 xl:px-3',
          inDrop
            ? (markHub(it, isActive) && !locked ? 'bg-deep text-white' : 'text-ink/85 hover:bg-paper')
            : (markHub(it, isActive) && !locked ? 'tg-on text-deep font-semibold' : 'text-ink/75 hover:text-deep'),
          locked && 'opacity-60')}>
        {({ isActive }) => <>
          {inDrop && <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors', markHub(it, isActive) && !locked ? 'bg-accent text-deep' : 'bg-brand-light text-brand group-hover:bg-white')}><it.icon className="size-4" /></span>}
          <span className="flex-1">{it.label}</span>
          {locked ? <Lock className="size-3.5" /> : !!it.badge && <span className="rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">{it.badge}</span>}
        </>}
      </NavLink>
    )
  }
  /** The drop-down of one menu section: a navy title band and the pages as icon tiles (two columns when long). */
  const mega = (title: string, items: NavItem[]) => (
    <div className={items.length > 5 ? 'w-[34rem]' : 'w-72'}>
      <div className="mb-1.5 flex items-center justify-between rounded-xl bg-deep px-3.5 py-2.5 text-white">
        <span className="text-sm font-bold">{title}</span>
        <span className="text-[11px] font-semibold text-accent">{items.length} {items.length === 1 ? 'page' : 'pages'}</span>
      </div>
      <div className={cx('grid gap-0.5', items.length > 5 && 'grid-cols-2')}>{items.map((it) => itemLink(it, true))}</div>
    </div>
  )
  const panel = (key: string, label: ReactNode, active: boolean, badge: number, body: ReactNode, right = false, plain = false) => (
    <div key={key} className="relative" onMouseEnter={() => { window.clearTimeout(closeTimer.current); setDrop(key) }}
      onMouseLeave={() => { window.clearTimeout(closeTimer.current); closeTimer.current = window.setTimeout(() => setDrop((d) => (d === key ? null : d)), 300) }}>
      <button type="button" onClick={() => setDrop(key)} aria-expanded={drop === key} data-tour-section={key} aria-label={typeof label === 'string' ? undefined : key === 'find' ? 'Find a page' : key === 'Settings' ? 'Settings' : 'My account'}
        className={cx('flex items-center gap-1 rounded-lg text-sm font-medium whitespace-nowrap', plain ? 'p-1.5' : 'tg-top-item relative px-2.5 py-2 xl:px-3', plain ? (active ? 'text-brand' : 'text-ink/80 hover:bg-paper') : active ? 'tg-on font-semibold text-deep' : 'text-ink/75 hover:text-deep', drop === key && !plain && 'text-deep')}>
        {label}
        {badge > 0 && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{badge}</span>}
        {!plain && <ChevronDown className={cx('size-3.5 transition-transform', drop === key && 'rotate-180')} />}
      </button>
      {drop === key && (
        <div className={cx('absolute top-full z-50 pt-1', right ? 'right-0' : 'left-0')}>
          <div className="hx-pop max-h-[78vh] min-w-56 overflow-y-auto rounded-2xl border border-line-soft bg-white p-2 shadow-float">{body}</div>
        </div>
      )}
    </div>
  )
  const topSections = (admin ? adminNav : agentNav).filter((s) => !inAccount(s.section) && s.section !== 'Settings')
  const settingsItems = (admin ? adminNav : agentNav).find((s) => s.section === 'Settings')?.items ?? []
  const settingsMenu = top && settingsItems.length > 0 && (
    <div ref={setRef} className="hidden lg:block" data-settings-menu>
      {panel('Settings', <span className="hx-tip flex" data-tip="Settings"><SettingsIcon className="size-5" /></span>, settingsItems.some((it) => isActivePath(loc.pathname, it)) || inHub, 0, (
        <div className="w-60">
          <p className="px-3 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{admin ? 'Settings & system' : 'Settings'}</p>
          {settingsItems.map((it) => itemLink(it, true))}
        </div>
      ), true, true)}
    </div>
  )
  const allNav = (admin ? adminNav : agentNav).flatMap((s) => s.items)
  const findHits = q ? [...allNav.filter((it) => it.label.toLowerCase().includes(q)), ...hubHits].slice(0, 10) : []
  const topBar = (
    <div ref={barRef} className="ml-1 hidden min-w-0 items-center gap-0 lg:flex xl:ml-3 xl:gap-0.5">
      {topSections.map((s) => (s.section === 'Overview' && s.items.length <= 2) || s.items.length === 1
        ? s.items.map((it) => itemLink(it, false))
        : panel(s.section, SHORT[s.section] ?? s.section, s.items.some((it) => isActivePath(loc.pathname, it)), s.items.reduce((n, it) => n + (it.badge ?? 0), 0),
          mega(s.section, s.items)))}
      {panel('find', <Search className="size-4" />, false, 0, (
        <div className="w-64">
          <input autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a page" aria-label="Find a page"
            className="w-full rounded-lg border border-line px-3 py-1.5 text-sm outline-none focus:border-brand" />
          <div className="mt-1">{findHits.map((it) => itemLink(it, true))}{q && !findHits.length && <p className="px-3 py-2 text-sm text-muted">No page matches.</p>}</div>
        </div>
      ), false, true)}
    </div>
  )
  const accountItems = [
    // My Profile stays in the avatar menu too (people look for it there); in the side menu it is under Settings only.
    ...(!admin ? [{ to: '/app/profile', label: 'My Profile', icon: UserIcon } as NavItem] : []),
    ...(admin ? adminNav : agentNav).filter((s) => inAccount(s.section)).flatMap((s) => s.items),
  ]
  const accountMenu = (
    <div ref={accRef} className="hidden sm:block">
      {panel('account', (
        <span className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-full bg-brand text-xs font-bold text-on-brand">{user.staff ? user.staff.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase() : (user.firstName[0] ?? '') + (user.lastName[0] ?? '')}</span>
          <span className="hidden text-sm font-medium xl:inline">{user.staff ? user.staff.name.split(' ')[0] : user.firstName}</span>
        </span>
      ), accountItems.some((it) => isActivePath(loc.pathname, it)), accountItems.reduce((n, it) => n + (it.badge ?? 0), 0), (
        <div className="w-64">
          <div className="mb-1 rounded-lg bg-brand-light px-3 py-2">
            <p className="truncate text-sm font-semibold text-brand-dark">{user.agencyName}</p>
            <p className="text-xs text-brand">{user.role === 'Admin' ? 'Administrator' : PLAN_NAMES[user.plan]}</p>
            {user.staff && <p className="mt-0.5 text-xs text-brand-dark">Signed in as {user.staff.name} · {STAFF_ROLE[user.staff.role]}</p>}
          </div>
          {accountItems.map((it) => itemLink(it, true))}
          <div className="my-1.5 border-t border-line" />
          <MenuLayoutSwitch layout={layout} onChange={choose} className="px-2 py-1" />
          <InstallMenuButton className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-brand hover:bg-paper" />
          <button onClick={() => { setDrop(null); setConfirmLogout(true) }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-muted hover:bg-paper hover:text-ink"><LogOut className="size-4" /> Logout</button>
        </div>
      ), true, true)}
    </div>
  )

  // Model 2 (27 Nov 2026): a fresh wrapper per page so its blocks rise in once when the page opens.
  const routeKey = loc.pathname
  return (
    <div className={cx('m4t-app min-h-screen', !top && 'lg:grid lg:transition-[grid-template-columns] lg:duration-200', !top && (narrow ? 'lg:grid-cols-[64px_1fr]' : 'lg:grid-cols-[260px_1fr]'))}>
      {!top && <aside className="tg-aside sticky top-0 hidden h-screen overflow-hidden lg:block">{sidebarFor(narrow)}</aside>}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} />
          <aside className="tg-aside absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-xl">{sidebarFor(false)}</aside>
        </div>
      )}
      <div className="min-w-0">
        <header className={cx('sticky top-0 z-30 flex items-center gap-3 border-b bg-white/95 px-4 py-2 backdrop-blur sm:px-6', side ? SIDE[side].line : 'border-line')}>
          <button onClick={() => setOpen(true)} className="rounded p-1 lg:hidden" aria-label="Open menu" data-tour="menu"><Menu className="size-5" /></button>
          {top ? <Link to="/" className="shrink-0"><Logo className="m4t-logo h-8 max-w-[120px] sm:max-w-[200px]" /></Link> : <Logo className="m4t-logo h-8 max-w-[120px] sm:max-w-[170px] lg:hidden" />}
          {top && topBar}
          <div className="ml-auto flex items-center gap-0.5 pr-1 sm:gap-2 sm:pr-0">
            <SwitchAgencyMenu />
            {settingsMenu}
            <GuideButton admin={admin} />
            <ZoomControl />
            <CelebrationButton />
            <span data-tour="todo" className="contents"><TodoChecklist /></span>
            <span data-tour="bell" className="contents"><NotificationBell /></span>
            {top ? accountMenu : (
              <Link to={admin ? '/admin/profile' : '/app/profile'} className="hidden items-center gap-2 rounded-full py-1 pr-3 pl-1 hover:bg-paper sm:flex">
                <span className="flex size-8 items-center justify-center rounded-full bg-brand text-xs font-bold text-on-brand">
                  {(user.firstName[0] ?? '') + (user.lastName[0] ?? '')}
                </span>
                <span className="text-sm font-medium">{user.firstName}</span>
              </Link>
            )}
          </div>
        </header>
        <main className={cx('mx-auto max-w-7xl px-4 pt-5 pb-24 sm:px-6 lg:py-8', side && `${SIDE[side].cls} side-page`)}><InstallBar className="mb-4" /><ActingBanner />{!user.actingAdmin && <LastLoginNote admin={admin} />}{user.role !== 'Admin' && <PlanExpiryBanner />}<LookWarningBanner /><PageTag.Provider value={side ? <SideChip side={side} className="px-2.5 py-1 text-xs" /> : null}><Suspense fallback={<div className="grid min-h-[40vh] place-items-center" data-route-loading><Spinner /></div>}><div key={routeKey} className="m2-route">{pageLevel === 'Off' ? <NoAccess area={pageArea?.label ?? ''} role={access?.roleName ?? ''} home={admin ? '/admin' : '/app'} /> : <>{pageLevel === 'View' && <ViewOnlyNote role={access?.roleName ?? ''} />}<Outlet /></>}</div></Suspense></PageTag.Provider></main>{user.role !== 'Admin' ? <PayAssistant /> : <AdminAssistant />}<TourAutoStart admin={admin} />
      </div>

      {/* Phones: app-style tab bar for the screens used most; "Menu" opens everything else. */}
      <nav className="mobile-tabs tg-tabs fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 lg:hidden" aria-label="Main">
        {tabs.map((t) => {
          const active = isActivePath(loc.pathname, t)
          return (
            <Link key={t.to} to={t.to} className={cx('relative flex h-15 flex-col items-center justify-center gap-0.5 text-xs font-medium', active ? 'text-accent' : 'text-white/60')}>
              <span className={cx('flex h-7 w-12 items-center justify-center rounded-full transition-colors', active && 'bg-white/10')}><t.icon className="size-5" /></span>
              {t.label}
              {!!t.badge && <span className="absolute top-1.5 left-1/2 ml-2 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 font-bold text-deep">{t.badge}</span>}
            </Link>
          )
        })}
        <button type="button" onClick={() => setOpen(true)} className="relative flex h-15 flex-col items-center justify-center gap-0.5 text-xs font-medium text-white/60">
          <span className="flex h-7 w-12 items-center justify-center"><Menu className="size-5" /></span>
          Menu
          {menuBadge > 0 && <span className="absolute top-1.5 left-1/2 ml-2 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 font-bold text-deep">{menuBadge}</span>}
        </button>
      </nav>

      <Modal open={confirmLogout} onClose={() => setConfirmLogout(false)} title="Logout" size="sm">
        <p className="text-sm text-muted">Do you want to log out?</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmLogout(false)}>Cancel</Button>
          <Button onClick={() => { setConfirmLogout(false); signOut('user'); nav('/') }}>Logout</Button>
        </div>
      </Modal>
    </div>
  )
}

/** A custom role with this screen Off (owner, 28 Nov 2026: roles & screen access). */
function NoAccess({ area, role, home }: { area: string; role: string; home: string }) {
  return (
    <div className="mx-auto mt-10 max-w-md rounded-2xl border border-line bg-white p-8 text-center shadow-card" data-no-access>
      <ShieldCheck className="mx-auto size-10 text-muted" />
      <h1 className="mt-3 text-lg font-bold">No access to this screen</h1>
      <p className="mt-1 text-sm text-muted">Your role ({role}) doesn't include {area || 'this screen'}. Ask your {home === '/admin' ? 'Super admin' : 'agency owner'} if you need it.</p>
      <Link to={home} className="mt-4 inline-block rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-on-brand">Back to the dashboard</Link>
    </div>
  )
}

function ViewOnlyNote({ role }: { role: string }) {
  return <p className="mb-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-view-only><Eye className="size-4 shrink-0" /> View only: your role ({role}) can look here but not change anything.</p>
}
