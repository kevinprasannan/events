import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AuthProvider } from './auth/AuthContext'
import { PlanGate } from './components/PlanGate'
import { LoginModal } from './components/LoginModal'
import PortalLayout from './layouts/PortalLayout'
import PublicLayout from './layouts/PublicLayout'
import { AdminCorrections } from './components/BookingCorrections'
import { GuidedToursPage } from './components/Tours'
import { AdminInsuranceLicences } from './components/InsuranceRail'
import { PageHeader } from './components/ui'
const PageHeaderInsurance = () => <PageHeader title="Insurance licences" subtitle="Agencies that sell travel insurance and their IRDAI licence / POSP numbers." />
import { useParams } from 'react-router-dom'
import { Spinner } from './components/ui'
import { ReportTicketPage } from './components/TicketReport'
import CmsPage from './pages/public/CmsPage'
import { NotFound } from './pages/public/StaticPages'
import { I18nScope } from './lib/i18n'

// Route pages load on demand (27 Nov 2026, design review: one 2.7 MB bundle slowed the first paint on phones). Layouts, the public
// home (CMS page) and the 404 stay in the main bundle; the layouts wrap their <Outlet /> in <Suspense>.
const LoginRoute = lazy(() => import('./pages/public/AccountLinks').then((m) => ({ default: m.LoginRoute })))
const VerifyEmailPage = lazy(() => import('./pages/public/AccountLinks').then((m) => ({ default: m.VerifyEmailPage })))
const SetPasswordPage = lazy(() => import('./pages/public/AccountLinks').then((m) => ({ default: m.SetPasswordPage })))
const AdminAgents = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminAgents })))
const AdminBookings = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminBookings })))
const AdminDashboard = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminDashboard })))
const AdminInventory = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminInventory })))
const AdminPayments = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminPayments })))
const AdminPlanPricing = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminPlanPricing })))
const AdminPlanRequests = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminPlanRequests })))
const AdminSupport = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminSupport })))
const BulkImport = lazy(() => import('./pages/portal/BulkImport'))
const PrintDocument = lazy(() => import('./pages/portal/PrintDocument'))
const RateCalendar = lazy(() => import('./pages/portal/RateCalendar'))
const InventoryPerformance = lazy(() => import('./pages/portal/InventoryPerformance'))
const AdminDeals = lazy(() => import('./pages/admin/AdminDeals'))
const AdminProviders = lazy(() => import('./pages/admin/AdminProviders'))
const AdminBilling = lazy(() => import('./pages/admin/AdminBilling'))
const PriceService = lazy(() => import('./pages/portal/PriceService'))
const PlatformFees = lazy(() => import('./pages/portal/PlatformFees'))
const AdminPlatformFees = lazy(() => import('./pages/admin/AdminPlatformFees'))
const AdminLookToBook = lazy(() => import('./pages/admin/AdminLookToBook'))
const AdminTrust = lazy(() => import('./pages/admin/AdminTrust'))
const AdminKeys = lazy(() => import('./pages/admin/AdminKeys'))
const AdminNetwork = lazy(() => import('./pages/admin/AdminNetwork'))
const AdminInventoryMap = lazy(() => import('./pages/admin/AdminInventoryMap'))
const AdminSla = lazy(() => import('./pages/admin/AdminSla'))
const TravellerReview = lazy(() => import('./pages/public/TravellerReview'))
const PublicTicket = lazy(() => import('./pages/public/PublicTicket'))
const PublicVoucher = lazy(() => import('./pages/public/PublicVoucher'))
const GiftCardPage = lazy(() => import('./pages/public/GiftCardPage'))
const RewardPage = lazy(() => import('./pages/public/RewardPage'))
const EventCheckIn = lazy(() => import('./pages/portal/EventCheckIn'))
const Crm = lazy(() => import('./pages/portal/Crm'))
const Todo = lazy(() => import('./pages/portal/Todo'))
const StaffPage = lazy(() => import('./pages/portal/Staff'))
const ProductRequests = lazy(() => import('./pages/portal/ProductRequests'))
const AdminProductRequests = lazy(() => import('./pages/admin/AdminProductRequests'))
const AdminAi = lazy(() => import('./pages/admin/AdminAi'))
const AdminMail = lazy(() => import('./pages/admin/AdminMail'))
const AdminProductHealth = lazy(() => import('./pages/admin/AdminProductHealth'))
const EmailSettings = lazy(() => import('./pages/portal/EmailSettings'))
const OffersPage = lazy(() => import('./pages/portal/Offers'))
const GiftCardsPage = lazy(() => import('./pages/portal/GiftCards'))
const IssueBookingPage = lazy(() => import('./pages/portal/IssueBooking'))
const JoinPage = lazy(() => import('./pages/public/JoinPage'))
const CustomersPage = lazy(() => import('./pages/portal/Customers'))
const AdminOffers = lazy(() => import('./pages/admin/AdminOffers'))
const AdminGiftCards = lazy(() => import('./pages/admin/AdminGiftCards'))
const AdminCrm = lazy(() => import('./pages/admin/AdminCrm'))
const AdminCelebrations = lazy(() => import('./pages/admin/AdminCelebrations'))
const AdminAnnouncements = lazy(() => import('./pages/admin/AdminAnnouncements'))
const AnnouncementsPage = lazy(() => import('./pages/portal/Announcements'))
const AdminMailIn = lazy(() => import('./pages/admin/AdminMailIn'))
const AdminWhatsApp = lazy(() => import('./pages/admin/AdminWhatsApp'))
const WhatsAppAlerts = lazy(() => import('./pages/portal/WhatsAppAlerts'))
const SettingsHub = lazy(() => import('./pages/portal/SettingsHub'))
const AdminBranding = lazy(() => import('./pages/admin/AdminBranding'))
const Accounts = lazy(() => import('./pages/portal/Accounts'))
const AdminHealth = lazy(() => import('./pages/admin/AdminHealth'))
const AdminServers = lazy(() => import('./pages/admin/AdminServers'))
const AdminAccessSecurity = lazy(() => import('./pages/admin/AdminAccessSecurity'))
const AdminUploads = lazy(() => import('./pages/admin/AdminUploads'))
const AdminListingExpiry = lazy(() => import('./pages/admin/AdminListingExpiry'))
const AdminBeforeTravel = lazy(() => import('./pages/admin/AdminBeforeTravel'))
const BeforeTravel = lazy(() => import('./pages/portal/BeforeTravel'))
const AdminPlanner = lazy(() => import('./pages/admin/AdminPlanner'))
// AI Travel Planner (27 Nov 2026): agent, public, print pages
const AgentPlannerPage = lazy(() => import('./pages/planner/PlannerPages').then((m) => ({ default: m.AgentPlannerPage })))
const BrochuresPage = lazy(() => import('./pages/portal/Brochures'))
const MiniSiteEditor = lazy(() => import('./pages/portal/MiniSites').then((m) => ({ default: m.MiniSiteEditor })))
const AdminMiniSites = lazy(() => import('./pages/admin/AdminMiniSites'))
const BrochureEditor = lazy(() => import('./pages/portal/Brochures').then((m) => ({ default: m.BrochureEditor })))
const PublicBrochure = lazy(() => import('./pages/public/PublicBrochure'))
const AgentPlannerTrip = lazy(() => import('./pages/planner/PlannerPages').then((m) => ({ default: m.AgentPlannerTrip })))
const PublicPlannerPage = lazy(() => import('./pages/planner/PlannerPages').then((m) => ({ default: m.PublicPlannerPage })))
const PublicPlannerTrip = lazy(() => import('./pages/planner/PlannerPages').then((m) => ({ default: m.PublicPlannerTrip })))
const PlannerPrint = lazy(() => import('./pages/planner/PlannerPages').then((m) => ({ default: m.PlannerPrint })))
const Productivity = lazy(() => import('./pages/portal/Productivity'))
const AdminOnboarding = lazy(() => import('./pages/admin/AdminOnboarding'))
const AdminSignupInterest = lazy(() => import('./pages/admin/AdminSignupInterest'))
const AdminAgencyUsage = lazy(() => import('./pages/admin/AdminAgencyUsage'))
const AdminTripTracker = lazy(() => import('./pages/admin/AdminTripTracker'))
const AdminThemes = lazy(() => import('./pages/admin/AdminThemes'))
const AdminBadges = lazy(() => import('./pages/admin/AdminBadges'))
const AdminAddOns = lazy(() => import('./pages/admin/AdminAddOns'))
const AddOnsPage = lazy(() => import('./pages/portal/AddOns'))
const AdminTranslations = lazy(() => import('./pages/admin/AdminTranslations'))
const AdminWaf = lazy(() => import('./pages/admin/AdminWaf'))
const AdminKnowledge = lazy(() => import('./pages/admin/AdminKnowledge'))
const AdminAssistant = lazy(() => import('./pages/admin/AdminAssistant'))
const TripTrackerPage = lazy(() => import('./pages/portal/TripTracker'))
const TransferRequests = lazy(() => import('./pages/portal/TransferRequests'))
const AdminTransfers = lazy(() => import('./pages/admin/AdminTransfers'))
const AdminEagle = lazy(() => import('./pages/admin/AdminEagle'))
const AdvertiserApp = lazy(() => import('./pages/ads/AdvertiserApp'))
const AdminAds = lazy(() => import('./pages/admin/AdminAds'))
const Trust = lazy(() => import('./pages/portal/Trust'))
const Complaints = lazy(() => import('./pages/portal/Complaints'))
const SupplierRequests = lazy(() => import('./pages/portal/Complaints').then((m) => ({ default: m.SupplierRequests })))
const VisaDesk = lazy(() => import('./pages/portal/VisaDesk'))
const AdminEscalation = lazy(() => import('./pages/admin/AdminEscalation'))
const WebsitesPage = lazy(() => import('./pages/portal/Websites'))
const ApiHub = lazy(() => import('./pages/portal/ApiHub'))
const SupplierApis = lazy(() => import('./pages/portal/SupplierApis'))
const AdminSupplierApis = lazy(() => import('./pages/admin/AdminSupplierApis'))
const AdminWebsite = lazy(() => import('./pages/admin/AdminWebsite'))
const AdminChannels = lazy(() => import('./pages/admin/AdminChannels'))
const AdminTickets = lazy(() => import('./pages/admin/AdminTickets'))
const AdminFlights = lazy(() => import('./pages/admin/AdminFlights'))
const AdminSellerGateways = lazy(() => import('./pages/admin/AdminSellerGateways'))
const AdminTeam = lazy(() => import('./pages/admin/AdminTeam'))
const AdminAudit = lazy(() => import('./pages/admin/AdminTeam').then((m) => ({ default: m.AdminAudit })))
const AdminAlerts = lazy(() => import('./pages/admin/AdminAlerts'))
const Activity = lazy(() => import('./pages/portal/Activity'))
const StockRisk = lazy(() => import('./pages/portal/StockRisk'))
const AdminStockRisk = lazy(() => import('./pages/portal/StockRisk').then((m) => ({ default: m.AdminStockRisk })))
const ReceivePayments = lazy(() => import('./pages/portal/ReceivePayments'))
const Payments = lazy(() => import('./pages/portal/Payments'))
const AppearancePage = lazy(() => import('./pages/portal/Appearance'))
const AdminRoe = lazy(() => import('./pages/admin/AdminRoe'))
const Search = lazy(() => import('./pages/portal/Search'))
const PublicSearch = lazy(() => import('./pages/public/PublicSearch'))
const PublicFlights = lazy(() => import('./pages/public/PublicFlights'))
const Tickets = lazy(() => import('./pages/portal/Tickets'))
const TicketInvoicePage = lazy(() => import('./pages/portal/Tickets').then((m) => ({ default: m.TicketInvoicePage })))
const HostPortal = lazy(() => import('./pages/site/PortalSite').then((m) => ({ default: m.HostPortal })))
const PortalSiteBySlug = lazy(() => import('./pages/site/PortalSite').then((m) => ({ default: m.PortalSiteBySlug })))
const MiniSiteBySlug = lazy(() => import('./pages/site/PortalSite').then((m) => ({ default: m.MiniSiteBySlug })))
const SalesPulsePage = lazy(() => import('./pages/portal/SalesPulsePage').then((m) => ({ default: m.SalesPulsePage })))
const TargetsPage = lazy(() => import('./pages/portal/TargetsPage'))
const StaffSlaPage = lazy(() => import('./pages/portal/StaffSlaPage'))
const StaffRolesPage = lazy(() => import('./pages/portal/RolesPage'))
const AdminRolesPage = lazy(() => import('./pages/portal/RolesPage').then((m) => ({ default: m.AdminRolesPage })))
const CurrencyPage = lazy(() => import('./pages/portal/Account').then((m) => ({ default: m.CurrencyPage })))
const Plans = lazy(() => import('./pages/portal/Account').then((m) => ({ default: m.Plans })))
const Profile = lazy(() => import('./pages/portal/Account').then((m) => ({ default: m.Profile })))
const Support = lazy(() => import('./pages/portal/Account').then((m) => ({ default: m.Support })))
const Bookings = lazy(() => import('./pages/portal/Bookings'))
const Dashboard = lazy(() => import('./pages/portal/Dashboard'))
const InventoryForm = lazy(() => import('./pages/portal/InventoryForm'))
const MarketItemPage = lazy(() => import('./pages/portal/MarketItemPage'))
const Marketplace = lazy(() => import('./pages/portal/Marketplace'))
const MyInventory = lazy(() => import('./pages/portal/MyInventory'))
const Network = lazy(() => import('./pages/portal/Network'))
const Suppliers = lazy(() => import('./pages/portal/Suppliers'))

/** Shown while a page's code loads (usually a blink). */
export function RouteSpinner() { return <div className="grid min-h-[40vh] place-items-center" data-route-loading><Spinner /></div> }

/** Main site addresses. Anything else (an agent's subdomain or own domain) is looked up as a portal. */
// The main site itself (no "is this an agency's own domain?" check first). Add the live domain here when the site goes live (28 Nov 2026: without it the
// app waited for that check before adding its manifest, and Chrome had already decided there was nothing to install).
const isMainHost = (h: string) =>
  h === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h === 'marketplace4travel.com' || h === 'www.marketplace4travel.com' || h.endsWith('.local')

export default function App() {
  const host = window.location.hostname.toLowerCase()
  const main = isMainHost(host)
  const portal = useQuery({
    queryKey: ['host-portal', host],
    queryFn: async () => { const r = await fetch(`/api/sites/resolve?host=${encodeURIComponent(host)}`); return r.ok ? ((await r.json()) as { slug: string }).slug : null },
    enabled: !main, staleTime: Infinity,
  })
  if (!main && portal.isLoading) return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>
  if (!main && portal.data) return <BrowserRouter><Suspense fallback={<RouteSpinner />}><Routes><Route path="/*" element={<I18nScope><HostPortal slug={portal.data} /></I18nScope>} /></Routes></Suspense></BrowserRouter>
  return <MainApp />
}

function MainApp() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<RouteSpinner />}>
        <Routes>
          <Route element={<I18nScope><PublicLayout /></I18nScope>}>
            <Route index element={<CmsPage slug="home" />} />
            <Route path="become-an-agent" element={<CmsPage slug="become-an-agent" />} />
            <Route path="flights" element={<PublicFlights />} />
            <Route path="search" element={<PublicSearch />} />
            <Route path="planner" element={<PublicPlannerPage />} />
            <Route path="planner/:key" element={<PublicPlannerTrip />} />
            <Route path="about" element={<CmsPage slug="about" />} />
            <Route path="contact" element={<CmsPage slug="contact" />} />
            <Route path="page/:slug" element={<CmsPage />} />
            <Route path="Contactus" element={<CmsPage slug="contact" />} />
            <Route path="terms" element={<CmsPage slug="terms" />} />
            <Route path="privacy" element={<CmsPage slug="privacy" />} />
            <Route path="disclaimer" element={<CmsPage slug="disclaimer" />} />
            <Route path="report-ticket" element={<ReportTicketPage />} />
            <Route path="join/:code" element={<JoinPage />} />
            <Route path="login" element={<LoginRoute />} />
            <Route path="verify-email/:token" element={<VerifyEmailPage />} />
            <Route path="set-password/:token" element={<SetPasswordPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>

          <Route path="app" element={<PortalLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="marketplace" element={<Marketplace />} />
            <Route path="marketplace/:id" element={<MarketItemPage />} />
            <Route path="suppliers" element={<Suppliers />} />
            <Route path="trips" element={<Bookings scope="trips" />} />
            <Route path="upcoming" element={<Bookings scope="upcoming" />} />
            <Route path="before-travel" element={<BeforeTravel side="buying" />} />
            <Route path="duty-of-care" element={<BeforeTravel side="selling" />} />
            <Route path="sales" element={<PlanGate min="BasicPlus"><Bookings scope="sales" /></PlanGate>} />
            <Route path="cancellations" element={<Bookings scope="cancellations" />} />
            <Route path="inventory" element={<PlanGate min="BasicPlus"><MyInventory /></PlanGate>} />
            <Route path="inventory/new" element={<PlanGate min="BasicPlus"><InventoryForm /></PlanGate>} />
            <Route path="inventory/import" element={<PlanGate min="BasicPlus"><BulkImport /></PlanGate>} />
            <Route path="inventory/:id/rates" element={<PlanGate min="BasicPlus"><RateCalendar /></PlanGate>} />
            <Route path="inventory/:id/performance" element={<PlanGate min="BasicPlus"><InventoryPerformance /></PlanGate>} />
            <Route path="price-service" element={<PriceService />} />
            <Route path="addons" element={<AddOnsPage />} />
            <Route path="platform-fees" element={<PlatformFees />} />
            <Route path="trust" element={<Trust />} />
            <Route path="complaints" element={<Complaints />} />
            <Route path="supplier-requests" element={<SupplierRequests />} />
            <Route path="visas" element={<VisaDesk />} />
            <Route path="my-portal" element={<ToWebsites site="main" />} />
            <Route path="websites" element={<WebsitesPage />} />
            <Route path="tickets" element={<Tickets />} />
            <Route path="flights" element={<FlightsToSearch />} />
            <Route path="search" element={<Search />} />
            <Route path="receive-payments" element={<ReceivePayments />} />
            <Route path="payments" element={<Payments />} />
            <Route path="appearance" element={<AppearancePage />} />
            <Route path="currency" element={<CurrencyPage />} />
            <Route path="activity" element={<Activity />} />
            <Route path="stock-risk" element={<PlanGate min="BasicPlus"><StockRisk /></PlanGate>} />
            <Route path="crm" element={<Crm />} />
            <Route path="todo" element={<Todo />} />
            <Route path="staff" element={<StaffPage />} />
            <Route path="email-settings" element={<EmailSettings />} />
            <Route path="tours" element={<GuidedToursPage />} />
            <Route path="product-requests" element={<ProductRequests />} />
            <Route path="offers" element={<OffersPage />} />
            <Route path="gift-cards" element={<GiftCardsPage />} />
            <Route path="manual-booking" element={<IssueBookingPage />} />
            <Route path="whatsapp" element={<WhatsAppAlerts />} />
            <Route path="settings" element={<SettingsHub />} />
            <Route path="accounts" element={<Accounts />} />
            <Route path="join/:code" element={<JoinPage portal />} />
            <Route path="customers" element={<CustomersPage />} />
            <Route path="productivity" element={<Productivity />} />
            <Route path="staff-sla" element={<StaffSlaPage />} />
            <Route path="staff-roles" element={<StaffRolesPage />} />
            <Route path="planner" element={<AgentPlannerPage />} />
            <Route path="brochures" element={<BrochuresPage />} />
            <Route path="mini-sites" element={<ToWebsites site="mini" />} />
            <Route path="mini-sites/new" element={<MiniSiteEditor />} />
            <Route path="mini-sites/:id" element={<MiniSiteEditor />} />
            <Route path="announcements" element={<AnnouncementsPage />} />
            <Route path="trip-tracker" element={<TripTrackerPage />} />
            <Route path="brochures/new" element={<BrochureEditor />} />
            <Route path="brochures/:id" element={<BrochureEditor />} />
            <Route path="planner/:key" element={<AgentPlannerTrip />} />
            <Route path="sales-pulse" element={<SalesPulsePage />} />
            <Route path="targets" element={<TargetsPage />} />
            <Route path="transfer-requests" element={<TransferRequests />} />
            <Route path="events/checkin" element={<PlanGate min="BasicPlus"><EventCheckIn /></PlanGate>} />
            <Route path="partner-api" element={<Navigate to="/app/network/api?tab=partners" replace />} />
            <Route path="supplier-apis" element={<SupplierApis />} />
            <Route path="inventory/:id" element={<PlanGate min="BasicPlus"><InventoryForm /></PlanGate>} />
            <Route path="network" element={<Network />} />
            <Route path="network/api" element={<ApiHub />} />
            <Route path="plans" element={<Plans />} />
            <Route path="api" element={<Navigate to="/app/network/api?tab=key" replace />} />
            <Route path="profile" element={<Profile />} />
            <Route path="support" element={<Support />} />
          </Route>

          <Route path="print/:kind/:id" element={<PrintDocument />} />
          <Route path="planner/print/:key" element={<PlannerPrint />} />
          <Route path="ads/*" element={<AdvertiserApp />} />
          <Route path="p/:slug/*" element={<I18nScope><PortalSiteBySlug /></I18nScope>} />
          <Route path="e/:slug/*" element={<I18nScope><MiniSiteBySlug /></I18nScope>} />
          <Route path="review/:token" element={<I18nScope><TravellerReview /></I18nScope>} />
          <Route path="ticket/:code" element={<I18nScope><PublicTicket /></I18nScope>} />
          <Route path="voucher/:token" element={<I18nScope><PublicVoucher /></I18nScope>} />
          <Route path="gift/:code" element={<I18nScope><GiftCardPage /></I18nScope>} />
          <Route path="reward/:token" element={<I18nScope><RewardPage /></I18nScope>} />
          <Route path="b/:token" element={<I18nScope><PublicBrochure /></I18nScope>} />
          <Route path="print/ticket/:reference" element={<TicketInvoiceRoute />} />

          <Route path="admin" element={<PortalLayout admin />}>
            <Route index element={<AdminDashboard />} />
            <Route path="agents" element={<AdminAgents />} />
            <Route path="plan-requests" element={<AdminPlanRequests />} />
            <Route path="plan-pricing" element={<AdminPlanPricing />} />
            <Route path="deals" element={<AdminDeals />} />
            <Route path="price-apis" element={<AdminProviders />} />
            <Route path="supplier-apis" element={<AdminSupplierApis />} />
            <Route path="website" element={<AdminWebsite />} />
            <Route path="billing" element={<AdminBilling />} />
            <Route path="platform-fees" element={<AdminPlatformFees />} />
            <Route path="look-to-book" element={<AdminLookToBook />} />
            <Route path="trust" element={<AdminTrust />} />
            <Route path="keys" element={<AdminKeys />} />
            <Route path="network" element={<AdminNetwork />} />
            <Route path="inventory-map" element={<AdminInventoryMap />} />
            <Route path="sla" element={<AdminSla />} />
            <Route path="escalation" element={<AdminEscalation />} />
            <Route path="portals" element={<AdminChannels />} />
            <Route path="mini-sites" element={<AdminMiniSites />} />
            <Route path="tickets" element={<AdminTickets />} />
            <Route path="flights" element={<AdminFlights />} />
            <Route path="transfers" element={<AdminTransfers />} />
            <Route path="live-monitor" element={<AdminEagle />} />
            <Route path="eagle" element={<Navigate to="/admin/live-monitor" replace />} />
            <Route path="visas" element={<VisaDesk admin />} />
            <Route path="seller-gateways" element={<AdminSellerGateways />} />
            <Route path="audit" element={<AdminAudit />} />
            <Route path="stock-risk" element={<AdminStockRisk />} />
            <Route path="team" element={<AdminTeam />} />
            <Route path="ads" element={<AdminAds />} />
            <Route path="alerts" element={<AdminAlerts />} />
            <Route path="payments" element={<AdminPayments />} />
            <Route path="inventory" element={<AdminInventory />} />
            <Route path="bookings" element={<AdminBookings />} />
            <Route path="corrections" element={<AdminCorrections />} />
            <Route path="support" element={<AdminSupport />} />
            <Route path="appearance" element={<AppearancePage />} />
            <Route path="todo" element={<Todo />} />
            <Route path="productivity" element={<Productivity admin />} />
            <Route path="onboarding" element={<AdminOnboarding />} />
            <Route path="signup-interest" element={<AdminSignupInterest />} />
            <Route path="agency-usage" element={<AdminAgencyUsage />} />
            <Route path="trip-tracker" element={<AdminTripTracker />} />
            <Route path="themes" element={<AdminThemes />} />
            <Route path="badges" element={<AdminBadges />} />
            <Route path="addons" element={<AdminAddOns />} />
            <Route path="translations" element={<AdminTranslations />} />
            <Route path="waf" element={<AdminWaf />} />
            <Route path="knowledge" element={<AdminKnowledge />} />
            <Route path="assistant" element={<AdminAssistant />} />
            <Route path="sales-pulse" element={<SalesPulsePage admin />} />
            <Route path="targets" element={<TargetsPage admin />} />
            <Route path="product-requests" element={<AdminProductRequests />} />
            <Route path="ai" element={<AdminAi />} />
            <Route path="email" element={<AdminMail />} />
            <Route path="product-health" element={<AdminProductHealth />} />
            <Route path="content-health" element={<AdminProductHealth />} />
            <Route path="tours" element={<GuidedToursPage admin />} />
            <Route path="offers" element={<AdminOffers />} />
            <Route path="gift-cards" element={<AdminGiftCards />} />
            <Route path="crm" element={<AdminCrm />} />
            <Route path="celebrations" element={<AdminCelebrations />} />
            <Route path="announcements" element={<AdminAnnouncements />} />
            <Route path="mail-in" element={<AdminMailIn />} />
            <Route path="whatsapp" element={<AdminWhatsApp />} />
            <Route path="settings" element={<SettingsHub admin />} />
            <Route path="branding" element={<AdminBranding />} />
            <Route path="accounts" element={<Accounts admin />} />
            <Route path="health" element={<AdminHealth />} />
            <Route path="servers" element={<AdminServers />} />
            <Route path="access-security" element={<AdminAccessSecurity />} />
            <Route path="uploads" element={<AdminUploads />} />
            <Route path="roles" element={<AdminRolesPage />} />
            <Route path="listing-expiry" element={<AdminListingExpiry />} />
            <Route path="before-travel" element={<AdminBeforeTravel />} />
            <Route path="planner" element={<AdminPlanner />} />
            <Route path="profile" element={<Profile />} />
            <Route path="insurance" element={<div><PageHeaderInsurance /><AdminInsuranceLicences /></div>} />
            <Route path="roe" element={<AdminRoe />} />
          </Route>
        </Routes>
        </Suspense>
        <LoginModal />
      </AuthProvider>
    </BrowserRouter>
  )
}

function TicketInvoiceRoute() {
  const { reference } = useParams()
  return <TicketInvoicePage reference={reference!} />
}

/** The old flight page (/app/flights) is Search → Flights now (24 Nov 2026); the query (route, dates, tab) is kept. */
function FlightsToSearch() {
  const { search } = useLocation()
  return <Navigate to={`/app/search?cat=Airline${search ? '&' + search.slice(1) : ''}`} replace />
}

/** The old My portal / Mini-sites addresses open the matching tab of My websites (2 Dec 2026), keeping their own query (tab, orders). */
function ToWebsites({ site }: { site: 'main' | 'mini' }) {
  const loc = useLocation()
  const q = new URLSearchParams(loc.search)
  if (site === 'main' && q.get('tab') === 'orders') { q.delete('tab'); q.set('site', 'orders') } else q.set('site', site)
  return <Navigate to={`/app/websites?${q.toString()}`} replace />
}
