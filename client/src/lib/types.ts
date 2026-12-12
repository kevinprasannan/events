import type { FlightLeg } from '../components/FlightJourney'
import type { RateCardData, RateCardView } from '../components/RateCard'
// These mirror the API contracts (server/Marketplace4Travel.Api/Contracts/Dtos.cs).
// Enums arrive as strings.

export type PlanTier = 'Basic' | 'BasicPlus' | 'Premium' | 'PremiumPlus' | 'PremiumPlusApi'
export type UserRole = 'Agent' | 'Admin' | 'Advertiser'
export type AccountStatus = 'Pending' | 'Active' | 'Suspended'
export type InventoryCategory =
  | 'Airline' | 'Hotel' | 'Holidays' | 'Bus' | 'Car'
  | 'Visa' | 'Activity' | 'Sightseeing' | 'Helicopter' | 'Cruise' | 'Event' | 'Insurance' | 'Rail' | 'Charter' | 'Mice' | 'AirportService'
export type Visibility = 'Private' | 'SelectedAgents' | 'Marketplace'
export type BookingMode = 'Online' | 'Offline' | 'RequestOnly'
export type InventoryStatus = 'Draft' | 'Active' | 'Paused' | 'SoldOut' | 'Expired'
export type ConnectionStatus = 'Pending' | 'Accepted' | 'Rejected' | 'Blocked'
export type MarkupType = 'Fixed' | 'Percent'
export type CustomerTier = 'Own' | 'MyAgent' | 'Handshake' | 'Open'
export type ConnectionKind = 'Handshake' | 'MyAgent'
export interface TierPrices { mine: number; myAgent: number; handshake: number; open: number }
export type BookingStatus = 'Pending' | 'Confirmed' | 'Rejected' | 'Cancelled'
export type BookingSource = 'InHouse' | 'Network'
export type LedgerEntryType = 'BookingDebit' | 'Refund' | 'Payment' | 'Adjustment' | 'TopUp' | 'AdvanceUse' | 'AdvanceBack' | 'AdvanceReturn'
/** How a My agent / Handshake buyer pays the seller (3 Dec 2026). */
export type AccountPayMode = 'Credit' | 'Topup' | 'Both'
export type PaymentMode = 'Online' | 'Offline'
export type RequestStatus = 'Pending' | 'Approved' | 'Rejected'
export type Access = 'own' | 'connected' | 'pending' | 'rejected' | 'blocked' | 'none'
export type BookingPaymentMethod = 'InHouse' | 'Credit' | 'Direct'
export type BookingPaymentStatus = 'NotRequired' | 'Awaiting' | 'Requested' | 'Paid'

export const PLAN_ORDER: PlanTier[] = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
export const planRank = (p: PlanTier) => PLAN_ORDER.indexOf(p) + 1

export interface User {
  /** Set when a Super admin is acting as this agency ("Switch to agency"). */
  actingAdmin?: string | null
  /** Agency staff login (works as the agency; named in the audit log). */
  staff?: { id: number; name: string; role: 'Manager' | 'Staff' | 'ReadOnly' } | null
  adminRole?: 'SuperAdmin' | 'Finance' | 'Support' | 'ReadOnly' | null
  id: number
  title: string
  firstName: string
  lastName: string
  fullName: string
  agencyName: string
  email: string
  phone: string
  city: string
  country: string
  address?: string | null
  gstNumber?: string | null
  about?: string | null
  role: UserRole
  status: AccountStatus
  plan: PlanTier
  planName: string
  planExpiresAt?: string | null
  referralCode: string
  hasApiKey: boolean
  /** Onboarding: how the agency came to know us, and its MP4 account manager (admin user id). */
  heardFrom?: string | null
  heardFromText?: string | null
  accountManagerId?: number | null
  accountManagerSince?: string | null
  /** Sign-up email check (28 Nov 2026): the agency hasn't clicked the link in its sign-up email yet. */
  emailUnconfirmed?: boolean
  apiKeyPrefix?: string | null
  createdAt: string
  marketCode: string
  tradeCurrencies: string[]
  displayCurrency?: string | null
}

export interface AgentSummary {
  id: number
  agencyName: string
  contactName: string
  city: string
  country: string
  plan: PlanTier
  marketCode: string
}

export type Attributes = Record<string, string>

export interface Inventory {
  id: number
  category: InventoryCategory
  title: string
  description?: string | null
  origin?: string | null
  destination?: string | null
  startDate?: string | null
  endDate?: string | null
  totalQuantity: number
  availableQuantity: number
  /** Units held back, not for sale (Seats button). */
  blockedQuantity?: number
  unit: string
  currency: string
  netPrice: number
  visibility: Visibility
  bookingMode: BookingMode
  apiDistribution: boolean
  status: InventoryStatus
  attributes: Attributes
  images: string[]
  inclusions?: string | null
  exclusions?: string | null
  cancellationPolicy?: string | null
  terms?: string | null
  selectedAgents: AgentSummary[]
  bookingsCount: number
  createdAt: string
  updatedAt: string
  gstPercent: number
  useRateCalendar: boolean
  isPerNight: boolean
  agentMarkupType: MarkupType
  agentMarkup: number
  handshakeMarkupType: MarkupType
  handshakeMarkup: number
  openMarkupType: MarkupType
  openMarkup: number
  prices: TierPrices
  allMarkets: boolean
  markets: string[]
  allowResale: boolean
  purchaseCost?: number | null
  lowStockAlert?: number | null
  lowStockLevel: number
  lowStock: boolean
  advertiseDeal: boolean
  allowPartnerChannels: boolean
  /** Platform fee: true = the buyer pays it, false = the supplier pays it, null = the supplier's default. */
  feeFromBuyer?: boolean | null
  rateCard?: RateCardData | null
  bus?: import('../components/Bus').BusInfo | null
  visa?: import('../components/Visa').VisaInfo | null
  cruise?: import('../components/Cruise').CruiseInfo | null
  hotel?: import('../components/HotelRooms').HotelRooms | null
  fareBuckets?: import('../components/FlightTools').FareBucket[] | null
  event?: import('../components/Event').EventInfo | null
  marketReferencePrice?: number | null
  marketReferenceSource?: string | null
  resale?: { sourceInventoryId: number; supplierName: string; sourceCurrency: string; fxRate: number; costPrice?: number | null; chainOk: boolean; chainDepth: number } | null
  contentScore: number
  contentMissing?: string[] | null
  trustHold: boolean
  trustHoldReason?: string | null
  package?: import('../components/PackageView').PackageInfo | null
}

export interface MarketItem {
  id: number
  category: InventoryCategory
  title: string
  description?: string | null
  origin?: string | null
  destination?: string | null
  startDate?: string | null
  endDate?: string | null
  availableQuantity: number
  unit: string
  currency: string
  bookingMode: BookingMode
  attributes: Attributes
  images: string[]
  inclusions?: string | null
  exclusions?: string | null
  cancellationPolicy?: string | null
  terms?: string | null
  seller: AgentSummary
  isOwn: boolean
  access: Access
  price?: number | null
  creditAvailable?: number | null
  visibility: Visibility
  useRateCalendar: boolean
  isPerNight: boolean
  canRequest: boolean
  priceTier?: CustomerTier | null
  sellerMarket: string
  canResell: boolean
  myResaleId?: number | null
  deal?: DealInfo | null
  rateCard?: RateCardView | null
  bus?: import('../components/Bus').BusView | null
  visa?: import('../components/Visa').VisaView | null
  cruise?: import('../components/Cruise').CruiseView | null
  hotel?: import('../components/HotelRooms').HotelRoomsView | null
  event?: import('../components/Event').EventView | null
  /** Travellers' documents this buyer is asked for (server DocRules: by product, the seller's setting, ID types by the buyer's market). */
  docs?: import('../components/TravellerDocs').DocRule | null
  /** How a buyer without credit pays on an Online listing: the seller's own gateway, their payment link, or neither. */
  sellerPays?: 'gateway' | 'link' | null
  trust?: import('../components/TrustBadges').TrustBadges | null
  package?: import('../components/PackageView').PackageInfo | null
}

export interface Paged<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface Supplier {
  seller: AgentSummary
  about?: string | null
  listings: number
  categories: InventoryCategory[]
  connection?: ConnectionStatus | null
}

export interface Connection {
  id: number
  buyer: AgentSummary
  seller: AgentSummary
  status: ConnectionStatus
  initiatedBySeller: boolean
  requestMessage?: string | null
  inventoryId?: number | null
  inventoryTitle?: string | null
  markupType: MarkupType
  markupValue: number
  creditLimit: number
  creditUsed: number
  creditAvailable: number
  createdAt: string
  respondedAt?: string | null
  canRespond: boolean
  kind: ConnectionKind
  /** Account (3 Dec 2026): credit / top-up / both, the top-up balance, payment terms, overdue. */
  payMode?: AccountPayMode
  advanceBalance?: number
  termsText?: string | null
  overdue?: number
  nextDue?: string | null
}

export interface LedgerEntry {
  id: number
  type: LedgerEntryType
  amount: number
  balanceAfter: number
  note?: string | null
  bookingReference?: string | null
  createdAt: string
}

export interface Traveller {
  name: string
  age?: number | null
  gender?: string | null
  documentNumber?: string | null
}

export interface Booking {
  id: number
  reference: string
  /** Platform fee collected from the buyer (part of totalAmount, its own line). */
  platformFee?: number
  /** Received so far on a booking paid separately (part payments / instalments). */
  paidAmount?: number
  /** Offers & vouchers: discount taken off the total, and the offer. */
  discount?: number
  offer?: string | null
  source: BookingSource
  status: BookingStatus
  inventoryId: number
  inventoryTitle: string
  category: InventoryCategory
  origin?: string | null
  destination?: string | null
  buyer: AgentSummary
  seller: AgentSummary
  quantity: number
  unitPrice: number
  totalAmount: number
  unitNet?: number | null
  unitMarkup?: number | null
  currency: string
  travelDate?: string | null
  travellers: Traveller[]
  customerName?: string | null
  customerPhone?: string | null
  notes?: string | null
  sellerNotes?: string | null
  cancellationRequested: boolean
  cancelReason?: string | null
  createdAt: string
  confirmedAt?: string | null
  cancelledAt?: string | null
  isSeller: boolean
  nights: number
  supplierReference?: string | null
  ticketDetails?: string | null
  attachmentUrl?: string | null
  invoiceNumber?: string | null
  invoiceDate?: string | null
  gstPercent: number
  paymentMethod: BookingPaymentMethod
  paymentStatus: BookingPaymentStatus
  paidVia?: PaymentMode | null
  paymentReference?: string | null
  paidAt?: string | null
  buyerPaymentNote?: string | null
  counterparty?: { agencyName: string; contactName: string; phone: string; email: string; city: string } | null
  customerTier: CustomerTier
  upstreamReference?: string | null
  upstreamStatus?: BookingStatus | null
  serviceDetails?: string | null
  paymentLink?: string | null
  counterUnitPrice?: number | null
  counterNote?: string | null
  counterAt?: string | null
  payOnline?: boolean
  /** Handshake buyer without enough credit: sent as a request, paid separately once the seller accepts. */
  overCredit?: boolean
  /** Why it went as a request instead of on the account (overdue payment, not enough top-up / credit). */
  heldReason?: string | null
  /** Paid from the buyer's top-up balance with this seller. */
  advanceUsed?: number
  /** Credit booking: paid against it so far. */
  creditPaid?: number
  /** Seller only: PNR(s) and buying cost of the seats sold. */
  supplierPnr?: string | null
  costAmount?: number | null
  /** Connecting flights (26 Nov 2026): every flight of the journey with the layovers; null = non-stop. */
  journey?: FlightLeg[] | null
  returnJourney?: FlightLeg[] | null
  /** Equal amount in the buyer's currency at the platform ROE when the booking was made (1 booking currency = rate currency); information only. */
  fxAtBooking?: { currency: string; rate: number; amount: number; at: string } | null
  /** The website / API order behind an in-house booking (owner only). */
  webOrder?: { orderId: number; reference: string; site: string; total: number; currency: string } | null
  payBy?: string | null
  bookingMode?: BookingMode | null
  sellerGateway?: string | null
  refundedAt?: string | null
  refundReference?: string | null
  refundDisputedAt?: string | null
  refundDisputeNote?: string | null
  autoExpiredAt?: string | null
  myRating?: number | null
  acknowledgedAt?: string | null
  escalatedAt?: string | null
  slaDelayed?: boolean
  offlineCompletedAt?: string | null
  offlineCompletedBy?: 'Buyer' | 'Seller' | null
  offlineAmount?: number | null
  offlineNote?: string | null
  seats?: string | null
}

export interface Plan {
  tier: PlanTier
  name: string
  summary: string
  features: string[]
  pricePerYear: number
  pricePerMonth: number
}

export type BillingCycle = 'Yearly' | 'Monthly'

export interface PlanRequest {
  id: number
  user: AgentSummary
  currentPlan: PlanTier
  requestedPlan: PlanTier
  paymentMode: PaymentMode
  paymentReference?: string | null
  note?: string | null
  status: RequestStatus
  adminNote?: string | null
  createdAt: string
  processedAt?: string | null
  cycle: BillingCycle
}

export interface Ticket {
  id: number
  user: AgentSummary
  subject: string
  message: string
  bookingReference?: string | null
  status: RequestStatus
  reply?: string | null
  createdAt: string
}

export interface Dashboard {
  stockAlerts: StockAlert[]
  marketplaceListings: number
  myInventory: number
  myActiveInventory: number
  upcomingTrips: number
  pendingSales: number
  cancellationRequests: number
  pendingHandshakes: number
  paymentsDue: number
  suppliers: number
  buyers: number
  purchaseValue: number
  salesValue: number
  markupEarned: number
  creditAvailable: number
  creditUsed: number
  receivables: number
  recentBookings: Booking[]
}

export interface Rate {
  date: string
  netPrice: number
  totalQuantity: number
  availableQuantity: number
  isClosed: boolean
  blockedQuantity?: number
  /** Seller's buying cost per unit on this date (private, 25 Nov 2026). */
  purchaseCost?: number | null
  /** Fare buckets on this date: PNR and buying cost per bucket (private). */
  buckets?: { id: string; pnr?: string | null; cost?: number | null }[] | null
}
export interface DatePnl { date: string; units: number; sold: number; held: number; revenue: number; cost?: number | null; profit?: number | null; breakEvenUnits?: number | null; avgPrice?: number | null }

export interface MarketRate {
  date: string
  price?: number | null
  available: number
}

export interface Quote {
  unitPrice: number
  total: number
  /** Platform fee the buyer pays on top (part of total), when the supplier collects it from the buyer. */
  platformFee?: number
  /** Offers & vouchers: discount already taken off total, and the offer. */
  discount?: number
  offer?: string | null
  nights: number
  currency: string
  creditAvailable?: number | null
  /** What was priced (e.g. the cruise sailing, cabins and guests). */
  details?: string | null
}

export interface Notification {
  id: number
  type: string
  title: string
  message: string
  link?: string | null
  isRead: boolean
  createdAt: string
}

export interface Party {
  agencyName: string
  contactName: string
  email: string
  phone: string
  address?: string | null
  city: string
  country: string
  gstNumber?: string | null
}

export interface BookingDocument {
  booking: Booking
  buyer: Party
  seller: Party
  attributes: Attributes
  inclusions?: string | null
  cancellationPolicy?: string | null
  unit: string
  isPerNight: boolean
}

export type PaymentPurpose = 'PlanUpgrade' | 'CreditSettlement' | 'BookingPayment' | 'WalletTopUp' | 'ServiceBill' | 'PortalOrder' | 'TicketResale' | 'PlatformBill'
export type PaymentStatus = 'Created' | 'Paid' | 'Failed'
export type PayoutStatus = 'NotApplicable' | 'Pending' | 'Settled'

export interface Checkout {
  paymentId: number
  provider: 'Razorpay' | 'Paytm' | 'Simulated'
  /** Paytm: transaction token, merchant ID and gateway host. */
  token?: string | null
  mid?: string | null
  gatewayHost?: string | null
  /** Set when the money goes straight to the seller's own gateway. */
  payeeName?: string | null
  orderId: string
  keyId?: string | null
  amountMinor: number
  currency: string
  description: string
  customerName: string
  customerEmail: string
  customerPhone: string
}

export interface Payment {
  id: number
  purpose: PaymentPurpose
  status: PaymentStatus
  amount: number
  currency: string
  provider: string
  gatewayOrderId: string
  gatewayPaymentId?: string | null
  planTier?: PlanTier | null
  payer: AgentSummary
  payee?: AgentSummary | null
  payoutStatus: PayoutStatus
  payoutReference?: string | null
  payoutAt?: string | null
  createdAt: string
  paidAt?: string | null
  bookingReference?: string | null
  /** Why it failed ("Cancelled", "Signature verification failed"…) and what it was for, in words (28 Nov 2026). */
  failureReason?: string | null
  what?: string | null
}

export type Outlook = 'no-cost' | 'reached' | 'cannot' | 'at-risk' | 'on-track' | 'no-sales' | 'resale'
export interface InventoryPerformance {
  id: number
  title: string
  currency: string
  unit: string
  isResale: boolean
  useRateCalendar: boolean
  startDate?: string | null
  createdAt: string
  status: InventoryStatus
  totalUnits: number
  soldUnits: number
  heldUnits: number
  availableUnits: number
  lowStockLevel: number
  lowStockAlert?: number | null
  lowStock: boolean
  lowStockDates: { date: string; available: number; total: number }[]
  purchaseCost?: number | null
  totalCost?: number | null
  revenue: number
  pendingRevenue: number
  avgSellPrice: number
  avgIsEstimate: boolean
  breakEvenUnits?: number | null
  profit?: number | null
  projectedProfit?: number | null
  daysLeft?: number | null
  salesPerDay: number
  projectedUnits?: number | null
  outlook: Outlook
  resaleCost?: number | null
  timeline: { date: string; units: number; revenue: number }[]
  /** Profit and break-even per date (date-wise listings). */
  dates?: DatePnl[] | null
}

export interface StockAlert {
  id: number
  title: string
  category: InventoryCategory
  available: number
  total: number
  unit: string
  status: InventoryStatus
  lowDates: number
  useRateCalendar: boolean
}

export interface DealInfo {
  isLowest: boolean
  offersOnRoute: number
  lowestOnRoute?: number | null
  marketPrice?: number | null
  marketLabel?: string | null
  priceLevel?: string | null
  marketCarrier?: string | null
  savings?: number | null
  savingsPercent?: number | null
  checkedAt?: string | null
  link?: string | null
  isManual: boolean
  isFeatured?: boolean
}

export type PublicDealsMode = 'Off' | 'Savings' | 'Prices'
export interface PublicDeal {
  id: number
  category: InventoryCategory
  title: string
  origin?: string | null
  destination?: string | null
  startDate?: string | null
  endDate?: string | null
  currency: string
  price?: number | null
  unit: string
  isPerNight: boolean
  offersOnRoute: number
  sellerMarket: string
  brand?: string | null
  marketPrice?: number | null
  marketLabel?: string | null
  priceLevel?: string | null
  savings?: number | null
  savingsPercent?: number | null
  isFeatured: boolean
}

export type CompareSource = 'Off' | 'Api' | 'Manual'
export interface DealSettings {
  publicMode: PublicDealsMode
  portalEnabled: boolean
  onlyWhenCheaper: boolean
  cacheHours: number
  dailyBudget: number
  compare: Record<InventoryCategory, CompareSource>
  providers?: Partial<Record<InventoryCategory, number | null>>
  watchOnSave?: boolean
  watchAllListings?: boolean
}

export interface MarketQuote {
  id: number
  key: string
  category: InventoryCategory
  source: string
  currency: string
  lowestPrice?: number | null
  typicalLow?: number | null
  typicalHigh?: number | null
  priceLevel?: string | null
  carrier?: string | null
  link?: string | null
  error?: string | null
  fetchedAt: string
}

export interface CheckPreview { allowed: boolean; amount: number; coveredBy?: string | null; message: string }
export interface ListingMarketCheck {
  mode: CompareSource
  apiSupported: boolean
  reason?: string | null
  provider?: string | null
  label?: string | null
  quote?: MarketQuote | null
  manualPrice?: number | null
  manualSource?: string | null
  openPrice: number
  nextCheck?: CheckPreview | null
  validUntil?: string | null
  featuredUntil?: string | null
  featuredPrepaid?: number | null
  featuredPayLater?: number | null
  featuredDays: number
  chargeMessage?: string | null
}

export type BillingMethod = 'Prepaid' | 'PayLater' | 'Subscription'
export type UsageKind = 'AutoCheck' | 'ManualCheck' | 'Featured' | 'Subscription' | 'TopUp' | 'BillPayment' | 'Adjustment' | 'Addon' | 'Ocr' | 'RequestFee' | 'WhatsApp' | 'Ai' | 'Planner' | 'Crm' | 'Announcement' | 'SiteChat'
export interface BillingSettings {
  enabled: boolean
  chargeAutoChecks: boolean
  chargeManualChecks: boolean
  chargeFeatured: boolean
  prepaidEnabled: boolean
  prepaidRate: number
  payLaterEnabled: boolean
  payLaterRate: number
  payLaterLimit: number
  subscriptionEnabled: boolean
  subscriptionFee: number
  subscriptionChecks: number
  featuredPrepaid: number
  featuredPayLater: number
  featuredDays: number
  minTopUp: number
  planFreeChecks: Record<PlanTier, number>
}
export interface Usage { id: number; kind: UsageKind; description: string; amount: number; method?: BillingMethod | null; coveredBy?: string | null; settled: boolean; createdAt: string }
export interface PriceService {
  rates: BillingSettings
  method: BillingMethod
  walletBalance: number
  outstanding: number
  payLaterLimit: number
  subscriptionUntil?: string | null
  subscriptionChecksUsed: number
  planFreeChecks: number
  planChecksUsed: number
  autoChecks: boolean
  checksThisMonth: number
  spentThisMonth: number
  recent: Usage[]
}
/** STSNP login and search settings (the password is the provider's encrypted API key). */
export interface StsnpConfig { loginUrl?: string | null; username?: string | null; loginBody?: string | null; tokenPath?: string | null; agentId?: string | null; tenantId?: string | null; module?: string | null; cabin?: string | null }

export interface PriceProvider {
  id: number
  name: string
  kind: 'SerpApi' | 'Custom' | 'Stsnp' | 'StsnpHotel' | 'Simulated'
  isActive: boolean
  usable: boolean
  stsnp?: StsnpConfig | null
  apiKeyHint?: string | null
  costPerCall: number
  freeCallsPerMonth: number
  label?: string | null
  categories: InventoryCategory[]
  urlTemplate?: string | null
  pricePath?: string | null
  carrierPath?: string | null
  linkPath?: string | null
  authHeader?: string | null
  callsToday: number
  callsMonth: number
}
export interface SellerAccountRow {
  userId: number
  agencyName: string
  plan: PlanTier
  method: BillingMethod
  walletBalance: number
  outstanding: number
  payLaterLimit: number
  subscriptionUntil?: string | null
  checksThisMonth: number
  spentThisMonth: number
  spentTotal: number
}

// ---------- Own portals & partner API ----------
export type ChannelKind = 'PortalB2B' | 'PortalB2C' | 'Api'
export type OrderPayment = 'Credit' | 'Online' | 'Offline'
export type PortalCustomerStatus = 'Pending' | 'Active' | 'Blocked'
export interface ChannelItem {
  id: number
  category: InventoryCategory
  title: string
  description?: string | null
  origin?: string | null
  destination?: string | null
  startDate?: string | null
  endDate?: string | null
  available: number
  unit: string
  currency: string
  price: number
  isPerNight: boolean
  useRateCalendar: boolean
  attributes?: Record<string, string> | null
  images: string[]
  inclusions?: string | null
  exclusions?: string | null
  cancellationPolicy?: string | null
  instant: boolean
  rateCard?: RateCardView | null
  package?: import('../components/PackageView').PackageInfo | null
  bus?: import('../components/Bus').BusView | null
  visa?: import('../components/Visa').VisaView | null
  cruise?: import('../components/Cruise').CruiseView | null
  hotel?: import('../components/HotelRooms').HotelRoomsView | null
  event?: import('../components/Event').EventView | null
}
export interface ChannelOrder {
  /** Which of the owner's websites it came from: "Main website", a mini-site's title or "API". */
  site?: string | null
  id: number
  reference: string
  channel: ChannelKind
  status: 'Pending' | 'Confirmed' | 'Cancelled' | 'Rejected' | 'Failed' | 'CancellationRequested'
  externalReference?: string | null
  inventoryId: number
  title: string
  category: InventoryCategory
  origin?: string | null
  destination?: string | null
  travelDate?: string | null
  nights: number
  quantity: number
  travellers: Traveller[]
  customerName: string
  customerEmail?: string | null
  customerPhone?: string | null
  currency: string
  unitPrice: number
  totalAmount: number
  payment: OrderPayment
  paid: boolean
  supplierReference?: string | null
  ticketDetails?: string | null
  attachmentUrl?: string | null
  cancelRequested: boolean
  createdAt: string
  costAmount?: number | null
  bookingReference?: string | null
  customerLabel?: string | null
  fromSupplier?: boolean
  serviceDetails?: string | null
}
export interface PortalPublic {
  slug: string
  brandName: string
  tagline?: string | null
  about?: string | null
  logoUrl?: string | null
  /** Square PNG (512 × 512) for the installable app. */
  appIconUrl?: string | null
  primaryColor: string
  accentColor: string
  contactEmail?: string | null
  contactPhone?: string | null
  b2BEnabled: boolean
  b2CEnabled: boolean
  onlinePayment: boolean
  available: boolean
  paymentProvider?: string | null
  paymentKey?: string | null
  /** Installable as an app; the agency's own app icon (PNG). */
  app?: boolean
  appIcon?: string | null
}
export interface PortalSettings {
  id?: number | null
  slug: string
  subdomain?: string | null
  customDomain?: string | null
  customDomainApproved: boolean
  brandName: string
  tagline?: string | null
  about?: string | null
  logoUrl?: string | null
  /** Square PNG (512 × 512) for the installable app. */
  appIconUrl?: string | null
  primaryColor: string
  accentColor: string
  contactEmail?: string | null
  contactPhone?: string | null
  b2BEnabled: boolean
  b2BAutoApprove: boolean
  b2BMarkupType: MarkupType
  b2BMarkup: number
  b2CEnabled: boolean
  b2CMarkupType: MarkupType
  b2CMarkup: number
  b2COnlinePayment: boolean
  includeOwnInventory: boolean
  includeSupplierContent: boolean
  isActive: boolean
  suspendedByAdmin: boolean
}
export interface Entitlement { portal: boolean; portalByPlan: boolean; portalAddonUntil?: string | null; api: boolean; apiByPlan: boolean; apiAddonUntil?: string | null; addonAllowed?: boolean; minPlan?: string }
export interface MyPortalResponse {
  portal: PortalSettings | null
  entitlement: Entitlement
  options: { allowSubdomains: boolean; allowCustomDomains: boolean; baseDomain: string; portalAddonEnabled: boolean; portalAddonPrepaid: number; portalAddonPayLater: number; b2COnlinePaymentsAllowed: boolean; allowInstallableApp?: boolean }
  catalog: { own: number; suppliers: number; supplierCount: number }
}
export interface PortalCustomer {
  id: number
  name: string
  company?: string | null
  email: string
  phone: string
  status: PortalCustomerStatus
  creditLimit: number
  creditUsed: number
  markupType?: MarkupType | null
  markupValue?: number | null
  createdAt: string
  balanceMode: 'Credit' | 'Prepaid'
  balance: number
  balanceCurrency: string
  dailyLooks?: number | null
  maxRatio?: number | null
}
export interface ApiPartner {
  id: number
  name: string
  contactEmail?: string | null
  keyPrefix: string
  markupType: MarkupType
  markupValue: number
  canBook: boolean
  creditLimit: number
  creditUsed: number
  isActive: boolean
  lastUsedAt?: string | null
  dailyLooks?: number | null
  maxRatio?: number | null
  createdAt: string
}
export interface ChannelSettings {
  /** Agencies' websites can be installed as an app. */
  allowInstallableApp?: boolean
  portalPlans: Record<PlanTier, boolean>
  apiPlans: Record<PlanTier, boolean>
  portalAddonEnabled: boolean
  portalAddonPrepaid: number
  portalAddonPayLater: number
  apiAddonEnabled: boolean
  apiAddonPrepaid: number
  apiAddonPayLater: number
  maxApiPartners: number
  allowSubdomains: boolean
  allowCustomDomains: boolean
  baseDomain: string
  b2COnlinePaymentsAllowed: boolean
}

// ---------- Movie / event ticket resale ----------
export type TicketKind = 'Movie' | 'Event'
export type TicketListingStatus = 'PendingReview' | 'Live' | 'Sold' | 'Expired' | 'Rejected' | 'Withdrawn' | 'Removed'
export type TicketSaleStatus = 'AwaitingPayment' | 'Paid' | 'Completed' | 'Disputed' | 'Refunded' | 'Cancelled'
export type FeePayer = 'Seller' | 'Buyer' | 'Split'
export interface TicketListing {
  id: number
  kind: TicketKind
  title: string
  venue: string
  city: string
  showAt: string
  seatInfo?: string | null
  quantity: number
  currency: string
  facePrice: number
  price: number
  buyerTotal: number
  buyerFee: number
  savingsPercent: number
  notes?: string | null
  sellerMarket: string
  sellerName?: string | null
  status: TicketListingStatus
  reviewNote?: string | null
  createdAt: string
  isOwn: boolean
  sale?: { reference: string; status: TicketSaleStatus; sellerPayout: number; payoutStatus: PayoutStatus; disputeReason?: string | null } | null
  declaredTransferable?: boolean
  /** Admin only: "PAN: ABCDE1234F". */
  sellerId?: string | null
  /** The ticket file was deleted after the show (privacy). */
  fileDeleted?: boolean
}
export interface TicketReport {
  id: number; reference: string; listingId?: number | null; eventName: string; listingStatus?: string | null; sellerName?: string | null; reason: string; details?: string | null
  reporterName: string; reporterEmail: string; organisation?: string | null; status: 'Open' | 'Removed' | 'Dismissed'; adminNote?: string | null; decidedBy?: string | null; decidedAt?: string | null; createdAt: string
}
export interface TicketSale {
  id: number
  reference: string
  status: TicketSaleStatus
  listingId: number
  kind: TicketKind
  title: string
  venue: string
  city: string
  showAt: string
  seatInfo?: string | null
  quantity: number
  currency: string
  facePrice: number
  price: number
  buyerFee: number
  sellerFee: number
  total: number
  sellerPayout: number
  buyerName: string
  buyerEmail?: string | null
  buyerPhone?: string | null
  sellerName: string
  sellerGst?: string | null
  sellerAddress?: string | null
  createdAt: string
  paidAt?: string | null
  completedAt?: string | null
  disputeReason?: string | null
  resolutionNote?: string | null
  canDownload: boolean
  isSeller: boolean
  payoutStatus: PayoutStatus
  payoutReference?: string | null
  releaseBy: string
}
export interface TicketSettings {
  enabled: boolean
  autoPublish: boolean
  feePercent: number
  feePayer: FeePayer
  maxPerShow: number
  maxListingsPerMonth: number
  holdHoursAfterShow: number
  stopSalesMinutesBeforeShow: number
  allowTravellers: boolean
  /** Safety (24 Nov 2026): one event / word per line (cricket, IPL… by default). */
  blockedEvents?: string | null
  requireDeclaration: boolean
  sellerCheck: 'None' | 'IdNumber' | 'Verified'
  /** Printed value a seller may list a month, 0 = no cap. */
  maxValuePerMonth: number
  /** "IN" / "IN,AE,US". */
  markets: string
  deleteFilesAfterDays: number
}

/** Platform search switches (server CatalogService.OptionsAsync, GET /api/search/settings). */
export interface SearchSettings { enabled: boolean; portalSearch: boolean; publicMode: 'Off' | 'LoginToSee' | 'Prices' }
