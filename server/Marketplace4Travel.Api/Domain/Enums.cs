namespace Marketplace4Travel.Api.Domain;

/// <summary>
/// The five cumulative plan tiers. Each tier includes everything in the tiers below it.
/// </summary>
/// <summary>
/// What kind of business a tenant is (EventGaruda, 12 Dec 2026: "all tenant combinations"; owner chose "business type + same rights"):
/// it sets menus, wording, the home screen and defaults; what an account may do still comes from its plan.
/// </summary>
public enum BusinessType { Organiser = 1, Venue = 2, Promoter = 3, Agency = 4 }

public enum PlanTier
{
    Basic = 1,          // Register as agent, access all marketplace content
    BasicPlus = 2,      // + own inventory, use in-house
    Premium = 3,        // + share inventory with selected agents
    PremiumPlus = 4,    // + share inventory to the marketplace
    PremiumPlusApi = 5  // + own API to distribute to other portals
}

/// <summary>Advertiser: an outside company buying ad space (advertising pages only).</summary>
public enum UserRole { Agent = 1, Admin = 2, Advertiser = 3 }

public enum AccountStatus { Pending = 1, Active = 2, Suspended = 3 }

public enum InventoryCategory
{
    Airline = 1,
    Hotel = 2,
    Holidays = 3,
    Bus = 4,
    Car = 5,
    Visa = 6,
    Activity = 7,
    Sightseeing = 8,
    Helicopter = 9,
    Cruise = 10,
    /// <summary>Event tickets with seat allotment (owner, 20 Nov 2026): concerts, shows, conferences, sports, festivals.</summary>
    Event = 11,
    /// <summary>Travel / holiday insurance plans from licensed agencies (owner, 25 Nov 2026).</summary>
    Insurance = 12,
    /// <summary>Rail passes and international rail (Eurail…); not IRCTC (owner, 25 Nov 2026).</summary>
    Rail = 13,
    /// <summary>Charters: aircraft / private jet, helicopter, yacht / boat, coach / bus / car with driver (owner, 25 Nov 2026).</summary>
    Charter = 14,
    /// <summary>MICE: meetings, incentives, conferences, exhibitions; packages per delegate + MICE enquiries (owner, 25 Nov 2026).</summary>
    Mice = 15,
    /// <summary>Airport services (owner, 26 Nov 2026): meet &amp; greet, fast track, VIP / lounge for arrival, departure and transit; own listings
    /// plus live Airssist packages (MP4's reseller account and agencies' own Airssist keys).</summary>
    AirportService = 16
}

/// <summary>Who can see a listing. The seller's plan limits which values are allowed.</summary>
public enum Visibility
{
    Private = 1,        // Basic Plus: in-house only
    SelectedAgents = 2, // Premium: chosen connected agents
    Marketplace = 3     // Premium Plus: every agent can see it, booking needs a handshake
}

/// <summary>How a booking is confirmed.</summary>
public enum BookingMode
{
    Online = 1,  // Goes live at once: on handshake credit, or paid straight to the seller's own gateway / link
    Offline = 2, // Request is sent to the seller, who confirms manually (handshake request; seller attaches their payment link)
    RequestOnly = 3 // No money taken: the seller accepts, counters or declines
}

public enum InventoryStatus { Draft = 1, Active = 2, Paused = 3, SoldOut = 4, Expired = 5 }

public enum ConnectionStatus { Pending = 1, Accepted = 2, Rejected = 3, Blocked = 4 }

public enum MarkupType { Fixed = 1, Percent = 2 }

/// <summary>The four customer types a seller prices for.</summary>
public enum CustomerTier
{
    Own = 0,       // Mine: the seller's own in-house use (base price)
    MyAgent = 1,   // Agents the seller already knows (marked "My agent")
    Handshake = 2, // Agents connected through the Marketplace4Travel platform
    Open = 3       // Unknown agents booking open stock without a handshake
}

/// <summary>How the seller knows a connected buyer.</summary>
public enum ConnectionKind
{
    Handshake = 1, // Met through the platform
    MyAgent = 2    // Known before (the seller's own agent)
}

public enum BookingStatus { Pending = 1, Confirmed = 2, Rejected = 3, Cancelled = 4 }

public enum BookingSource
{
    InHouse = 1,    // Seller booking their own inventory for their own customer
    Network = 2     // Buyer booking a connected seller's inventory
}

public enum LedgerEntryType
{
    BookingDebit = 1,   // Credit used by a booking
    Refund = 2,         // Credit returned when a booking is cancelled
    Payment = 3,        // Buyer paid the seller, which frees up credit
    Adjustment = 4,
    // Top-up balance (advance) entries (3 Dec 2026): BalanceAfter is the top-up balance, not the credit used.
    TopUp = 5,          // Money the buyer paid in advance (or left over after paying its bookings)
    AdvanceUse = 6,     // A booking paid from the top-up balance
    AdvanceBack = 7,    // A booking paid from it was rejected / cancelled: the money goes back to the balance
    AdvanceReturn = 8   // The seller gave top-up money back to the buyer
}

/// <summary>How a My agent / Handshake buyer pays this seller (3 Dec 2026, the seller decides per agency after checking trust).</summary>
public enum AccountPayMode
{
    Credit = 0, // a credit limit (as before)
    Topup = 1,  // only money paid in advance (top-up balance); no credit
    Both = 2    // the top-up balance first, then the credit limit
}

public enum OtpPurpose { Login = 1, ResetPassword = 2, TwoFactor = 3 }

public enum PaymentMode { Online = 1, Offline = 2 }

public enum RequestStatus { Pending = 1, Approved = 2, Rejected = 3 }

public enum PaymentPurpose
{
    PlanUpgrade = 1,      // Agent pays the platform for a plan
    CreditSettlement = 2, // Buyer pays outstanding credit to a seller (collected by the platform, paid out to the seller)
    BookingPayment = 3,   // Buyer pays one booking request on the platform (paid out to the seller)
    WalletTopUp = 4,      // Seller adds money to their price-service wallet
    ServiceBill = 5,      // Seller pays their pay-later price-service bill
    PortalOrder = 6,      // A traveller pays a portal order online (collected by the platform, paid out to the portal owner)
    TicketResale = 7,     // Buyer pays for a resold movie/event ticket (held by the platform until the buyer confirms or the show starts)
    PlatformBill = 8,     // Seller pays their monthly platform-fee bill
    AdCampaign = 9        // An advertiser pays for a campaign (views / clicks budget or flat price)
}

/// <summary>How long a plan purchase runs.</summary>
public enum BillingCycle { Yearly = 1, Monthly = 2 }

/// <summary>A platform fee on one sale: Pending (not billed yet), Billed (on an open bill), Paid, Reversed (booking cancelled), Waived (by admin).</summary>
public enum PlatformFeeStatus { Pending = 1, Billed = 2, Paid = 3, Reversed = 4, Waived = 5 }

public enum PlatformBillStatus { Open = 1, Paid = 2, Overdue = 3, Waived = 4 }

/// <summary>How a booking is paid.</summary>
public enum BookingPaymentMethod
{
    InHouse = 0, // Seller's own use, nothing to pay
    Credit = 1,  // Charged to the buyer's credit with the seller (needs a handshake)
    Direct = 2   // Booking request, paid separately per booking (offline, seller's own link, or on the platform)
}

public enum BookingPaymentStatus
{
    NotRequired = 0, // In-house or on credit
    Awaiting = 1,    // Request sent, payment not yet arranged
    Requested = 2,   // Seller asked the buyer to pay on the platform
    Paid = 3
}

public enum PaymentStatus { Created = 1, Paid = 2, Failed = 3 }

public enum PayoutStatus { NotApplicable = 0, Pending = 1, Settled = 2 }

/// <summary>How a seller pays for the price-check service beyond their plan's free checks.</summary>
public enum BillingMethod { Prepaid = 1, PayLater = 2, Subscription = 3 }

public enum UsageKind { AutoCheck = 1, ManualCheck = 2, Featured = 3, Subscription = 4, TopUp = 5, BillPayment = 6, Adjustment = 7, Addon = 8, Ocr = 9, RequestFee = 10, WhatsApp = 11, Ai = 12, Planner = 13, Crm = 14, Announcement = 15, SiteChat = 16, MiniSite = 17, GiftCard = 18 }

/// <summary>Where a channel order came from: the owner's portal (sub-agents or travellers) or a partner's API.</summary>
public enum ChannelKind { PortalB2B = 1, PortalB2C = 2, Api = 3 }
public enum PortalCustomerStatus { Pending = 1, Active = 2, Blocked = 3 }
/// <summary>How the end customer pays the portal owner: on credit (sub-agents, API partners), online (travellers) or offline.</summary>
public enum OrderPayment { Credit = 1, Online = 2, Offline = 3, Prepaid = 4 }

/// <summary>Who is looking (searching, viewing, quoting): an agent, the agent's whole channel (portal + API), a portal sub-agent, a portal visitor, an API partner or a public visitor.</summary>
public enum LookActor { Agent = 1, Channel = 2, SubAgent = 3, Visitor = 4, Partner = 5, Public = 6 }

/// <summary>What happens when the look-to-book limit is crossed.</summary>
public enum LookAction { Warn = 1, BlockDay = 2, BlockUntilBooking = 3 }

/// <summary>How a portal sub-agent pays: credit with the agency, or a prepaid balance the agency tops up.</summary>
public enum BalanceMode { Credit = 1, Prepaid = 2 }

public enum BalanceEntryKind { TopUp = 1, Order = 2, Refund = 3, Adjustment = 4 }

/// <summary>Company (KYC) verification of a supplier.</summary>
public enum VerificationStatus { NotSubmitted = 0, Pending = 1, Verified = 2, Rejected = 3 }

/// <summary>A service-level breach recorded against a supplier.</summary>
public enum BreachKind { NotAcknowledged = 1, Expired = 2, TicketLate = 3, RefundOverdue = 4, Complaint = 5, Other = 6, BookedElsewhere = 7 }
public enum PenaltyKind { Warning = 1, ScoreDeduction = 2, Fine = 3, Suspension = 4 }
public enum PenaltyStatus { Active = 1, Cancelled = 2, Ended = 3 }
public enum ComplaintStatus { Open = 1, InProgress = 2, Resolved = 3, Closed = 4 }
public enum ChatThreadKind { Booking = 1, Complaint = 2, Support = 3, Visa = 4 }
public enum BookingChangeKind { Schedule = 1, Terminal = 2, FlightNumber = 3, Date = 4, Cancellation = 5, Hotel = 6, Other = 7 }
public enum VisaStatus { DocumentsPending = 1, DocumentsReceived = 2, Submitted = 3, InProcess = 4, Approved = 5, Rejected = 6, Delivered = 7, Cancelled = 8, InfoRequested = 9 }
/// <summary>The agency's own work on a visa (kept apart from the official embassy status).</summary>
public enum VisaStage { Documents = 1, Verification = 2, Preparation = 3, QualityCheck = 4, ReadyToSubmit = 5, WithAuthority = 6, Collection = 7, Completed = 8 }
public enum VisaDocStatus { Uploaded = 1, Accepted = 2, Rejected = 3 }
public enum AutoRenewStatus { Created = 1, Active = 2, Halted = 3, Cancelled = 4, Completed = 5 }
public enum BookingChangeStatus { Pending = 1, Accepted = 2, Rejected = 3, NoAnswer = 4, Info = 5 }

/// <summary>Resale is limited to movie and event tickets (name usually not checked at entry).</summary>
public enum TicketKind { Movie = 1, Event = 2 }
public enum TicketListingStatus { PendingReview = 1, Live = 2, Sold = 3, Expired = 4, Rejected = 5, Withdrawn = 6, Removed = 7 }
/// <summary>Paid = money held by the platform. Completed = released to the seller.</summary>
public enum TicketSaleStatus { AwaitingPayment = 1, Paid = 2, Completed = 3, Disputed = 4, Refunded = 5, Cancelled = 6 }
public enum FeePayer { Seller = 1, Buyer = 2, Split = 3 }


public enum SellerGatewayStatus { Active = 1, Failed = 2, DisabledByAdmin = 3 }

public enum AuditCategory { Change = 1, Booking = 2, Money = 3, Security = 4, Notification = 5, Settings = 6 }
public enum AuditSeverity { Info = 1, Warning = 2, Critical = 3 }
/// <summary>Admin team roles. Super admin: everything. Finance: money areas. Support: agents, bookings, support. Read-only: sees all, changes nothing.</summary>
public enum AdminRole { SuperAdmin = 1, Finance = 2, Support = 3, ReadOnly = 4 }

public enum SubscriptionKind { Plan = 1, Portal = 2, Api = 3, PriceService = 4 }
