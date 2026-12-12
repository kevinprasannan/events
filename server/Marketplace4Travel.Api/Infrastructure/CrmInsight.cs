using Microsoft.Extensions.Caching.Memory;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// "About this customer" on a CRM lead + auto-fill (owner, 27 Nov 2026: "one lead came: if the agency already contacted or already sales with us or
// marketplace good customer or both, we need show MP4 enquiry → booking ratio ... some data what's good; CRM fill the basic details ... auto fill
// customer data"; chose own history always + an MP4 summary for registered agencies without names (never which suppliers, prices or amounts with
// other agencies), new leads filled by themselves, Save to my customers (also when won), Book for this customer).

public record InsightMoney(int Count, Dictionary<string, decimal> Value, string? LastRef, DateTime? LastAt);
public record CrmOwnHistory(int OtherLeads, int Won, int Lost, int Open, double? Conversion, DateTime? FirstContact, InsightMoney Bookings, InsightMoney WebsiteOrders,
    InsightMoney? SalesToThem, InsightMoney? PurchasesFromThem, int? SavedCustomerId, int SavedBookings);
public record CrmMp4Summary(string Agency, string City, string Country, DateTime MemberSince, string Plan, bool Verified, int? TrustScore, decimal? Rating, int RatingCount,
    int Requests12m, int Confirmed12m, int Answered12m, double? EnquiryToBooking, int SalesConfirmed12m, string? Handshake);
public record CrmInsightDto(string Level, string LevelNote, List<string> Good, List<string> Watch, CrmOwnHistory Own, CrmMp4Summary? Mp4, bool HasContact);
public record CrmFillResult(List<string> Filled, string Message);

public static class CrmCustomerData
{
    /// <summary>Last 10 digits: matches "+91 98450 11223", "098450 11223" and "9845011223" alike.</summary>
    public static string? Tail(string? phone) { var d = new string((phone ?? "").Where(char.IsDigit).ToArray()); return d.Length >= 7 ? d[^Math.Min(10, d.Length)..] : null; }
    public static string? Mail(string? e) => string.IsNullOrWhiteSpace(e) || !e.Contains('@') ? null : e.Trim().ToLowerInvariant();
    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    /// <summary>A registered MP4 agency behind an email / phone (the agency login, or one of its staff logins), never the asking agency itself.</summary>
    public static async Task<User?> AgencyOfAsync(AppDbContext db, int me, string? email, string? phone)
    {
        var m = Mail(email); var t = Tail(phone);
        if (m == null && t == null) return null;
        var u = await db.Users.AsNoTracking().Where(x => x.Role == UserRole.Agent && x.Id != me && ((m != null && x.Email.ToLower() == m) || (t != null && x.Phone.EndsWith(t)))).FirstOrDefaultAsync();
        if (u != null || m == null) return u;
        var sid = await db.StaffMembers.AsNoTracking().Where(s => s.Email != null && s.Email.ToLower() == m && s.AgencyId != me).Select(s => (int?)s.AgencyId).FirstOrDefaultAsync();
        return sid == null ? null : await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == sid && x.Role == UserRole.Agent);
    }

    /// <summary>Fills a lead's empty contact fields (and a name that is only the email's first part) from the agency's saved customers, its past bookings,
    /// else a registered MP4 agency's profile. Returns what was filled. Never overwrites what someone typed.</summary>
    public static async Task<List<string>> FillAsync(AppDbContext db, CrmLead l)
    {
        var filled = new List<string>();
        var m = Mail(l.ContactEmail); var t = Tail(l.ContactPhone);
        if (m == null && t == null) return filled;
        var market = await db.Users.AsNoTracking().Where(u => u.Id == l.OwnerId).Select(u => u.MarketCode).FirstAsync();
        bool NameWeak() => string.IsNullOrWhiteSpace(l.ContactName) || (m != null && l.ContactName.Equals(m.Split('@')[0], StringComparison.OrdinalIgnoreCase));
        void Take(string? name, string? phone, string? email, string? company)
        {
            if (NameWeak() && !string.IsNullOrWhiteSpace(name)) { l.ContactName = C(name, 120); filled.Add("name"); }
            if (string.IsNullOrWhiteSpace(l.ContactPhone) && !string.IsNullOrWhiteSpace(phone)) { l.ContactPhone = Phones.Normalise(phone, market) ?? C(phone, 40); filled.Add("mobile"); }
            if (string.IsNullOrWhiteSpace(l.ContactEmail) && Mail(email) is { } e) { l.ContactEmail = e; filled.Add("email"); }
            if (string.IsNullOrWhiteSpace(l.Company) && !string.IsNullOrWhiteSpace(company)) { l.Company = C(company, 150); filled.Add("company"); }
        }
        var saved = await db.AgencyCustomers.AsNoTracking().Where(c => c.AgencyId == l.OwnerId && ((m != null && c.Email == m) || (t != null && c.Phone != null && c.Phone.EndsWith(t))))
            .OrderByDescending(c => c.UpdatedAt).FirstOrDefaultAsync();
        if (saved != null) Take(saved.Name, saved.Phone, saved.Email, null);
        var bk = await db.Bookings.AsNoTracking().Where(b => b.BuyerId == l.OwnerId && ((m != null && b.CustomerEmail != null && b.CustomerEmail.ToLower() == m) || (t != null && b.CustomerPhone != null && b.CustomerPhone.EndsWith(t))))
            .OrderByDescending(b => b.Id).Select(b => new { b.CustomerName, b.CustomerPhone, b.CustomerEmail }).FirstOrDefaultAsync();
        if (bk != null) Take(bk.CustomerName, bk.CustomerPhone, bk.CustomerEmail, null);
        // Re-read with what we may have learnt (an email lead + a phone from the saved customer can now match an agency by phone).
        var ag = await AgencyOfAsync(db, l.OwnerId, l.ContactEmail, l.ContactPhone);
        if (ag != null) Take($"{ag.FirstName} {ag.LastName}".Trim(), ag.Phone, ag.Email, ag.AgencyName);
        return filled.Distinct().ToList();
    }

    /// <summary>Fills and logs it on the lead (the lead must be saved, it needs its id).</summary>
    public static async Task<List<string>> FillAndLogAsync(AppDbContext db, CrmLead l)
    {
        var f = await FillAsync(db, l);
        if (f.Count > 0) db.CrmActivities.Add(new CrmActivity { LeadId = l.Id, Type = "System", Text = $"Filled from your customer data: {string.Join(", ", f)}.", ByName = "Marketplace4Travel" });
        return f;
    }

    /// <summary>Adds / updates the lead's customer in My bookings → Customers (no booking counted). Returns the customer id, or null without a phone or email.</summary>
    public static async Task<int?> SaveCustomerAsync(AppDbContext db, CrmLead l)
    {
        var d = CustomerService.Digits(l.ContactPhone); var m = Mail(l.ContactEmail);
        if (d == null && m == null) return null;
        var c = await db.AgencyCustomers.FirstOrDefaultAsync(x => x.AgencyId == l.OwnerId && ((d != null && x.Phone == d) || (m != null && x.Email == m)));
        if (c == null) db.AgencyCustomers.Add(c = new AgencyCustomer { AgencyId = l.OwnerId, Source = "CRM", Name = "" });
        if (string.IsNullOrWhiteSpace(c.Name)) c.Name = C(l.ContactName, 120) ?? d ?? m ?? "Customer";
        c.Phone ??= d; c.Email ??= m;
        if (string.IsNullOrWhiteSpace(c.Notes) && !string.IsNullOrWhiteSpace(l.Company)) c.Notes = C($"Company: {l.Company}", 500);
        c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return c.Id;
    }
}

public class CrmInsightService(AppDbContext db, CrmService crm)
{
    private static InsightMoney Money<T>(List<T> rows, Func<T, string> cur, Func<T, decimal> amt, Func<T, string?> refOf, Func<T, DateTime> at) =>
        new(rows.Count, rows.GroupBy(cur).ToDictionary(g => g.Key, g => g.Sum(amt)), rows.OrderByDescending(at).Select(refOf).FirstOrDefault(), rows.Count == 0 ? null : rows.Max(at));

    public async Task<CrmInsightDto> InsightAsync(int me, int leadId)
    {
        var l = await db.CrmLeads.AsNoTracking().FirstOrDefaultAsync(x => x.Id == leadId && x.OwnerId == me) ?? throw new AppException("Not found", 404);
        var m = CrmCustomerData.Mail(l.ContactEmail); var t = CrmCustomerData.Tail(l.ContactPhone);
        var since12 = DateTime.UtcNow.AddMonths(-12);
        var ag = await CrmCustomerData.AgencyOfAsync(db, me, l.ContactEmail, l.ContactPhone);

        // ---- This agency's own history with the customer ----
        var others = m == null && t == null ? [] : await db.CrmLeads.AsNoTracking().Where(x => x.OwnerId == me && x.Id != leadId && x.SpamAt == null
                && ((m != null && x.ContactEmail != null && x.ContactEmail.ToLower() == m) || (t != null && x.ContactPhone != null && x.ContactPhone.EndsWith(t)) || (ag != null && x.Company == ag.AgencyName)))
            .Select(x => new { x.Stage, x.CreatedAt }).ToListAsync();
        int won = others.Count(x => x.Stage == CrmStage.Won), lost = others.Count(x => x.Stage == CrmStage.Lost);
        var bookings = m == null && t == null ? [] : await db.Bookings.AsNoTracking().Where(b => (b.BuyerId == me || (b.SellerId == me && b.Source == BookingSource.InHouse))
                && b.Status == BookingStatus.Confirmed && ((m != null && b.CustomerEmail != null && b.CustomerEmail.ToLower() == m) || (t != null && b.CustomerPhone != null && b.CustomerPhone.EndsWith(t))))
            .Select(b => new { b.Reference, b.Currency, b.TotalAmount, b.CreatedAt }).ToListAsync();
        var orders = m == null && t == null ? [] : await db.ChannelOrders.AsNoTracking().Where(o => o.OwnerId == me && ((m != null && o.CustomerEmail != null && o.CustomerEmail.ToLower() == m) || (t != null && o.CustomerPhone != null && o.CustomerPhone.EndsWith(t))))
            .Select(o => new { o.Reference, o.Currency, o.TotalAmount, o.CreatedAt }).ToListAsync();
        InsightMoney? sales = null, purchases = null; string? handshake = null;
        if (ag != null)
        {
            var s = await db.Bookings.AsNoTracking().Where(b => b.SellerId == me && b.BuyerId == ag.Id && b.Status == BookingStatus.Confirmed).Select(b => new { b.Reference, b.Currency, b.TotalAmount, b.CreatedAt }).ToListAsync();
            var p = await db.Bookings.AsNoTracking().Where(b => b.BuyerId == me && b.SellerId == ag.Id && b.Status == BookingStatus.Confirmed).Select(b => new { b.Reference, b.Currency, b.TotalAmount, b.CreatedAt }).ToListAsync();
            sales = Money(s, x => x.Currency, x => x.TotalAmount, x => x.Reference, x => x.CreatedAt);
            purchases = Money(p, x => x.Currency, x => x.TotalAmount, x => x.Reference, x => x.CreatedAt);
            var con = await db.Connections.AsNoTracking().Where(c => c.Status == ConnectionStatus.Accepted && ((c.SellerId == me && c.BuyerId == ag.Id) || (c.SellerId == ag.Id && c.BuyerId == me)))
                .Select(c => new { c.SellerId, c.Kind, c.CreditLimit, c.CreditUsed }).ToListAsync();
            var mine = con.FirstOrDefault(c => c.SellerId == me); var theirs = con.FirstOrDefault(c => c.SellerId == ag.Id);
            handshake = mine != null ? $"{(mine.Kind == ConnectionKind.MyAgent ? "Your own agent" : "Handshake")}: you sell to them (credit {(mine.CreditLimit - mine.CreditUsed).ToString("N0", System.Globalization.CultureInfo.InvariantCulture)} of {mine.CreditLimit.ToString("N0", System.Globalization.CultureInfo.InvariantCulture)} left)"
                : theirs != null ? "Handshake: they supply you" : null;
            if (mine != null && theirs != null) handshake += "; they also supply you";
        }
        var saved = m == null && t == null ? null : await db.AgencyCustomers.AsNoTracking().Where(c => c.AgencyId == me && ((m != null && c.Email == m) || (t != null && c.Phone != null && c.Phone.EndsWith(t))))
            .Select(c => new { c.Id, c.Bookings }).FirstOrDefaultAsync();
        var own = new CrmOwnHistory(others.Count, won, lost, others.Count - won - lost, won + lost == 0 ? null : Math.Round(100.0 * won / (won + lost), 0),
            others.Count == 0 ? null : others.Min(x => x.CreatedAt),
            Money(bookings, x => x.Currency, x => x.TotalAmount, x => x.Reference, x => x.CreatedAt),
            Money(orders, x => x.Currency, x => x.TotalAmount, x => x.Reference, x => x.CreatedAt), sales, purchases, saved?.Id, saved?.Bookings ?? 0);

        // ---- MP4 summary of a registered agency: counts and ratios only, no partner names, prices or amounts ----
        CrmMp4Summary? mp4 = null;
        if (ag != null)
        {
            var req = await db.Bookings.AsNoTracking().Where(b => b.BuyerId == ag.Id && b.Source == BookingSource.Network && b.CreatedAt >= since12).Select(b => b.Status).ToListAsync();
            var conf = req.Count(x => x == BookingStatus.Confirmed); var answered = req.Count(x => x != BookingStatus.Pending);
            var sold = await db.Bookings.CountAsync(b => b.SellerId == ag.Id && b.Status == BookingStatus.Confirmed && b.CreatedAt >= since12);
            var trust = await db.SupplierTrusts.AsNoTracking().Where(x => x.UserId == ag.Id).Select(x => new { x.Status, x.TrustScore, x.Rating, x.RatingCount }).FirstOrDefaultAsync();
            mp4 = new CrmMp4Summary(ag.AgencyName, ag.City, ag.Country, ag.CreatedAt, PlanRules.Name(ag.Plan), trust?.Status == VerificationStatus.Verified,
                trust != null && trust.TrustScore > 0 ? trust.TrustScore : null, trust?.Rating, trust?.RatingCount ?? 0, req.Count, conf, answered,
                answered == 0 ? null : Math.Round(100.0 * conf / answered, 0), sold, handshake);
        }

        // ---- What's good / what to watch, and one level ----
        var good = new List<string>(); var watch = new List<string>();
        var ownBuys = own.Bookings.Count + own.WebsiteOrders.Count + (own.SalesToThem?.Count ?? 0);
        if (own.Bookings.Count > 0) good.Add($"Booked with you {own.Bookings.Count} time{(own.Bookings.Count > 1 ? "s" : "")}");
        if (own.SalesToThem?.Count > 0) good.Add($"Bought from you on MP4 {own.SalesToThem.Count} time{(own.SalesToThem.Count > 1 ? "s" : "")}");
        if (own.WebsiteOrders.Count > 0) good.Add($"{own.WebsiteOrders.Count} order{(own.WebsiteOrders.Count > 1 ? "s" : "")} on your website");
        if (won > 0) good.Add($"Won {won} of {won + lost} earlier enquir{(won + lost > 1 ? "ies" : "y")}");
        if (handshake != null) good.Add(handshake);
        if (mp4 != null)
        {
            good.Add($"Registered MP4 agency since {mp4.MemberSince:MMM yyyy} ({mp4.Plan}{(mp4.Verified ? ", verified" : "")})");
            if (mp4.EnquiryToBooking is { } r && mp4.Answered12m >= 3) (r >= 50 ? good : watch).Add($"Turns {r}% of its MP4 requests into bookings ({mp4.Confirmed12m} of {mp4.Answered12m}, last 12 months)");
            if (mp4.Rating is { } st && mp4.RatingCount > 0) good.Add($"Rated {st:0.0}★ by {mp4.RatingCount} buyer{(mp4.RatingCount > 1 ? "s" : "")}");
        }
        if (lost >= 3 && won == 0) watch.Add($"{lost} earlier enquiries, none won");
        if (others.Count > 0 && ownBuys == 0 && won == 0 && lost < 3) watch.Add($"Asked {others.Count} time{(others.Count > 1 ? "s" : "")} before, no booking yet");
        var (level, note) = ownBuys >= 2 || won >= 2 ? ("Valued customer", "Has booked with you before: answer first.")
            : ownBuys == 1 || won == 1 ? ("Returning customer", "Booked with you once before.")
            : mp4?.EnquiryToBooking >= 50 && mp4.Answered12m >= 3 ? ("Good MP4 record", "New to you, but books most of what it asks for on MP4.")
            : lost >= 3 && won == 0 ? ("Low conversion", "Many enquiries, no bookings so far.")
            : others.Count > 0 ? ("Known contact", "Has written or called before.")
            : mp4 != null ? ("MP4 agency, new to you", "A registered agency on Marketplace4Travel.")
            : ("New contact", "First time we hear from them.");
        _ = crm;
        return new CrmInsightDto(level, note, good, watch, own, mp4, m != null || t != null);
    }

    public async Task<CrmFillResult> FillAsync(int me, int leadId)
    {
        var l = await db.CrmLeads.FirstOrDefaultAsync(x => x.Id == leadId && x.OwnerId == me) ?? throw new AppException("Not found", 404);
        var f = await CrmCustomerData.FillAndLogAsync(db, l);
        await db.SaveChangesAsync();
        return new CrmFillResult(f, f.Count == 0 ? "Nothing to fill: no saved customer, booking or MP4 agency matches, or the details are already there." : $"Filled: {string.Join(", ", f)}.");
    }

    public async Task<object> SaveCustomerAsync(int me, int leadId, string by)
    {
        var l = await db.CrmLeads.FirstOrDefaultAsync(x => x.Id == leadId && x.OwnerId == me) ?? throw new AppException("Not found", 404);
        var id = await CrmCustomerData.SaveCustomerAsync(db, l) ?? throw new AppException("Add the customer's mobile or email first.");
        db.CrmActivities.Add(new CrmActivity { LeadId = l.Id, Type = "System", Text = "Saved to My customers.", ByName = by });
        await db.SaveChangesAsync();
        return new { customerId = id, message = "Saved to My customers" };
    }
}

[ApiController]
[Authorize]
[Route("api/crm/leads/{id:int}")]
public class CrmInsightController(CrmInsightService svc) : ControllerBase
{
    [HttpGet("insight")] public Task<CrmInsightDto> Insight(int id) => svc.InsightAsync(User.UserId(), id);
    [HttpPost("autofill")] public Task<CrmFillResult> AutoFill(int id) => svc.FillAsync(User.UserId(), id);
    [HttpPost("save-customer")] public Task<object> SaveCustomer(int id) => svc.SaveCustomerAsync(User.UserId(), id, User.StaffName() ?? "You");
}

// ---------------- "You bought from them" + availability inside a lead (owner, 27 Nov 2026: "availability page need indication you buy with some count;
// MP4 rating SLA already there; don't show count; ... based on the products slow not to do; CRM available page also"; chose a level badge without
// the count, and availability inside the lead) ----------------

/// <summary>A level only, never the count: Bought before (1-2 confirmed purchases in 12 months), Regular supplier (3-9), Top supplier for you (10+).</summary>
/// <summary>Score 1-10 (owner, 27 Nov 2026: "10 out of"): how much and how recently the agency buys from the supplier; not the booking count.</summary>
public record PurchaseLevelDto(string Level, DateTime LastAt, int Score = 0);
public record CrmAvailItem(int InventoryId, string Title, string? Subtitle, string? Image, decimal? Price, string Currency, string? PriceNote, string Unit, int? SellerId, string? SellerName,
    bool Instant, string? Tier, decimal? CreditAvailable, string Label, TrustBadgesDto? Trust);
public record CrmAvailGroup(InventoryCategory Category, string Label, List<CrmAvailItem> Items, int More);
public record CrmAvailDto(string? Place, DateTime Date, int Pax, List<CrmAvailGroup> Groups, string? Note);

public class PurchaseLevels(AppDbContext db, Microsoft.Extensions.Caching.Memory.IMemoryCache cache)
{
    public static string Level(int n) => n >= 10 ? "Top supplier for you" : n >= 3 ? "Regular supplier" : "Bought before";
    /// <summary>Bookings in 12 months on a rising scale (1 = 3, 2 = 4, 3-4 = 5, 5-6 = 6, 7-9 = 7, 10-14 = 8, 15-24 = 9, 25+ = 10), one point less when the last
    /// purchase is over 3 months old, two over 6 months; at least 1.</summary>
    public static int Score(int n, DateTime last, DateTime now)
    {
        var s = n >= 25 ? 10 : n >= 15 ? 9 : n >= 10 ? 8 : n >= 7 ? 7 : n >= 5 ? 6 : n >= 3 ? 5 : n == 2 ? 4 : 3;
        var age = (now - last).TotalDays;
        if (age > 182) s -= 2; else if (age > 91) s -= 1;
        return Math.Clamp(s, 1, 10);
    }

    /// <summary>One grouped query per agency, kept 2 minutes (search results never wait for it: the screen asks once and reuses it).</summary>
    public async Task<Dictionary<int, PurchaseLevelDto>> ForAsync(int buyerId) =>
        (await cache.GetOrCreateAsync($"buylevels.{buyerId}", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(2);
            var since = DateTime.UtcNow.AddMonths(-12);
            var rows = await db.Bookings.AsNoTracking().Where(b => b.BuyerId == buyerId && b.SellerId != buyerId && b.Status == BookingStatus.Confirmed && b.CreatedAt >= since)
                .GroupBy(b => b.SellerId).Select(g => new { g.Key, N = g.Count(), Last = g.Max(b => b.CreatedAt) }).ToListAsync();
            return rows.ToDictionary(r => r.Key, r => new PurchaseLevelDto(Level(r.N), r.Last, Score(r.N, r.Last, DateTime.UtcNow)));
        }))!;
}

public class CrmAvailability(AppDbContext db, ProductSearch search)
{
    private static readonly (InventoryCategory Cat, string Label)[] Cats =
        [(InventoryCategory.Holidays, "Holiday packages"), (InventoryCategory.Hotel, "Hotels"), (InventoryCategory.Sightseeing, "Sightseeing"), (InventoryCategory.Activity, "Activities"), (InventoryCategory.Car, "Transfers & car")];

    public async Task<CrmAvailDto> ForLeadAsync(int me, int leadId)
    {
        var l = await db.CrmLeads.AsNoTracking().FirstOrDefaultAsync(x => x.Id == leadId && x.OwnerId == me) ?? throw new AppException("Not found", 404);
        var pax = l.Pax is > 0 and < 100 ? l.Pax.Value : 2;
        var today = DateTime.UtcNow.Date;
        var date = l.TravelDate is { } d && d.Date > today ? d.Date : today.AddDays(14);
        if (string.IsNullOrWhiteSpace(l.Destination)) return new CrmAvailDto(null, date, pax, [], "Add a destination to the lead (Edit details) to see what's available.");
        var viewer = new CatalogViewer.Agent(me, IncludeOwn: true);
        var groups = new List<CrmAvailGroup>();
        foreach (var (cat, label) in Cats)
        {
            try
            {
                var res = await search.SearchAsync(viewer, new ProductSearchRequest(cat, l.Destination, null, null, date, cat == InventoryCategory.Hotel ? 2 : null,
                    cat == InventoryCategory.Hotel ? Math.Max(1, (int)Math.Ceiling(pax / 2.0)) : cat == InventoryCategory.Car ? 1 : pax));
                var items = res.Results.Select(r => (r, o: r.Offers.OrderBy(o => o.Price ?? decimal.MaxValue).FirstOrDefault())).Where(x => x.o != null)
                    .OrderBy(x => x.o!.Price ?? decimal.MaxValue).Take(4)
                    .Select(x => new CrmAvailItem(x.o!.InventoryId, x.r.Title, x.r.Subtitle ?? x.r.Place, x.r.Image, x.o.Price, x.o.Currency, x.o.PriceNote, x.r.Unit, x.o.SellerId, x.o.SellerName,
                        x.o.Instant, x.o.Tier, x.o.CreditAvailable, x.o.Label, x.o.Trust)).ToList();
                if (items.Count > 0) groups.Add(new CrmAvailGroup(cat, label, items, Math.Max(0, res.Results.Count - items.Count) + res.More));
            }
            catch (AppException) { /* not searchable here */ }
        }
        return new CrmAvailDto(l.Destination, date, pax, groups, groups.Count == 0 ? $"Nothing on sale for {l.Destination} on {date:dd MMM yyyy} yet. Try Search, or send a product request." : null);
    }
}

[ApiController]
[Authorize]
public class PurchaseLevelsController(PurchaseLevels levels, CrmAvailability avail) : ControllerBase
{
    /// <summary>Agents: a level per supplier they bought from (no counts); the search screens show it as a badge.</summary>
    [HttpGet("api/purchase-history/levels")]
    public async Task<Dictionary<int, PurchaseLevelDto>> Levels() => User.IsInRole(nameof(UserRole.Agent)) ? await levels.ForAsync(User.UserId()) : [];

    [HttpGet("api/crm/leads/{id:int}/available")]
    public Task<CrmAvailDto> Available(int id) => avail.ForLeadAsync(User.UserId(), id);
}
