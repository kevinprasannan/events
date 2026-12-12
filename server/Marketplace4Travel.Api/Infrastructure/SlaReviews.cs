using System.Security.Cryptography;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record SlaSupplierRow(int SellerId, string Name, string Plan, string Market, int Requests, int? AckOnTimePct, int? MedianAckMin, int Instant, int? InstantTicketPct,
    int? OfflineTicketPct, int Breaches, Dictionary<string, int> BreachKinds, int? SlaScore, decimal? Rating, int Ratings, int ReviewsAsked, int? ReviewRatePct,
    decimal? TravellerRating, int TravellerReviews);
public record SlaReportDto(int Days, int AckMinutes, int TicketHours, int InstantTicketHours, int Requests, int? AckOnTimePct, int? MedianAckMin, int Instant,
    int? InstantTicketPct, int? OfflineTicketPct, int Breaches, decimal? Rating, int Ratings, int ReviewsAsked, int? ReviewRatePct, decimal? TravellerRating,
    int TravellerReviews, List<SlaSupplierRow> Suppliers, List<string> Tips);
public record ToRateDto(int BookingId, string Reference, string Title, string Category, string Seller, DateTime? TravelDate, bool Asked);
public record TravellerReviewPageDto(string Agency, string? Logo, string Title, DateTime? TravelDate, string Customer, bool Done, int? Stars);
public record TravellerReviewRequest(int Stars, string? Comment);
public record TravellerReviewDto(int Stars, string? Comment, string? Name, string Title, DateTime CreatedAt, string? Agency);

/// <summary>
/// SLA as the key indicator (owner): on-time answers, on-time tickets (instant bookings have their own shorter deadline), breaches,
/// and reviews collected after travel from agents and from travellers who booked on an agency's portal.
/// </summary>
public class SlaReviewService(AppDbContext db, NotificationService notify, MessageQueue queue, TrustService trust, EscalationService escalation, IConfiguration config)
{
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');

    // ---------------- The SLA report ----------------

    public async Task<SlaReportDto> ReportAsync(int days, int? sellerId = null)
    {
        days = Math.Clamp(days, 7, 365);
        var ts = await trust.GetSettingsAsync(); var es = await escalation.GetSettingsAsync();
        var now = DateTime.UtcNow; var since = now.AddDays(-days);
        var q = db.Bookings.AsNoTracking().Where(b => b.Source == BookingSource.Network && b.CreatedAt >= since);
        if (sellerId != null) q = q.Where(b => b.SellerId == sellerId);
        var rows = await q.Select(b => new { b.SellerId, b.CreatedAt, b.RespondedAt, b.AcknowledgedAt, b.AutoExpiredAt, b.Status, b.ConfirmedAt, b.FulfilledAt, b.PayOnline, b.ReviewRequestedAt, b.Id }).ToListAsync();
        var bq = db.SlaBreaches.AsNoTracking().Where(x => !x.Excused && x.CreatedAt >= since);
        if (sellerId != null) bq = bq.Where(x => x.SellerId == sellerId);
        var breaches = await bq.Select(x => new { x.SellerId, x.Kind }).ToListAsync();
        var rq = db.SupplierRatings.AsNoTracking().Where(r => r.CreatedAt >= since);
        if (sellerId != null) rq = rq.Where(r => r.SellerId == sellerId);
        var ratings = await rq.Select(r => new { r.SellerId, r.Stars, r.BookingId }).ToListAsync();
        var tq = db.TravellerReviews.AsNoTracking().Where(r => r.CreatedAt >= since);
        if (sellerId != null) tq = tq.Where(r => r.OwnerId == sellerId || r.SupplierId == sellerId);
        var travellers = await tq.Select(r => new { r.OwnerId, r.SupplierId, r.Stars }).ToListAsync();
        var trusts = await db.SupplierTrusts.AsNoTracking().ToDictionaryAsync(t => t.UserId);
        var ids = rows.Select(r => r.SellerId).Concat(breaches.Select(b => b.SellerId)).Concat(ratings.Select(r => r.SellerId))
            .Concat(travellers.Select(t => t.OwnerId)).Concat(travellers.Where(t => t.SupplierId != null).Select(t => t.SupplierId!.Value)).Distinct().ToList();
        if (sellerId != null) ids = [sellerId.Value]; // a supplier sees only their own row
        var users = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).Select(u => new { u.Id, u.AgencyName, u.Plan, u.MarketCode }).ToDictionaryAsync(u => u.Id);

        // One set of numbers from a list of bookings (all suppliers or one).
        (int req, int? ackPct, int? median, int instant, int? instPct, int? offPct, int asked) Measure(IEnumerable<dynamic> src)
        {
            var list = src.ToList();
            bool IsInstant(dynamic r) => r.ConfirmedAt != null && r.RespondedAt == null && r.AcknowledgedAt == null;
            // Requests the supplier had to answer: everything that wasn't instant and isn't waiting for the buyer's online payment.
            var reqs = list.Where(r => !IsInstant(r) && !(r.PayOnline && r.Status == BookingStatus.Pending)).ToList();
            var ackMins = reqs.Select(r => (DateTime?)(r.AcknowledgedAt ?? r.RespondedAt)).Zip(reqs, (a, r) => a == null ? (double?)null : (a.Value - (DateTime)r.CreatedAt).TotalMinutes).ToList();
            var dueReq = reqs.Where((r, i) => ackMins[i] != null || r.AutoExpiredAt != null || now > ((DateTime)r.CreatedAt).AddMinutes(es.AckMinutes)).Count();
            var onTime = ackMins.Count(m => m != null && m <= es.AckMinutes);
            var answered = ackMins.Where(m => m != null).Select(m => m!.Value).OrderBy(m => m).ToList();
            int? Pct(int n, int d) => d > 0 ? (int)Math.Round(100.0 * n / d) : null;
            (int?, int) Tickets(IEnumerable<dynamic> xs, double hours)
            {
                var conf = xs.Where(r => r.ConfirmedAt != null && r.Status == BookingStatus.Confirmed).ToList();
                var due = conf.Where(r => r.FulfilledAt != null || now > ((DateTime)r.ConfirmedAt).AddHours(hours)).ToList();
                return (Pct(due.Count(r => r.FulfilledAt != null && r.FulfilledAt <= ((DateTime)r.ConfirmedAt).AddHours(hours)), due.Count), conf.Count);
            }
            var inst = list.Where(IsInstant).ToList();
            var (instPct, _) = Tickets(inst, Math.Min(ts.DefaultTicketHours, ts.InstantTicketHours));
            var (offPct, _) = Tickets(list.Where(r => !IsInstant(r)), ts.DefaultTicketHours);
            return (reqs.Count, Pct(onTime, dueReq), answered.Count > 0 ? (int)answered[answered.Count / 2] : null, inst.Count, instPct, offPct, list.Count(r => r.ReviewRequestedAt != null));
        }
        int? RatePct(int asked, IEnumerable<int> ratedBookings, IEnumerable<int> askedBookings) { var a = askedBookings.ToHashSet(); return asked > 0 ? (int)Math.Round(100.0 * ratedBookings.Count(a.Contains) / asked) : null; }

        var supplierRows = ids.Where(users.ContainsKey).Select(id =>
        {
            var mine = rows.Where(r => r.SellerId == id).Cast<dynamic>();
            var m = Measure(mine);
            var br = breaches.Where(b => b.SellerId == id).ToList();
            var rt = ratings.Where(r => r.SellerId == id).ToList();
            var tr = travellers.Where(t => t.OwnerId == id || t.SupplierId == id).ToList();
            var askedIds = rows.Where(r => r.SellerId == id && r.ReviewRequestedAt != null).Select(r => r.Id);
            var u = users[id];
            return new SlaSupplierRow(id, u.AgencyName, PlanRules.Name(u.Plan), u.MarketCode, m.req, m.ackPct, m.median, m.instant, m.instPct, m.offPct, br.Count,
                br.GroupBy(b => b.Kind.ToString()).ToDictionary(g => g.Key, g => g.Count()), trusts.GetValueOrDefault(id)?.SlaScore,
                rt.Count > 0 ? Math.Round((decimal)rt.Average(r => r.Stars), 1) : null, rt.Count, m.asked, RatePct(m.asked, rt.Select(r => r.BookingId), askedIds),
                tr.Count > 0 ? Math.Round((decimal)tr.Average(t => t.Stars), 1) : null, tr.Count);
        }).OrderBy(r => r.SlaScore ?? 101).ThenByDescending(r => r.Breaches).ThenBy(r => r.Name).ToList();

        var all = Measure(rows.Cast<dynamic>());
        var allAsked = rows.Where(r => r.ReviewRequestedAt != null).Select(r => r.Id);
        var tips = new List<string>();
        if (all.ackPct is < 80) tips.Add($"Acknowledge every request within {es.AckMinutes} minutes: press Acknowledge on the request as soon as you see it, even before you have the answer.");
        if (all.offPct is < 80) tips.Add($"Add the ticket / PNR within {ts.DefaultTicketHours} hours of confirming (Sales → the booking → Ticket details).");
        if (all.instPct is < 80) tips.Add($"Instant bookings need the ticket / PNR within {Math.Min(ts.DefaultTicketHours, ts.InstantTicketHours)} hours.");
        if (breaches.Count(b => b.Kind == BreachKind.Expired) > 0) tips.Add("Requests expired without an answer: confirm, counter or decline before the deadline.");
        if (ratings.Count == 0 && all.asked > 0) tips.Add($"No reviews yet: ask your buyers to rate you after travel (they get a reminder from {Brand.Name}).");
        return new SlaReportDto(days, es.AckMinutes, ts.DefaultTicketHours, Math.Min(ts.DefaultTicketHours, ts.InstantTicketHours), all.req, all.ackPct, all.median, all.instant,
            all.instPct, all.offPct, breaches.Count, ratings.Count > 0 ? Math.Round((decimal)ratings.Average(r => r.Stars), 1) : null, ratings.Count, all.asked,
            RatePct(all.asked, ratings.Select(r => r.BookingId), allAsked), travellers.Count > 0 ? Math.Round((decimal)travellers.Average(t => t.Stars), 1) : null, travellers.Count,
            supplierRows, tips);
    }

    // ---------------- Collecting reviews ----------------

    /// <summary>Hourly: ask agents to rate after travel (and remind them once); send travellers who booked on a portal a private review link.</summary>
    public async Task<(int Asked, int Reminded, int Travellers)> RunAsync(CancellationToken ct = default)
    {
        var s = await trust.GetSettingsAsync();
        if (!s.Ratings || !s.ReviewRequests) return (0, 0, 0);
        var today = DateTime.UtcNow.Date;
        var askBefore = today.AddDays(-s.ReviewAfterDays);
        var oldest = today.AddDays(-45); // never mail a backlog of old trips
        var asked = 0; var reminded = 0; var trav = 0;

        var toAsk = await db.Bookings.Include(b => b.Inventory).Include(b => b.Seller)
            .Where(b => b.Status == BookingStatus.Confirmed && b.Source == BookingSource.Network && b.ReviewRequestedAt == null
                        && (b.TravelDate ?? b.ConfirmedAt ?? b.CreatedAt) < askBefore.AddDays(1) && (b.TravelDate ?? b.ConfirmedAt ?? b.CreatedAt) >= oldest
                        && (b.TravelDate ?? b.ConfirmedAt ?? b.CreatedAt) < today
                        && !db.SupplierRatings.Any(r => r.BookingId == b.Id))
            .Take(200).ToListAsync(ct);
        foreach (var b in toAsk)
        {
            b.ReviewRequestedAt = DateTime.UtcNow;
            await notify.NotifyAsync(b.BuyerId, "review.request", $"How was {b.Inventory.Title}?",
                $"Rate {b.Seller.AgencyName} for {b.Reference}. It takes 10 seconds and helps every agent choose good suppliers.", $"/app/trips?rate={b.Id}", whatsapp: true);
            asked++;
        }
        if (s.ReviewReminderDays > 0)
        {
            var remindBefore = DateTime.UtcNow.AddDays(-s.ReviewReminderDays);
            var toRemind = await db.Bookings.Include(b => b.Inventory).Include(b => b.Seller)
                .Where(b => b.Status == BookingStatus.Confirmed && b.ReviewRequestedAt != null && b.ReviewRequestedAt < remindBefore && b.ReviewRemindedAt == null
                            && !db.SupplierRatings.Any(r => r.BookingId == b.Id))
                .Take(200).ToListAsync(ct);
            foreach (var b in toRemind)
            {
                b.ReviewRemindedAt = DateTime.UtcNow;
                await notify.NotifyAsync(b.BuyerId, "review.reminder", $"Reminder: rate {b.Seller.AgencyName}", $"You haven't rated {b.Inventory.Title} ({b.Reference}) yet.", $"/app/trips?rate={b.Id}");
                reminded++;
            }
        }
        if (s.TravellerReviews)
        {
            var orders = await db.ChannelOrders.Include(o => o.Inventory).Include(o => o.Owner).Include(o => o.Portal).Include(o => o.Booking)
                .Where(o => o.PortalId != null && o.ReviewRequestedAt == null && o.CancelledAt == null && o.Booking != null && o.Booking.Status == BookingStatus.Confirmed
                            && (o.TravelDate ?? o.CreatedAt) < askBefore.AddDays(1) && (o.TravelDate ?? o.CreatedAt) >= oldest && (o.TravelDate ?? o.CreatedAt) < today
                            && (o.CustomerEmail != null || o.CustomerPhone != null))
                .Take(200).ToListAsync(ct);
            foreach (var o in orders)
            {
                o.ReviewToken ??= Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
                o.ReviewRequestedAt = DateTime.UtcNow;
                var link = $"{BaseUrl}/review/{o.ReviewToken}";
                var text = $"Thank you for travelling with {o.Owner.AgencyName}. How was {o.Inventory.Title}? Please rate us: {link}";
                if (!string.IsNullOrWhiteSpace(o.CustomerEmail)) queue.Enqueue(new OutgoingMessage("email", o.CustomerEmail!, $"How was your trip? | {o.Owner.AgencyName}", $"Hello {o.CustomerName},\n\n{text}\n\n{o.Owner.AgencyName}", null, false, o.OwnerId));
                if (!string.IsNullOrWhiteSpace(o.CustomerPhone)) queue.Enqueue(new OutgoingMessage("whatsapp", o.CustomerPhone!, "How was your trip?", text));
                trav++;
            }
        }
        if (asked + reminded + trav > 0) await db.SaveChangesAsync(ct);
        return (asked, reminded, trav);
    }

    /// <summary>A buyer's confirmed bookings, after travel, not rated yet (newest first).</summary>
    public async Task<List<ToRateDto>> ToRateAsync(int buyerId)
    {
        var today = DateTime.UtcNow.Date; var oldest = today.AddDays(-90);
        return await db.Bookings.AsNoTracking()
            .Where(b => b.BuyerId == buyerId && b.Source == BookingSource.Network && b.Status == BookingStatus.Confirmed
                        && (b.TravelDate ?? b.ConfirmedAt ?? b.CreatedAt) < today && (b.TravelDate ?? b.ConfirmedAt ?? b.CreatedAt) >= oldest
                        && !db.SupplierRatings.Any(r => r.BookingId == b.Id))
            .OrderByDescending(b => b.TravelDate ?? b.ConfirmedAt ?? b.CreatedAt).Take(20)
            .Select(b => new ToRateDto(b.Id, b.Reference, b.Inventory.Title, b.Inventory.Category.ToString(), b.Seller.AgencyName, b.TravelDate, b.ReviewRequestedAt != null))
            .ToListAsync();
    }

    // ---------------- Traveller reviews (public link) ----------------

    private async Task<ChannelOrder> OrderByTokenAsync(string token)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length > 64) throw new AppException("This review link is not valid.", 404);
        return await db.ChannelOrders.Include(o => o.Inventory).Include(o => o.Owner).Include(o => o.Portal).Include(o => o.Booking)
            .FirstOrDefaultAsync(o => o.ReviewToken == token) ?? throw new AppException("This review link is not valid.", 404);
    }

    public async Task<TravellerReviewPageDto> TravellerPageAsync(string token)
    {
        var o = await OrderByTokenAsync(token);
        var done = await db.TravellerReviews.AsNoTracking().FirstOrDefaultAsync(r => r.ChannelOrderId == o.Id);
        var first = (o.CustomerName ?? "").Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault() ?? "";
        return new TravellerReviewPageDto(string.IsNullOrWhiteSpace(o.Portal?.BrandName) ? o.Owner.AgencyName : o.Portal!.BrandName, o.Portal?.LogoUrl, o.Inventory.Title, o.TravelDate, first, done != null, done?.Stars);
    }

    public async Task TravellerReviewAsync(string token, TravellerReviewRequest r)
    {
        var o = await OrderByTokenAsync(token);
        if (r.Stars is < 1 or > 5) throw new AppException("Choose 1 to 5 stars.");
        if (await db.TravellerReviews.AnyAsync(x => x.ChannelOrderId == o.Id)) throw new AppException("Thank you, your review is already in.");
        var supplier = o.Booking != null && o.Booking.SellerId != o.OwnerId ? o.Booking.SellerId : (int?)null;
        var comment = string.IsNullOrWhiteSpace(r.Comment) ? null : r.Comment.Trim()[..Math.Min(1000, r.Comment.Trim().Length)];
        var name = (o.CustomerName ?? "").Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        db.TravellerReviews.Add(new TravellerReview { ChannelOrderId = o.Id, OwnerId = o.OwnerId, SupplierId = supplier, PortalId = o.PortalId, InventoryId = o.InventoryId, Name = name, Stars = r.Stars, Comment = comment });
        await notify.NotifyAsync(o.OwnerId, "review.traveller", $"New traveller review: {r.Stars}★", $"{name ?? "A traveller"} rated {o.Inventory.Title} {r.Stars}/5{(comment != null ? $": \"{comment}\"" : "")}.", "/app/trust", email: false);
        await db.SaveChangesAsync();
    }

    /// <summary>Traveller reviews about an agency (as the portal owner) or as the supplier behind portal orders.</summary>
    public async Task<List<TravellerReviewDto>> TravellerReviewsAsync(int userId) =>
        await db.TravellerReviews.AsNoTracking().Where(r => r.OwnerId == userId || r.SupplierId == userId).OrderByDescending(r => r.CreatedAt).Take(30)
            .Join(db.Inventories, r => r.InventoryId, i => i.Id, (r, i) => new { r, i.Title })
            .Join(db.Users, x => x.r.OwnerId, u => u.Id, (x, u) => new TravellerReviewDto(x.r.Stars, x.r.Comment, x.r.Name, x.Title, x.r.CreatedAt, x.r.OwnerId == userId ? null : u.AgencyName))
            .ToListAsync();
}
