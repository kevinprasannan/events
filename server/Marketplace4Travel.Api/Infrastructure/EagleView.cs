using System.Collections.Concurrent;
using System.Globalization;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Admin "Eagle view" (owner, 20 Nov 2026: "all the requests on one screen and the looks at the same time, to monitor"): every open
/// request (booking requests, visa applications, transfer requests, website enquiries, complaints) with its age and SLA, next to the looks
/// (searches, listing views, quotes, partner API calls) by product, city and agency against the bookings they turned into.
/// Looks are recorded here always (also when look-to-book limits are off), per hour, by a global action filter (<see cref="LookWatch"/>).
/// </summary>
public class LookDetail
{
    public int Id { get; set; }
    /// <summary>The hour (UTC) the looks happened in.</summary>
    public DateTime Hour { get; set; }
    /// <summary>Agent / Portal / Partner / Public.</summary>
    public string Actor { get; set; } = "";
    /// <summary>The agency the look belongs to (the agent, or the portal / API owner); null for public visitors.</summary>
    public int? OwnerUserId { get; set; }
    /// <summary>Search / View / Quote / Api.</summary>
    public string Action { get; set; } = "";
    public string Category { get; set; } = "";
    public string Place { get; set; } = "";
    public int Looks { get; set; }
}

/// <summary>Counts a look on every search, listing view, quote and partner API call (after a successful answer).</summary>
public class LookWatch(IServiceProvider services) : IAsyncActionFilter
{
    internal static readonly ConcurrentDictionary<string, int> Buffer = new();
    private static readonly ConcurrentDictionary<int, (string Cat, string Place, DateTime At)> Listings = new();
    private static readonly ConcurrentDictionary<string, (int? Owner, DateTime At)> Portals = new();
    private static readonly Regex SearchPath = new(@"^/api/(public/)?(search(/(buses|cruises|events|transfers))?|flights/search)$|^/api/sites/([^/]+/)?(search(/(buses|cruises|events|transfers))?|flights/search|catalog)$", RegexOptions.Compiled);
    private static readonly Regex ViewPath = new(@"^/api/(public/)?marketplace/\d+$|^/api/sites/([^/]+/)?catalog/\d+$", RegexOptions.Compiled);
    private static readonly Regex QuotePath = new(@"^/api/marketplace/quote$|^/api/sites/([^/]+/)?quote$", RegexOptions.Compiled);

    public async Task OnActionExecutionAsync(ActionExecutingContext ctx, ActionExecutionDelegate next)
    {
        var done = await next();
        try
        {
            if (done.Exception != null && !done.ExceptionHandled) return;
            if (done.Result is ObjectResult { StatusCode: >= 400 } or StatusCodeResult { StatusCode: >= 400 }) return;
            var req = ctx.HttpContext.Request;
            var path = (req.Path.Value ?? "").ToLowerInvariant().TrimEnd('/');
            string? action = path.StartsWith("/api/v2/") ? "Api"
                : SearchPath.IsMatch(path) && (req.Method == "POST" || path.EndsWith("/catalog")) ? "Search"
                : ViewPath.IsMatch(path) && req.Method == "GET" ? "View"
                : QuotePath.IsMatch(path) && req.Method == "POST" ? "Quote" : null;
            if (action == null) return;
            var user = ctx.HttpContext.User;
            if (user.IsInRole(nameof(UserRole.Admin))) return; // admins looking around are not market demand
            string actor; int? owner = null;
            if (path.StartsWith("/api/v2/")) actor = "Partner";
            else if (path.StartsWith("/api/sites/"))
            {
                actor = "Portal";
                var slug = path.Split('/')[3];
                if (slug is not ("catalog" or "quote" or "search")) owner = await PortalOwnerAsync(slug);
            }
            else if (user.Identity?.IsAuthenticated == true) { actor = "Agent"; owner = user.UserId(); }
            else actor = "Public";

            var (cat, place) = await WhatAsync(ctx, path);
            var key = $"{DateTime.UtcNow:yyyyMMddHH}|{actor}|{owner}|{action}|{cat}|{place}";
            Buffer.AddOrUpdate(key, 1, (_, v) => v + 1);
        }
        catch { /* monitoring must never break a search */ }
    }

    private async Task<int?> PortalOwnerAsync(string slug)
    {
        if (Portals.TryGetValue(slug, out var hit) && hit.At > DateTime.UtcNow.AddMinutes(-10)) return hit.Owner;
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var owner = await db.Portals.AsNoTracking().Where(p => p.Slug == slug).Select(p => (int?)p.OwnerId).FirstOrDefaultAsync();
        Portals[slug] = (owner, DateTime.UtcNow);
        return owner;
    }

    private static string Norm(string? place)
    {
        if (string.IsNullOrWhiteSpace(place)) return "";
        var p = Places.Find(place)?.City ?? CatalogService.Place(place) ?? place.Trim();
        return p.Length > 60 ? p[..60] : p;
    }

    /// <summary>Product and place of the look, from the request (search criteria) or the listing (view / quote).</summary>
    private async Task<(string Cat, string Place)> WhatAsync(ActionExecutingContext ctx, string path)
    {
        string cat = path.Contains("flights/search") ? "Airline" : path.EndsWith("/buses") ? "Bus" : path.EndsWith("/cruises") ? "Cruise" : path.EndsWith("/events") ? "Event" : path.EndsWith("/transfers") ? "Transfer" : "";
        string place = "";
        int? inventoryId = null;
        foreach (var (name, value) in ctx.ActionArguments)
        {
            if (value == null) continue;
            if (value is int i && name is "id" or "inventoryId") { inventoryId = i; continue; }
            var t = value.GetType();
            if (t.IsPrimitive || value is string) continue;
            string? Prop(params string[] names)
            {
                foreach (var n in names) if (t.GetProperty(n)?.GetValue(value) is { } v && v.ToString() is { Length: > 0 } s) return s;
                return null;
            }
            if (cat.Length == 0 && Prop("Category") is { } c) cat = c;
            if (place.Length == 0) place = Norm(Prop("To", "Destination", "City", "Country", "Place", "From", "Origin"));
            if (inventoryId == null && t.GetProperty("InventoryId")?.GetValue(value) is int iid) inventoryId = iid;
        }
        if (inventoryId is { } id)
        {
            if (!Listings.TryGetValue(id, out var l) || l.At < DateTime.UtcNow.AddHours(-1))
            {
                using var scope = services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var inv = await db.Inventories.AsNoTracking().Where(x => x.Id == id).Select(x => new { x.Category, x.Origin, x.Destination }).FirstOrDefaultAsync();
                l = (inv?.Category.ToString() ?? "", Norm(inv?.Category is InventoryCategory.Airline or InventoryCategory.Bus or InventoryCategory.Helicopter ? inv.Destination ?? inv.Origin : inv?.Origin), DateTime.UtcNow);
                if (Listings.Count > 20000) Listings.Clear();
                Listings[id] = l;
            }
            if (cat.Length == 0) cat = l.Cat;
            if (place.Length == 0) place = l.Place;
        }
        return (cat.Length > 30 ? cat[..30] : cat, place);
    }
}

public record EagleRequestDto(string Type, string Ref, string Title, string? Buyer, string? Seller, string? Place, DateTime CreatedAt, DateTime? DueAt, bool Overdue, string Status, string Link);
public record EagleCountDto(string Type, int Open, int Overdue);
public record EagleLookRowDto(string Key, int Looks, int Searches, int Views, int Quotes, int Bookings, decimal? Ratio);
public record EagleAgencyDto(int Id, string Agency, string Plan, int Looks, int Bookings, decimal? Ratio, bool NeverBooks, bool Spike, int AvgDaily);
public record EagleHourDto(DateTime Hour, int Looks, int Bookings);
public record EagleDto(int Days, DateTime At, List<EagleCountDto> Counts, List<EagleRequestDto> Requests, int Looks, int Bookings, decimal? Ratio,
    Dictionary<string, int> ByAction, Dictionary<string, int> ByActor, List<EagleLookRowDto> ByCategory, List<EagleLookRowDto> ByPlace,
    List<EagleAgencyDto> Agencies, List<EagleHourDto> Hours, List<string> Alerts);

public class EagleService(AppDbContext db, EscalationService escalation)
{
    /// <summary>Writes the buffered looks (background job, every 30 seconds).</summary>
    public async Task<int> FlushLooksAsync(CancellationToken ct = default)
    {
        var batch = new Dictionary<string, int>();
        foreach (var k in LookWatch.Buffer.Keys) if (LookWatch.Buffer.TryRemove(k, out var v)) batch[k] = v;
        foreach (var (key, n) in batch)
        {
            var p = key.Split('|');
            var hour = DateTime.SpecifyKind(DateTime.ParseExact(p[0], "yyyyMMddHH", CultureInfo.InvariantCulture), DateTimeKind.Utc);
            int? owner = int.TryParse(p[2], out var o) ? o : null;
            var row = await db.LookDetails.FirstOrDefaultAsync(x => x.Hour == hour && x.Actor == p[1] && x.OwnerUserId == owner && x.Action == p[3] && x.Category == p[4] && x.Place == p[5], ct);
            if (row == null) db.LookDetails.Add(new LookDetail { Hour = hour, Actor = p[1], OwnerUserId = owner, Action = p[3], Category = p[4], Place = p[5], Looks = n });
            else row.Looks += n;
        }
        if (batch.Count > 0) await db.SaveChangesAsync(ct);
        return batch.Count;
    }

    public async Task<EagleDto> ReportAsync(int days)
    {
        days = days is 7 or 30 ? days : 1;
        await FlushLooksAsync();
        var now = DateTime.UtcNow;
        var since = now.AddDays(-days);
        var requests = await RequestsAsync(now);
        var counts = requests.GroupBy(r => r.Type).Select(g => new EagleCountDto(g.Key, g.Count(), g.Count(r => r.Overdue))).ToList();

        // ---- Looks against bookings ----
        var looks = await db.LookDetails.AsNoTracking().Where(x => x.Hour >= since.AddHours(-1)).ToListAsync();
        var books = await db.Bookings.AsNoTracking().Where(b => b.CreatedAt >= since && b.Source == BookingSource.Network)
            .Select(b => new { b.CreatedAt, b.BuyerId, b.Inventory.Category, b.Inventory.Origin, b.Inventory.Destination }).ToListAsync();
        var orders = await db.ChannelOrders.AsNoTracking().Where(o => o.CreatedAt >= since).Select(o => new { o.CreatedAt, o.OwnerId }).ToListAsync();
        string BookPlace(InventoryCategory c, string? o, string? d) => Places.Find(c is InventoryCategory.Airline or InventoryCategory.Bus or InventoryCategory.Helicopter ? d ?? o : o)?.City ?? CatalogService.Place(c is InventoryCategory.Airline ? d ?? o : o) ?? o ?? "";
        int totalLooks = looks.Sum(x => x.Looks), totalBooks = books.Count + orders.Count;
        decimal? R(int l, int b) => b > 0 ? Math.Round((decimal)l / b, 1) : null;
        EagleLookRowDto Row(string key, IEnumerable<LookDetail> g, int b) { var l = g.ToList(); return new(key, l.Sum(x => x.Looks), l.Where(x => x.Action is "Search" or "Api").Sum(x => x.Looks), l.Where(x => x.Action == "View").Sum(x => x.Looks), l.Where(x => x.Action == "Quote").Sum(x => x.Looks), b, R(l.Sum(x => x.Looks), b)); }
        var bookCat = books.GroupBy(b => b.Category.ToString()).ToDictionary(g => g.Key, g => g.Count());
        var byCategory = looks.Where(x => x.Category != "").GroupBy(x => x.Category).Select(g => Row(g.Key, g, bookCat.GetValueOrDefault(g.Key)))
            .Concat(bookCat.Where(kv => !looks.Any(x => x.Category == kv.Key)).Select(kv => new EagleLookRowDto(kv.Key, 0, 0, 0, 0, kv.Value, null)))
            .OrderByDescending(x => x.Looks).ThenByDescending(x => x.Bookings).ToList();
        var bookPlace = books.GroupBy(b => BookPlace(b.Category, b.Origin, b.Destination), StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.Count(), StringComparer.OrdinalIgnoreCase);
        var byPlace = looks.Where(x => x.Place != "").GroupBy(x => x.Place, StringComparer.OrdinalIgnoreCase).Select(g => Row(g.Key, g, bookPlace.GetValueOrDefault(g.Key)))
            .OrderByDescending(x => x.Looks).Take(15).ToList();

        // Agencies: looks by the agency (own searches + its website / API) against its bookings and website orders.
        var weekAgo = now.Date.AddDays(-7);
        var history = await db.LookDetails.AsNoTracking().Where(x => x.OwnerUserId != null && x.Hour >= weekAgo && x.Hour < now.Date).GroupBy(x => x.OwnerUserId!.Value)
            .Select(g => new { g.Key, N = g.Sum(x => x.Looks) }).ToDictionaryAsync(x => x.Key, x => x.N / 7);
        var today = looks.Where(x => x.OwnerUserId != null && x.Hour >= now.Date).GroupBy(x => x.OwnerUserId!.Value).ToDictionary(g => g.Key, g => g.Sum(x => x.Looks));
        var agencyLooks = looks.Where(x => x.OwnerUserId != null).GroupBy(x => x.OwnerUserId!.Value).Select(g => new { Id = g.Key, Looks = g.Sum(x => x.Looks) }).OrderByDescending(x => x.Looks).Take(25).ToList();
        var ids = agencyLooks.Select(a => a.Id).ToList();
        var users = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).Select(u => new { u.Id, u.AgencyName, u.Plan }).ToDictionaryAsync(u => u.Id);
        var neverAt = 30 * days;
        var agencies = agencyLooks.Where(a => users.ContainsKey(a.Id)).Select(a =>
        {
            var b = books.Count(x => x.BuyerId == a.Id) + orders.Count(o => o.OwnerId == a.Id);
            var avg = history.GetValueOrDefault(a.Id);
            var t = today.GetValueOrDefault(a.Id);
            return new EagleAgencyDto(a.Id, users[a.Id].AgencyName, users[a.Id].Plan.ToString(), a.Looks, b, R(a.Looks, b), b == 0 && a.Looks >= neverAt, t >= 100 && t > Math.Max(1, avg) * 3, avg);
        }).ToList();

        var hours = Enumerable.Range(0, 24).Select(h => now.Date.AddHours(now.Hour).AddHours(h - 23)).Select(h => new EagleHourDto(h,
            looks.Where(x => x.Hour == h).Sum(x => x.Looks), books.Count(b => b.CreatedAt >= h && b.CreatedAt < h.AddHours(1)) + orders.Count(o => o.CreatedAt >= h && o.CreatedAt < h.AddHours(1)))).ToList();

        var alerts = new List<string>();
        foreach (var c in counts.Where(c => c.Overdue > 0)) alerts.Add($"{c.Overdue} {(c.Overdue == 1 ? c.Type : c.Type.EndsWith("y") ? c.Type[..^1] + "ies" : c.Type + "s").ToLowerInvariant()} past the SLA");
        foreach (var a in agencies.Where(a => a.Spike)) alerts.Add($"{a.Agency}: {today.GetValueOrDefault(a.Id)} looks today, usually about {a.AvgDaily} a day");
        foreach (var a in agencies.Where(a => a.NeverBooks).Take(5)) alerts.Add($"{a.Agency}: {a.Looks} looks and no booking ({(days == 1 ? "24 h" : $"{days} days")})");
        var publicLooks = looks.Where(x => x.Actor == "Public").Sum(x => x.Looks);
        if (totalLooks > 200 && publicLooks > totalLooks * 0.7) alerts.Add($"{publicLooks} of {totalLooks} looks come from public visitors: check for scraping");

        return new EagleDto(days, now, counts, requests, totalLooks, totalBooks, R(totalLooks, totalBooks),
            looks.GroupBy(x => x.Action).ToDictionary(g => g.Key, g => g.Sum(x => x.Looks)), looks.GroupBy(x => x.Actor).ToDictionary(g => g.Key, g => g.Sum(x => x.Looks)),
            byCategory, byPlace, agencies, hours, alerts);
    }

    /// <summary>Every open request across the platform, oldest overdue first.</summary>
    private async Task<List<EagleRequestDto>> RequestsAsync(DateTime now)
    {
        var list = new List<EagleRequestDto>();
        var esc = await escalation.GetSettingsAsync();
        var pending = await db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller)
            .Where(b => b.Status == BookingStatus.Pending && b.Source == BookingSource.Network).OrderBy(b => b.CreatedAt).Take(300).ToListAsync();
        foreach (var b in pending)
        {
            var due = b.CreatedAt.AddMinutes(esc.AckMinutes);
            var overdue = b.SlaDelayed || (b.AcknowledgedAt == null && b.RespondedAt == null && now > due);
            var status = b.CounterUnitPrice != null ? "Counter offer sent" : b.AcknowledgedAt != null ? "Acknowledged, not answered" : "Waiting for the supplier";
            list.Add(new("Booking request", b.Reference, b.Inventory.Title, b.Buyer.AgencyName, b.Seller.AgencyName, b.Inventory.Origin, b.CreatedAt, b.AcknowledgedAt == null ? due : null, overdue, status, $"/admin/bookings?q={b.Reference}"));
        }
        var visas = await db.VisaApplications.AsNoTracking().Include(v => v.Booking).ThenInclude(b => b.Inventory).Include(v => v.Booking).ThenInclude(b => b.Buyer).Include(v => v.Booking).ThenInclude(b => b.Seller)
            .Where(v => v.Status != VisaStatus.Delivered && v.Status != VisaStatus.Rejected && v.Status != VisaStatus.Cancelled && v.Stage != VisaStage.Completed)
            .OrderBy(v => v.Id).Take(300).ToListAsync();
        foreach (var v in visas)
        {
            var due = v.Status == VisaStatus.InfoRequested ? v.InfoDueAt : v.ExpectedBy;
            var overdue = due != null && due < now;
            var status = v.Status == VisaStatus.InfoRequested ? "Additional information requested" : $"{Spaced(v.Stage.ToString())} · {Spaced(v.Status.ToString())}";
            list.Add(new("Visa application", v.Booking.Reference, $"{v.TravellerName}: {v.Booking.Inventory.Title}", v.Booking.Buyer.AgencyName, v.Booking.Seller.AgencyName, v.Booking.Inventory.Origin,
                v.Booking.CreatedAt, due, overdue, status, "/admin/visas"));
        }
        var transfers = await db.TransferRequests.AsNoTracking().Include(r => r.Buyer).Include(r => r.Quotes)
            .Where(r => r.Status == TransferRequestStatus.Open).OrderBy(r => r.ExpiresAt).Take(200).ToListAsync();
        foreach (var r in transfers)
            list.Add(new("Transfer request", $"TR{r.Id:D5}", $"{r.FromPlace} → {r.ToPlace}", r.Buyer.AgencyName, r.Quotes.Count == 0 ? $"{r.SuppliersAlerted} alerted, no price yet" : $"{r.Quotes.Count} price(s)", r.City,
                r.CreatedAt, r.ExpiresAt, r.ExpiresAt < now || (r.Quotes.Count == 0 && r.SuppliersAlerted == 0), r.Mode == TransferRequestMode.FirstAccept ? "First to accept" : "Collecting quotes", "/admin/transfers"));
        var enquiries = await db.CrmLeads.AsNoTracking().Where(l => l.Kind == CrmKind.Website && l.SpamAt == null && l.Stage == CrmStage.New && l.FirstResponseAt == null)
            .OrderBy(l => l.CreatedAt).Take(200).ToListAsync();
        var owners = await db.Users.AsNoTracking().Where(u => enquiries.Select(e => e.OwnerId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        foreach (var l in enquiries)
            list.Add(new("Website enquiry", $"L{l.Id}", l.Title, l.ContactName, owners.GetValueOrDefault(l.OwnerId), l.Destination, l.CreatedAt, l.CreatedAt.AddHours(2), now > l.CreatedAt.AddHours(2), "Not answered yet", "/admin/agents"));
        var complaints = await db.Complaints.AsNoTracking().Include(c => c.RaisedBy).Where(c => c.Status == ComplaintStatus.Open || c.Status == ComplaintStatus.InProgress)
            .OrderBy(c => c.Id).Take(200).ToListAsync();
        var against = await db.Users.AsNoTracking().Where(u => complaints.Select(c => c.AgainstSellerId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        foreach (var c in complaints)
        {
            var created = c.CreatedAt;
            list.Add(new("Complaint", c.Reference, c.Subject, c.RaisedBy.AgencyName, c.AgainstSellerId is { } s ? against.GetValueOrDefault(s) : "MP4 support", null, created, created.AddHours(24),
                now > created.AddHours(24), $"{c.Status} · {c.Priority}", "/admin/escalation"));
        }
        return list.OrderByDescending(r => r.Overdue).ThenBy(r => r.DueAt ?? r.CreatedAt).ToList();
    }

    private static string Spaced(string s) => Regex.Replace(s, "(?<=[a-z])(?=[A-Z])", " ");
}

public class EagleJobs(IServiceScopeFactory scopes, ILogger<EagleJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try { await Task.Delay(TimeSpan.FromSeconds(30), ct); } catch (OperationCanceledException) { break; }
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<EagleService>().FlushLooksAsync(ct); }
            catch (Exception e) { log.LogWarning(e, "Look details flush failed"); }
        }
        try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<EagleService>().FlushLooksAsync(CancellationToken.None); } catch { }
    }
}

[ApiController]
[Route("api/admin/eagle")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminEagleController(EagleService eagle) : ControllerBase
{
    [HttpGet] public Task<EagleDto> Get([FromQuery] int days = 1) => eagle.ReportAsync(days);
}
