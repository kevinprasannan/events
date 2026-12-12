using System.Collections.Concurrent;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Product health check (owner, 24 Nov 2026: "i need to check product health ... admin need to set product pricing and platform pricing,
/// nothing other than this: view, control, block at rare, some place block with remark and notification"): a view-only screen of how every
/// listing is doing over the last 30 days (views and price checks by agents, requests, confirmed bookings, conversion, revenue, cancellations,
/// stock, dates, content, trust hold, price vs market, rating) with a health score and flags. Admin's only action there is the rare
/// "take off sale" with a remark (the agency is told; AdminController.SetInventoryStatus).
/// Views / price checks per listing per day are counted in memory (agents other than the seller; not admins) and saved every 30 s.
/// </summary>
public class ListingStat
{
    public int InventoryId { get; set; }
    public DateTime Day { get; set; }
    public int Views { get; set; }
    public int Quotes { get; set; }
}

public record HealthFlag(string Key, string Label, string Tone);
public record ProductHealthRow(int Id, string Title, string Category, int SellerId, string Seller, string Status, string Visibility, string Mode, string Currency, decimal Price,
    decimal? MarketPrice, int Views, int Quotes, int Requests, int Confirmed, int Lost, decimal Revenue, double? Conversion, int Available, int Total, DateTime? EndDate, int? DaysLeft,
    int ContentScore, bool TrustHold, double? Rating, int Ratings, DateTime? LastBookedAt, int Score, string Band, List<HealthFlag> Flags);
public record ProductHealthSummary(int Listings, int Healthy, int Watch, int Poor, int OffSale, Dictionary<string, int> Flags, int Views, int Requests, int Confirmed);
public record ProductHealthDto(ProductHealthSummary Summary, List<ProductHealthRow> Rows, List<HealthFlag> AllFlags, int Days);
public record ProductHealthDay(DateTime Day, int Views, int Quotes, int Requests, int Confirmed);

public static class ListingCounter
{
    private static readonly ConcurrentDictionary<(int Id, DateTime Day), (int Views, int Quotes)> Buffer = new();
    public static void View(int inventoryId) => Buffer.AddOrUpdate((inventoryId, DateTime.UtcNow.Date), (1, 0), (_, v) => (v.Views + 1, v.Quotes));
    public static void Quote(int inventoryId) => Buffer.AddOrUpdate((inventoryId, DateTime.UtcNow.Date), (0, 1), (_, v) => (v.Views, v.Quotes + 1));

    public static async Task FlushAsync(AppDbContext db, CancellationToken ct = default)
    {
        if (Buffer.IsEmpty) return;
        var batch = new List<((int Id, DateTime Day) Key, (int Views, int Quotes) Val)>();
        foreach (var k in Buffer.Keys.ToList()) if (Buffer.TryRemove(k, out var v)) batch.Add((k, v));
        foreach (var (k, v) in batch)
        {
            var row = await db.ListingStats.FirstOrDefaultAsync(x => x.InventoryId == k.Id && x.Day == k.Day, ct);
            if (row == null) db.ListingStats.Add(new ListingStat { InventoryId = k.Id, Day = k.Day, Views = v.Views, Quotes = v.Quotes });
            else { row.Views += v.Views; row.Quotes += v.Quotes; }
        }
        await db.SaveChangesAsync(ct);
    }
}

public class ListingCounterJob(IServiceScopeFactory scopes, ILogger<ListingCounterJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try { await Task.Delay(TimeSpan.FromSeconds(30), ct); } catch (OperationCanceledException) { break; }
            try { using var scope = scopes.CreateScope(); await ListingCounter.FlushAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), ct); }
            catch (OperationCanceledException) { break; }
            catch (Exception ex) { log.LogWarning(ex, "Listing views could not be saved"); }
        }
        try { using var scope = scopes.CreateScope(); await ListingCounter.FlushAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), CancellationToken.None); } catch { }
    }
}

public class ProductHealthService(AppDbContext db, TrustService trust)
{
    public static readonly List<HealthFlag> Flags =
    [
        new("expired", "Dates over, still on sale", "red"),
        new("trusthold", "Held by the trust gate", "red"),
        new("noviews", "No views in the period", "amber"),
        new("nobookings", "Views but no requests", "amber"),
        new("lowconversion", "Very low look-to-book", "amber"),
        new("cancellations", "Many cancellations / rejections", "red"),
        new("lowrating", "Low rating", "red"),
        new("content", "Weak listing content", "amber"),
        new("abovemarket", "Priced above the market", "amber"),
        new("lowstock", "Low stock", "blue"),
        new("ending", "Ends within 7 days", "blue"),
        new("soldout", "Sold out", "gray"),
        new("offsale", "Off sale", "gray"),
    ];
    private static readonly Dictionary<string, int> Penalty = new()
    {
        ["expired"] = 40, ["trusthold"] = 25, ["noviews"] = 25, ["nobookings"] = 20, ["lowconversion"] = 10, ["cancellations"] = 20, ["lowrating"] = 15,
        ["content"] = 15, ["abovemarket"] = 10, ["lowstock"] = 5, ["ending"] = 5, ["soldout"] = 0, ["offsale"] = 0,
    };

    public async Task<ProductHealthDto> ListAsync(int days, string? category, string? q, string? band, string? flag)
    {
        days = Math.Clamp(days, 7, 90);
        var since = DateTime.UtcNow.Date.AddDays(-days + 1);
        var today = DateTime.UtcNow.Date;
        var contentMin = (await trust.GetSettingsAsync()).ContentMin;
        var inv = db.Inventories.AsNoTracking().Where(i => i.SupplierConnectionId == null && i.IssuedForId == null && i.Status != InventoryStatus.Draft);
        if (Enum.TryParse<InventoryCategory>(category, true, out var cat)) inv = inv.Where(i => i.Category == cat);
        if (!string.IsNullOrWhiteSpace(q)) { var t = q.Trim().ToLower(); inv = inv.Where(i => i.Title.ToLower().Contains(t) || i.Seller.AgencyName.ToLower().Contains(t)); }
        var items = await inv.Select(i => new
        {
            i.Id, i.Title, i.Category, i.SellerId, Seller = i.Seller.AgencyName, i.Status, i.Visibility, i.BookingMode, i.Currency, i.NetPrice, i.MarketReferencePrice,
            i.AvailableQuantity, i.TotalQuantity, i.EndDate, i.ContentScore, i.TrustHold, i.LowStockAlert, i.CreatedAt,
        }).Take(3000).ToListAsync();
        var ids = items.Select(i => i.Id).ToList();
        var stats = await db.ListingStats.AsNoTracking().Where(s => s.Day >= since && ids.Contains(s.InventoryId))
            .GroupBy(s => s.InventoryId).Select(g => new { Id = g.Key, Views = g.Sum(x => x.Views), Quotes = g.Sum(x => x.Quotes) }).ToDictionaryAsync(x => x.Id);
        var bookings = await db.Bookings.AsNoTracking().Where(b => b.CreatedAt >= since && ids.Contains(b.InventoryId) && b.Source == BookingSource.Network)
            .GroupBy(b => b.InventoryId).Select(g => new
            {
                Id = g.Key, Requests = g.Count(), Confirmed = g.Count(b => b.Status == BookingStatus.Confirmed),
                Lost = g.Count(b => b.Status == BookingStatus.Cancelled || b.Status == BookingStatus.Rejected),
                Revenue = g.Where(b => b.Status == BookingStatus.Confirmed).Sum(b => (decimal?)b.TotalAmount) ?? 0,
            }).ToDictionaryAsync(x => x.Id);
        var last = await db.Bookings.AsNoTracking().Where(b => ids.Contains(b.InventoryId) && b.Source == BookingSource.Network)
            .GroupBy(b => b.InventoryId).Select(g => new { Id = g.Key, At = g.Max(b => b.CreatedAt) }).ToDictionaryAsync(x => x.Id, x => x.At);
        var ratings = await db.SupplierRatings.AsNoTracking().Join(db.Bookings, r => r.BookingId, b => b.Id, (r, b) => new { b.InventoryId, r.Stars })
            .Where(x => ids.Contains(x.InventoryId)).GroupBy(x => x.InventoryId).Select(g => new { Id = g.Key, Avg = g.Average(x => (double)x.Stars), N = g.Count() }).ToDictionaryAsync(x => x.Id);

        var rows = new List<ProductHealthRow>();
        foreach (var i in items)
        {
            var st = stats.GetValueOrDefault(i.Id); var bk = bookings.GetValueOrDefault(i.Id); var rt = ratings.GetValueOrDefault(i.Id);
            int views = st?.Views ?? 0, quotes = st?.Quotes ?? 0, req = bk?.Requests ?? 0, conf = bk?.Confirmed ?? 0, lost = bk?.Lost ?? 0;
            var f = new List<string>();
            var onSale = i.Status == InventoryStatus.Active;
            int? daysLeft = i.EndDate is { } end ? (int)(end.Date - today).TotalDays : null;
            if (!onSale) f.Add(i.Status == InventoryStatus.SoldOut ? "soldout" : "offsale");
            if (onSale && daysLeft < 0) f.Add("expired");
            if (onSale && daysLeft is >= 0 and <= 7) f.Add("ending");
            if (onSale && i.TotalQuantity > 0 && i.AvailableQuantity == 0) f.Add("soldout");
            else if (onSale && i.TotalQuantity > 0 && i.AvailableQuantity * 100 <= i.TotalQuantity * (i.LowStockAlert ?? 20)) f.Add("lowstock");
            if (onSale && views == 0 && i.CreatedAt < DateTime.UtcNow.AddDays(-7)) f.Add("noviews");
            if (onSale && views >= 20 && req == 0) f.Add("nobookings");
            if (onSale && req > 0 && views >= 50 && req * 100.0 / views < 1) f.Add("lowconversion");
            if (req >= 3 && lost * 100 >= req * 30) f.Add("cancellations");
            if (i.ContentScore < contentMin) f.Add("content");
            if (i.TrustHold) f.Add("trusthold");
            if (i.MarketReferencePrice is > 0 && i.NetPrice > i.MarketReferencePrice.Value * 1.1m) f.Add("abovemarket");
            if (rt != null && rt.N >= 3 && rt.Avg < 3.5) f.Add("lowrating");
            var score = Math.Max(0, 100 - f.Sum(k => Penalty[k]));
            var bandName = !onSale ? "Off sale" : score >= 80 ? "Healthy" : score >= 50 ? "Watch" : "Poor";
            rows.Add(new ProductHealthRow(i.Id, i.Title, i.Category.ToString(), i.SellerId, i.Seller, i.Status.ToString(), i.Visibility.ToString(), i.BookingMode.ToString(), i.Currency,
                i.NetPrice, i.MarketReferencePrice, views, quotes, req, conf, lost, bk?.Revenue ?? 0, views > 0 ? Math.Round(req * 100.0 / views, 1) : null, i.AvailableQuantity, i.TotalQuantity,
                i.EndDate, daysLeft, i.ContentScore, i.TrustHold, rt != null ? Math.Round(rt.Avg, 1) : null, rt?.N ?? 0, last.TryGetValue(i.Id, out var la) ? la : null, score, bandName,
                Flags.Where(x => f.Contains(x.Key)).ToList()));
        }
        var summary = new ProductHealthSummary(rows.Count, rows.Count(r => r.Band == "Healthy"), rows.Count(r => r.Band == "Watch"), rows.Count(r => r.Band == "Poor"), rows.Count(r => r.Band == "Off sale"),
            Flags.ToDictionary(x => x.Key, x => rows.Count(r => r.Flags.Any(y => y.Key == x.Key))), rows.Sum(r => r.Views), rows.Sum(r => r.Requests), rows.Sum(r => r.Confirmed));
        IEnumerable<ProductHealthRow> shown = rows;
        if (!string.IsNullOrWhiteSpace(band)) shown = shown.Where(r => r.Band.Equals(band, StringComparison.OrdinalIgnoreCase));
        if (!string.IsNullOrWhiteSpace(flag)) shown = shown.Where(r => r.Flags.Any(x => x.Key == flag));
        return new ProductHealthDto(summary, shown.OrderBy(r => r.Band == "Off sale" ? 1 : 0).ThenBy(r => r.Score).ThenByDescending(r => r.Views).Take(1000).ToList(), Flags, days);
    }

    public async Task<List<ProductHealthDay>> DaysAsync(int id, int days)
    {
        days = Math.Clamp(days, 7, 90);
        var since = DateTime.UtcNow.Date.AddDays(-days + 1);
        var st = await db.ListingStats.AsNoTracking().Where(s => s.InventoryId == id && s.Day >= since).ToDictionaryAsync(s => s.Day);
        var bk = await db.Bookings.AsNoTracking().Where(b => b.InventoryId == id && b.CreatedAt >= since && b.Source == BookingSource.Network).Select(b => new { b.CreatedAt, b.Status }).ToListAsync();
        return Enumerable.Range(0, days).Select(k => since.AddDays(k)).Select(d => new ProductHealthDay(d, st.GetValueOrDefault(d)?.Views ?? 0, st.GetValueOrDefault(d)?.Quotes ?? 0,
            bk.Count(b => b.CreatedAt.Date == d), bk.Count(b => b.CreatedAt.Date == d && b.Status == BookingStatus.Confirmed))).ToList();
    }
}

[ApiController]
[Route("api/admin/product-health")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class ProductHealthController(ProductHealthService health) : ControllerBase
{
    [HttpGet] public Task<ProductHealthDto> List([FromQuery] int days = 30, [FromQuery] string? category = null, [FromQuery] string? q = null, [FromQuery] string? band = null, [FromQuery] string? flag = null)
        => health.ListAsync(days, category, q, band, flag);
    [HttpGet("{id:int}/days")] public Task<List<ProductHealthDay>> Days(int id, [FromQuery] int days = 30) => health.DaysAsync(id, days);
}
