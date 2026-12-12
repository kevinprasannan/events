using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

public record TrustSettingsDto(
    bool Enabled,
    /// <summary>Which checks keep a seller (or a listing) off the open Marketplace.</summary>
    bool GateVerification, bool GateContent, bool GateSla, bool GateRefunds,
    int ContentMin, int SlaMin, int SlaMinEvents, int RefundGraceDays,
    int DefaultTurnaroundHours, int MaxTurnaroundHours, int DefaultTicketHours, int DefaultRefundDays,
    bool AutoExpire, int RemindAtPercent, bool Ratings, int WindowDays,
    Dictionary<string, List<string>> RequiredDocuments,
    /// <summary>Instant (online, no supplier action) bookings: ticket / PNR due within these hours (offline uses the ticket hours above).</summary>
    int InstantTicketHours = 2,
    /// <summary>Reviews: ask the buyer this many days after travel, remind after this many more days (0 = no reminder).</summary>
    bool ReviewRequests = true, int ReviewAfterDays = 1, int ReviewReminderDays = 3,
    /// <summary>Travellers who booked on an agency's own portal are asked to review too.</summary>
    bool TravellerReviews = true);

public record TrustCheckDto(string Key, string Name, string Status, bool Blocking, string Detail);
/// <summary>What buyers see about a supplier: trust score, badges, rating, how fast they answer, and their measured service level.</summary>
public record TrustBadgesDto(int Score, bool Verified, List<string> Badges, decimal? Rating, int RatingCount, int? MedianResponseMinutes, int? SlaScore = null, int? ResponseScore = null);
public record SupplierDocumentDto(int Id, string DocType, string FileName, DateTime UploadedAt);
public record RefundDueDto(int BookingId, string Reference, string Title, string Buyer, decimal Amount, string Currency, DateTime CancelledAt, DateTime DueAt, bool Overdue, DateTime? RefundedAt, string? RefundReference, DateTime? DisputedAt, string? DisputeNote);
public record RatingDto(int Stars, string? Comment, string Buyer, string Title, DateTime CreatedAt);
public record HeldListingDto(int Id, string Title, int ContentScore, string? Reason);
public record TrustCardDto(
    bool Enabled, string Status, string? LegalName, string? RegistrationType, string? RegistrationNumber, string? Memberships, string? AdminNote,
    DateTime? SubmittedAt, DateTime? ReviewedAt, int TurnaroundHours, int TicketHours, int RefundDays, int MaxTurnaroundHours,
    int TrustScore, List<TrustCheckDto> Checks, TrustBadgesDto Badges, List<SupplierDocumentDto> Documents, List<string> RequiredDocuments,
    List<HeldListingDto> Held, List<RefundDueDto> Refunds, List<RatingDto> Ratings, string? HoldReason);
public record TrustProfileRequest(string? LegalName, string? RegistrationType, string? RegistrationNumber, string? Memberships, int? TurnaroundHours, int? TicketHours, int? RefundDays);
public record AdminTrustRow(int UserId, string Agency, string Plan, string Market, string Status, int TrustScore, int? ResponseScore, int? SlaScore, int? RefundScore,
    decimal? Rating, int RatingCount, int OverdueRefunds, int HeldListings, string? HoldReason, DateTime? SubmittedAt);
public record VerificationDecision(bool Approve, string? Note);

/// <summary>
/// Supplier trust gate (owner decision). Five checks: company verification (KYC), agility (answers requests within the
/// promised turnaround), content (listings complete enough to sell), SLA (tickets issued on time) and refunds (time-bound,
/// a seller policy; the platform does not hold money), plus buyer ratings after travel. Each switched-on gate keeps the seller's
/// listings off the open Marketplace (handshake buyers still see them). Requests not answered within the turnaround expire.
/// </summary>
public class TrustService(AppDbContext db, NotificationService notify, MarketService market, IMemoryCache cache, IConfiguration config, IWebHostEnvironment env, UploadGuard guard)
{
    private const string Key = "trust.settings";

    public static TrustSettingsDto Defaults => new(false, true, true, true, true, 70, 60, 5, 0, 4, 24, 24, 7, true, 50, true, 90,
        new()
        {
            ["IN"] = ["GST certificate", "PAN card"],
            ["AE"] = ["Trade licence", "TRN certificate"],
            ["US"] = ["EIN letter", "Business registration"],
        });

    public async Task<TrustSettingsDto> GetSettingsAsync() =>
        (await cache.GetOrCreateAsync(Key, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
            var s = v == null ? null : Json.Deserialize<TrustSettingsDto>(v);
            return s == null ? Defaults : s with { RequiredDocuments = s.RequiredDocuments ?? Defaults.RequiredDocuments };
        }))!;

    public async Task<TrustSettingsDto> SaveSettingsAsync(TrustSettingsDto s)
    {
        if (s.ContentMin is < 0 or > 100 || s.SlaMin is < 0 or > 100) throw new AppException("Minimum scores are 0 to 100.");
        if (s.DefaultTurnaroundHours < 1 || s.MaxTurnaroundHours < s.DefaultTurnaroundHours || s.MaxTurnaroundHours > 168)
            throw new AppException("Turnaround: default at least 1 hour, maximum between the default and 168 hours.");
        if (s.DefaultTicketHours < 1 || s.DefaultRefundDays < 1 || s.RefundGraceDays < 0 || s.SlaMinEvents < 1 || s.WindowDays is < 7 or > 365)
            throw new AppException("Check the numbers (ticket hours and refund days at least 1, window 7 to 365 days).");
        if (s.RemindAtPercent is < 10 or > 95) throw new AppException("Reminder must be at 10% to 95% of the turnaround.");
        if (s.InstantTicketHours is < 1 or > 72) throw new AppException("Instant bookings: ticket within 1 to 72 hours.");
        if (s.ReviewAfterDays is < 0 or > 30 || s.ReviewReminderDays is < 0 or > 30) throw new AppException("Review request: 0 to 30 days after travel, reminder 0 to 30 days later.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        var json = Json.Serialize(s);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        cache.Remove(Key);
        await RecomputeAllAsync();
        return await GetSettingsAsync();
    }

    // ---------------- Content: is the listing complete enough to sell? ----------------

    private static readonly Dictionary<InventoryCategory, (string Key, string Label)[]> Required = new()
    {
        [InventoryCategory.Airline] = [("airline", "Airline"), ("flightNumber", "Flight number"), ("departureTime", "Departure time"), ("arrivalTime", "Arrival time"), ("baggage", "Baggage"), ("fareType", "Fare type"), ("refundable", "Refund rule")],
        [InventoryCategory.Hotel] = [("hotelName", "Hotel name"), ("starRating", "Star rating"), ("roomType", "Room type"), ("mealPlan", "Meal plan"), ("checkInTime", "Check-in time"), ("checkOutTime", "Check-out time"), ("address", "Address")],
        [InventoryCategory.Holidays] = [("duration", "Duration"), ("itinerary", "Itinerary"), ("hotelCategory", "Hotel category")],
        [InventoryCategory.Bus] = [("operator", "Operator"), ("busType", "Bus type"), ("departureTime", "Departure time"), ("arrivalTime", "Arrival time"), ("boardingPoint", "Boarding point")],
        [InventoryCategory.Car] = [("vehicleType", "Vehicle type"), ("model", "Model"), ("seats", "Seats"), ("driverIncluded", "Driver")],
        [InventoryCategory.Visa] = [("country", "Country"), ("visaType", "Visa type"), ("entry", "Entry"), ("validity", "Validity"), ("processingTime", "Processing time"), ("documentsRequired", "Documents required")],
        [InventoryCategory.Activity] = [("duration", "Duration"), ("meetingPoint", "Meeting point"), ("timings", "Timings")],
        [InventoryCategory.Sightseeing] = [("duration", "Duration"), ("pickupPoint", "Pickup point"), ("tourType", "Tour type")],
        [InventoryCategory.Helicopter] = [("operator", "Operator"), ("helipad", "Helipad"), ("tripType", "Trip type")],
        [InventoryCategory.Event] = [("eventType", "Event type"), ("venue", "Venue")],
        [InventoryCategory.Cruise] = [("cruiseLine", "Cruise line"), ("shipName", "Ship"), ("cabinType", "Cabin type"), ("nights", "Nights"), ("ports", "Ports")],
    };

    /// <summary>Completeness 0-100 and what is missing: names, rates and rules a buyer needs to decide.</summary>
    public static (int Score, List<string> Missing) Content(Inventory i)
    {
        var missing = new List<string>();
        var total = 0;
        void Need(bool ok, string label) { total++; if (!ok) missing.Add(label); }
        Need(i.Title.Trim().Length >= 10, "A clear title (10+ characters)");
        Need((i.Description ?? "").Trim().Length >= 40, "Description (40+ characters)");
        Need(!string.IsNullOrWhiteSpace(i.CancellationPolicy), "Cancellation policy");
        Need(!string.IsNullOrWhiteSpace(i.Inclusions), "Inclusions");
        Need(!string.IsNullOrWhiteSpace(i.Origin), "Place / origin");
        Need(i.Category == InventoryCategory.Visa || i.StartDate != null || i.UseRateCalendar, "Dates");
        Need(i.UseRateCalendar || i.NetPrice > 0 || i.RateCardJson != null || i.SourceInventoryId != null, "Price");
        var attrs = Json.ParseObject(i.AttributesJson);
        var pkg = Packages.Parse(i.PackageJson);
        bool FromPackage(string k) => pkg != null && k switch
        {
            "itinerary" => pkg.Itinerary?.Count > 0, "duration" => pkg.Nights != null || pkg.Days != null, "hotelCategory" => pkg.HotelCategory != null || pkg.StarRating != null,
            _ => false,
        };
        foreach (var (k, label) in Required.GetValueOrDefault(i.Category, []))
            Need(attrs?[k] is { } v && v.ToString().Trim().Length > 0 || FromPackage(k), label);
        if (i.Category is InventoryCategory.Hotel or InventoryCategory.Holidays or InventoryCategory.Cruise or InventoryCategory.Activity or InventoryCategory.Sightseeing)
            Need(Json.ParseList(i.ImagesJson).Count > 0, "At least one photo");
        return (total == 0 ? 100 : (int)Math.Round(100.0 * (total - missing.Count) / total), missing);
    }

    // ---------------- Records ----------------

    public async Task<SupplierTrust> RecordAsync(int userId)
    {
        var t = await db.SupplierTrusts.FirstOrDefaultAsync(x => x.UserId == userId);
        if (t == null) { t = new SupplierTrust { UserId = userId }; db.SupplierTrusts.Add(t); }
        return t;
    }

    private static int Turnaround(SupplierTrust? t, TrustSettingsDto s) => Math.Clamp(t?.TurnaroundHours ?? s.DefaultTurnaroundHours, 1, s.MaxTurnaroundHours);
    private static int TicketHours(SupplierTrust? t, TrustSettingsDto s) => t?.TicketHours ?? s.DefaultTicketHours;
    private static int RefundDays(SupplierTrust? t, TrustSettingsDto s) => t?.RefundDays ?? s.DefaultRefundDays;

    // ---------------- Measuring ----------------

    private sealed record Metrics(int? Response, int? Ticket, int? Sla, int? Refund, int Overdue, int? MedianMin, decimal? Rating, int RatingCount, int Events);

    private async Task<Metrics> MeasureAsync(int sellerId, SupplierTrust? t, TrustSettingsDto s)
    {
        var now = DateTime.UtcNow;
        var since = now.AddDays(-s.WindowDays);
        var turn = Turnaround(t, s);
        var ticketH = TicketHours(t, s);
        var refundD = RefundDays(t, s);
        var rows = await db.Bookings.AsNoTracking()
            .Where(b => b.SellerId == sellerId && b.Source == BookingSource.Network && b.CreatedAt >= since)
            .Select(b => new { b.CreatedAt, b.RespondedAt, b.AcknowledgedAt, b.AutoExpiredAt, b.Status, b.ConfirmedAt, b.FulfilledAt, b.PayOnline, b.CancelledAt, b.PaymentStatus, b.PaidVia, b.RefundedAt })
            .ToListAsync();

        // Agility: requests the seller had to answer (instant online confirmations don't count).
        var answered = rows.Where(r => r.RespondedAt != null).Select(r => (r.RespondedAt!.Value - r.CreatedAt).TotalMinutes).ToList();
        var expired = rows.Count(r => r.AutoExpiredAt != null);
        var overdueOpen = rows.Count(r => r.Status == BookingStatus.Pending && r.RespondedAt == null && !r.PayOnline && now > r.CreatedAt.AddHours(turn));
        var reqTotal = answered.Count + expired + overdueOpen;
        var onTime = answered.Count(m => m <= turn * 60);
        int? response = reqTotal > 0 ? (int)Math.Round(100.0 * onTime / reqTotal) : null;
        int? median = answered.Count > 0 ? (int)answered.OrderBy(x => x).ElementAt(answered.Count / 2) : null;

        // SLA: tickets issued within the promised hours after confirmation.
        var confirmed = rows.Where(r => r.ConfirmedAt != null && r.Status == BookingStatus.Confirmed).ToList();
        // Instant bookings (confirmed with no supplier action) have their own, shorter ticket deadline.
        double Hours(DateTime? responded, DateTime? acked) => responded == null && acked == null ? Math.Min(ticketH, s.InstantTicketHours) : ticketH;
        var due = confirmed.Where(r => r.FulfilledAt != null || now > r.ConfirmedAt!.Value.AddHours(Hours(r.RespondedAt, r.AcknowledgedAt))).ToList();
        int? ticket = due.Count > 0 ? (int)Math.Round(100.0 * due.Count(r => r.FulfilledAt != null && r.FulfilledAt <= r.ConfirmedAt!.Value.AddHours(Hours(r.RespondedAt, r.AcknowledgedAt))) / due.Count) : null;
        var events = reqTotal + due.Count;
        var parts = new[] { response, ticket }.Where(x => x != null).Select(x => x!.Value).ToList();
        int? sla = parts.Count > 0 && events >= s.SlaMinEvents ? (int)Math.Round(parts.Average()) : null;

        // Refunds: cancelled after the buyer paid the seller directly; due within the promised days.
        var refunds = rows.Where(r => r.Status == BookingStatus.Cancelled && r.PaymentStatus == BookingPaymentStatus.Paid && r.PaidVia != PaymentMode.Online && r.CancelledAt != null).ToList();
        var settled = refunds.Where(r => r.RefundedAt != null || now > r.CancelledAt!.Value.AddDays(refundD)).ToList();
        int? refund = settled.Count > 0 ? (int)Math.Round(100.0 * settled.Count(r => r.RefundedAt != null && r.RefundedAt <= r.CancelledAt!.Value.AddDays(refundD)) / settled.Count) : null;
        var overdue = refunds.Count(r => r.RefundedAt == null && now > r.CancelledAt!.Value.AddDays(refundD + s.RefundGraceDays));

        var ratings = await db.SupplierRatings.AsNoTracking().Where(r => r.SellerId == sellerId).Select(r => r.Stars).ToListAsync();
        return new Metrics(response, ticket, sla, refund, overdue, median, ratings.Count > 0 ? Math.Round((decimal)ratings.Average(), 2) : null, ratings.Count, events);
    }

    /// <summary>Re-measures one seller, stores the scores, and puts their Marketplace listings on hold (or releases them).</summary>
    public async Task<SupplierTrust> RecomputeSellerAsync(int sellerId)
    {
        var s = await GetSettingsAsync();
        var t = await RecordAsync(sellerId);
        var m = await MeasureAsync(sellerId, t, s);
        t.ResponseScore = m.Response; t.SlaScore = m.Sla; t.RefundScore = m.Refund; t.OverdueRefunds = m.Overdue;
        t.MedianResponseMinutes = m.MedianMin; t.Rating = m.Rating; t.RatingCount = m.RatingCount;
        var listings = await db.Inventories.Where(i => i.SellerId == sellerId).ToListAsync();
        foreach (var i in listings) i.ContentScore = Content(i).Score;
        var contentAvg = listings.Count > 0 ? listings.Average(i => i.ContentScore) : (double?)null;

        // Trust score: weighted over what is known (verified 20, content 20, SLA 30, refunds 15, rating 15).
        var parts = new List<(double Value, double Weight)> { (t.Status == VerificationStatus.Verified ? 100 : 0, 20) };
        if (contentAvg != null) parts.Add((contentAvg.Value, 20));
        if (m.Sla != null) parts.Add((m.Sla.Value, 30));
        if (m.Refund != null) parts.Add((m.Refund.Value, 15));
        if (m.Rating != null && s.Ratings) parts.Add(((double)m.Rating.Value / 5 * 100, 15));
        t.TrustScore = (int)Math.Round(parts.Sum(p => p.Value * p.Weight) / parts.Sum(p => p.Weight));
        // Penalties: active score deductions lower the score; an active suspension keeps the seller off the Marketplace (even with the gate off).
        var now = DateTime.UtcNow;
        var active = await db.Penalties.AsNoTracking().Where(p => p.SellerId == sellerId && p.Status == PenaltyStatus.Active && (p.EndsAt == null || p.EndsAt > now)).ToListAsync();
        t.TrustScore = Math.Max(0, t.TrustScore - active.Where(p => p.Kind == PenaltyKind.ScoreDeduction).Sum(p => p.Points ?? 0));
        var suspendedUntil = active.Where(p => p.Kind == PenaltyKind.Suspension).Max(p => p.EndsAt);

        t.HoldReason = SellerHold(t, s, suspendedUntil);
        foreach (var i in listings) ApplyHold(i, t.HoldReason, s);
        t.ComputedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        cache.Remove($"trust:badges:{sellerId}");
        return t;
    }

    private static string? SellerHold(SupplierTrust t, TrustSettingsDto s, DateTime? suspendedUntil = null)
    {
        var why = new List<string>();
        if (suspendedUntil != null) why.Add($"suspended (penalty) until {suspendedUntil:dd MMM yyyy}");
        if (!s.Enabled) return why.Count == 0 ? null : string.Join("; ", why);
        if (s.GateVerification && t.Status != VerificationStatus.Verified) why.Add("company not verified yet");
        if (s.GateSla && t.SlaScore != null && t.SlaScore < s.SlaMin) why.Add($"service level {t.SlaScore}% (needs {s.SlaMin}%)");
        if (s.GateRefunds && t.OverdueRefunds > 0) why.Add($"{t.OverdueRefunds} refund(s) overdue");
        return why.Count == 0 ? null : string.Join("; ", why);
    }

    private static void ApplyHold(Inventory i, string? sellerHold, TrustSettingsDto s)
    {
        var why = new List<string>();
        if (sellerHold != null) why.Add(sellerHold);
        if (s.Enabled && s.GateContent && i.ContentScore < s.ContentMin) why.Add($"listing {i.ContentScore}% complete (needs {s.ContentMin}%)");
        var hold = i.Visibility == Visibility.Marketplace && why.Count > 0;
        i.TrustHold = hold;
        i.TrustHoldReason = hold ? string.Join("; ", why) : null;
    }

    /// <summary>After a listing is saved: completeness and hold (the seller-level reasons come from the last recompute).</summary>
    public async Task ApplyListingAsync(Inventory i)
    {
        var s = await GetSettingsAsync();
        i.ContentScore = Content(i).Score;
        var t = await db.SupplierTrusts.AsNoTracking().FirstOrDefaultAsync(x => x.UserId == i.SellerId);
        var now = DateTime.UtcNow;
        var suspendedUntil = await db.Penalties.AsNoTracking().Where(p => p.SellerId == i.SellerId && p.Kind == PenaltyKind.Suspension && p.Status == PenaltyStatus.Active && p.EndsAt > now).MaxAsync(p => p.EndsAt);
        var sellerHold = SellerHold(t ?? new SupplierTrust(), s, suspendedUntil);
        ApplyHold(i, sellerHold, s);
    }

    public async Task<int> RecomputeAllAsync(CancellationToken ct = default)
    {
        var sellers = await db.Inventories.Select(i => i.SellerId).Distinct().Union(db.SupplierTrusts.Select(t => t.UserId)).ToListAsync(ct);
        foreach (var id in sellers) await RecomputeSellerAsync(id);
        return sellers.Count;
    }

    // ---------------- Badges shown to buyers ----------------

    public async Task<Dictionary<int, TrustBadgesDto>> BadgesAsync(IEnumerable<int> sellerIds)
    {
        var result = new Dictionary<int, TrustBadgesDto>();
        var missing = new List<int>();
        foreach (var id in sellerIds.Distinct())
            if (cache.TryGetValue($"trust:badges:{id}", out TrustBadgesDto? b) && b != null) result[id] = b; else missing.Add(id);
        if (missing.Count == 0) return result;
        var rows = await db.SupplierTrusts.AsNoTracking().Where(t => missing.Contains(t.UserId)).ToListAsync();
        foreach (var id in missing)
        {
            var t = rows.FirstOrDefault(r => r.UserId == id);
            var badges = new List<string>();
            if (t?.Status == VerificationStatus.Verified) badges.Add("Verified");
            if (t?.MedianResponseMinutes is <= 60 && t.ResponseScore is >= 80) badges.Add("Fast responder");
            if (t?.SlaScore is >= 90) badges.Add("Reliable");
            if (t?.RefundScore is 100 && t.OverdueRefunds == 0) badges.Add("Refunds on time");
            if (t?.Rating is >= 4.5m && t.RatingCount >= 3) badges.Add("Top rated");
            var dto = new TrustBadgesDto(t?.TrustScore ?? 0, t?.Status == VerificationStatus.Verified, badges, t?.Rating, t?.RatingCount ?? 0, t?.MedianResponseMinutes, t?.SlaScore, t?.ResponseScore);
            cache.Set($"trust:badges:{id}", dto, TimeSpan.FromMinutes(5));
            result[id] = dto;
        }
        return result;
    }

    /// <summary>Adds the seller's trust (SLA, rating, badges) to product search offers the viewer can see the seller of.</summary>
    public async Task<ProductSearchResultDto> WithTrustAsync(ProductSearchResultDto r)
    {
        var map = await BadgesAsync(r.Results.SelectMany(x => x.Offers).Where(o => o.SellerId != null).Select(o => o.SellerId!.Value));
        return r with { Results = r.Results.Select(x => x with { Offers = x.Offers.Select(o => o.SellerId is int id ? o with { Trust = map.GetValueOrDefault(id) } : o).ToList() }).ToList() };
    }

    public async Task<BusSearchResultDto> WithTrustAsync(BusSearchResultDto r)
    {
        var map = await BadgesAsync(r.Buses.Where(o => o.SellerId != null).Select(o => o.SellerId!.Value));
        return r with { Buses = r.Buses.Select(o => o.SellerId is int id ? o with { Trust = map.GetValueOrDefault(id) } : o).ToList() };
    }

    public async Task<EventSearchResultDto> WithTrustAsync(EventSearchResultDto r)
    {
        var map = await BadgesAsync(r.Events.Where(o => o.SellerId != null).Select(o => o.SellerId!.Value));
        return r with { Events = r.Events.Select(o => o.SellerId is int id ? o with { Trust = map.GetValueOrDefault(id) } : o).ToList() };
    }

    public async Task<CruiseSearchResultDto> WithTrustAsync(CruiseSearchResultDto r)
    {
        var map = await BadgesAsync(r.Cruises.Where(o => o.SellerId != null).Select(o => o.SellerId!.Value));
        return r with { Cruises = r.Cruises.Select(o => o.SellerId is int id ? o with { Trust = map.GetValueOrDefault(id) } : o).ToList() };
    }

    public async Task<TransferSearchResultDto> WithTrustAsync(TransferSearchResultDto r)
    {
        var map = await BadgesAsync(r.Offers.Where(o => o.SellerId != null).Select(o => o.SellerId!.Value));
        return r with { Offers = r.Offers.Select(o => o.SellerId is int id ? o with { Trust = map.GetValueOrDefault(id) } : o).ToList() };
    }

    public async Task<FlightSearchResultDto> WithTrustAsync(FlightSearchResultDto r)
    {
        var all = r.Legs.SelectMany(l => l.Flights).Concat(r.RoundTrips).SelectMany(f => f.Offers).Where(o => o.SellerId != null && o.SellerName != null).Select(o => o.SellerId!.Value);
        var map = await BadgesAsync(all);
        FlightDto F(FlightDto f) => f with { Offers = f.Offers.Select(o => o.SellerId is int id && o.SellerName != null ? o with { Trust = map.GetValueOrDefault(id) } : o).ToList() };
        return r with { Legs = r.Legs.Select(l => l with { Flights = l.Flights.Select(F).ToList() }).ToList(), RoundTrips = r.RoundTrips.Select(F).ToList() };
    }

    // ---------------- Seller scorecard ----------------

    public async Task<TrustCardDto> CardAsync(int sellerId)
    {
        var s = await GetSettingsAsync();
        var t = await RecomputeSellerAsync(sellerId);
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == sellerId);
        var docs = await db.SupplierDocuments.AsNoTracking().Where(d => d.UserId == sellerId).OrderBy(d => d.Id).Select(d => new SupplierDocumentDto(d.Id, d.DocType, d.FileName, d.UploadedAt)).ToListAsync();
        var held = await db.Inventories.AsNoTracking().Where(i => i.SellerId == sellerId && i.Visibility == Visibility.Marketplace && (i.TrustHold || i.ContentScore < s.ContentMin))
            .OrderBy(i => i.ContentScore).Take(100).Select(i => new HeldListingDto(i.Id, i.Title, i.ContentScore, i.TrustHoldReason)).ToListAsync();
        var refunds = await RefundsAsync(b => b.SellerId == sellerId, t, s);
        var ratings = await db.SupplierRatings.AsNoTracking().Where(r => r.SellerId == sellerId).OrderByDescending(r => r.Id).Take(20)
            .Join(db.Bookings, r => r.BookingId, b => b.Id, (r, b) => new RatingDto(r.Stars, r.Comment, b.Buyer.AgencyName, b.Inventory.Title, r.CreatedAt)).ToListAsync();
        var content = await db.Inventories.AsNoTracking().Where(i => i.SellerId == sellerId && i.Visibility == Visibility.Marketplace).Select(i => i.ContentScore).ToListAsync();
        string State(bool? pass) => pass == null ? "Not enough data" : pass.Value ? "Pass" : "Fail";
        var checks = new List<TrustCheckDto>
        {
            new("background", "Background", t.Status switch { VerificationStatus.Verified => "Pass", VerificationStatus.Pending => "In review", VerificationStatus.Rejected => "Fail", _ => "Not submitted" },
                s.Enabled && s.GateVerification && t.Status != VerificationStatus.Verified,
                t.Status == VerificationStatus.Verified ? $"Company verified{(t.ReviewedAt != null ? $" on {t.ReviewedAt:dd MMM yyyy}" : "")}." :
                t.Status == VerificationStatus.Pending ? "Documents sent; our team is checking them." :
                t.Status == VerificationStatus.Rejected ? $"Not approved{(t.AdminNote != null ? $": {t.AdminNote}" : "")}. Update and send again." :
                "Upload your company documents and send them for verification."),
            new("agility", "Agility", State(t.ResponseScore == null ? null : t.ResponseScore >= s.SlaMin), s.Enabled && s.GateSla && t.SlaScore != null && t.SlaScore < s.SlaMin,
                t.ResponseScore == null ? $"Answer booking requests within {Turnaround(t, s)} hour(s). Unanswered requests expire." :
                $"{t.ResponseScore}% of requests answered within {Turnaround(t, s)} h{(t.MedianResponseMinutes != null ? $"; usually in {Readable(t.MedianResponseMinutes.Value)}" : "")}."),
            new("content", "Content", content.Count == 0 ? "Not enough data" : content.All(c => c >= s.ContentMin) ? "Pass" : "Fail", s.Enabled && s.GateContent && content.Any(c => c < s.ContentMin),
                content.Count == 0 ? "No listings shared with all agents yet." : $"{content.Count(c => c >= s.ContentMin)} of {content.Count} listing(s) shared with all agents are at least {s.ContentMin}% complete."),
            new("sla", "SLA", State(t.SlaScore == null ? null : t.SlaScore >= s.SlaMin), s.Enabled && s.GateSla && t.SlaScore != null && t.SlaScore < s.SlaMin,
                t.SlaScore == null ? $"Measured after {s.SlaMinEvents} requests / tickets. Promise: answer within {Turnaround(t, s)} h, ticket within {TicketHours(t, s)} h." :
                $"Service level {t.SlaScore}% (needs {s.SlaMin}%): requests answered and tickets issued within your promised times."),
            new("refunds", "Refunds", t.OverdueRefunds > 0 ? "Fail" : State(t.RefundScore == null ? null : t.RefundScore >= 80), s.Enabled && s.GateRefunds && t.OverdueRefunds > 0,
                t.OverdueRefunds > 0 ? $"{t.OverdueRefunds} refund(s) are overdue. Refund the buyer and mark it refunded." :
                $"Your policy: refund within {RefundDays(t, s)} day(s) of a cancellation. {(t.RefundScore != null ? $"{t.RefundScore}% on time." : "")} The platform does not hold the money."),
        };
        if (s.Ratings) checks.Add(new("ratings", "Ratings", t.RatingCount == 0 ? "Not enough data" : "Pass", false,
            t.RatingCount == 0 ? "Buyers can rate you after travel." : $"{t.Rating:0.0}★ from {t.RatingCount} rating(s)."));
        var badges = (await BadgesAsync([sellerId]))[sellerId];
        return new TrustCardDto(s.Enabled, t.Status.ToString(), t.LegalName, t.RegistrationType, t.RegistrationNumber, t.Memberships, t.AdminNote, t.SubmittedAt, t.ReviewedAt,
            Turnaround(t, s), TicketHours(t, s), RefundDays(t, s), s.MaxTurnaroundHours, t.TrustScore, checks, badges, docs,
            s.RequiredDocuments.GetValueOrDefault(u.MarketCode) ?? s.RequiredDocuments.GetValueOrDefault("IN") ?? [], held, refunds, ratings, t.HoldReason);
    }

    private static string Readable(int minutes) => minutes < 60 ? $"{minutes} min" : minutes < 1440 ? $"{minutes / 60} h" : $"{minutes / 1440} day(s)";

    public async Task<List<RefundDueDto>> RefundsAsync(System.Linq.Expressions.Expression<Func<Booking, bool>> who, SupplierTrust? t, TrustSettingsDto s)
    {
        var rows = await db.Bookings.AsNoTracking().Include(b => b.Buyer).Include(b => b.Inventory).Where(who)
            .Where(b => b.Status == BookingStatus.Cancelled && b.PaymentStatus == BookingPaymentStatus.Paid && b.PaidVia != PaymentMode.Online && b.CancelledAt != null)
            .OrderByDescending(b => b.CancelledAt).Take(100).ToListAsync();
        var days = RefundDays(t, s);
        var now = DateTime.UtcNow;
        return rows.Select(b => new RefundDueDto(b.Id, b.Reference, b.Inventory.Title, b.Buyer.AgencyName, b.TotalAmount, b.Currency, b.CancelledAt!.Value,
            b.CancelledAt.Value.AddDays(days), b.RefundedAt == null && now > b.CancelledAt.Value.AddDays(days + s.RefundGraceDays), b.RefundedAt, b.RefundReference, b.RefundDisputedAt, b.RefundDisputeNote)).ToList();
    }

    public async Task SaveProfileAsync(int sellerId, TrustProfileRequest r)
    {
        var s = await GetSettingsAsync();
        var t = await RecordAsync(sellerId);
        if (r.TurnaroundHours is { } th && (th < 1 || th > s.MaxTurnaroundHours)) throw new AppException($"Turnaround must be 1 to {s.MaxTurnaroundHours} hours.");
        if (r.TicketHours is < 1 or > 720) throw new AppException("Ticket time must be 1 to 720 hours.");
        if (r.RefundDays is < 1 or > 90) throw new AppException("Refund time must be 1 to 90 days.");
        string? C(string? x, int max = 200) => string.IsNullOrWhiteSpace(x) ? null : x.Trim().Length > max ? x.Trim()[..max] : x.Trim();
        var idChanged = C(r.LegalName) != t.LegalName || C(r.RegistrationNumber) != t.RegistrationNumber || C(r.RegistrationType) != t.RegistrationType;
        t.LegalName = C(r.LegalName); t.RegistrationType = C(r.RegistrationType); t.RegistrationNumber = C(r.RegistrationNumber); t.Memberships = C(r.Memberships, 1000);
        t.TurnaroundHours = r.TurnaroundHours; t.TicketHours = r.TicketHours; t.RefundDays = r.RefundDays;
        // Changing the company identity after approval needs a new check.
        if (idChanged && t.Status == VerificationStatus.Verified) { t.Status = VerificationStatus.Pending; t.SubmittedAt = DateTime.UtcNow; await notify.NotifyAdminsAsync("trust.verify", "Supplier changed company details", $"Seller #{sellerId} changed the company name or registration; please verify again.", "/admin/trust"); }
        t.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await RecomputeSellerAsync(sellerId);
    }

    public async Task SubmitAsync(int sellerId)
    {
        var s = await GetSettingsAsync();
        var t = await RecordAsync(sellerId);
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == sellerId);
        if (string.IsNullOrWhiteSpace(t.LegalName) || string.IsNullOrWhiteSpace(t.RegistrationNumber)) throw new AppException("Enter the company's legal name and registration number first.");
        var have = await db.SupplierDocuments.Where(d => d.UserId == sellerId).Select(d => d.DocType).ToListAsync();
        var need = s.RequiredDocuments.GetValueOrDefault(u.MarketCode) ?? [];
        var missing = need.Where(n => !have.Contains(n)).ToList();
        if (missing.Count > 0) throw new AppException($"Upload: {string.Join(", ", missing)}.");
        if (t.Status == VerificationStatus.Verified) throw new AppException("Your company is already verified.");
        t.Status = VerificationStatus.Pending; t.SubmittedAt = DateTime.UtcNow; t.AdminNote = null;
        await notify.NotifyAdminsAsync("trust.verify", "Supplier verification to review", $"{u.AgencyName} sent company documents for verification.", "/admin/trust");
        await db.SaveChangesAsync();
    }

    public async Task DecideAsync(int sellerId, VerificationDecision d, string admin)
    {
        var t = await db.SupplierTrusts.FirstOrDefaultAsync(x => x.UserId == sellerId) ?? throw new AppException("Not found", 404);
        if (!d.Approve && string.IsNullOrWhiteSpace(d.Note)) throw new AppException("Give the reason so the supplier can fix it.");
        t.Status = d.Approve ? VerificationStatus.Verified : VerificationStatus.Rejected;
        t.ReviewedAt = DateTime.UtcNow; t.ReviewedBy = admin; t.AdminNote = string.IsNullOrWhiteSpace(d.Note) ? null : d.Note.Trim();
        await notify.NotifyAsync(sellerId, "trust.verified", d.Approve ? "Your company is verified" : "Verification not approved",
            d.Approve ? "Your company documents are approved. You now have the Verified badge." : $"Your company verification was not approved: {t.AdminNote}. Please update and send again.", "/app/trust", sms: true);
        await db.SaveChangesAsync();
        await RecomputeSellerAsync(sellerId);
    }

    // ---------------- Documents (private files) ----------------

    private string Dir => Path.Combine(Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files")), "kyc");

    public async Task<SupplierDocumentDto> UploadAsync(int sellerId, string docType, IFormFile file)
    {
        if (string.IsNullOrWhiteSpace(docType) || docType.Length > 80) throw new AppException("Choose the document type.");
        if (await db.SupplierDocuments.CountAsync(d => d.UserId == sellerId) >= 10) throw new AppException("You can keep up to 10 documents. Remove one first.");
        // Size (admin), limits, type + content, risky PDFs, clean photos: UploadGuard.
        var up = await guard.CheckAsync(file, UploadAreas.Kyc, UploadGuard.PdfJpgPng, "Upload a PDF, JPG or PNG.", "Attach the document.");
        Directory.CreateDirectory(Dir);
        var id = Guid.NewGuid().ToString("N") + up.Ext;
        await System.IO.File.WriteAllBytesAsync(Path.Combine(Dir, id), up.Bytes);
        await guard.AcceptedAsync(up, id);
        var name = Path.GetFileName(file.FileName ?? "document");
        var d = new SupplierDocument { UserId = sellerId, DocType = docType.Trim(), FileId = id, FileName = name.Length > 120 ? name[..120] : name };
        db.SupplierDocuments.Add(d);
        await db.SaveChangesAsync();
        return new SupplierDocumentDto(d.Id, d.DocType, d.FileName, d.UploadedAt);
    }

    public (string Path, string Type, string Name) DocumentFile(SupplierDocument d)
    {
        if (!Regex.IsMatch(d.FileId, @"^[a-f0-9]{32}\.(pdf|jpg|png)$")) throw new AppException("File not found.", 404);
        var p = Path.Combine(Dir, d.FileId);
        if (!System.IO.File.Exists(p)) throw new AppException("File not found.", 404);
        return (p, Path.GetExtension(d.FileId) switch { ".pdf" => "application/pdf", ".png" => "image/png", _ => "image/jpeg" }, d.FileName);
    }

    // ---------------- Requests: reminders and expiry ----------------

    /// <summary>Reminds sellers about unanswered requests (at the reminder share of their turnaround) and expires them when it runs out.</summary>
    public async Task<(int Reminded, int Expired)> RunRequestsAsync(CancellationToken ct = default)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) return (0, 0);
        var now = DateTime.UtcNow;
        var maxAge = now.AddHours(-s.MaxTurnaroundHours * s.RemindAtPercent / 100.0);
        var open = await db.Bookings.Include(b => b.Inventory).Include(b => b.Seller).Include(b => b.Buyer)
            .Where(b => b.Status == BookingStatus.Pending && b.Source == BookingSource.Network && !b.PayOnline && b.CounterAt == null && b.RespondedAt == null
                        && b.UpstreamBookingId == null && b.CreatedAt < now.AddMinutes(-30))
            .Take(500).ToListAsync(ct);
        var trusts = await db.SupplierTrusts.AsNoTracking().Where(t => open.Select(b => b.SellerId).Contains(t.UserId)).ToDictionaryAsync(t => t.UserId, ct);
        int reminded = 0, expired = 0;
        foreach (var b in open)
        {
            var turn = Turnaround(trusts.GetValueOrDefault(b.SellerId), s);
            var deadline = b.CreatedAt.AddHours(turn);
            if (s.AutoExpire && now >= deadline && b.PaymentStatus != BookingPaymentStatus.Paid)
            {
                b.Status = BookingStatus.Rejected; b.CancelledAt = now; b.AutoExpiredAt = now;
                b.CancelReason = $"No answer within {turn} hour(s); the request expired automatically.";
                b.SlaDelayed = true;
                EscalationService.AddBreach(db, b.SellerId, BreachKind.Expired, $"{b.Reference}: not answered within {turn} h, expired.", b.Id);
                await market.ReleaseAsync(b, $"Booking {b.Reference} expired");
                await market.PropagateCancelDownAsync(b, b.CancelReason);
                await notify.NotifyAsync(b.BuyerId, "booking.expired", "Booking request expired", $"{b.Reference}: {b.Seller.AgencyName} did not answer within {turn} hour(s), so the request expired and your credit is released. Try another seller.", "/app/trips", sms: true);
                await notify.NotifyAsync(b.SellerId, "booking.expired", "Request expired (not answered)", $"{b.Reference} from {b.Buyer.AgencyName} ({b.Inventory.Title}) expired because it wasn't answered within your {turn}-hour turnaround. This lowers your service level.", "/app/sales", sms: true);
                expired++;
            }
            else if (b.ResponseReminderAt == null && now >= b.CreatedAt.AddHours(turn * s.RemindAtPercent / 100.0))
            {
                b.ResponseReminderAt = now;
                await notify.NotifyAsync(b.SellerId, "booking.remind", "Please answer a booking request", $"{b.Reference} from {b.Buyer.AgencyName} ({b.Inventory.Title}) is waiting. Answer by {await AgencyTime.FormatForAsync(db, b.SellerId, deadline)} or it expires.", "/app/sales", sms: true);
                reminded++;
            }
        }
        if (reminded + expired > 0) await db.SaveChangesAsync(ct);
        foreach (var seller in open.Where(b => b.AutoExpiredAt != null).Select(b => b.SellerId).Distinct()) await RecomputeSellerAsync(seller);
        return (reminded, expired);
    }

    // ---------------- Refunds and ratings ----------------

    public async Task MarkRefundedAsync(Booking b, string? reference)
    {
        if (b.Status != BookingStatus.Cancelled || b.PaymentStatus != BookingPaymentStatus.Paid) throw new AppException("Only cancelled bookings that were paid can be marked refunded.");
        if (b.PaidVia == PaymentMode.Online) throw new AppException("This booking was paid on the platform; Marketplace4Travel handles its refund.");
        if (b.RefundedAt != null) throw new AppException("Already marked refunded.");
        b.RefundedAt = DateTime.UtcNow; b.RefundReference = string.IsNullOrWhiteSpace(reference) ? null : reference.Trim();
        await notify.NotifyAsync(b.BuyerId, "booking.refunded", "Refund sent", $"{b.Seller.AgencyName} says it refunded {b.Currency} {b.TotalAmount:N0} for {b.Reference}{(b.RefundReference != null ? $" (ref {b.RefundReference})" : "")}. Not received? Open the booking to raise a dispute.", "/app/cancellations");
        await db.SaveChangesAsync();
        await RecomputeSellerAsync(b.SellerId);
    }

    public async Task DisputeAsync(Booking b, string? note)
    {
        if (b.Status != BookingStatus.Cancelled || b.PaymentStatus != BookingPaymentStatus.Paid) throw new AppException("Refund disputes are for cancelled bookings you paid.");
        if (string.IsNullOrWhiteSpace(note)) throw new AppException("Tell us what happened.");
        b.RefundDisputedAt = DateTime.UtcNow; b.RefundDisputeNote = note.Trim().Length > 1000 ? note.Trim()[..1000] : note.Trim();
        await notify.NotifyAsync(b.SellerId, "booking.refund-dispute", "Refund dispute", $"{b.Buyer.AgencyName} says the refund for {b.Reference} wasn't received: {b.RefundDisputeNote}", "/app/trust", sms: true);
        if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("trust.dispute", "Refund dispute", $"{b.Reference}: {b.Buyer.AgencyName} vs {b.Seller.AgencyName}: {b.RefundDisputeNote}", "/admin/trust");
        await db.SaveChangesAsync();
    }

    public async Task RateAsync(Booking b, int buyerId, int stars, string? comment)
    {
        var s = await GetSettingsAsync();
        if (!s.Ratings) throw new AppException("Ratings are switched off.");
        if (b.BuyerId != buyerId || b.Source != BookingSource.Network) throw new AppException("Not found", 404);
        if (b.Status != BookingStatus.Confirmed) throw new AppException("You can rate confirmed bookings only.");
        var travelled = (b.TravelDate ?? b.ConfirmedAt ?? b.CreatedAt).Date < DateTime.UtcNow.Date;
        if (!travelled) throw new AppException("You can rate the supplier after the travel date.");
        if (stars is < 1 or > 5) throw new AppException("Choose 1 to 5 stars.");
        if (await db.SupplierRatings.AnyAsync(r => r.BookingId == b.Id)) throw new AppException("You already rated this booking.");
        db.SupplierRatings.Add(new SupplierRating { BookingId = b.Id, SellerId = b.SellerId, BuyerId = buyerId, Stars = stars, Comment = string.IsNullOrWhiteSpace(comment) ? null : comment.Trim().Length > 1000 ? comment.Trim()[..1000] : comment.Trim() });
        await db.SaveChangesAsync();
        await RecomputeSellerAsync(b.SellerId);
    }

    // ---------------- Admin ----------------

    public async Task<List<AdminTrustRow>> AdminListAsync(string? filter)
    {
        var s = await GetSettingsAsync();
        var q = db.SupplierTrusts.AsNoTracking().Include(t => t.User).AsQueryable();
        if (filter == "pending") q = q.Where(t => t.Status == VerificationStatus.Pending);
        else if (filter == "held") q = q.Where(t => t.HoldReason != null);
        var rows = await q.OrderByDescending(t => t.Status == VerificationStatus.Pending).ThenBy(t => t.TrustScore).Take(500).ToListAsync();
        var held = await db.Inventories.AsNoTracking().Where(i => i.TrustHold).GroupBy(i => i.SellerId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        return rows.Select(t => new AdminTrustRow(t.UserId, t.User.AgencyName, PlanRules.Name(t.User.Plan), t.User.MarketCode, t.Status.ToString(), t.TrustScore, t.ResponseScore, t.SlaScore,
            t.RefundScore, t.Rating, t.RatingCount, t.OverdueRefunds, held.GetValueOrDefault(t.UserId), t.HoldReason, t.SubmittedAt)).ToList();
    }
}

/// <summary>Expires unanswered requests every 5 minutes; re-measures every seller every hour.</summary>
public class TrustJobs(IServiceScopeFactory scopes, ILogger<TrustJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { return; }
        var tick = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var trust = scope.ServiceProvider.GetRequiredService<TrustService>();
                var (r, e) = await trust.RunRequestsAsync(ct);
                if (r + e > 0) log.LogInformation("Trust: {R} reminder(s), {E} request(s) expired", r, e);
                if (tick++ % 12 == 0)
                {
                    await trust.RecomputeAllAsync(ct);
                    var (a, rm, tv) = await scope.ServiceProvider.GetRequiredService<SlaReviewService>().RunAsync(ct);
                    if (a + rm + tv > 0) log.LogInformation("Reviews: {A} asked, {R} reminded, {T} travellers", a, rm, tv);
                }
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Trust job failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
