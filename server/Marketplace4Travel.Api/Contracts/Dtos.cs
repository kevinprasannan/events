using System.Text.Json;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;

namespace Marketplace4Travel.Api.Contracts;

// ---------- Auth ----------
public record RegisterRequest(
    string Title, string FirstName, string LastName, string AgencyName,
    string Email, string Phone, string Password, string City, string Country,
    string? GstNumber, string? ReferralCode, string? MarketCode = null, string? JoinCode = null, string? HeardFrom = null, string? HeardFromText = null, Infrastructure.InterestInput? Interest = null);

public record LoginRequest(string Identifier, string Password);
public record OtpSendRequest(string Identifier, OtpPurpose Purpose);
public record OtpLoginRequest(string Identifier, string Code);
public record ResetPasswordRequest(string Identifier, string Code, string NewPassword);
public record ChangePasswordRequest(string CurrentPassword, string NewPassword);
public record AuthResponse(string Token, UserDto User);
public record OtpSentResponse(string Message, string MaskedTarget, string? DevCode);

public record UserDto(
    int Id, string Title, string FirstName, string LastName, string FullName, string AgencyName,
    string Email, string Phone, string City, string Country, string? Address, string? GstNumber, string? About,
    UserRole Role, AccountStatus Status, PlanTier Plan, string PlanName, DateTime? PlanExpiresAt,
    string ReferralCode, bool HasApiKey, string? ApiKeyPrefix, DateTime CreatedAt,
    string MarketCode, List<string> TradeCurrencies, string? DisplayCurrency, AdminRole? AdminRole = null, string? ActingAdmin = null, Infrastructure.StaffSessionDto? Staff = null,
    string? HeardFrom = null, string? HeardFromText = null, int? AccountManagerId = null, DateTime? AccountManagerSince = null, bool EmailUnconfirmed = false)
{
    public static UserDto From(User u) => new(
        u.Id, u.Title, u.FirstName, u.LastName, u.FullName, u.AgencyName, u.Email, u.Phone, u.City, u.Country,
        u.Address, u.GstNumber, u.About, u.Role, u.Status, u.Plan, PlanRules.Name(u.Plan), u.PlanExpiresAt, u.ReferralCode,
        u.ApiKeyHash != null, u.ApiKeyPrefix, u.CreatedAt,
        u.MarketCode, Currencies.Split(u.TradeCurrencies), u.DisplayCurrency, u.Role == UserRole.Admin ? (u.AdminRole ?? Marketplace4Travel.Api.Domain.AdminRole.SuperAdmin) : null,
        HeardFrom: u.HeardFrom, HeardFromText: u.HeardFromText, AccountManagerId: u.AccountManagerId, AccountManagerSince: u.AccountManagerSince, EmailUnconfirmed: u.EmailUnconfirmed);
}

public record UpdateProfileRequest(
    string Title, string FirstName, string LastName, string AgencyName, string Phone,
    string City, string Country, string? Address, string? GstNumber, string? About);

/// <summary>A short public view of an agency, safe to show to other agents.</summary>
public record AgentSummary(int Id, string AgencyName, string ContactName, string City, string Country, PlanTier Plan, string MarketCode)
{
    public static AgentSummary From(User u) => new(u.Id, u.AgencyName, u.FullName, u.City, u.Country, u.Plan, u.MarketCode);
}

public static class Currencies
{
    public static List<string> Split(string? csv) =>
        (csv ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(c => c.ToUpperInvariant()).Distinct().ToList();
}

// ---------- Markets & currency ----------
public record MarketDto(string Code, string Name, string Currency);
/// <summary>1 Currency = Rate (display currency). Source: own / agency / admin / market.</summary>
public record FxRateDto(string Currency, decimal Rate, string? Source = null);
/// <summary>Rates = what prices are converted with (own rates when UseOwnRoe, else the platform ROE incl. any admin rate for this agency). EffectiveDisplay = DisplayCurrency or the market's currency.</summary>
public record CurrencySettingsDto(string MarketCode, List<string> TradeCurrencies, string? DisplayCurrency, List<FxRateDto> Rates, string? EffectiveDisplay = null, bool UseOwnRoe = false,
    List<FxRateDto>? OwnRates = null, List<FxRateDto>? PlatformRates = null, string? Disclaimer = null, DateTime? AsOf = null);
public record CurrencySettingsUpdate(List<string> TradeCurrencies, string? DisplayCurrency, List<FxRateDto>? Rates, bool? UseOwnRoe = null);

// ---------- Resale ----------
public record ResellRequest(
    string? Title, string? Description, string Currency, decimal FxRate,
    Visibility Visibility, bool AllMarkets, List<string>? Markets, List<int>? SelectedAgentIds,
    BookingMode BookingMode, bool AllowResale,
    MarkupType AgentMarkupType, decimal AgentMarkup, MarkupType HandshakeMarkupType, decimal HandshakeMarkup,
    MarkupType OpenMarkupType, decimal OpenMarkup);
public record ResaleInfoDto(int SourceInventoryId, string SupplierName, string SourceCurrency, decimal FxRate, decimal? CostPrice, bool ChainOk, int ChainDepth);

// ---------- Inventory ----------
public record InventoryUpsertRequest(
    InventoryCategory Category, string Title, string? Description,
    string? Origin, string? Destination, DateTime? StartDate, DateTime? EndDate,
    int TotalQuantity, string? Unit, string? Currency, decimal NetPrice,
    Visibility Visibility, BookingMode BookingMode, bool ApiDistribution, InventoryStatus? Status,
    JsonObject? Attributes, List<string>? Images,
    string? Inclusions, string? Exclusions, string? CancellationPolicy, string? Terms,
    List<int>? SelectedAgentIds, decimal? GstPercent = 0, bool UseRateCalendar = false,
    MarkupType AgentMarkupType = MarkupType.Fixed, decimal AgentMarkup = 0,
    MarkupType HandshakeMarkupType = MarkupType.Fixed, decimal HandshakeMarkup = 0,
    MarkupType OpenMarkupType = MarkupType.Fixed, decimal OpenMarkup = 0,
    bool AllMarkets = false, List<string>? Markets = null, bool AllowResale = false,
    decimal? PurchaseCost = null, int? LowStockAlert = null,
    bool AdvertiseDeal = true, decimal? MarketReferencePrice = null, string? MarketReferenceSource = null, bool AllowPartnerChannels = false,
    RateCard? RateCard = null, PackageInfo? Package = null, BusInfo? Bus = null, VisaInfo? Visa = null,
    /// <summary>Platform fee: true = the buyer pays it, false = I pay it, null = my default.</summary>
    bool? FeeFromBuyer = null, CruiseInfo? Cruise = null, EventInfo? Event = null, HotelRooms? Hotel = null, List<FareBucket>? FareBuckets = null);

/// <summary>Reason (24 Nov 2026): when an admin changes a listing's status, the seller is told why.</summary>
public record InventoryStatusRequest(InventoryStatus Status, string? Reason = null);

public record InventoryDto(
    int Id, InventoryCategory Category, string Title, string? Description,
    string? Origin, string? Destination, DateTime? StartDate, DateTime? EndDate,
    int TotalQuantity, int AvailableQuantity, string Unit, string Currency, decimal NetPrice,
    Visibility Visibility, BookingMode BookingMode, bool ApiDistribution, InventoryStatus Status,
    JsonNode? Attributes, List<string> Images,
    string? Inclusions, string? Exclusions, string? CancellationPolicy, string? Terms,
    List<AgentSummary> SelectedAgents, int BookingsCount, DateTime CreatedAt, DateTime UpdatedAt,
    decimal GstPercent, bool UseRateCalendar, bool IsPerNight,
    MarkupType AgentMarkupType, decimal AgentMarkup, MarkupType HandshakeMarkupType, decimal HandshakeMarkup,
    MarkupType OpenMarkupType, decimal OpenMarkup, TierPricesDto Prices,
    bool AllMarkets, List<string> Markets, bool AllowResale, ResaleInfoDto? Resale,
    decimal? PurchaseCost, int? LowStockAlert, int LowStockLevel, bool LowStock,
    bool AdvertiseDeal, decimal? MarketReferencePrice, string? MarketReferenceSource, bool AllowPartnerChannels, RateCard? RateCard,
    int ContentScore = 0, List<string>? ContentMissing = null, bool TrustHold = false, string? TrustHoldReason = null, PackageInfo? Package = null, BusInfo? Bus = null, VisaInfo? Visa = null,
    bool? FeeFromBuyer = null, CruiseInfo? Cruise = null, EventInfo? Event = null, HotelRooms? Hotel = null, List<FareBucket>? FareBuckets = null, int BlockedQuantity = 0)
{
    public static InventoryDto From(Inventory i, int bookingsCount = 0, ResaleInfoDto? resale = null, decimal? costOverride = null, int? availableOverride = null) => new(
        i.Id, i.Category, i.Title, i.Description, i.Origin, i.Destination, i.StartDate, i.EndDate,
        i.TotalQuantity, availableOverride ?? i.AvailableQuantity, i.Unit, i.Currency, costOverride ?? i.NetPrice,
        i.Visibility, i.BookingMode, i.ApiDistribution, i.Status,
        Json.ParseObject(i.AttributesJson), Json.ParseList(i.ImagesJson),
        i.Inclusions, i.Exclusions, i.CancellationPolicy, i.Terms,
        i.SelectedAgents.Where(s => s.Agent != null).Select(s => AgentSummary.From(s.Agent)).ToList(),
        bookingsCount, i.CreatedAt, i.UpdatedAt, i.GstPercent, i.UseRateCalendar, i.IsPerNight,
        i.AgentMarkupType, i.AgentMarkup, i.HandshakeMarkupType, i.HandshakeMarkup, i.OpenMarkupType, i.OpenMarkup,
        TierPricesDto.For(i, costOverride ?? i.NetPrice),
        i.AllMarkets, i.Markets.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList(), i.AllowResale, resale,
        i.PurchaseCost, i.LowStockAlert,
        StockRules.Level(i.LowStockAlert, i.UseRateCalendar ? i.Rates.Select(r => r.TotalQuantity).DefaultIfEmpty(0).Max() : i.TotalQuantity),
        StockRules.NeedsAttention(i),
        i.AdvertiseDeal, i.MarketReferencePrice, i.MarketReferenceSource, i.AllowPartnerChannels, RateCards.Parse(i.RateCardJson),
        TrustService.Content(i).Score, TrustService.Content(i).Missing, i.TrustHold, i.TrustHoldReason, Packages.Parse(i.PackageJson), Buses.Parse(i.BusJson), Visas.Parse(i.VisaJson), i.FeeFromBuyer, Cruises.Parse(i.CruiseJson), Events.Parse(i.EventJson), Hotels.Parse(i.HotelJson), Infrastructure.FareBuckets.Parse(i.FareBucketsJson), i.BlockedQuantity);
}

// ---------- Stock & break-even ----------
public record PerformancePointDto(DateTime Date, int Units, decimal Revenue);
public record LowStockDateDto(DateTime Date, int Available, int Total);
public record InventoryPerformanceDto(
    int Id, string Title, string Currency, string Unit, bool IsResale, bool UseRateCalendar,
    DateTime? StartDate, DateTime CreatedAt, InventoryStatus Status,
    int TotalUnits, int SoldUnits, int HeldUnits, int AvailableUnits,
    int LowStockLevel, int? LowStockAlert, bool LowStock, List<LowStockDateDto> LowStockDates,
    decimal? PurchaseCost, decimal? TotalCost, decimal Revenue, decimal PendingRevenue,
    decimal AvgSellPrice, bool AvgIsEstimate, int? BreakEvenUnits, decimal? Profit, decimal? ProjectedProfit,
    int? DaysLeft, double SalesPerDay, int? ProjectedUnits, string Outlook, decimal? ResaleCost,
    List<PerformancePointDto> Timeline, List<DatePnlDto>? Dates = null);
/// <summary>Profit and break-even per date (date-wise listings, 25 Nov 2026).</summary>
public record DatePnlDto(DateTime Date, int Units, int Sold, int Held, decimal Revenue, decimal? Cost, decimal? Profit, int? BreakEvenUnits, decimal? AvgPrice);
public record StockAlertDto(int Id, string Title, InventoryCategory Category, int Available, int Total, string Unit, InventoryStatus Status, int LowDates, bool UseRateCalendar);

/// <summary>The four customer prices for a given base price.</summary>
public record TierPricesDto(decimal Mine, decimal MyAgent, decimal Handshake, decimal Open)
{
    public static TierPricesDto For(Inventory i, decimal basePrice) => new(basePrice,
        i.TierPrice(CustomerTier.MyAgent, basePrice), i.TierPrice(CustomerTier.Handshake, basePrice), i.TierPrice(CustomerTier.Open, basePrice));
}

/// <summary>
/// What a buyer sees. The price is only shown once the buyer has an accepted handshake
/// with the seller, and it already includes that buyer's markup. The seller's net price is never sent.
/// </summary>
public record MarketItemDto(
    int Id, InventoryCategory Category, string Title, string? Description,
    string? Origin, string? Destination, DateTime? StartDate, DateTime? EndDate,
    int AvailableQuantity, string Unit, string Currency,
    BookingMode BookingMode, JsonNode? Attributes, List<string> Images,
    string? Inclusions, string? Exclusions, string? CancellationPolicy, string? Terms,
    AgentSummary Seller, bool IsOwn, string Access, decimal? Price, decimal? CreditAvailable,
    Visibility Visibility, bool UseRateCalendar, bool IsPerNight, bool CanRequest, CustomerTier? PriceTier,
    string SellerMarket, bool CanResell, int? MyResaleId, DealInfoDto? Deal = null, RateCardView? RateCard = null,
    /// <summary>How a buyer without credit pays on an Online listing: "gateway" (pay the seller now, instant), "link" (seller's payment link) or null.</summary>
    string? SellerPays = null,
    /// <summary>The seller's trust score and badges (Verified, Fast responder, Reliable, Refunds on time, Top rated).</summary>
    TrustBadgesDto? Trust = null,
    /// <summary>Package details (itinerary, add-ons at the buyer's price, FAQs…) for holidays / activities / sightseeing.</summary>
    object? Package = null,
    /// <summary>Bus seat map with seat prices at the buyer's level (taken seats per date: GET /marketplace/{id}/bus-seats).</summary>
    BusView? Bus = null,
    /// <summary>Visa product with prices at the buyer's level.</summary>
    object? Visa = null,
    /// <summary>Cruise (itinerary, cabins, sail dates) with fares at the buyer's level (cabins left: GET /marketplace/{id}/cruise-cabins).</summary>
    object? Cruise = null,
    /// <summary>Event (venue sections, shows, content) with ticket prices at the buyer's level (seats taken: GET /marketplace/{id}/event-seats?show=).</summary>
    object? Event = null,
    /// <summary>Hotel room prices by occupancy at the buyer's level.</summary>
    object? Hotel = null,
    /// <summary>Travellers' documents this buyer is asked for (by product, the seller's setting, the buyer's market's ID types).</summary>
    Infrastructure.DocRuleDto? Docs = null);

// ---------- Deals & market price comparison ----------
/// <param name="IsLowest">Cheapest offer for this route on the marketplace (shown when there are 2+ offers).</param>
/// <param name="MarketPrice">Google (or seller-entered) market price for the same product, per unit.</param>
/// <param name="Savings">Market price minus this price (negative = we're dearer).</param>
public record DealInfoDto(bool IsLowest, int OffersOnRoute, decimal? LowestOnRoute,
    decimal? MarketPrice, string? MarketLabel, string? PriceLevel, string? MarketCarrier,
    decimal? Savings, int? SavingsPercent, DateTime? CheckedAt, string? Link, bool IsManual, bool IsFeatured = false);

public record PublicDealDto(int Id, InventoryCategory Category, string Title, string? Origin, string? Destination,
    DateTime? StartDate, DateTime? EndDate, string Currency, decimal? Price, string Unit, bool IsPerNight, int OffersOnRoute,
    string SellerMarket, string? Brand, decimal? MarketPrice, string? MarketLabel, string? PriceLevel, decimal? Savings, int? SavingsPercent,
    bool IsFeatured, [property: System.Text.Json.Serialization.JsonIgnore] decimal? RawSavings);
public record PublicDealsDto(Infrastructure.PublicDealsMode Mode, List<PublicDealDto> Deals);

public record MarketQuoteDto(int Id, string Key, InventoryCategory Category, string Source, string Currency, decimal? LowestPrice,
    decimal? TypicalLow, decimal? TypicalHigh, string? PriceLevel, string? Carrier, string? Link, string? Error, DateTime FetchedAt)
{
    public static MarketQuoteDto From(MarketPriceQuote q) => new(q.Id, q.Key, q.Category, q.Source, q.Currency, q.LowestPrice, q.TypicalLow, q.TypicalHigh,
        q.PriceLevel, q.Carrier, q.Link, q.Error, q.FetchedAt);
}
/// <summary>The market-price check for one of my listings.</summary>
public record ListingMarketCheckDto(string Mode, bool ApiSupported, string? Reason, string? Provider, string? Label, MarketQuoteDto? Quote,
    decimal? ManualPrice, string? ManualSource, decimal OpenPrice, CheckPreview? NextCheck, DateTime? ValidUntil, DateTime? FeaturedUntil,
    decimal? FeaturedPrepaid, decimal? FeaturedPayLater, int FeaturedDays, string? ChargeMessage = null);

// ---------- Price-service billing (sellers) ----------
public record PriceProviderDto(int Id, string Name, string Kind, bool IsActive, bool Usable, string? ApiKeyHint, decimal CostPerCall, int FreeCallsPerMonth,
    string? Label, List<InventoryCategory> Categories, string? UrlTemplate, string? PricePath, string? CarrierPath, string? LinkPath, string? AuthHeader,
    int CallsToday, int CallsMonth, StsnpConfig? Stsnp = null);
public record PriceProviderRequest(string Name, string Kind, bool IsActive, string? ApiKey, bool ClearKey, decimal CostPerCall, int FreeCallsPerMonth,
    string? Label, List<InventoryCategory>? Categories, string? UrlTemplate, string? PricePath, string? CarrierPath, string? LinkPath, string? AuthHeader,
    /// <summary>STSNP settings; the password goes in ApiKey (stored encrypted).</summary>
    StsnpConfig? Stsnp = null);
public record ProviderTestRequest(int InventoryId);

public record UsageDto(int Id, UsageKind Kind, string Description, decimal Amount, BillingMethod? Method, string? CoveredBy, bool Settled, DateTime CreatedAt)
{
    public static UsageDto From(ServiceUsage u) => new(u.Id, u.Kind, u.Description, u.Amount, u.Method, u.CoveredBy, u.Settled, u.CreatedAt);
}
public record PriceServiceDto(
    Infrastructure.BillingSettingsDto Rates, BillingMethod Method, decimal WalletBalance, decimal Outstanding, decimal PayLaterLimit,
    DateTime? SubscriptionUntil, int SubscriptionChecksUsed, int PlanFreeChecks, int PlanChecksUsed, bool AutoChecks,
    int ChecksThisMonth, decimal SpentThisMonth, List<UsageDto> Recent);
public record SetMethodRequest(BillingMethod Method);
public record AutoChecksRequest(bool Enabled);
public record PayWithRequest(BillingMethod PayWith);
public record AmountRequest(decimal Amount);
public record AdjustRequest(decimal Amount, string? Note, decimal? PayLaterLimit, bool ClearLimit = false);
public record SellerAccountRow(int UserId, string AgencyName, PlanTier Plan, BillingMethod Method, decimal WalletBalance, decimal Outstanding, decimal PayLaterLimit,
    DateTime? SubscriptionUntil, int ChecksThisMonth, decimal SpentThisMonth, decimal SpentTotal);

// ---------- Rate calendar ----------
public record RateDto(DateTime Date, decimal NetPrice, int TotalQuantity, int AvailableQuantity, bool IsClosed,
    decimal? PurchaseCost = null, List<RateBucket>? Buckets = null, int BlockedQuantity = 0);
/// <summary>PurchaseCost / Buckets (25 Nov 2026): the seller's buying cost per unit and, for fare buckets, each bucket's PNR and cost on these dates.
/// ClearCosts removes both from these dates (back to the listing's defaults).</summary>
public record BulkRateRequest(DateTime From, DateTime To, List<DayOfWeek>? Weekdays, decimal? NetPrice, int? Quantity, bool? Closed,
    decimal? PurchaseCost = null, List<RateBucket>? Buckets = null, bool ClearCosts = false);
public record RateDeleteRequest(DateTime From, DateTime To);
/// <summary>A date as a buyer sees it. Price includes the buyer's markup and is null until connected.</summary>
public record MarketRateDto(DateTime Date, decimal? Price, int Available);
public record QuoteRequest(int InventoryId, int Quantity, DateTime? TravelDate, int? Nights, RateSelection? Rate = null, string? PromoCode = null);
/// <remarks>Total includes PlatformFee when the supplier collects it from the buyer (shown as a separate line).</remarks>
public record QuoteDto(decimal UnitPrice, decimal Total, int Nights, string Currency, decimal? CreditAvailable, decimal PlatformFee = 0, string? Details = null, decimal Discount = 0, string? Offer = null);

public record AccessInfo(string Access, Connection? Connection);

// ---------- Connections ----------
public record ConnectionRequest(int SellerId, int? InventoryId, string? Message);
public record InviteRequest(string Identifier, string? Message, MarkupType MarkupType, decimal MarkupValue, decimal CreditLimit, ConnectionKind Kind = ConnectionKind.MyAgent);
public record RespondRequest(bool Accept, MarkupType? MarkupType, decimal? MarkupValue, decimal? CreditLimit, ConnectionKind? Kind = null);
public record TermsRequest(MarkupType MarkupType, decimal MarkupValue, decimal CreditLimit, ConnectionKind? Kind = null);
public record PaymentRequest(decimal Amount, string? Note, string? Reference = null, string? Reason = null, List<int>? BookingIds = null);

public record ConnectionDto(
    int Id, AgentSummary Buyer, AgentSummary Seller, ConnectionStatus Status, bool InitiatedBySeller,
    string? RequestMessage, int? InventoryId, string? InventoryTitle,
    MarkupType MarkupType, decimal MarkupValue, decimal CreditLimit, decimal CreditUsed, decimal CreditAvailable,
    DateTime CreatedAt, DateTime? RespondedAt, bool CanRespond, ConnectionKind Kind)
{
    /// <summary>Credit / Top-up / Both (3 Dec 2026), the top-up balance and the payment terms (null = none set).</summary>
    public AccountPayMode PayMode { get; init; }
    public decimal AdvanceBalance { get; init; }
    public string? TermsText { get; init; }
    public decimal Overdue { get; init; }
    public DateTime? NextDue { get; init; }
    public static ConnectionDto From(Connection c, int viewerId, string? inventoryTitle = null) => new(
        c.Id, AgentSummary.From(c.Buyer), AgentSummary.From(c.Seller), c.Status, c.InitiatedBySeller,
        c.RequestMessage, c.InventoryId, inventoryTitle,
        c.MarkupType, c.MarkupValue, c.CreditLimit, c.CreditUsed, c.CreditLeft,
        c.CreatedAt, c.RespondedAt,
        c.Status == ConnectionStatus.Pending && (c.InitiatedBySeller ? c.BuyerId == viewerId : c.SellerId == viewerId), c.Kind)
    { PayMode = c.PayMode, AdvanceBalance = c.AdvanceBalance, TermsText = AccountTerms.Describe(AccountTerms.Parse(c.TermsJson)) };
}

public record LedgerDto(int Id, LedgerEntryType Type, decimal Amount, decimal BalanceAfter, string? Note, string? BookingReference, DateTime CreatedAt);

// ---------- Bookings ----------
public record TravellerDto(string Name, int? Age, string? Gender, string? DocumentNumber);

public record CreateBookingRequest(
    int InventoryId, int Quantity, DateTime? TravelDate, List<TravellerDto>? Travellers,
    string? CustomerName, string? CustomerPhone, string? Notes, int? Nights = null, bool PayDirect = false, RateSelection? Rate = null, string? PromoCode = null, string? CustomerEmail = null,
    /// <summary>Gift cards (2 Dec 2026): one of the buyer's cards from this seller pays (part of) the booking; it must be paid separately.</summary>
    int? GiftCardId = null);

/// <summary>Amount: part payment (an instalment); empty = everything still outstanding.</summary>
/// <summary>Reason = why not online when online payment was available (online first).</summary>
public record MarkPaidRequest(PaymentMode Via, string? Reference, string? Note, decimal? Amount = null, string? Reason = null);
public record BuyerPaymentReport(string Note);

public record FulfilmentRequest(string? SupplierReference, string? TicketDetails, string? AttachmentUrl);

public record BookingActionRequest(string? Note);

/// <summary>A website / API order: its reference, which site ("Main website", a mini-site's title, "API") and what the customer pays.</summary>
public record WebOrderRefDto(int OrderId, string Reference, string Site, decimal Total, string Currency);

public record BookingDto(
    int Id, string Reference, BookingSource Source, BookingStatus Status,
    int InventoryId, string InventoryTitle, InventoryCategory Category, string? Origin, string? Destination,
    AgentSummary Buyer, AgentSummary Seller,
    int Quantity, decimal UnitPrice, decimal TotalAmount, decimal? UnitNet, decimal? UnitMarkup, string Currency,
    DateTime? TravelDate, List<TravellerDto> Travellers, string? CustomerName, string? CustomerPhone,
    string? Notes, string? SellerNotes, bool CancellationRequested, string? CancelReason,
    DateTime CreatedAt, DateTime? ConfirmedAt, DateTime? CancelledAt, bool IsSeller,
    int Nights, string? SupplierReference, string? TicketDetails, string? AttachmentUrl,
    string? InvoiceNumber, DateTime? InvoiceDate, decimal GstPercent,
    BookingPaymentMethod PaymentMethod, BookingPaymentStatus PaymentStatus, PaymentMode? PaidVia, string? PaymentReference,
    DateTime? PaidAt, string? BuyerPaymentNote, ContactDto? Counterparty, CustomerTier CustomerTier,
    string? UpstreamReference, BookingStatus? UpstreamStatus, string? ServiceDetails,
    string? PaymentLink = null, decimal? CounterUnitPrice = null, string? CounterNote = null, DateTime? CounterAt = null, bool PayOnline = false, DateTime? PayBy = null, BookingMode? BookingMode = null,
    /// <summary>The seller's own gateway (Razorpay / Paytm) the buyer pays into, when connected.</summary>
    string? SellerGateway = null,
    /// <summary>Supplier trust: refund status of a cancelled, directly paid booking; auto-expired requests; the buyer's rating.</summary>
    DateTime? RefundedAt = null, string? RefundReference = null, DateTime? RefundDisputedAt = null, string? RefundDisputeNote = null,
    DateTime? AutoExpiredAt = null, int? MyRating = null,
    /// <summary>Escalation: acknowledged by the supplier, escalated (not acknowledged in time), marked SLA delayed.</summary>
    DateTime? AcknowledgedAt = null, DateTime? EscalatedAt = null, bool SlaDelayed = false,
    /// <summary>Finished outside the platform (by Buyer / Seller), with the amount agreed.</summary>
    DateTime? OfflineCompletedAt = null, string? OfflineCompletedBy = null, decimal? OfflineAmount = null, string? OfflineNote = null, string? Seats = null,
    /// <summary>Platform fee collected from the buyer (part of TotalAmount, shown as its own line).</summary>
    decimal PlatformFee = 0,
    /// <summary>Received so far on a booking paid separately (part payments / instalments).</summary>
    decimal PaidAmount = 0,
    /// <summary>Offers & vouchers: the discount taken off the total, and the offer.</summary>
    decimal Discount = 0, string? Offer = null, string? CustomerEmail = null,
    /// <summary>A handshake buyer without enough credit: sent as a request, paid separately once the seller accepts (24 Nov 2026).</summary>
    bool OverCredit = false,
    /// <summary>Seller only: the PNR(s) and buying cost of the seats sold (25 Nov 2026).</summary>
    string? SupplierPnr = null, decimal? CostAmount = null,
    /// <summary>Connecting flights (26 Nov 2026): every flight of the booked journey with the layovers (outbound / return); null = non-stop.</summary>
    List<FlightLeg>? Journey = null, List<FlightLeg>? ReturnJourney = null,
    /// <summary>The equal amount in the buyer's currency at the platform ROE of the booking time (2 Dec 2026); information only.</summary>
    BookingFxDto? FxAtBooking = null,
    /// <summary>The website / API order behind an in-house booking (8 Dec 2026: website orders of own stock are listed in Sales); owner only.</summary>
    WebOrderRefDto? WebOrder = null)
{
    public static BookingDto From(Booking b, int viewerId)
    {
        var isSeller = b.SellerId == viewerId;
        return new(
            b.Id, b.Reference, b.Source, b.Status,
            b.InventoryId, b.Inventory.Title, b.Inventory.Category, b.Inventory.Origin, b.Inventory.Destination,
            AgentSummary.From(b.Buyer), AgentSummary.From(b.Seller),
            b.Quantity, b.UnitNet + b.UnitMarkup, b.TotalAmount,
            isSeller ? b.UnitNet : null, isSeller ? b.UnitMarkup : null, b.Currency,
            b.TravelDate, Json.Deserialize<List<TravellerDto>>(b.TravellersJson) ?? new(),
            b.CustomerName, b.CustomerPhone, b.Notes, b.SellerNotes, b.CancellationRequested, b.CancelReason,
            b.CreatedAt, b.ConfirmedAt, b.CancelledAt, isSeller,
            b.Nights, b.SupplierReference, b.TicketDetails, b.AttachmentUrl, b.InvoiceNumber, b.InvoiceDate, b.GstPercent,
            b.PaymentMethod, b.PaymentStatus, b.PaidVia, b.PaymentReference, b.PaidAt, b.BuyerPaymentNote,
            // Buyer and seller see each other's contact details so they can agree terms.
            b.Source == BookingSource.Network ? ContactDto.From(isSeller ? b.Buyer : b.Seller) : null, b.CustomerTier,
            // Only the reseller sees their own purchase behind a sale; the buyer never sees the chain.
            isSeller ? b.UpstreamBooking?.Reference : null, isSeller ? b.UpstreamBooking?.Status : null, b.ServiceDetails,
            b.PaymentLink, b.CounterUnitPrice, b.CounterNote, b.CounterAt, b.PayOnline, b.PayBy, b.Inventory.BookingMode, null,
            b.RefundedAt, b.RefundReference, b.RefundDisputedAt, b.RefundDisputeNote, b.AutoExpiredAt, null, b.AcknowledgedAt, b.EscalatedAt, b.SlaDelayed, b.OfflineCompletedAt, b.OfflineCompletedBy, b.OfflineAmount, b.OfflineNote, b.Seats, b.BuyerFee,
            b.PaymentStatus == BookingPaymentStatus.Paid ? b.TotalAmount : b.PaidAmount, b.Discount, b.DiscountLabel, b.CustomerEmail, b.OverCredit, isSeller ? b.SupplierPnr : null, isSeller ? b.CostAmount : null,
            b.Inventory.Category == InventoryCategory.Airline ? FlightMaster.ParseLegs(b.Inventory.AttributesJson) : null,
            b.Inventory.Category == InventoryCategory.Airline ? FlightMaster.ParseLegs(b.Inventory.AttributesJson, FlightMaster.ReturnLegsKey) : null,
            b.BuyerFxCurrency != null && b.BuyerFxRate is > 0 && b.BuyerFxAt != null
                ? new BookingFxDto(b.BuyerFxCurrency, b.BuyerFxRate.Value, Math.Round(b.TotalAmount * b.BuyerFxRate.Value, 2), b.BuyerFxAt.Value) : null)
        { HeldReason = b.HeldReason, AdvanceUsed = b.AdvanceUsed, CreditPaid = b.CreditPaid };
    }
    /// <summary>Account (3 Dec 2026): why it went as a request, what the top-up balance paid, what has been paid on a credit booking.</summary>
    public string? HeldReason { get; init; }
    public decimal AdvanceUsed { get; init; }
    public decimal CreditPaid { get; init; }
}

/// <summary>1 booking currency = Rate Currency at At (the platform ROE when the booking was made); Amount = the total at that rate.</summary>
public record BookingFxDto(string Currency, decimal Rate, decimal Amount, DateTime At);

// ---------- Plans ----------
public record PlanDto(PlanTier Tier, string Name, string Summary, List<string> Features, decimal PricePerYear = 0, decimal PricePerMonth = 0);
public record PlanUpgradeRequest(PlanTier RequestedPlan, PaymentMode PaymentMode, string? PaymentReference, string? Note, BillingCycle Cycle = BillingCycle.Yearly);
public record PlanRequestDto(int Id, AgentSummary User, PlanTier CurrentPlan, PlanTier RequestedPlan, PaymentMode PaymentMode,
    string? PaymentReference, string? Note, RequestStatus Status, string? AdminNote, DateTime CreatedAt, DateTime? ProcessedAt, BillingCycle Cycle = BillingCycle.Yearly)
{
    public static PlanRequestDto From(PlanRequest r) => new(r.Id, AgentSummary.From(r.User), r.CurrentPlan, r.RequestedPlan,
        r.PaymentMode, r.PaymentReference, r.Note, r.Status, r.AdminNote, r.CreatedAt, r.ProcessedAt, r.Cycle);
}

// ---------- Support / contact ----------
public record TicketRequest(string Subject, string Message, string? BookingReference);
public record TicketDto(int Id, AgentSummary User, string Subject, string Message, string? BookingReference, RequestStatus Status, string? Reply, DateTime CreatedAt)
{
    public static TicketDto From(SupportTicket t) => new(t.Id, AgentSummary.From(t.User), t.Subject, t.Message, t.BookingReference, t.Status, t.Reply, t.CreatedAt);
}
public record ContactRequest(string Name, string Email, string? Phone, string Message);

// ---------- Admin ----------
public record AdminUserUpdate(AccountStatus? Status, PlanTier? Plan, DateTime? PlanExpiresAt, string? Reason = null);
public record AdminDecision(bool Approve, string? Note);
public record AdminSetPlan(PlanTier Plan, DateTime? ValidUntil, decimal? Paid, string? Reference, string? Note);
public record PlanHistoryDto(DateTime At, string Title, string Actor, string ActorRole, string? ValidUntil, string? Reason, string Severity);
public record AdminPlanChangeResult(UserDto User, string OldPlan, string NewPlan, DateTime? ValidUntil, int ListingsPaused, int ListingsRestored, bool Notified, string Message);
public record TicketReply(string Reply, bool Close);

public record PagedResult<T>(List<T> Items, int Total, int Page, int PageSize);
/// <summary>One page of My Trips / Sales / Cancellations with the count per status tab (action, pending, confirmed, closed, all).</summary>
public record BookingPage(List<BookingDto> Items, int Total, int Page, int PageSize, Dictionary<string, int> Counts);

public static class Json
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public static JsonNode? ParseObject(string? json)
    {
        try { return string.IsNullOrWhiteSpace(json) ? new JsonObject() : JsonNode.Parse(json); }
        catch { return new JsonObject(); }
    }

    public static List<string> ParseList(string? json)
    {
        try { return JsonSerializer.Deserialize<List<string>>(json ?? "[]", Options) ?? new(); }
        catch { return new(); }
    }

    public static T? Deserialize<T>(string? json)
    {
        try { return string.IsNullOrWhiteSpace(json) ? default : JsonSerializer.Deserialize<T>(json, Options); }
        catch { return default; }
    }

    public static string Serialize<T>(T value) => JsonSerializer.Serialize(value, Options);
}


public record ContactDto(string AgencyName, string ContactName, string Phone, string Email, string City)
{
    public static ContactDto From(User u) => new(u.AgencyName, u.FullName, u.Phone, u.Email, u.City);
}

// ---------- Documents (voucher / invoice) ----------
public record PartyDto(string AgencyName, string ContactName, string Email, string Phone, string? Address, string City, string Country, string? GstNumber)
{
    public static PartyDto From(User u) => new(u.AgencyName, u.FullName, u.Email, u.Phone, u.Address, u.City, u.Country, u.GstNumber);
}

public record BookingDocumentDto(BookingDto Booking, PartyDto Buyer, PartyDto Seller, JsonNode? Attributes,
    string? Inclusions, string? CancellationPolicy, string Unit, bool IsPerNight);

// ---------- Notifications ----------
public record NotificationDto(int Id, string Type, string Title, string Message, string? Link, bool IsRead, DateTime CreatedAt)
{
    public static NotificationDto From(Notification n) => new(n.Id, n.Type, n.Title, n.Message, n.Link, n.IsRead, n.CreatedAt);
}

// ---------- Payments ----------
public record PlanCheckoutRequest(PlanTier Plan, BillingCycle Cycle = BillingCycle.Yearly);
public record PlatformBillCheckoutRequest(int BillId);
public record SettlementCheckoutRequest(int ConnectionId, decimal Amount, List<int>? BookingIds = null);
/// <summary>Amount: pay part (the instalment due); empty = everything still outstanding.</summary>
public record BookingCheckoutRequest(int BookingId, decimal? Amount = null);
/// <summary>What the browser needs to open the payment window.</summary>
public record CheckoutDto(int PaymentId, string Provider, string OrderId, string? KeyId, long AmountMinor, string Currency,
    string Description, string CustomerName, string CustomerEmail, string CustomerPhone,
    string? Token = null, string? Mid = null, string? GatewayHost = null, string? PayeeName = null);
public record VerifyPaymentRequest(int PaymentId, string OrderId, string GatewayPaymentId, string Signature);
public record PaymentDto(int Id, PaymentPurpose Purpose, PaymentStatus Status, decimal Amount, string Currency, string Provider,
    string GatewayOrderId, string? GatewayPaymentId, PlanTier? PlanTier, AgentSummary Payer, AgentSummary? Payee,
    PayoutStatus PayoutStatus, string? PayoutReference, DateTime? PayoutAt, DateTime CreatedAt, DateTime? PaidAt, string? BookingReference, string? FailureReason = null, string? What = null)
{
    public static PaymentDto From(Payment p) => new(p.Id, p.Purpose, p.Status, p.Amount, p.Currency, p.Provider, p.GatewayOrderId,
        p.GatewayPaymentId, p.PlanTier, AgentSummary.From(p.User),
        (p.Connection?.Seller ?? p.Booking?.Seller) is { } payee ? AgentSummary.From(payee) : null,
        p.PayoutStatus, p.PayoutReference, p.PayoutAt, p.CreatedAt, p.PaidAt, p.Booking?.Reference, p.FailureReason, Infrastructure.PaymentAttemptService.What(p));
}
public record PlanPriceDto(PlanTier Tier, string Name, decimal AmountPerYear, decimal AmountPerMonth = 0);
public record PlanPriceUpdate(List<PlanPriceDto> Prices);
public record PayoutRequest(string Reference);

// ---------- Own portals & partner API ----------
/// <summary>A product as a portal customer or API partner sees it: their price only, no supplier details.</summary>
public record ChannelItemDto(int Id, InventoryCategory Category, string Title, string? Description, string? Origin, string? Destination,
    DateTime? StartDate, DateTime? EndDate, int Available, string Unit, string Currency, decimal Price, bool IsPerNight, bool UseRateCalendar,
    JsonNode? Attributes, List<string> Images, string? Inclusions, string? Exclusions, string? CancellationPolicy, bool Instant, RateCardView? RateCard = null, object? Package = null, BusView? Bus = null, object? Visa = null, object? Cruise = null, object? Event = null);
public record ChannelRateDto(DateTime Date, decimal Price, int Available);
public record ChannelQuoteRequest(int InventoryId, int Quantity, DateTime? TravelDate, int? Nights, RateSelection? Rate = null);
public record ChannelQuoteDto(decimal UnitPrice, decimal Total, int Nights, string Currency, string? Details = null);
public record ChannelOrderRequest(int InventoryId, int Quantity, DateTime? TravelDate, int? Nights, List<TravellerDto>? Travellers,
    string CustomerName, string? CustomerEmail, string? CustomerPhone, string? Notes, string? ExternalReference = null, RateSelection? Rate = null);
public record ChannelOrderDto(int Id, string Reference, ChannelKind Channel, string Status, string? ExternalReference,
    int InventoryId, string Title, InventoryCategory Category, string? Origin, string? Destination, DateTime? TravelDate, int Nights, int Quantity,
    List<TravellerDto> Travellers, string CustomerName, string? CustomerEmail, string? CustomerPhone,
    string Currency, decimal UnitPrice, decimal TotalAmount, OrderPayment Payment, bool Paid,
    string? SupplierReference, string? TicketDetails, string? AttachmentUrl, bool CancelRequested, DateTime CreatedAt,
    decimal? CostAmount, string? BookingReference, string? CustomerLabel, bool FromSupplier, string? ServiceDetails = null)
{
    /// <summary>Which of the owner's websites it came from (2 Dec 2026, My websites): "Main website", a mini-site's title or "API".</summary>
    public string? Site { get; init; }
}
public record CancelOrderRequest(string? Reason, string? Email);

public record PortalPublicDto(string Slug, string BrandName, string? Tagline, string? About, string? LogoUrl, string PrimaryColor, string AccentColor,
    string? ContactEmail, string? ContactPhone, bool B2BEnabled, bool B2CEnabled, bool OnlinePayment, bool Available, string? PaymentProvider, string? PaymentKey,
    /// <summary>The site can be installed as an app; the agency's app icon (PNG) when uploaded.</summary>
    bool App = false, string? AppIcon = null)
{
    /// <summary>Set when the address is a mini-site (2 Dec 2026): its own home page content.</summary>
    public MiniSitePublicDto? Mini { get; init; }
}

public record PortalSettingsDto(int? Id, string Slug, string? Subdomain, string? CustomDomain, bool CustomDomainApproved,
    string BrandName, string? Tagline, string? About, string? LogoUrl, string PrimaryColor, string AccentColor, string? ContactEmail, string? ContactPhone,
    bool B2BEnabled, bool B2BAutoApprove, MarkupType B2BMarkupType, decimal B2BMarkup,
    bool B2CEnabled, MarkupType B2CMarkupType, decimal B2CMarkup, bool B2COnlinePayment,
    bool IncludeOwnInventory, bool IncludeSupplierContent, bool IsActive, bool SuspendedByAdmin, string? AppIconUrl = null)
{
    public static PortalSettingsDto From(Portal p) => new(p.Id, p.Slug, p.Subdomain, p.CustomDomain, p.CustomDomainApproved, p.BrandName, p.Tagline, p.About,
        p.LogoUrl, p.PrimaryColor, p.AccentColor, p.ContactEmail, p.ContactPhone, p.B2BEnabled, p.B2BAutoApprove, p.B2BMarkupType, p.B2BMarkup,
        p.B2CEnabled, p.B2CMarkupType, p.B2CMarkup, p.B2COnlinePayment, p.IncludeOwnInventory, p.IncludeSupplierContent, p.IsActive, p.SuspendedByAdmin, p.AppIconUrl);
}

public record PortalCustomerDto(int Id, string Name, string? Company, string Email, string Phone, PortalCustomerStatus Status,
    decimal CreditLimit, decimal CreditUsed, MarkupType? MarkupType, decimal? MarkupValue, DateTime CreatedAt,
    BalanceMode BalanceMode = BalanceMode.Credit, decimal Balance = 0, string BalanceCurrency = "INR", int? DailyLooks = null, int? MaxRatio = null);
public record PortalCustomerUpdate(PortalCustomerStatus Status, decimal CreditLimit, MarkupType? MarkupType, decimal? MarkupValue,
    BalanceMode BalanceMode = BalanceMode.Credit, int? DailyLooks = null, int? MaxRatio = null);
public record PortalRegisterRequest(string Name, string? Company, string Email, string Phone, string Password);
public record PortalLoginRequest(string Email, string Password);

public record ApiPartnerDto(int Id, string Name, string? ContactEmail, string KeyPrefix, MarkupType MarkupType, decimal MarkupValue, bool CanBook,
    decimal CreditLimit, decimal CreditUsed, bool IsActive, DateTime? LastUsedAt, DateTime CreatedAt, int? DailyLooks = null, int? MaxRatio = null);
public record ApiPartnerRequest(string Name, string? ContactEmail, MarkupType MarkupType, decimal MarkupValue, bool CanBook, decimal CreditLimit, bool IsActive,
    int? DailyLooks = null, int? MaxRatio = null);
public record AddonRequest(BillingMethod PayWith);
public record MarkPaidOrderRequest(string? Reference);
public record AdminPortalUpdate(bool? CustomDomainApproved, bool? SuspendedByAdmin);

// ---------- Counter offers & payment links ----------
public record CounterRequest(decimal UnitPrice, string? Note);
public record PaymentLinkRequest(string? Link);
