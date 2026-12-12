using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Listing expiry + stop sale before travel (owner, 27 Nov 2026: "if its expired date or near to expiry need alert ..need restrict some date or time
/// before sale..after that alert and remove"; chose admin default per product + seller per listing, alerts N days before (default 7 and 1),
/// expired = off sale (kept, "extend the dates" brings it back), date-wise listings close each date on its own).
/// Cut-off: hours before the travel moment = the travel date at the listing's departure time (flights / buses) or check-in time (hotels), else 00:00,
/// on the seller's clock. 0 hours = no cut-off (the date sells until it has passed, as before).
/// </summary>
public record ExpirySettings(bool Enabled = true, bool AutoExpire = true, List<int>? AlertDays = null, Dictionary<string, int>? CutoffHours = null,
    bool SellerMaySet = true, int MaxSellerHours = 720)
{
    public List<int> Alerts => (AlertDays ?? [7, 1]).Where(d => d is > 0 and <= 90).Distinct().OrderByDescending(d => d).ToList();
    public int CutoffFor(InventoryCategory c) => CutoffHours != null && CutoffHours.TryGetValue(c.ToString(), out var h) ? Math.Clamp(h, 0, 2160) : 0;
}

public record ExpiryRowDto(int Id, string Title, InventoryCategory Category, int SellerId, string Seller, InventoryStatus Status,
    DateTime? LastDate, DateTime? ClosesAt, int CutoffHours, int Available, string State);

public record ExpiryAdminDto(ExpirySettings Settings, bool ConfigOff, List<ExpiryRowDto> Expiring, List<ExpiryRowDto> Expired);

/// <summary>What a listing's booking window needs: its cut-off and the first date still on sale.</summary>
public record StopSaleDto(int Hours, string Source, DateTime? FirstOpenDate, DateTime? LastClosesAt, string Zone);

public class ListingExpiryService(AppDbContext db, IMemoryCache cache, NotificationService notify, IConfiguration config)
{
    public const string SettingsKey = "expiry.settings";
    public const string AttrKey = "stopSaleHours";

    /// <summary>ListingExpiry:Enabled=false (tests/run-suites.sh) switches the whole feature off, whatever the admin saved.</summary>
    public bool ConfigOff => config.GetValue<bool?>("ListingExpiry:Enabled") == false;

    public async Task<ExpirySettings> SettingsAsync()
    {
        if (cache.TryGetValue(SettingsKey, out ExpirySettings? c) && c != null) return c;
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        ExpirySettings s;
        try { s = raw == null ? new ExpirySettings() : Json.Deserialize<ExpirySettings>(raw) ?? new ExpirySettings(); } catch { s = new ExpirySettings(); }
        if (ConfigOff) s = s with { Enabled = false };
        cache.Set(SettingsKey, s, TimeSpan.FromSeconds(30));
        return s;
    }

    public async Task<ExpirySettings> SaveAsync(ExpirySettings u)
    {
        var cut = new Dictionary<string, int>();
        foreach (var c in Enum.GetValues<InventoryCategory>())
            if (u.CutoffHours != null && u.CutoffHours.TryGetValue(c.ToString(), out var h) && h > 0) cut[c.ToString()] = Math.Clamp(h, 0, 2160);
        var s = new ExpirySettings(u.Enabled, u.AutoExpire, (u.AlertDays ?? [7, 1]).Where(d => d is > 0 and <= 90).Distinct().OrderByDescending(d => d).Take(5).ToList(),
            cut, u.SellerMaySet, Math.Clamp(u.MaxSellerHours, 0, 2160));
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SettingsKey, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        cache.Remove(SettingsKey);
        return s;
    }

    // ---------------- Rules ----------------

    private static JsonObject Attrs(Inventory inv)
    {
        try { return JsonNode.Parse(string.IsNullOrWhiteSpace(inv.AttributesJson) ? "{}" : inv.AttributesJson) as JsonObject ?? new JsonObject(); }
        catch { return new JsonObject(); }
    }

    private static string? Attr(Inventory inv, string key) => Attrs(inv)[key]?.ToString();

    /// <summary>The seller's own cut-off on the listing (attribute stopSaleHours; empty = product default).</summary>
    public static int? SellerHours(Inventory inv) => int.TryParse(Attr(inv, AttrKey), out var h) && h >= 0 ? h : null;

    /// <summary>The listing form: an empty / "default" value is removed, a number is kept within 0..max.</summary>
    public static void Normalize(JsonObject attrs, ExpirySettings s)
    {
        var v = attrs[AttrKey]?.ToString();
        if (string.IsNullOrWhiteSpace(v) || !int.TryParse(v, out var h) || h < 0 || !s.SellerMaySet) { attrs.Remove(AttrKey); return; }
        attrs[AttrKey] = Math.Min(h, s.MaxSellerHours > 0 ? s.MaxSellerHours : 2160).ToString();
    }

    public static (int Hours, string Source) Cutoff(Inventory inv, ExpirySettings s) =>
        s.SellerMaySet && SellerHours(inv) is { } h ? (Math.Min(h, s.MaxSellerHours > 0 ? s.MaxSellerHours : 2160), "listing") : (s.CutoffFor(inv.Category), "product");

    /// <summary>The time of day the product starts on its travel date (flights / buses: departure, hotels: check-in), when the listing says.</summary>
    public static TimeSpan? StartTime(Inventory inv)
    {
        var key = inv.Category switch { InventoryCategory.Airline or InventoryCategory.Bus => "departureTime", InventoryCategory.Hotel => "checkInTime", _ => null };
        if (key == null) return null;
        var v = Attr(inv, key)?.Trim();
        if (string.IsNullOrEmpty(v)) return null;
        if (TimeSpan.TryParse(v, out var t) && t >= TimeSpan.Zero && t < TimeSpan.FromDays(1)) return t;
        if (DateTime.TryParse(v, out var d)) return d.TimeOfDay; // "2:30 PM"
        return null;
    }

    private static DateTime ToUtc(DateTime local, string zone)
    {
        try { return TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), AgencyTime.Info(zone)); }
        catch { return DateTime.SpecifyKind(local, DateTimeKind.Utc); }
    }

    /// <summary>When sales for a travel date close (UTC). No cut-off = the start time when known, else the end of that day (seller's clock).</summary>
    public static DateTime ClosesAt(Inventory inv, DateTime day, int hours, string zone)
    {
        var t = StartTime(inv);
        if (hours <= 0) return ToUtc(t is { } st ? day.Date + st : day.Date.AddDays(1), zone);
        return ToUtc(day.Date + (t ?? TimeSpan.Zero), zone).AddHours(-hours);
    }

    private async Task<string> ZoneAsync(int sellerId) =>
        await cache.GetOrCreateAsync($"expiry.zone.{sellerId}", async e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5); return await AgencyTime.ZoneAsync(db, sellerId); }) ?? "Asia/Kolkata";

    /// <summary>The listing that holds the dates (resale copies follow the original listing).</summary>
    private async Task<Inventory> StockAsync(Inventory inv)
    {
        if (inv.RootInventoryId is { } r && r != inv.Id)
            return await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == r) ?? inv;
        return inv;
    }

    /// <summary>A predicate "is this travel date still on sale" for one listing (used on rate calendars and flight search).</summary>
    public async Task<Func<DateTime, bool>> OpenFilterAsync(Inventory stock, DateTime? at = null)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return _ => true;
        var (hours, _) = Cutoff(stock, s);
        if (hours <= 0) return _ => true; // nothing new: the past-date rules stay as they were
        var zone = await ZoneAsync(stock.SellerId);
        var now = at ?? DateTime.UtcNow;
        return d => now < ClosesAt(stock, d, hours, zone);
    }

    public async Task<bool> IsOpenAsync(Inventory inv, DateTime day) => (await OpenFilterAsync(await StockAsync(inv)))(day);

    /// <summary>Refuses a booking / API quote for a date whose sales have closed.</summary>
    public async Task CheckAsync(Inventory inv, DateTime? chosen)
    {
        if (chosen is not { } day) return;
        var s = await SettingsAsync();
        if (!s.Enabled) return;
        var stock = await StockAsync(inv);
        var (hours, _) = Cutoff(stock, s);
        if (hours <= 0) return;
        var zone = await ZoneAsync(stock.SellerId);
        var closes = ClosesAt(stock, day, hours, zone);
        if (DateTime.UtcNow >= closes)
            throw new AppException($"Sales for {day:dd MMM yyyy} closed on {AgencyTime.Format(closes, zone)} {AgencyTime.Short(zone)} time: this listing stops selling {Hours(hours)} before travel. Choose a later date.");
    }

    public static string Hours(int h) => h % 24 == 0 && h >= 24 ? (h == 24 ? "1 day" : $"{h / 24} days") : h == 1 ? "1 hour" : $"{h} hours";

    /// <summary>The last travel date the listing sells (date-wise: its last date with seats; flights: the departure date). Null = no dates, never expires.</summary>
    public async Task<DateTime?> LastDateAsync(Inventory inv)
    {
        if (inv.UseRateCalendar)
        {
            var last = await db.InventoryRates.Where(r => r.InventoryId == inv.Id && !r.IsClosed && r.TotalQuantity > 0).MaxAsync(r => (DateTime?)r.Date);
            return last?.Date;
        }
        if (inv.Category == InventoryCategory.Airline && string.Equals(Attr(inv, "tripType"), "Round trip", StringComparison.OrdinalIgnoreCase))
            return (inv.StartDate ?? inv.EndDate)?.Date;
        return (inv.EndDate ?? inv.StartDate)?.Date;
    }

    /// <summary>For the booking window: the cut-off and the first date still on sale (within the listing's own dates).</summary>
    public async Task<StopSaleDto> ViewAsync(Inventory inv)
    {
        var s = await SettingsAsync();
        var stock = await StockAsync(inv);
        var (hours, source) = s.Enabled ? Cutoff(stock, s) : (0, "off");
        var zone = await ZoneAsync(stock.SellerId);
        DateTime? first = null;
        if (hours > 0)
        {
            var d = AgencyTime.Today(zone);
            for (var k = 0; k < 120 && first == null; k++, d = d.AddDays(1))
                if (DateTime.UtcNow < ClosesAt(stock, d, hours, zone)) first = d;
        }
        var last = await LastDateAsync(stock);
        return new StopSaleDto(hours, source, first, last is { } l ? ClosesAt(stock, l, hours, zone) : null, AgencyTime.Short(zone));
    }

    /// <summary>Back on sale after the seller extended the dates (called when a listing is saved).</summary>
    public async Task ReopenIfExtendedAsync(Inventory inv)
    {
        if (inv.Status != InventoryStatus.Expired || inv.IsResale) return;
        var s = await SettingsAsync();
        var last = await LastDateAsync(inv);
        if (last == null) { inv.Status = InventoryStatus.Active; return; }
        var (hours, _) = Cutoff(inv, s);
        if (DateTime.UtcNow < ClosesAt(inv, last.Value, hours, await ZoneAsync(inv.SellerId)))
            inv.Status = inv.AvailableQuantity > 0 || inv.UseRateCalendar ? InventoryStatus.Active : InventoryStatus.SoldOut;
    }

    // ---------------- Alerts and expiry ----------------

    private IQueryable<Inventory> Own() => db.Inventories.Include(i => i.Seller)
        .Where(i => i.SourceInventoryId == null && i.SupplierConnectionId == null && i.IssuedForId == null);

    private async Task<ExpiryRowDto?> RowAsync(Inventory inv, ExpirySettings s, DateTime now)
    {
        var last = await LastDateAsync(inv);
        if (last == null) return null;
        var (hours, _) = Cutoff(inv, s);
        var closes = ClosesAt(inv, last.Value, hours, AgencyTime.ZoneOf(inv.Seller));
        var state = inv.Status == InventoryStatus.Expired ? "Expired" : now >= closes ? "Closed" : (closes - now).TotalDays <= (s.Alerts.FirstOrDefault() is > 0 and var m ? m : 7) ? "Expiring" : "Ok";
        return new ExpiryRowDto(inv.Id, inv.Title, inv.Category, inv.SellerId, inv.Seller.AgencyName, inv.Status, last, closes, hours, inv.AvailableQuantity, state);
    }

    /// <summary>A seller's listings that stop selling soon (to-do) — or everyone's (admin).</summary>
    public async Task<List<ExpiryRowDto>> ExpiringAsync(int? sellerId = null, DateTime? at = null)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return [];
        var now = at ?? DateTime.UtcNow;
        var horizon = now.Date.AddDays((s.Alerts.FirstOrDefault() is > 0 and var m ? m : 7) + 2);
        var q = Own().Where(i => i.Status == InventoryStatus.Active || i.Status == InventoryStatus.SoldOut || i.Status == InventoryStatus.Paused);
        if (sellerId != null) q = q.Where(i => i.SellerId == sellerId);
        // Rough first cut in SQL (a date near the window or a calendar listing), then the exact rule.
        q = q.Where(i => i.UseRateCalendar || (i.EndDate ?? i.StartDate) <= horizon || i.StartDate <= horizon);
        var rows = new List<ExpiryRowDto>();
        foreach (var inv in await q.AsNoTracking().Take(2000).ToListAsync())
            if (await RowAsync(inv, s, now) is { State: "Expiring" or "Closed" } r) rows.Add(r);
        return rows.OrderBy(r => r.ClosesAt).ToList();
    }

    /// <summary>The job: alerts N days before the last sale time (each once per last date), then Expired + a notice. Returns alerts sent.</summary>
    public async Task<int> RunAsync(DateTime? at = null)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return 0;
        var now = at ?? DateTime.UtcNow;
        var sent = 0;
        var ids = (await ExpiringAsync(null, now)).Select(r => r.Id).ToList();
        foreach (var id in ids)
        {
            var inv = await Own().FirstOrDefaultAsync(i => i.Id == id);
            if (inv == null || await RowAsync(inv, s, now) is not { } r || r.ClosesAt == null) continue;
            var zone = AgencyTime.ZoneOf(inv.Seller);
            var when = $"{AgencyTime.Format(r.ClosesAt.Value, zone)} {AgencyTime.Short(zone)} time";
            var key = $"expiry.sent.{inv.Id}";
            var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
            var stamp = r.ClosesAt.Value.ToString("yyyyMMddHHmm");
            var parts = (row?.Value ?? "").Split('|');
            var done = parts.Length == 2 && parts[0] == stamp ? parts[1].Split(',', StringSplitOptions.RemoveEmptyEntries).ToHashSet() : [];
            var link = $"/app/inventory/{inv.Id}";
            string? step = null;
            if (now >= r.ClosesAt)
            {
                if (s.AutoExpire && inv.Status != InventoryStatus.Expired)
                {
                    inv.Status = InventoryStatus.Expired;
                    inv.UpdatedAt = now;
                    step = "expired";
                    await notify.NotifyAsync(inv.SellerId, "stock.expired", $"Listing expired: {inv.Title}",
                        $"\"{inv.Title}\" stopped selling on {when} and is now off sale (Explore, search, websites and API). Bookings already made are not affected. To sell it again, open it and extend the dates.", link);
                }
                else if (!s.AutoExpire && !done.Contains("closed"))
                {
                    step = "closed";
                    await notify.NotifyAsync(inv.SellerId, "stock.expired", $"Sales closed: {inv.Title}",
                        $"\"{inv.Title}\" stopped selling on {when}: its last date has closed. Extend the dates to keep selling, or take it off sale.", link);
                }
            }
            else
            {
                var left = r.ClosesAt.Value - now;
                var due = s.Alerts.Where(d => left.TotalDays <= d).OrderBy(d => d).FirstOrDefault();
                if (due > 0 && !done.Contains($"d{due}"))
                {
                    step = $"d{due}";
                    foreach (var d in s.Alerts.Where(d => d >= due)) done.Add($"d{d}");
                    var days = Math.Max(0, (int)Math.Floor(left.TotalDays));
                    var unsold = inv.UseRateCalendar ? "" : $" {inv.AvailableQuantity} {inv.Unit}(s) still unsold.";
                    await notify.NotifyAsync(inv.SellerId, "stock.expiring", days == 0 ? $"Stops selling today: {inv.Title}" : $"Stops selling in {days} day(s): {inv.Title}",
                        $"\"{inv.Title}\" stops selling on {when} (last date {r.LastDate:dd MMM yyyy}, cut-off {(r.CutoffHours > 0 ? Hours(r.CutoffHours) + " before travel" : "none")}).{unsold} Extend the dates to keep selling; otherwise it goes off sale then.", link);
                }
            }
            if (step == null) continue;
            done.Add(step);
            var value = $"{stamp}|{string.Join(',', done)}";
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = value }); else row.Value = value;
            await db.SaveChangesAsync();
            sent++;
        }
        return sent;
    }

    public async Task<ExpiryAdminDto> AdminAsync()
    {
        var s = await SettingsAsync();
        var expiring = await ExpiringAsync();
        var since = DateTime.UtcNow.AddDays(-30);
        var expired = new List<ExpiryRowDto>();
        foreach (var inv in await Own().AsNoTracking().Where(i => i.Status == InventoryStatus.Expired && i.UpdatedAt >= since).OrderByDescending(i => i.UpdatedAt).Take(100).ToListAsync())
            if (await RowAsync(inv, s, DateTime.UtcNow) is { } r) expired.Add(r);
        return new ExpiryAdminDto(s, ConfigOff, expiring.Take(200).ToList(), expired);
    }
}

/// <summary>Listing expiry alerts and automatic expiry (every 30 minutes; once-only job in cluster mode).</summary>
public class ListingExpiryJob(IServiceScopeFactory scopes, ILogger<ListingExpiryJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(120), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); var n = await scope.ServiceProvider.GetRequiredService<ListingExpiryService>().RunAsync(); if (n > 0) log.LogInformation("Listing expiry: {Count} alert(s) / expiries", n); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Listing expiry failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(30), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
public class ListingExpiryController(ListingExpiryService svc, AppDbContext db, AuditService audit) : ControllerBase
{
    /// <summary>The listing form: the product defaults and whether the seller may set its own cut-off.</summary>
    [HttpGet("/api/listing-expiry/defaults")]
    public async Task<IActionResult> Defaults()
    {
        var s = await svc.SettingsAsync();
        return Ok(new { s.Enabled, s.SellerMaySet, s.MaxSellerHours, alertDays = s.Alerts,
            cutoffs = Enum.GetValues<InventoryCategory>().ToDictionary(c => c.ToString(), c => s.CutoffFor(c)) });
    }

    /// <summary>The booking window: the cut-off and the first date on sale.</summary>
    [HttpGet("/api/listing-expiry/listing/{id:int}"), AllowAnonymous]
    public async Task<IActionResult> Listing(int id)
    {
        var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == id);
        return inv == null ? NotFound() : Ok(await svc.ViewAsync(inv));
    }

    /// <summary>The seller's listings that stop selling soon or have closed.</summary>
    [HttpGet("/api/listing-expiry/mine")]
    public async Task<List<ExpiryRowDto>> Mine() => await svc.ExpiringAsync(User.UserId());

    [HttpGet("/api/admin/listing-expiry"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<ExpiryAdminDto> Admin() => await svc.AdminAsync();

    [HttpPut("/api/admin/listing-expiry"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Save(ExpirySettings s)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var saved = await svc.SaveAsync(s);
        await audit.LogAsync(AuditCategory.Settings, SettingsKey, "Listing expiry / stop-sale settings changed", null, AuditSeverity.Warning, actorRole: "Admin", actorUserId: User.UserId());
        return Ok(new { message = "Listing expiry settings saved.", settings = saved });
    }

    private const string SettingsKey = ListingExpiryService.SettingsKey;

    /// <summary>Runs the alerts / expiry now (admin; tests pass a time).</summary>
    [HttpPost("/api/admin/listing-expiry/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Run([FromQuery] DateTime? at) => Ok(new { sent = await svc.RunAsync(at), message = "Checked." });
}
