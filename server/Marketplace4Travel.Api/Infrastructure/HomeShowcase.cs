using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Home page showcase (owner, 21 Nov 2026: replace "Sample fares, not a live quote" with real fares from the inventory, refreshed by a job
/// every 6 hours (admin can change), "Today's best deals from our suppliers" from the same data, packages from premium suppliers, and a world
/// map of the network's inventory, counts only). Only sellers who opt in ("Show my fares on the Marketplace4Travel home page") are shown;
/// fares are sorted lowest first; packages come from sellers on the plans admin picks. Visitors read the stored snapshot, filtered at read
/// time by the admin's public rules (What the public sees, public deals mode).
/// </summary>
public class HomeSnapshot
{
    public int Id { get; set; }
    public string Json { get; set; } = "{}";
    public DateTime GeneratedAt { get; set; } = DateTime.UtcNow;
}

public record HomeSettingsDto(bool Enabled, int RefreshHours, int TickerCount, int DealsCount, bool PackagesEnabled, int PackagesCount, List<string> PremiumPlans, bool MapEnabled);
public record HomeTickerDto(string From, string To, string Label, decimal Price, string Currency);
public record HomePackageDto(int Id, InventoryCategory Category, string Title, string? Destination, string? Duration, decimal Price, string Currency, string Unit,
    string? Image, string SellerMarket, bool Featured);
public record HomeMapRowDto(string? Place, string? Country, string Market, InventoryCategory Category, int Count);
public record HomeSnapshotData(List<HomeTickerDto> Ticker, List<PublicDealDto> Deals, List<HomePackageDto> Packages, List<HomeMapRowDto> Map, int Suppliers, int OptedIn);
public record PublicHomeDto(DateTime? UpdatedAt, string DealsMode, List<HomeTickerDto> Ticker, List<PublicDealDto> Deals, List<HomePackageDto> Packages, List<HomeMapRowDto> Map, bool MapOn);
public record HomeStatusDto(HomeSettingsDto Settings, DateTime? UpdatedAt, DateTime? NextAt, int Ticker, int Deals, int Packages, int MapListings, int OptedIn);
public record ShowOnHomeDto(bool ShowOnHome, bool Premium, List<string> PremiumPlans);

public class HomeShowcaseService(AppDbContext db, DealService deals, DealSettings dealSettings, PublicViewService publicView, ILogger<HomeShowcaseService> log)
{
    public const string SettingsKey = "home.showcase";
    public const string OptInMarker = "demo.homeoptin";
    private static readonly InventoryCategory[] PackageCats = [InventoryCategory.Event, InventoryCategory.Holidays, InventoryCategory.Cruise, InventoryCategory.Sightseeing, InventoryCategory.Activity];

    // ---------------- Settings ----------------
    public async Task<HomeSettingsDto> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        var d = new HomeSettingsDto(true, 6, 8, 8, true, 6, [nameof(PlanTier.PremiumPlus), nameof(PlanTier.PremiumPlusApi)], true);
        return raw == null ? d : Json.Deserialize<HomeSettingsDto>(raw) ?? d;
    }

    public async Task<HomeSettingsDto> SaveSettingsAsync(HomeSettingsDto s)
    {
        if (s.RefreshHours is < 1 or > 168) throw new AppException("Refresh every 1 to 168 hours.");
        if (s.TickerCount is < 0 or > 20 || s.DealsCount is < 0 or > 24 || s.PackagesCount is < 0 or > 24) throw new AppException("Show up to 20 fares in the strip and 24 deals or packages.");
        var plans = (s.PremiumPlans ?? []).Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList();
        var clean = s with { PremiumPlans = plans };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SettingsKey, Value = Json.Serialize(clean) });
        else row.Value = Json.Serialize(clean);
        await db.SaveChangesAsync();
        return clean;
    }

    // ---------------- Build (the job, every N hours) ----------------
    public async Task<bool> DueAsync()
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return false;
        var at = await db.HomeSnapshots.AsNoTracking().OrderByDescending(x => x.Id).Select(x => (DateTime?)x.GeneratedAt).FirstOrDefaultAsync();
        return at == null || at < DateTime.UtcNow.AddHours(-s.RefreshHours);
    }

    public async Task<HomeSnapshotData> BuildAsync()
    {
        var s = await SettingsAsync();
        var today = DateTime.UtcNow.Date;
        var premium = s.PremiumPlans.Select(p => Enum.Parse<PlanTier>(p)).ToList();
        // Open marketplace stock from sellers who opted in: the same rules as public deals (active, on sale, not held by the trust gate).
        var pool = await db.Inventories.AsNoTracking().Include(i => i.Seller)
            .Where(i => Products.On.Contains(i.Category))
            .Where(i => i.Status == InventoryStatus.Active && i.Visibility == Visibility.Marketplace && i.AdvertiseDeal && !i.TrustHold && i.SourceInventoryId == null
                        && i.SupplierConnectionId == null && i.AvailableQuantity > 0 && i.Seller.Status == AccountStatus.Active && i.Seller.ShowOnHome
                        && (i.UseRateCalendar ? i.EndDate == null || i.EndDate >= today : i.StartDate == null || i.StartDate >= today))
            .OrderByDescending(i => i.Id).Take(2000).ToListAsync();
        decimal Open(Inventory i) => i.TierPrice(CustomerTier.Open, i.NetPrice);

        // Fare strip: the lowest open fare per flight route, lowest first.
        var ticker = pool.Where(i => i.Category == InventoryCategory.Airline && FlightService.Code(i.Origin) != null && FlightService.Code(i.Destination) != null && Open(i) > 0)
            .GroupBy(i => (FlightService.Code(i.Origin), FlightService.Code(i.Destination), i.Currency))
            .Select(g => g.OrderBy(Open).First())
            .OrderBy(i => i.Currency == "INR" ? 0 : 1).ThenBy(Open)
            .Take(s.TickerCount)
            .Select(i => new HomeTickerDto(FlightService.Code(i.Origin)!, FlightService.Code(i.Destination)!, FareLabel(i), Open(i), i.Currency)).ToList();

        // Best deals: the lowest offer per route (not packages, which have their own section), lowest fare first.
        var dealList = await deals.SnapshotDealsAsync(pool.Where(i => !PackageCats.Contains(i.Category)).ToList(), 24);

        // Packages: sellers on the premium plans (admin), featured first, then the lowest price.
        // Mixed product types (holidays, cruises, sightseeing, activities in turn), each featured first and then cheapest first.
        var packages = pool.Where(i => PackageCats.Contains(i.Category) && premium.Contains(i.Seller.Plan) && Open(i) > 0)
            .GroupBy(i => i.Category)
            .SelectMany(g => g.OrderByDescending(i => i.FeaturedUntil > DateTime.UtcNow).ThenBy(i => i.Currency == "INR" ? 0 : 1).ThenBy(Open).Select((i, rank) => (i, rank)))
            .OrderBy(x => x.rank).ThenBy(x => Array.IndexOf(PackageCats, x.i.Category)).Select(x => x.i)
            .Take(24).Select(i => new HomePackageDto(i.Id, i.Category, i.Title, Clean(i.Destination) ?? Clean(i.Origin), Duration(i), Open(i), i.Currency, i.Unit,
                Json.Deserialize<List<string>>(i.ImagesJson)?.FirstOrDefault(), i.Seller.MarketCode, i.FeaturedUntil > DateTime.UtcNow)).ToList();

        // Map: every active open-marketplace listing in the network, counted per place (no names, no prices).
        var mapRows = await db.Inventories.AsNoTracking()
            .Where(i => Products.On.Contains(i.Category))
            .Where(i => i.Status == InventoryStatus.Active && i.Visibility == Visibility.Marketplace && i.SourceInventoryId == null && i.SupplierConnectionId == null && !i.TrustHold)
            .Select(i => new { i.Category, i.Origin, i.Destination, i.VisaJson, i.AttributesJson, Market = i.Seller.MarketCode }).ToListAsync();
        var map = mapRows.Select(r =>
        {
            string? place = null, country = null;
            if (r.Category == InventoryCategory.Visa) country = Visas.Parse(r.VisaJson)?.Country ?? r.Origin;
            else if (r.Category is InventoryCategory.Holidays or InventoryCategory.Cruise) place = Clean(r.Destination) ?? Clean(r.Origin);
            else place = Clean(r.Origin) ?? Clean(r.Destination);
            return (place, country, r.Market, r.Category);
        }).GroupBy(x => x).Select(g => new HomeMapRowDto(g.Key.place, g.Key.country, g.Key.Market, g.Key.Category, g.Count())).OrderByDescending(x => x.Count).ToList();

        var data = new HomeSnapshotData(ticker, dealList, packages, map, pool.Select(i => i.SellerId).Distinct().Count(), await db.Users.CountAsync(u => u.ShowOnHome));
        var row = await db.HomeSnapshots.OrderByDescending(x => x.Id).FirstOrDefaultAsync();
        if (row == null) db.HomeSnapshots.Add(row = new HomeSnapshot());
        row.Json = Json.Serialize(data); row.GeneratedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        log.LogInformation("Home showcase refreshed: {Ticker} fares, {Deals} deals, {Packages} packages, {Map} map rows", ticker.Count, dealList.Count, packages.Count, map.Count);
        return data;
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : System.Text.RegularExpressions.Regex.Replace(s, @"\s*\([^)]*\)", "").Split('→', '|', ',')[0].Trim();

    private static string FareLabel(Inventory i)
    {
        var a = Json.ParseObject(i.AttributesJson) as System.Text.Json.Nodes.JsonObject;
        var fare = a?["fareType"]?.ToString();
        return string.IsNullOrWhiteSpace(fare) ? "Special fare" : fare.Contains("series", StringComparison.OrdinalIgnoreCase) ? "Series fare" : fare;
    }

    private static string? Duration(Inventory i)
    {
        var p = Packages.Parse(i.PackageJson);
        if (p?.Nights is > 0) return $"{p.Nights}N/{p.Days ?? p.Nights + 1}D";
        var a = Json.ParseObject(i.AttributesJson) as System.Text.Json.Nodes.JsonObject;
        return a?["duration"]?.ToString() is { Length: > 0 } d ? d : null;
    }

    private async Task<(DateTime? At, HomeSnapshotData? Data)> SnapshotAsync()
    {
        var row = await db.HomeSnapshots.AsNoTracking().OrderByDescending(x => x.Id).FirstOrDefaultAsync();
        return row == null ? (null, null) : (row.GeneratedAt, Json.Deserialize<HomeSnapshotData>(row.Json));
    }

    // ---------------- Visitors ----------------
    /// <summary>The snapshot as visitors may see it now: categories closed to the public and the admin's deals mode applied at read time.</summary>
    public async Task<PublicHomeDto> PublicAsync()
    {
        var s = await SettingsAsync();
        var (at, data) = await SnapshotAsync();
        var mode = (await dealSettings.GetAsync()).PublicMode;
        if (!s.Enabled || data == null) return new PublicHomeDto(at, mode.ToString(), [], [], [], [], false);
        var view = await publicView.GetAsync();
        var closed = view.Categories.Where(c => c.Mode == PublicViewMode.Off).Select(c => c.Category).ToHashSet();
        var prices = mode == PublicDealsMode.Prices;
        var ticker = prices && !closed.Contains(InventoryCategory.Airline) ? data.Ticker.Take(s.TickerCount).ToList() : [];
        var dealsOut = mode == PublicDealsMode.Off ? [] : data.Deals.Where(d => !closed.Contains(d.Category)).Take(Math.Min(s.DealsCount, view.DealsOnHome))
            .Select(d => prices ? d : d with { Price = null, MarketPrice = null, Savings = null }).ToList();
        var packages = s.PackagesEnabled ? data.Packages.Where(p => !closed.Contains(p.Category)).Take(s.PackagesCount)
            .Select(p => prices ? p : p with { Price = 0 }).ToList() : [];
        return new PublicHomeDto(at, mode.ToString(), ticker, dealsOut, packages, s.MapEnabled ? data.Map : [], s.MapEnabled);
    }

    // ---------------- Admin ----------------
    public async Task<HomeStatusDto> StatusAsync()
    {
        var s = await SettingsAsync();
        var (at, data) = await SnapshotAsync();
        return new HomeStatusDto(s, at, at?.AddHours(s.RefreshHours), data?.Ticker.Count ?? 0, data?.Deals.Count ?? 0, data?.Packages.Count ?? 0,
            data?.Map.Sum(m => m.Count) ?? 0, await db.Users.CountAsync(u => u.ShowOnHome));
    }

    // ---------------- Sellers ----------------
    public async Task<ShowOnHomeDto> ShowOnHomeAsync(int userId)
    {
        var s = await SettingsAsync();
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        return new ShowOnHomeDto(u.ShowOnHome, s.PremiumPlans.Contains(u.Plan.ToString()), s.PremiumPlans);
    }

    public async Task<ShowOnHomeDto> SetShowOnHomeAsync(int userId, bool on)
    {
        var u = await db.Users.FirstAsync(x => x.Id == userId);
        u.ShowOnHome = on;
        await db.SaveChangesAsync();
        return await ShowOnHomeAsync(userId);
    }

    /// <summary>Test servers: the demo, showcase and test agencies show their fares on the home page (once per database), then a fresh snapshot.</summary>
    public static async Task<bool> SampleOptInDoneAsync(AppDbContext db) => await db.SiteSettings.AnyAsync(s => s.Key == OptInMarker);

    public async Task SampleOptInAsync()
    {
        var users = await db.Users.Where(u => u.Role == UserRole.Agent && (u.Email.EndsWith("@demo.m4t") || u.Email.EndsWith(ShowcaseData.Domain) || u.Email.StartsWith("test.") && u.Email.EndsWith("@test.m4t"))).ToListAsync();
        foreach (var u in users) u.ShowOnHome = true;
        db.SiteSettings.Add(new SiteSetting { Key = OptInMarker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
        await BuildAsync();
    }
}

/// <summary>Refreshes the home page snapshot when it is older than the admin's "every N hours" (checks every 5 minutes).</summary>
public class HomeShowcaseJob(IServiceScopeFactory scopes, ILogger<HomeShowcaseJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(30), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var svc = scope.ServiceProvider.GetRequiredService<HomeShowcaseService>();
                if (await svc.DueAsync()) await svc.BuildAsync();
            }
            catch (Exception e) { log.LogWarning(e, "Home showcase refresh failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { break; }
        }
    }
}

[ApiController]
public class HomeShowcaseController(HomeShowcaseService svc) : ControllerBase
{
    [HttpGet("api/public/home"), AllowAnonymous] public Task<PublicHomeDto> Public() => svc.PublicAsync();

    [HttpGet("api/account/show-on-home"), Authorize] public Task<ShowOnHomeDto> Mine() => svc.ShowOnHomeAsync(User.UserId());
    [HttpPut("api/account/show-on-home"), Authorize] public Task<ShowOnHomeDto> Set([FromBody] ShowOnHomeDto r) => svc.SetShowOnHomeAsync(User.UserId(), r.ShowOnHome);

    [HttpGet("api/admin/home-showcase"), Authorize(Roles = nameof(UserRole.Admin))] public Task<HomeStatusDto> Status() => svc.StatusAsync();
    [HttpPut("api/admin/home-showcase"), Authorize(Roles = nameof(UserRole.Admin))] public Task<HomeSettingsDto> Save(HomeSettingsDto s) => svc.SaveSettingsAsync(s);
    [HttpPost("api/admin/home-showcase/refresh"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<HomeStatusDto> Refresh() { await svc.BuildAsync(); return await svc.StatusAsync(); }
}
