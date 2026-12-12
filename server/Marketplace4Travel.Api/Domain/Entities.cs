namespace Marketplace4Travel.Api.Domain;

/// <summary>A registered agency user. One account can act as both buyer and seller.</summary>
public class User
{
    public int Id { get; set; }
    public string Title { get; set; } = "Mr.";
    public string FirstName { get; set; } = "";
    public string LastName { get; set; } = "";
    public string AgencyName { get; set; } = "";
    /// <summary>IANA time zone for texts written for this agency and its "today" (null = the market's default: India / Dubai / New York).</summary>
    public string? TimeZone { get; set; }
    public string Email { get; set; } = "";
    public string Phone { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public string City { get; set; } = "";
    public string Country { get; set; } = "India";
    /// <summary>Full billing address, printed on invoices.</summary>
    public string? Address { get; set; }

    /// <summary>Home market code (IN, AE, US…). Decides which open stock the agent sees by default.</summary>
    public string MarketCode { get; set; } = "IN";
    /// <summary>Seller opted in: their open-marketplace fares and packages may show on the Marketplace4Travel home page.</summary>
    public bool ShowOnHome { get; set; }
    /// <summary>Currencies this agent sells in, comma separated (e.g. "AED,USD"). Listings must use one of them.</summary>
    public string TradeCurrencies { get; set; } = "INR";
    /// <summary>Currency the agent wants prices converted into for display (their own ROE table). Null = no conversion.</summary>
    public string? DisplayCurrency { get; set; }
    /// <summary>Convert prices with my own ROE table instead of the platform's daily rates (display only).</summary>
    public bool UseOwnRoe { get; set; }
    public string? GstNumber { get; set; }
    /// <summary>Insurance (25 Nov 2026): the agency's IRDAI licence / POSP number and type; MP4 admin verifies it before other agents see its plans.</summary>
    public string? InsuranceLicence { get; set; }
    public string? InsuranceLicenceType { get; set; }
    public string? InsuranceInsurer { get; set; }
    public DateTime? InsuranceVerifiedAt { get; set; }
    public string? About { get; set; }

    public UserRole Role { get; set; } = UserRole.Agent;
    public AccountStatus Status { get; set; } = AccountStatus.Pending;
    public PlanTier Plan { get; set; } = PlanTier.Basic;
    public DateTime? PlanExpiresAt { get; set; }

    public string ReferralCode { get; set; } = "";
    public int? ReferredById { get; set; }
    /// <summary>Onboarding (26 Nov 2026): "How did you know about us?" (one of the admin's options, or "Other" + text).</summary>
    public string? HeardFrom { get; set; }
    public string? HeardFromText { get; set; }
    /// <summary>The MP4 admin team member who looks after this agency (account manager).</summary>
    public int? AccountManagerId { get; set; }
    public DateTime? AccountManagerSince { get; set; }
    /// <summary>Sign-up email check (28 Nov 2026): true until the agency clicks the link in its sign-up email (older accounts: false).</summary>
    public bool EmailUnconfirmed { get; set; }

    /// <summary>SHA-256 hash of the API key (Premium Plus API only).</summary>
    /// <summary>The seller's own payment link (razorpay.me, Paytm link, UPI), shown to buyers on Online bookings.</summary>
    /// <summary>For admins: their team role (null = Super admin).</summary>
    public AdminRole? AdminRole { get; set; }
    public string? PaymentLink { get; set; }
    /// <summary>Supplier's default: the platform fee is collected from the buyer (a separate line in the booking) instead of paid by the supplier.</summary>
    public bool FeeFromBuyer { get; set; }
    public string? ApiKeyHash { get; set; }
    public string? ApiKeyPrefix { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public string FullName => $"{FirstName} {LastName}".Trim();
}

public class OtpCode
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public string CodeHash { get; set; } = "";
    public OtpPurpose Purpose { get; set; }
    public DateTime ExpiresAt { get; set; }
    public int Attempts { get; set; }
    public bool Used { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Inventory
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;

    public InventoryCategory Category { get; set; }
    public string Title { get; set; } = "";
    public string? Description { get; set; }

    /// <summary>Primary location (city or route origin).</summary>
    public string? Origin { get; set; }
    /// <summary>Route destination where applicable (flight, bus, cruise...).</summary>
    public string? Destination { get; set; }

    public DateTime? StartDate { get; set; }
    public DateTime? EndDate { get; set; }

    public int TotalQuantity { get; set; }
    public int AvailableQuantity { get; set; }
    /// <summary>Units held back, not for sale (owner, 26 Nov 2026). TotalQuantity is what is for sale; blocking moves units out of it, releasing back.
    /// Date-wise listings: the sum over upcoming dates (RecalcCalendarSummary).</summary>
    public int BlockedQuantity { get; set; }
    /// <summary>Unit label: seat, room, pax, vehicle, application...</summary>
    public string Unit { get; set; } = "unit";

    public string Currency { get; set; } = "INR";
    /// <summary>The seller's net price per unit. Buyers see this plus the markup set on their connection.</summary>
    public decimal NetPrice { get; set; }

    public Visibility Visibility { get; set; } = Visibility.Private;
    public BookingMode BookingMode { get; set; } = BookingMode.Offline;
    /// <summary>Also send this listing out through the seller's API (Premium Plus API).</summary>
    public bool ApiDistribution { get; set; }
    public InventoryStatus Status { get; set; } = InventoryStatus.Active;

    /// <summary>Category-specific fields as JSON (airline, flight no, star rating...).</summary>
    public string AttributesJson { get; set; } = "{}";
    /// <summary>Image URLs as a JSON array.</summary>
    public string ImagesJson { get; set; } = "[]";

    public string? Inclusions { get; set; }
    public string? Exclusions { get; set; }
    public string? CancellationPolicy { get; set; }
    public string? Terms { get; set; }

    /// <summary>GST percentage included in the price, shown on the invoice. 0 means no GST breakdown.</summary>
    public decimal GstPercent { get; set; }

    /// <summary>
    /// True when price and stock are set per date (series fares, hotel night rates).
    /// NetPrice and the quantities then act as a summary, and InventoryRate rows are the source of truth.
    /// </summary>
    public bool UseRateCalendar { get; set; }

    // ----- Stock alerts & break-even -----
    /// <summary>What the seller paid per unit (private). Used for the break-even chart. Null = not tracked.</summary>
    public decimal? PurchaseCost { get; set; }
    /// <summary>Paused automatically because the seller's plan ended (restored when they renew).</summary>
    public bool PausedForPlan { get; set; }
    /// <summary>Auto-pricing: lower the price step by step when stock is at risk of going unsold (and raise it when selling fast).</summary>
    public bool AutoPricing { get; set; }
    /// <summary>Never price below this (defaults to the purchase cost).</summary>
    public decimal? FloorPrice { get; set; }
    public decimal MaxDiscountPercent { get; set; } = 30;
    public bool AllowRaise { get; set; }
    public decimal MaxRaisePercent { get; set; } = 10;
    /// <summary>The price when auto-pricing was switched on; the limits are measured from it.</summary>
    public decimal? AutoAnchorPrice { get; set; }
    public DateTime? LastAutoPriceAt { get; set; }
    /// <summary>Car rate card (services + extras) as JSON. When set, buyers pick a service and the price follows it.</summary>
    public string? RateCardJson { get; set; }
    /// <summary>Supplier trust: completeness of the listing (0-100), and a hold that keeps it off the open Marketplace (handshake buyers still see it).</summary>
    public int ContentScore { get; set; }
    public bool TrustHold { get; set; }
    /// <summary>Package builder (holidays, activities, sightseeing): overview, highlights, day-by-day itinerary, add-ons, FAQs… as JSON.</summary>
    public string? PackageJson { get; set; }
    /// <summary>Bus seat map, seat-type prices, boarding / dropping points, amenities, cancellation (Infrastructure/Buses.cs).</summary>
    public string? BusJson { get; set; }
    /// <summary>Cruise: ship, day-by-day itinerary, cabin categories, sail dates with per-person fares and cabins for sale (Infrastructure/Cruises.cs).</summary>
    public string? CruiseJson { get; set; }
    /// <summary>Hotel room prices by occupancy (Infrastructure/Hotels.cs).</summary>
    public string? HotelJson { get; set; }
    /// <summary>Flights: fare buckets sold cheapest first, each with its seats, price and optional PNR (Infrastructure/FlightMaster.cs).</summary>
    public string? FareBucketsJson { get; set; }
    /// <summary>Event: venue sections (seated / tables / standing), shows, offers, content and channels (Infrastructure/Events.cs).</summary>
    public string? EventJson { get; set; }
    /// <summary>Visa product: country, type, fees, processing, documents checklist (Infrastructure/Visas.cs).</summary>
    public string? VisaJson { get; set; }
    public string? TrustHoldReason { get; set; }
    /// <summary>Alert when available stock falls to this level. Null = automatic (20% of stock), 0 = off. Per date on calendar listings.</summary>
    public int? LowStockAlert { get; set; }
    /// <summary>The low-stock alert has been sent and is not sent again until stock rises above the level.</summary>
    public bool LowStockNotified { get; set; }

    // ----- Lowest-fare deals & market price comparison -----
    /// <summary>Seller allows this listing to be advertised in the lowest-fare deals (public and portal, as the admin allows).</summary>
    public bool AdvertiseDeal { get; set; } = true;
    /// <summary>Platform fee for this listing: true = collected from the buyer, false = the supplier pays it, null = the supplier's default.</summary>
    public bool? FeeFromBuyer { get; set; }
    /// <summary>A market price the seller saw elsewhere (used for categories compared manually, or when no Google price is found).</summary>
    public decimal? MarketReferencePrice { get; set; }
    /// <summary>Where that price was seen, e.g. "MakeMyTrip", "Booking.com".</summary>
    public string? MarketReferenceSource { get; set; }
    public DateTime? MarketReferenceAt { get; set; }
    /// <summary>The API market price may be shown until this time (set by each paid/free check).</summary>
    public DateTime? MarketCheckValidUntil { get; set; }
    /// <summary>Last automatic check attempt (paid or not), so listings without credit don't block the queue.</summary>
    public DateTime? MarketCheckAttemptAt { get; set; }
    /// <summary>Paid featured placement in the lowest-fare deals until this time.</summary>
    public DateTime? FeaturedUntil { get; set; }
    /// <summary>The seller allows this listing in partner channels: agents' own portals and partner APIs (connected buyers only).</summary>
    public bool AllowPartnerChannels { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public List<InventorySelectedAgent> SelectedAgents { get; set; } = new();
    public List<InventoryRate> Rates { get; set; } = new();

    /// <summary>Hotels and cars are priced per night or day. A booking covers a range of dates.</summary>
    public bool IsPerNight => Category is InventoryCategory.Hotel or InventoryCategory.Car;

    // ----- Markets -----
    /// <summary>Visible to agents in every market.</summary>
    public bool AllMarkets { get; set; }
    /// <summary>Target markets as ",IN,AE," (leading/trailing commas make exact matching easy).</summary>
    public string Markets { get; set; } = ",IN,";

    // ----- Resale chain -----
    /// <summary>Other agents (Premium and above, with a handshake) may resell this listing to their own buyers.</summary>
    public bool AllowResale { get; set; }
    /// <summary>The listing this one resells (its direct supplier). Null for original listings.</summary>
    public int? SourceInventoryId { get; set; }
    public Inventory? SourceInventory { get; set; }
    /// <summary>The original listing at the top of the chain. Stock and dates live there.</summary>
    public int? RootInventoryId { get; set; }
    /// <summary>Conversion the reseller applies: 1 unit of the supplier's currency = this many units of this listing's currency.</summary>
    public decimal ResaleFxRate { get; set; } = 1;

    public bool IsResale => SourceInventoryId != null;

    /// <summary>Supplier APIs: the hidden listing of a seller's API connection (books live API fares; never shown in lists or search).</summary>
    public int? SupplierConnectionId { get; set; }

    /// <summary>Manual booking for an agent (owner, 25 Nov 2026): the one-off private listing a seller made to issue a booking of a product that
    /// isn't on the platform to this buyer agency. Never shown in lists or search; only that buyer can book it, once.</summary>
    public int? IssuedForId { get; set; }

    // ----- Customer-type pricing -----
    // NetPrice (or the date's rate) is the "Mine" base price. Each other customer type adds
    // a fixed amount (can be negative for a discount) or a percentage on top of it.
    public MarkupType AgentMarkupType { get; set; } = MarkupType.Fixed;
    public decimal AgentMarkup { get; set; }
    public MarkupType HandshakeMarkupType { get; set; } = MarkupType.Fixed;
    public decimal HandshakeMarkup { get; set; }
    public MarkupType OpenMarkupType { get; set; } = MarkupType.Fixed;
    public decimal OpenMarkup { get; set; }

    /// <summary>The price for a customer type, given the base price (listing price or that date's rate).</summary>
    public decimal TierPrice(CustomerTier tier, decimal basePrice) => tier switch
    {
        CustomerTier.MyAgent => Apply(AgentMarkupType, AgentMarkup, basePrice),
        CustomerTier.Handshake => Apply(HandshakeMarkupType, HandshakeMarkup, basePrice),
        CustomerTier.Open => Apply(OpenMarkupType, OpenMarkup, basePrice),
        _ => basePrice
    };

    private static decimal Apply(MarkupType type, decimal value, decimal basePrice) =>
        Math.Max(0, type == MarkupType.Percent ? basePrice + Math.Round(basePrice * value / 100m, 2) : basePrice + value);
}

/// <summary>Price and stock for one date of a calendar-based listing.</summary>
/// <summary>Seats log (owner, 26 Nov 2026): every add / reduce / block / release from the Seats button, with who, when and why.</summary>
public class StockChange
{
    public int Id { get; set; }
    public int InventoryId { get; set; }
    public int SellerId { get; set; }
    /// <summary>add | reduce | block | release</summary>
    public string Action { get; set; } = "";
    public int Quantity { get; set; }
    /// <summary>Date-wise listings: the first and last date changed (null = the whole listing).</summary>
    public DateTime? DateFrom { get; set; }
    public DateTime? DateTo { get; set; }
    public int Dates { get; set; }
    public string? BucketId { get; set; }
    public string? BucketName { get; set; }
    public string? Note { get; set; }
    public int ByUserId { get; set; }
    public int? ByStaffId { get; set; }
    public string ByName { get; set; } = "";
    /// <summary>After the change, e.g. "For sale 48 · Sold 12 · Blocked 4 · Left 36".</summary>
    public string After { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class InventoryRate
{
    public int Id { get; set; }
    public int InventoryId { get; set; }
    public Inventory Inventory { get; set; } = null!;
    public DateTime Date { get; set; }
    public decimal NetPrice { get; set; }
    public int TotalQuantity { get; set; }
    public int AvailableQuantity { get; set; }
    /// <summary>Seats / units held back on this date, not for sale (owner, 26 Nov 2026: "add or reduce or block seats"). Not part of TotalQuantity.</summary>
    public int BlockedQuantity { get; set; }
    public bool LowStockNotified { get; set; }
    public bool IsClosed { get; set; }
    /// <summary>Owner, 25 Nov 2026 ("p&l will calculate and break even"): the seller's buying cost per unit on this date (private).</summary>
    public decimal? PurchaseCost { get; set; }
    /// <summary>Fare buckets on this date: PNR and buying cost per bucket ([{id, pnr, cost}]), private; empty = the listing's defaults.</summary>
    public string? BucketsJson { get; set; }
}

public class Notification
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    /// <summary>A short machine-readable type, such as "booking.created" or "connection.request".</summary>
    public string Type { get; set; } = "";
    public string Title { get; set; } = "";
    public string Message { get; set; } = "";
    /// <summary>The app route to open, for example /app/sales.</summary>
    public string? Link { get; set; }
    public bool IsRead { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>An online payment through the gateway.</summary>
public class Payment
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public PaymentPurpose Purpose { get; set; }
    public PaymentStatus Status { get; set; } = PaymentStatus.Created;
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    public string Provider { get; set; } = "";
    public string GatewayOrderId { get; set; } = "";
    public string? GatewayPaymentId { get; set; }
    public string? FailureReason { get; set; }

    public PlanTier? PlanTier { get; set; }
    public BillingCycle? PlanCycle { get; set; }
    public int? PlatformBillId { get; set; }
    public int? ConnectionId { get; set; }
    public Connection? Connection { get; set; }
    public int? BookingId { get; set; }
    public Booking? Booking { get; set; }
    public int? ChannelOrderId { get; set; }
    /// <summary>Paid into a seller's own gateway (null = the platform's gateway).</summary>
    public int? SellerGatewayId { get; set; }
    public int? TicketSaleId { get; set; }
    public int? AdCampaignId { get; set; }

    /// <summary>Account payments: the bookings the buyer picked ("12,15"); none = oldest due first; the rest = top-up balance (3 Dec 2026).</summary>
    public string? AllocateTo { get; set; }
    /// <summary>For credit settlements, tracks the platform paying the money on to the seller.</summary>
    public PayoutStatus PayoutStatus { get; set; } = PayoutStatus.NotApplicable;
    public string? PayoutReference { get; set; }
    public DateTime? PayoutAt { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? PaidAt { get; set; }
}

/// <summary>A country market on the platform.</summary>
public class Market
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string Currency { get; set; } = "";
    public bool IsActive { get; set; } = true;
}

/// <summary>An agent's own exchange rate for display: 1 Currency = Rate × their display currency.</summary>
public class UserFxRate
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public string Currency { get; set; } = "";
    public decimal Rate { get; set; }
}

/// <summary>The yearly price of each plan, set by admin.</summary>
public class PlanPrice
{
    public PlanTier Tier { get; set; }
    public decimal AmountPerYear { get; set; }
    /// <summary>Monthly price; 0 = the plan is sold yearly only.</summary>
    public decimal AmountPerMonth { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class InventorySelectedAgent
{
    public int InventoryId { get; set; }
    public Inventory Inventory { get; set; } = null!;
    public int AgentId { get; set; }
    public User Agent { get; set; } = null!;
}

/// <summary>
/// The handshake between a buyer and a seller. Once accepted, the buyer can book the
/// seller's shared inventory using the markup and credit limit the seller set.
/// </summary>
public class Connection
{
    public int Id { get; set; }
    public int BuyerId { get; set; }
    public User Buyer { get; set; } = null!;
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;

    public ConnectionStatus Status { get; set; } = ConnectionStatus.Pending;
    /// <summary>Handshake (met on the platform) or MyAgent (known before). Decides which listing price the buyer gets.</summary>
    public ConnectionKind Kind { get; set; } = ConnectionKind.Handshake;
    /// <summary>True when the seller invited the buyer. Otherwise the buyer requested access.</summary>
    public bool InitiatedBySeller { get; set; }
    public string? RequestMessage { get; set; }
    /// <summary>The listing that triggered the request, if any.</summary>
    public int? InventoryId { get; set; }

    public MarkupType MarkupType { get; set; } = MarkupType.Fixed;
    public decimal MarkupValue { get; set; }
    public decimal CreditLimit { get; set; }
    public decimal CreditUsed { get; set; }
    /// <summary>Credit or top-up or both (3 Dec 2026). Top-up = the buyer books only with money paid in advance.</summary>
    public AccountPayMode PayMode { get; set; } = AccountPayMode.Credit;
    /// <summary>Money the buyer paid in advance and hasn't used yet (top-up balance), in the seller's account currency.</summary>
    public decimal AdvanceBalance { get; set; }
    /// <summary>Payment terms (JSON, <c>AccountTerms</c>): pay within N days per booking, or a statement every week / fortnight / month.</summary>
    public string? TermsJson { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? RespondedAt { get; set; }

    /// <summary>Credit limit not yet used.</summary>
    public decimal CreditLeft => CreditLimit - CreditUsed;
    /// <summary>What the buyer can book with now: the credit left, the top-up balance, or the larger of the two (no mixing in one booking).</summary>
    public decimal CreditAvailable => PayMode switch
    {
        AccountPayMode.Topup => AdvanceBalance,
        AccountPayMode.Both => Math.Max(AdvanceBalance, CreditLimit - CreditUsed),
        _ => CreditLimit - CreditUsed,
    };

    public decimal MarkupFor(decimal net) =>
        MarkupType == MarkupType.Percent ? Math.Round(net * MarkupValue / 100m, 2) : MarkupValue;
}

public class Booking
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public int InventoryId { get; set; }
    public Inventory Inventory { get; set; } = null!;
    public int BuyerId { get; set; }
    public User Buyer { get; set; } = null!;
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;
    public int? ConnectionId { get; set; }
    public Connection? Connection { get; set; }

    public BookingSource Source { get; set; }
    public BookingStatus Status { get; set; } = BookingStatus.Pending;
    /// <summary>Which customer price was used for this booking.</summary>
    public CustomerTier CustomerTier { get; set; }

    // ----- Resale chain -----
    /// <summary>The seller's own purchase from their supplier, created automatically for resale listings.</summary>
    public int? UpstreamBookingId { get; set; }
    public Booking? UpstreamBooking { get; set; }
    /// <summary>True for the booking on the original listing: the only one in a chain that holds and releases stock.</summary>
    public bool HoldsStock { get; set; } = true;

    public int Quantity { get; set; }
    public decimal UnitNet { get; set; }
    public decimal UnitMarkup { get; set; }
    public decimal TotalAmount { get; set; }
    /// <summary>Platform fee collected from the buyer (in the booking currency), included in TotalAmount as a separate line. 0 = the supplier pays it.</summary>
    public decimal BuyerFee { get; set; }
    /// <summary>Offers & vouchers: the discount on this booking (already taken off TotalAmount), the offer, and who funds it.</summary>
    public decimal Discount { get; set; }
    public int? PromotionId { get; set; }
    public string? DiscountLabel { get; set; }
    public bool DiscountByPlatform { get; set; }
    public string Currency { get; set; } = "INR";

    public DateTime? TravelDate { get; set; }
    /// <summary>Nights or days for per-night products (hotel, car). 1 for everything else.</summary>
    public int Nights { get; set; } = 1;
    /// <summary>Traveller details as a JSON array of { name, age, gender, passport }.</summary>
    public string TravellersJson { get; set; } = "[]";
    public string? CustomerName { get; set; }
    public string? CustomerPhone { get; set; }
    /// <summary>The lead customer's email (customer look-up, 23 Nov 2026).</summary>
    public string? CustomerEmail { get; set; }
    public string? Notes { get; set; }
    /// <summary>The rate-card service and extras the buyer chose (car listings).</summary>
    /// <summary>Payment link the seller attached to this booking (their own gateway link).</summary>
    public string? PaymentLink { get; set; }
    /// <summary>Seller's counter offer: a new price per unit, waiting for the buyer.</summary>
    public decimal? CounterUnitPrice { get; set; }
    public string? CounterNote { get; set; }
    public DateTime? CounterAt { get; set; }
    /// <summary>Online booking paid through the seller's gateway: confirmed as soon as it's paid, cancelled if not paid by PayBy.</summary>
    public bool PayOnline { get; set; }
    public DateTime? PayBy { get; set; }
    /// <summary>Owner, 24 Nov 2026 ("if no amount of handshake customer also request only, if it's online also"): a handshake buyer whose
    /// credit doesn't cover the booking sends a request instead of being refused; paid separately once the seller accepts.</summary>
    public bool OverCredit { get; set; }
    /// <summary>Why it went as a request instead of on the account (e.g. "Payment overdue with this seller", "Not enough top-up balance").</summary>
    public string? HeldReason { get; set; }
    /// <summary>Credit bookings: what has been paid against this booking (payments are spread over the bookings the buyer picks, else the oldest due first).</summary>
    public decimal CreditPaid { get; set; }
    /// <summary>Paid from the buyer's top-up balance with this seller (given back to the balance if it is rejected / cancelled).</summary>
    public decimal AdvanceUsed { get; set; }
    public string? ServiceDetails { get; set; }
    /// <summary>Bus: the seat numbers held, in traveller order ("L3,L4").</summary>
    public string? Seats { get; set; }
    /// <summary>Cruise: the cabin category of each cabin booked ("B1,B1,S1"); held per sail date (the travel date).</summary>
    public string? Cabins { get; set; }
    /// <summary>Event: the tickets held on the show (TimeSlot = show id): seat ids, and "S3*4" for 4 standing tickets in section S3.</summary>
    public string? Tickets { get; set; }
    /// <summary>Tours: the time slot id booked ("s1").</summary>
    public string? TimeSlot { get; set; }
    public string? SellerNotes { get; set; }
    /// <summary>Seller only (25 Nov 2026): the PNR(s) of the seats sold (fare bucket / date), e.g. "GRPSQ1 ×20 · GRPSQ2 ×2".</summary>
    public string? SupplierPnr { get; set; }
    /// <summary>Seller only: what the seats sold cost the seller (buying cost), for profit per booking and per date.</summary>
    public decimal? CostAmount { get; set; }
    /// <summary>Equal amount at buying time (owner, 2 Dec 2026: "equal amount need to show somewhere, actual buying time"): the platform ROE
    /// from the booking's currency into the buyer's currency when the booking was made (1 Currency = BuyerFxRate BuyerFxCurrency).
    /// Information only: the booking stays priced and paid in the seller's currency. Null = same currency, in-house, or no rate known.</summary>
    public string? BuyerFxCurrency { get; set; }
    public decimal? BuyerFxRate { get; set; }
    public DateTime? BuyerFxAt { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ConfirmedAt { get; set; }
    public DateTime? CancelledAt { get; set; }
    public string? CancelReason { get; set; }
    public bool CancellationRequested { get; set; }
    /// <summary>Supplier trust: when the seller first answered the request (confirm, reject or counter).</summary>
    public DateTime? RespondedAt { get; set; }
    /// <summary>When the ticket / PNR / voucher was first given.</summary>
    public DateTime? FulfilledAt { get; set; }
    /// <summary>Request reminder sent (half the turnaround); request expired by the system (seller didn't answer in time).</summary>
    public DateTime? ResponseReminderAt { get; set; }
    public DateTime? AutoExpiredAt { get; set; }
    /// <summary>Escalation: the supplier acknowledged the request; escalated to the buyer and admin when not acknowledged in time.</summary>
    public DateTime? AcknowledgedAt { get; set; }
    /// <summary>Reviews: when the buyer was asked to rate (after travel) and reminded.</summary>
    public DateTime? ReviewRequestedAt { get; set; }
    public DateTime? ReviewRemindedAt { get; set; }
    /// <summary>Finished outside the platform: when, by whom (Buyer / Seller), the amount agreed and a note.</summary>
    public DateTime? OfflineCompletedAt { get; set; }
    public string? OfflineCompletedBy { get; set; }
    public decimal? OfflineAmount { get; set; }
    public string? OfflineNote { get; set; }
    public DateTime? EscalatedAt { get; set; }
    public bool SlaDelayed { get; set; }
    /// <summary>Cancelled after the buyer paid the seller: when the seller says it refunded, and a buyer dispute if not.</summary>
    public DateTime? RefundedAt { get; set; }
    public string? RefundReference { get; set; }
    public DateTime? RefundDisputedAt { get; set; }
    public string? RefundDisputeNote { get; set; }

    // ----- Fulfilment (added by the seller) -----
    /// <summary>PNR, hotel confirmation number or supplier reference.</summary>
    public string? SupplierReference { get; set; }
    /// <summary>Ticket numbers, room details, pickup info and similar.</summary>
    public string? TicketDetails { get; set; }
    /// <summary>Uploaded e-ticket or voucher file (PDF or image).</summary>
    public string? AttachmentUrl { get; set; }

    // ----- Payment for booking requests (Direct) -----
    public BookingPaymentMethod PaymentMethod { get; set; }
    public BookingPaymentStatus PaymentStatus { get; set; }
    /// <summary>Money received so far on a booking paid separately (part payments / holiday instalments). TotalAmount once fully paid.</summary>
    public decimal PaidAmount { get; set; }
    /// <summary>How it was paid once Paid: Offline (bank/UPI/cash/seller's own link) or Online (platform gateway).</summary>
    public PaymentMode? PaidVia { get; set; }
    public string? PaymentReference { get; set; }
    public DateTime? PaidAt { get; set; }
    /// <summary>What the buyer reported ("Paid by NEFT, UTR 1234"), for the seller to check.</summary>
    public string? BuyerPaymentNote { get; set; }

    // ----- Invoice (seller to buyer, network bookings only) -----
    public string? InvoiceNumber { get; set; }
    public DateTime? InvoiceDate { get; set; }
    public decimal GstPercent { get; set; }
}

public class LedgerEntry
{
    public int Id { get; set; }
    public int ConnectionId { get; set; }
    public Connection Connection { get; set; } = null!;
    public int? BookingId { get; set; }
    public Booking? Booking { get; set; }
    public LedgerEntryType Type { get; set; }
    /// <summary>Positive increases the credit used, negative frees credit.</summary>
    public decimal Amount { get; set; }
    public decimal BalanceAfter { get; set; }
    public string? Note { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class PlanRequest
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public PlanTier CurrentPlan { get; set; }
    public PlanTier RequestedPlan { get; set; }
    public BillingCycle Cycle { get; set; } = BillingCycle.Yearly;
    public PaymentMode PaymentMode { get; set; }
    public string? PaymentReference { get; set; }
    public string? Note { get; set; }
    public RequestStatus Status { get; set; } = RequestStatus.Pending;
    public string? AdminNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ProcessedAt { get; set; }
}

public class SupportTicket
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public string Subject { get; set; } = "";
    public string Message { get; set; } = "";
    public string? BookingReference { get; set; }
    public RequestStatus Status { get; set; } = RequestStatus.Pending;
    public string? Reply { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class ContactMessage
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string? Phone { get; set; }
    public string Message { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Admin settings stored as key/value pairs.</summary>
public class SiteSetting
{
    public string Key { get; set; } = "";
    public string Value { get; set; } = "";
}

/// <summary>A cached market price from an outside source (Google Flights / Google Hotels via SerpApi, or simulated in dev).</summary>
public class MarketPriceQuote
{
    public int Id { get; set; }
    /// <summary>What was searched, e.g. "flight:DEL-DXB:2026-12-07:OW:INR".</summary>
    public string Key { get; set; } = "";
    public InventoryCategory Category { get; set; }
    public string Source { get; set; } = "";
    public string Currency { get; set; } = "INR";
    public decimal? LowestPrice { get; set; }
    public decimal? TypicalLow { get; set; }
    public decimal? TypicalHigh { get; set; }
    /// <summary>Google's verdict: low / typical / high.</summary>
    public string? PriceLevel { get; set; }
    /// <summary>Airline or hotel the lowest price belongs to.</summary>
    public string? Carrier { get; set; }
    public string? Link { get; set; }
    public string? Error { get; set; }
    public DateTime FetchedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>An outside price API configured by the admin (SerpApi, a custom JSON API, or simulated in development).</summary>
public class PriceProvider
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    /// <summary>"SerpApi", "Custom" or "Simulated".</summary>
    public string Kind { get; set; } = "SerpApi";
    /// <summary>Encrypted with ASP.NET Data Protection. Never sent back to the browser.</summary>
    public string? ApiKeyEncrypted { get; set; }
    public string? ApiKeyHint { get; set; }
    public bool IsActive { get; set; } = true;
    /// <summary>What one call costs the platform (for the admin's margin reports).</summary>
    public decimal CostPerCall { get; set; }
    /// <summary>Free calls per month on the provider's plan (e.g. SerpApi free plan).</summary>
    public int FreeCallsPerMonth { get; set; }
    /// <summary>Shown to agents, e.g. "Skyscanner". SerpApi shows Google Flights / Google Hotels.</summary>
    public string? Label { get; set; }
    /// <summary>Custom APIs: categories served, as ",Airline,Hotel,".</summary>
    public string Categories { get; set; } = ",Airline,Hotel,";
    /// <summary>Custom APIs: URL with placeholders such as {from} {to} {date} {return} {currency} {hotel} {city} {checkin} {checkout} {title} {key}.</summary>
    public string? UrlTemplate { get; set; }
    /// <summary>Custom APIs: where the price is in the JSON, e.g. "data[0].price" or "min:offers[].price".</summary>
    public string? PricePath { get; set; }
    public string? CarrierPath { get; set; }
    public string? LinkPath { get; set; }
    /// <summary>Custom APIs: send the key in this header instead of the URL (e.g. "X-API-Key").</summary>
    public string? AuthHeader { get; set; }
    /// <summary>STSNP: login URL, user name, login body, token path, agent / tenant (JSON). The password is the encrypted API key.</summary>
    public string? ConfigJson { get; set; }
    /// <summary>Call counters (reset when the day / month changes).</summary>
    public int CallsToday { get; set; }
    public string CallsDay { get; set; } = "";
    public int CallsMonth { get; set; }
    public string CallsMonthKey { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A seller's price-service account: billing method, wallet and subscription.</summary>
public class SellerAccount
{
    public int UserId { get; set; }
    /// <summary>The agency's own Gemini key for the document scanner (encrypted): its scans are then not charged by MP4.</summary>
    public string? OcrKeyEncrypted { get; set; }
    public User User { get; set; } = null!;
    public BillingMethod Method { get; set; } = BillingMethod.Prepaid;
    public decimal WalletBalance { get; set; }
    /// <summary>Pay-later limit for this seller. Null = the admin's default.</summary>
    public decimal? PayLaterLimit { get; set; }
    public DateTime? SubscriptionStart { get; set; }
    public DateTime? SubscriptionUntil { get; set; }
    /// <summary>Run automatic price checks on my advertised listings.</summary>
    public bool AutoChecks { get; set; } = true;
    public DateTime? LastDeniedNoticeAt { get; set; }
    /// <summary>Paid add-ons (when the plan doesn't include them).</summary>
    public DateTime? PortalAddonUntil { get; set; }
    public DateTime? ApiAddonUntil { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>One line of a seller's price-service statement (a charge, a free check, a top-up or a payment).</summary>
public class ServiceUsage
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public UsageKind Kind { get; set; }
    public int? InventoryId { get; set; }
    public string Description { get; set; } = "";
    /// <summary>Charged amount in INR (0 when covered by plan or subscription). Top-ups and payments are negative.</summary>
    public decimal Amount { get; set; }
    public BillingMethod? Method { get; set; }
    /// <summary>"plan", "subscription", "free" or null when paid.</summary>
    public string? CoveredBy { get; set; }
    /// <summary>Pay-later charges: settled by a bill payment.</summary>
    public bool Settled { get; set; } = true;
    public int? PaymentId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>An agent's own branded booking website (white label), for their sub-agents (B2B) and/or travellers (B2C).</summary>
public class Portal
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    public User Owner { get; set; } = null!;
    /// <summary>Address marketplace4travel.com/p/{slug}.</summary>
    public string Slug { get; set; } = "";
    /// <summary>{subdomain}.marketplace4travel.com, when the admin allows subdomains.</summary>
    public string? Subdomain { get; set; }
    /// <summary>The agent's own domain (e.g. www.agency.com). Used only after the admin approves it (DNS + SSL done).</summary>
    public string? CustomDomain { get; set; }
    public bool CustomDomainApproved { get; set; }
    public string BrandName { get; set; } = "";
    public string? Tagline { get; set; }
    public string? About { get; set; }
    public string? LogoUrl { get; set; }
    /// <summary>Square PNG (512 × 512) for the installable app; empty = an icon with the brand's initials.</summary>
    public string? AppIconUrl { get; set; }
    public string PrimaryColor { get; set; } = "#124e78";
    public string AccentColor { get; set; } = "#f29f05";
    public string? ContactEmail { get; set; }
    public string? ContactPhone { get; set; }

    public bool B2BEnabled { get; set; } = true;
    /// <summary>New sub-agents can book straight away (otherwise the owner approves them).</summary>
    public bool B2BAutoApprove { get; set; }
    public MarkupType B2BMarkupType { get; set; } = MarkupType.Percent;
    public decimal B2BMarkup { get; set; } = 3;
    public bool B2CEnabled { get; set; } = true;
    public MarkupType B2CMarkupType { get; set; } = MarkupType.Percent;
    public decimal B2CMarkup { get; set; } = 10;
    /// <summary>Travellers pay online on the platform. Off = they book and the owner collects payment.</summary>
    public bool B2COnlinePayment { get; set; } = true;

    public bool IncludeOwnInventory { get; set; } = true;
    public bool IncludeSupplierContent { get; set; } = true;
    public bool IsActive { get; set; } = true;
    public bool SuspendedByAdmin { get; set; }
    /// <summary>Look-to-book limits the agency sets for its own portal (never above the admin's channel cap). Null = the admin default.</summary>
    public int? SubAgentDailyLooks { get; set; }
    public int? SubAgentMaxRatio { get; set; }
    public int? VisitorDailyLooks { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A sub-agent (B2B) who logs in to an agent's portal. Travellers book as guests and are not stored here.</summary>
public class PortalCustomer
{
    public int Id { get; set; }
    public int PortalId { get; set; }
    public Portal Portal { get; set; } = null!;
    public string Name { get; set; } = "";
    public string? Company { get; set; }
    public string Email { get; set; } = "";
    public string Phone { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public PortalCustomerStatus Status { get; set; } = PortalCustomerStatus.Pending;
    /// <summary>Credit the portal owner gives this sub-agent.</summary>
    public decimal CreditLimit { get; set; }
    /// <summary>Own markup for this sub-agent (overrides the portal's B2B markup).</summary>
    public MarkupType? MarkupType { get; set; }
    public decimal? MarkupValue { get; set; }
    /// <summary>Credit (pay the agency later) or Prepaid (the agency tops up a balance; orders are deducted from it).</summary>
    public BalanceMode BalanceMode { get; set; } = BalanceMode.Credit;
    public decimal Balance { get; set; }
    public string BalanceCurrency { get; set; } = "INR";
    /// <summary>Look-to-book limits for this sub-agent (null = the portal's sub-agent default).</summary>
    public int? DailyLooks { get; set; }
    public int? MaxRatio { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A partner who gets a seller's content through the API (another portal, a sub-agent's system...).</summary>
public class ApiPartner
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    public User Owner { get; set; } = null!;
    public string Name { get; set; } = "";
    public string? ContactEmail { get; set; }
    public string KeyHash { get; set; } = "";
    public string KeyPrefix { get; set; } = "";
    public MarkupType MarkupType { get; set; } = MarkupType.Percent;
    public decimal MarkupValue { get; set; } = 5;
    public bool CanBook { get; set; } = true;
    /// <summary>Look-to-book limits for this partner (null = the admin default for partners).</summary>
    public int? DailyLooks { get; set; }
    public int? MaxRatio { get; set; }
    public decimal CreditLimit { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTime? LastUsedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// An order from a portal customer or API partner. Behind it is the owner's own Booking: in-house for their own stock,
/// or a purchase from the supplier on handshake credit (which then runs through the normal handshake / resale process).
/// </summary>
public class ChannelOrder
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public ChannelKind Channel { get; set; }
    public int OwnerId { get; set; }
    public User Owner { get; set; } = null!;
    public int? PortalId { get; set; }
    public Portal? Portal { get; set; }
    public int? PortalCustomerId { get; set; }
    public PortalCustomer? PortalCustomer { get; set; }
    public int? ApiPartnerId { get; set; }
    public ApiPartner? ApiPartner { get; set; }
    /// <summary>Placed on one of the owner's mini-sites (2 Dec 2026); then PortalId is null.</summary>
    public int? MiniSiteId { get; set; }
    public int InventoryId { get; set; }
    public Inventory Inventory { get; set; } = null!;
    public int? BookingId { get; set; }
    public Booking? Booking { get; set; }

    public int Quantity { get; set; }
    public DateTime? TravelDate { get; set; }
    public int Nights { get; set; } = 1;
    public string TravellersJson { get; set; } = "[]";
    public string CustomerName { get; set; } = "";
    public string? CustomerEmail { get; set; }
    public string? CustomerPhone { get; set; }
    public string? Notes { get; set; }
    /// <summary>The partner's own reference (API orders).</summary>
    public string? ExternalReference { get; set; }

    public string Currency { get; set; } = "INR";
    public decimal UnitPrice { get; set; }
    public decimal TotalAmount { get; set; }
    /// <summary>What the owner pays for it (their booking total): the owner's margin is TotalAmount - CostAmount.</summary>
    public decimal CostAmount { get; set; }
    /// <summary>Traveller review: the private link token, and when the request was sent.</summary>
    public string? ReviewToken { get; set; }
    public DateTime? ReviewRequestedAt { get; set; }

    public OrderPayment Payment { get; set; }
    public bool Paid { get; set; }
    public DateTime? PaidAt { get; set; }
    public string? PaymentReference { get; set; }
    public bool CancelRequested { get; set; }
    public string? CancelReason { get; set; }
    public DateTime? CancelledAt { get; set; }
    /// <summary>Prepaid order: when its amount went back to the sub-agent's balance (cancelled / rejected).</summary>
    public DateTime? RefundedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Booking callbacks (webhooks, owner 26 Nov 2026) for an API key: the agency's own key (ApiPartnerId null) or one partner key.
/// The signing secret is kept encrypted (Data Protection, "api-callback-secret") and shown only once when made.
/// </summary>
public class ApiCallback
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    public User Owner { get; set; } = null!;
    /// <summary>Null = the agency's own API key (Distribution API v1).</summary>
    public int? ApiPartnerId { get; set; }
    public ApiPartner? ApiPartner { get; set; }
    public string Url { get; set; } = "";
    public string SecretEncrypted { get; set; } = "";
    /// <summary>The first characters of the secret, to recognise it on screen.</summary>
    public string SecretHint { get; set; } = "";
    public bool Enabled { get; set; } = true;
    /// <summary>Comma-separated event types; empty = all events.</summary>
    public string Events { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>One callback to send (outbox): sent by WebhookJob with retries (1 min, 5 min, 30 min, 2 h, 6 h, then failed).</summary>
public class WebhookDelivery
{
    public long Id { get; set; }
    public int OwnerId { get; set; }
    public int? ApiPartnerId { get; set; }
    public string Url { get; set; } = "";
    public string EventType { get; set; } = "";
    /// <summary>Unique event id (also X-M4T-Delivery): the same on every retry.</summary>
    public string EventId { get; set; } = "";
    public string? Reference { get; set; }
    public string PayloadJson { get; set; } = "";
    public int Attempts { get; set; }
    public DateTime? NextAttemptAt { get; set; }
    public int? LastStatus { get; set; }
    public string? LastError { get; set; }
    public DateTime? DeliveredAt { get; set; }
    public DateTime? FailedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>An unused movie/event ticket an agent resells. Never above the printed price; the original ticket/invoice is required.</summary>
/// <summary>
/// An event e-ticket (one per seat or standing place) on the organiser's booking (the original listing's booking, also behind resale and portal orders).
/// Created once the booking is confirmed; the QR holds Code; the organiser checks it in at the gate once.
/// </summary>
public class EventTicket
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public Booking Booking { get; set; } = null!;
    public int InventoryId { get; set; }
    public string ShowId { get; set; } = "";
    /// <summary>Seat id ("S1-A12") or the standing section id ("S3").</summary>
    public string Seat { get; set; } = "";
    public int Number { get; set; }
    public string Code { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CheckedInAt { get; set; }
    public int? CheckedInById { get; set; }
}

public class TicketListing
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;
    public TicketKind Kind { get; set; }
    /// <summary>Movie or event name.</summary>
    public string Title { get; set; } = "";
    public string Venue { get; set; } = "";
    public string City { get; set; } = "";
    public DateTime ShowAt { get; set; }
    public string? SeatInfo { get; set; }
    /// <summary>Tickets in this lot (sold together, as on the original ticket).</summary>
    public int Quantity { get; set; } = 1;
    public string Currency { get; set; } = "INR";
    /// <summary>Total printed on the original ticket/invoice for these tickets.</summary>
    public decimal FacePrice { get; set; }
    /// <summary>Seller's asking price (before any buyer-side fee). Buyer total never exceeds FacePrice.</summary>
    public decimal Price { get; set; }
    /// <summary>Booking ID from the ticketing site (normalised) - used to block the same ticket being listed twice.</summary>
    public string BookingRef { get; set; } = "";
    /// <summary>Private file (not publicly served). Shown to the buyer only after payment.</summary>
    public string TicketFile { get; set; } = "";
    public string TicketFileHash { get; set; } = "";
    public string? Notes { get; set; }
    public string MarketCode { get; set; } = "IN";
    public TicketListingStatus Status { get; set; } = TicketListingStatus.PendingReview;
    public string? ReviewNote { get; set; }
    /// <summary>Held for a buyer who is paying right now.</summary>
    public DateTime? ReservedUntil { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? SoldAt { get; set; }
    /// <summary>Seller declared (24 Nov 2026) the ticket may be transferred under the organiser's terms and carries no name / ID checked at entry.</summary>
    public bool DeclaredTransferable { get; set; }
    /// <summary>Seller check: PAN (India) or ID / trade licence number given when listing ("Verified" = company verification instead).</summary>
    public string? SellerIdType { get; set; }
    public string? SellerIdNumber { get; set; }
    /// <summary>The ticket file is deleted N days after the show (personal data); the booking ID and fingerprint stay to block duplicates.</summary>
    public DateTime? FileDeletedAt { get; set; }
}

/// <summary>"Report this listing" (24 Nov 2026): organisers, rights holders or anyone report a resale ticket; MP4 admin removes it, blocks the event or dismisses.</summary>
public class TicketReport
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public int? ListingId { get; set; }
    public TicketListing? Listing { get; set; }
    public string EventName { get; set; } = "";
    public string Reason { get; set; } = "";
    public string? Details { get; set; }
    public string ReporterName { get; set; } = "";
    public string ReporterEmail { get; set; } = "";
    public string? Organisation { get; set; }
    /// <summary>Open, Removed, Dismissed.</summary>
    public string Status { get; set; } = "Open";
    public string? AdminNote { get; set; }
    public string? DecidedBy { get; set; }
    public DateTime? DecidedAt { get; set; }
    public string? Ip { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A purchase of a resale ticket. The platform holds the money until the buyer confirms or the show has started.</summary>
public class TicketSale
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public int ListingId { get; set; }
    public TicketListing Listing { get; set; } = null!;
    /// <summary>Agent buyer (marketplace) - or null for a traveller on a portal.</summary>
    public int? BuyerUserId { get; set; }
    public User? BuyerUser { get; set; }
    public int? PortalId { get; set; }
    public string BuyerName { get; set; } = "";
    public string? BuyerEmail { get; set; }
    public string? BuyerPhone { get; set; }
    public string Currency { get; set; } = "INR";
    public decimal Price { get; set; }
    public decimal BuyerFee { get; set; }
    public decimal SellerFee { get; set; }
    /// <summary>What the buyer pays: Price + BuyerFee.</summary>
    public decimal Total { get; set; }
    /// <summary>What the seller receives: Price - SellerFee.</summary>
    public decimal SellerPayout { get; set; }
    public TicketSaleStatus Status { get; set; } = TicketSaleStatus.AwaitingPayment;
    public DateTime? PaidAt { get; set; }
    public string? PaymentReference { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? DisputeReason { get; set; }
    public DateTime? DisputedAt { get; set; }
    public string? ResolutionNote { get; set; }
    public PayoutStatus PayoutStatus { get; set; } = PayoutStatus.NotApplicable;
    public string? PayoutReference { get; set; }
    public DateTime? PayoutAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A request to book a fare that came from the live airline API (handled by the platform team, not a seller).</summary>
public class FlightEnquiry
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public int? UserId { get; set; }
    public User? User { get; set; }
    public string Source { get; set; } = "";
    public string OfferJson { get; set; } = "{}";
    public string FlightLabel { get; set; } = "";
    public string From { get; set; } = "";
    public string To { get; set; } = "";
    public DateTime TravelDate { get; set; }
    public int Adults { get; set; }
    public int Children { get; set; }
    public int Infants { get; set; }
    public string TravellersJson { get; set; } = "[]";
    public string? CustomerName { get; set; }
    public string? CustomerPhone { get; set; }
    public string? Notes { get; set; }
    public string Currency { get; set; } = "INR";
    public decimal QuotedTotal { get; set; }
    public FlightEnquiryStatus Status { get; set; } = FlightEnquiryStatus.New;
    public string? AdminNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A seller's own Razorpay or Paytm account. Keys are encrypted (Data Protection).</summary>
public class SellerGateway
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public string Provider { get; set; } = "Razorpay";
    /// <summary>Razorpay Key ID, or Paytm MID.</summary>
    public string KeyId { get; set; } = "";
    public string? SecretEncrypted { get; set; }
    public string? WebhookSecretEncrypted { get; set; }
    /// <summary>Paytm website name (WEBSTAGING / DEFAULT).</summary>
    public string? Website { get; set; }
    /// <summary>Live keys (true) or test / staging keys.</summary>
    public bool Live { get; set; }
    public bool IsDefault { get; set; }
    public SellerGatewayStatus Status { get; set; } = SellerGatewayStatus.Failed;
    public string? LastError { get; set; }
    public DateTime? VerifiedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>One audited event: a change (old → new values), a booking or money event, a login, or an alert sent.</summary>
public class AuditLog
{
    public long Id { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public AuditCategory Category { get; set; }
    public AuditSeverity Severity { get; set; } = AuditSeverity.Info;
    /// <summary>Machine-readable, e.g. "booking.created", "auth.login_failed".</summary>
    public string Action { get; set; } = "";
    public string? EntityType { get; set; }
    public string? EntityId { get; set; }
    public string Title { get; set; } = "";
    public string ChangesJson { get; set; } = "[]";
    /// <summary>The account the event belongs to (seller / owner side) and the other party (buyer side).</summary>
    public int? OwnerUserId { get; set; }
    public int? Owner2UserId { get; set; }
    public int? PortalId { get; set; }
    public int? PortalCustomerId { get; set; }
    public string ActorRole { get; set; } = "System";
    public string? ActorName { get; set; }
    public int? ActorUserId { get; set; }
    public int? ActorPortalCustomerId { get; set; }
    /// <summary>An agency staff login acting for the agency (ActorUserId is the agency).</summary>
    public int? ActorStaffId { get; set; }
    public string? Ip { get; set; }
    public string? UserAgent { get; set; }
}

/// <summary>An alert admin can switch on: who is told (admins / the account) and how (in-app always, email, SMS).</summary>
public class AlertRule
{
    public int Id { get; set; }
    public string EventKey { get; set; } = "";
    public bool Enabled { get; set; }
    public bool NotifyAdmins { get; set; }
    public bool NotifyOwner { get; set; }
    public bool Email { get; set; } = true;
    public bool Sms { get; set; }
    public decimal? Threshold { get; set; }
}

/// <summary>One paid period of a plan or add-on: used for day-based upgrade credits, reminders and the history.</summary>
public class SubscriptionPeriod
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public SubscriptionKind Kind { get; set; }
    public PlanTier? Tier { get; set; }
    public BillingCycle Cycle { get; set; } = BillingCycle.Yearly;
    public DateTime StartAt { get; set; }
    public DateTime EndAt { get; set; }
    /// <summary>Platform fees redeemed against this period's price.</summary>
    public decimal FeeCredit { get; set; }
    /// <summary>Full price of the period; Paid = what was actually paid; Credit = unused days of the previous plan / add-ons deducted.</summary>
    public decimal Value { get; set; }
    public decimal Paid { get; set; }
    public decimal Credit { get; set; }
    public int? PaymentId { get; set; }
    public string Source { get; set; } = "";
    /// <summary>Reminders already sent (1-3 before expiry, 4 expired, 9 downgraded).</summary>
    public int ReminderStage { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>The platform's fee on one confirmed sale, charged to the seller in INR (converted at the admin's rate for AED/USD sales).</summary>
public class PlatformFee
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;
    public int BookingId { get; set; }
    public Booking Booking { get; set; } = null!;
    /// <summary>The sale it was worked out on, in the booking's currency.</summary>
    public decimal SaleAmount { get; set; }
    public string SaleCurrency { get; set; } = "INR";
    public decimal FxRate { get; set; } = 1;
    /// <summary>How it was worked out, e.g. "1% + 20, min 50".</summary>
    public string Basis { get; set; } = "";
    /// <summary>Fee in INR.</summary>
    public decimal Amount { get; set; }
    /// <summary>The supplier collected it from the buyer with the booking (and passes it on with the monthly bill).</summary>
    public bool FromBuyer { get; set; }
    public PlatformFeeStatus Status { get; set; } = PlatformFeeStatus.Pending;
    public int? BillId { get; set; }
    public PlatformBill? Bill { get; set; }
    /// <summary>Part of the fee already deducted from a plan price ("fees count toward the plan").</summary>
    public decimal RedeemedAmount { get; set; }
    public DateTime? RedeemedAt { get; set; }
    public string? Note { get; set; }
    public DateTime ChargedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A seller's monthly platform-fee bill (INR).</summary>
public class PlatformBill
{
    public int Id { get; set; }
    public string Number { get; set; } = "";
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;
    /// <summary>First day of the month billed (UTC).</summary>
    public DateTime Month { get; set; }
    public int FeeCount { get; set; }
    /// <summary>Fees on the bill; Adjustment = reversals of fees billed earlier (negative).</summary>
    public decimal FeesTotal { get; set; }
    public decimal Adjustment { get; set; }
    public decimal Amount { get; set; }
    public PlatformBillStatus Status { get; set; } = PlatformBillStatus.Open;
    public DateTime DueAt { get; set; }
    public DateTime? PaidAt { get; set; }
    public string? PaidVia { get; set; }
    public string? PaymentReference { get; set; }
    public string? AdminNote { get; set; }
    /// <summary>Reminder stage: 1 overdue notice, 2 listings paused.</summary>
    public int ReminderStage { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Looks (searches, views, quotes) per actor per day. Counted in memory and saved every 30 seconds.</summary>
public class LookStat
{
    public int Id { get; set; }
    public DateTime Day { get; set; }
    public LookActor Kind { get; set; }
    /// <summary>User / sub-agent / partner id, or "portalId:ipHash" / "ipHash" for visitors.</summary>
    public string ActorKey { get; set; } = "";
    /// <summary>The agency the look belongs to (null for public visitors).</summary>
    public int? OwnerUserId { get; set; }
    public int Looks { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A line of a portal sub-agent's prepaid balance statement.</summary>
public class PortalBalanceEntry
{
    public int Id { get; set; }
    public int PortalCustomerId { get; set; }
    public PortalCustomer PortalCustomer { get; set; } = null!;
    public BalanceEntryKind Kind { get; set; }
    /// <summary>+ top-up / refund, - order.</summary>
    public decimal Amount { get; set; }
    public decimal BalanceAfter { get; set; }
    public string Currency { get; set; } = "INR";
    public int? ChannelOrderId { get; set; }
    public string? Reference { get; set; }
    public string? Note { get; set; }
    public string CreatedBy { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A supplier's trust record: company verification, the service levels they promise, and the latest scores.</summary>
public class SupplierTrust
{
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public VerificationStatus Status { get; set; } = VerificationStatus.NotSubmitted;
    public string? LegalName { get; set; }
    /// <summary>GST, PAN, Trade licence, TRN, EIN, Company registration…</summary>
    public string? RegistrationType { get; set; }
    public string? RegistrationNumber { get; set; }
    /// <summary>IATA / TAAI / ADTOI / other memberships, free text.</summary>
    public string? Memberships { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ReviewedBy { get; set; }
    public string? AdminNote { get; set; }
    /// <summary>Promised service levels (null = the admin default).</summary>
    public int? TurnaroundHours { get; set; }
    public int? TicketHours { get; set; }
    public int? RefundDays { get; set; }
    /// <summary>Latest scores (0-100, null = not enough data) and what keeps the seller off the Marketplace.</summary>
    public int TrustScore { get; set; }
    public int? ResponseScore { get; set; }
    public int? SlaScore { get; set; }
    public int? RefundScore { get; set; }
    public decimal? Rating { get; set; }
    public int RatingCount { get; set; }
    public int? MedianResponseMinutes { get; set; }
    public int OverdueRefunds { get; set; }
    public string? HoldReason { get; set; }
    public DateTime? ComputedAt { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A company document a supplier uploaded for verification (stored privately).</summary>
public class SupplierDocument
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string DocType { get; set; } = "";
    public string FileId { get; set; } = "";
    public string FileName { get; set; } = "";
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A buyer's rating of a supplier after travel (one per booking).</summary>
/// <summary>A traveller's review of an order made on an agency's own portal (kept apart from agent ratings).</summary>
public class TravellerReview
{
    public int Id { get; set; }
    public int ChannelOrderId { get; set; }
    /// <summary>The agency whose portal sold it.</summary>
    public int OwnerId { get; set; }
    /// <summary>The supplier behind it, when the agency bought it from a handshake supplier.</summary>
    public int? SupplierId { get; set; }
    public int? PortalId { get; set; }
    public int InventoryId { get; set; }
    public string? Name { get; set; }
    public int Stars { get; set; }
    public string? Comment { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class SupplierRating
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public int SellerId { get; set; }
    public int BuyerId { get; set; }
    public int Stars { get; set; }
    public string? Comment { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A service-level breach (not acknowledged, expired, ticket late, refund overdue, upheld complaint). Admin can excuse it.</summary>
public class SlaBreach
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public int? BookingId { get; set; }
    public int? ComplaintId { get; set; }
    public BreachKind Kind { get; set; }
    public string Detail { get; set; } = "";
    public int? MinutesLate { get; set; }
    public bool Excused { get; set; }
    public string? ExcusedBy { get; set; }
    public string? ExcuseNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A penalty on a supplier: from the automatic rules or added by admin. Cancelling it undoes its effect.</summary>
public class Penalty
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public PenaltyKind Kind { get; set; }
    public PenaltyStatus Status { get; set; } = PenaltyStatus.Active;
    public string Reason { get; set; } = "";
    /// <summary>Rule that created it (null = added by admin) and how many breaches it counted.</summary>
    public string? RuleKey { get; set; }
    public int BreachCount { get; set; }
    public int? Points { get; set; }
    public decimal? Amount { get; set; }
    public DateTime? EndsAt { get; set; }
    /// <summary>Fine: the platform-fee bill it was added to.</summary>
    public int? BillId { get; set; }
    public string CreatedBy { get; set; } = "System";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CancelledAt { get; set; }
    public string? CancelledBy { get; set; }
    public string? CancelNote { get; set; }
}

/// <summary>A customer complaint, on a booking or general. Admin works it through to a resolution.</summary>
public class Complaint
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public int RaisedById { get; set; }
    public User RaisedBy { get; set; } = null!;
    public int? BookingId { get; set; }
    public int? AgainstSellerId { get; set; }
    public string Category { get; set; } = "";
    public string Subject { get; set; } = "";
    public string Description { get; set; } = "";
    public ComplaintStatus Status { get; set; } = ComplaintStatus.Open;
    public string Priority { get; set; } = "Normal";
    public string? AssignedTo { get; set; }
    public string? Resolution { get; set; }
    public bool Upheld { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ResolvedAt { get; set; }
}

/// <summary>A chat message: per booking (PNR), per complaint, or the agent's support chat with MP4.</summary>
public class ChatMessage
{
    public int Id { get; set; }
    public ChatThreadKind ThreadKind { get; set; }
    /// <summary>Booking id, complaint id, or (support) the agent's user id.</summary>
    public int ThreadId { get; set; }
    public int SenderUserId { get; set; }
    public string SenderName { get; set; } = "";
    /// <summary>Buyer, Seller, Support, Agent.</summary>
    public string SenderRole { get; set; } = "";
    public string Body { get; set; } = "";
    public string? AttachmentUrl { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A booking the agent made outside the platform (another supplier or their own direct account), e.g. when a request was stuck.</summary>
public class ManualBooking
{
    public int Id { get; set; }
    public string OurReference { get; set; } = "";
    public int BuyerId { get; set; }
    public User Buyer { get; set; } = null!;
    /// <summary>The stuck request it replaced, if any.</summary>
    public int? ReplacesBookingId { get; set; }
    public InventoryCategory Category { get; set; }
    public string Title { get; set; } = "";
    public string SupplierName { get; set; } = "";
    public string? SupplierContact { get; set; }
    public string? Reference { get; set; }
    public DateTime? TravelDate { get; set; }
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    public string? PaidVia { get; set; }
    public string? CustomerName { get; set; }
    public string? Travellers { get; set; }
    public string? Notes { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A change after booking (schedule, terminal, flight number, date, supplier cancellation...) sent to the buyer and the end customer.</summary>
public class BookingChange
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    /// <summary>The same change copied down a resale chain shares this key.</summary>
    public string GroupKey { get; set; } = "";
    public BookingChangeKind Kind { get; set; }
    public string? OldValue { get; set; }
    public string? NewValue { get; set; }
    public string? Note { get; set; }
    public bool ActionRequired { get; set; }
    public BookingChangeStatus Status { get; set; } = BookingChangeStatus.Pending;
    public DateTime? RespondBy { get; set; }
    public DateTime? ReminderAt { get; set; }
    /// <summary>Rejected: Refund or Alternative.</summary>
    public string? Choice { get; set; }
    public string? ResponseNote { get; set; }
    public DateTime? RespondedAt { get; set; }
    public int PostedById { get; set; }
    public string PostedBy { get; set; } = "";
    public DateTime? CustomerNotifiedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A visa application for one traveller on the original (root) visa booking: documents, status steps and the timeline.</summary>
public class VisaApplication
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public Booking Booking { get; set; } = null!;
    public int TravellerIndex { get; set; }
    public string TravellerName { get; set; } = "";
    public VisaStatus Status { get; set; } = VisaStatus.DocumentsPending;
    public DateTime? ExpectedBy { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? DecisionAt { get; set; }
    public DateTime? DeliveredAt { get; set; }
    public string? VisaNumber { get; set; }
    /// <summary>The application number on the embassy / government visa portal, entered by the supplier.</summary>
    public string? PortalRef { get; set; }
    public string? CourierRef { get; set; }
    public string? RejectionReason { get; set; }
    /// <summary>The e-visa / scan (private file).</summary>
    public string? VisaFileId { get; set; }
    public DateTime? DelayAlertAt { get; set; }
    /// <summary>The agency's own work stage (the official status is Status).</summary>
    public VisaStage Stage { get; set; } = VisaStage.Documents;
    /// <summary>Additional information required: what, by when, and the overdue alert.</summary>
    public string? InfoRequest { get; set; }
    public DateTime? InfoRequestedAt { get; set; }
    public DateTime? InfoDueAt { get; set; }
    public DateTime? InfoAlertAt { get; set; }
    /// <summary>Passport details (typed or from the scanner, confirmed by a person): used for the document checks.</summary>
    public string? PassportName { get; set; }
    public string? PassportNumber { get; set; }
    public DateTime? PassportExpiry { get; set; }
    public string? PassportNationality { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public List<VisaDocument> Documents { get; set; } = [];
    public List<VisaEvent> Events { get; set; } = [];
}

/// <summary>A document uploaded for a visa application (private file), reviewed by the visa supplier.</summary>
public class VisaDocument
{
    public int Id { get; set; }
    public int ApplicationId { get; set; }
    public string DocName { get; set; } = "";
    /// <summary>Front / Back for two-sided documents; the applicant's label for "Other" documents.</summary>
    public string? Part { get; set; }
    public string FileId { get; set; } = "";
    public string FileName { get; set; } = "";
    public VisaDocStatus Status { get; set; } = VisaDocStatus.Uploaded;
    public string? Note { get; set; }
    public int UploadedById { get; set; }
    public string UploadedByName { get; set; } = "";
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A step on a visa application's timeline.</summary>
public class VisaEvent
{
    public int Id { get; set; }
    public int ApplicationId { get; set; }
    public VisaStatus Status { get; set; }
    /// <summary>Set when the step is the agency's own work stage (Status then keeps the official status at that time).</summary>
    public VisaStage? Stage { get; set; }
    public string? Note { get; set; }
    public int? ById { get; set; }
    public string ByName { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A traveller's document on a booking (passport front / back, PAN card, other ID), stored privately on the original booking.</summary>
public class TravellerDocument
{
    public int Id { get; set; }
    public int BookingId { get; set; }
    public int TravellerIndex { get; set; }
    /// <summary>Passport, PanCard or Other.</summary>
    public string DocType { get; set; } = "";
    /// <summary>Front / Back, or the name of an "Other" document.</summary>
    public string? Part { get; set; }
    public string FileId { get; set; } = "";
    public string FileName { get; set; } = "";
    public int UploadedById { get; set; }
    public string UploadedByName { get; set; } = "";
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>One document scan (OCR). The image is never stored; only who, what, the outcome and the charge.</summary>
public class OcrScan
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public string DocType { get; set; } = "";
    /// <summary>"visa" (a visa application) or "booking" (travellers of a booking being made).</summary>
    public string Context { get; set; } = "";
    public int? VisaApplicationId { get; set; }
    public string Provider { get; set; } = "";
    public bool Success { get; set; }
    public decimal Amount { get; set; }
    /// <summary>free / wallet / not charged.</summary>
    public string CoveredBy { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A plan that renews itself through MP4's gateway (Razorpay subscription with a card / UPI mandate).</summary>
public class AutoRenewal
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public PlanTier Tier { get; set; }
    public BillingCycle Cycle { get; set; }
    public decimal Amount { get; set; }
    public string Provider { get; set; } = "";
    public string GatewaySubscriptionId { get; set; } = "";
    public AutoRenewStatus Status { get; set; } = AutoRenewStatus.Created;
    /// <summary>The first charge (the plan's expiry when it was set up).</summary>
    public DateTime StartsAt { get; set; }
    public int Charges { get; set; }
    public DateTime? LastChargedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CancelledAt { get; set; }
}

/// <summary>The last message a user has read in a thread (for unread counts).</summary>
public class ChatRead
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public ChatThreadKind ThreadKind { get; set; }
    public int ThreadId { get; set; }
    public int LastReadId { get; set; }
}
