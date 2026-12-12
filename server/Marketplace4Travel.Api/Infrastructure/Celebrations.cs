using System.Globalization;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

// Celebrations (owner, 27 Nov 2026: "any sales high some celebration .. new regional supplier / buyer came one celebration or indication ..
// if both means one celebration .. new supplier ruling kingdom idea animation"; chose MP4 admin + agencies, record day + sudden peak + big booking +
// milestones, new region = first from a city / state / country (bigger for a new country), the kingdom animation = flag on the map + castle + crown).
// Nothing is stored per event: they are worked out from bookings and agencies (last N days), each with a stable id; the browser remembers which
// ones a person has seen and shows everything new as ONE celebration.

public record CelebrateSettings
{
    public bool Enabled { get; init; } = true;
    public bool ForAdmins { get; init; } = true;
    public bool ForAgencies { get; init; } = true;
    public bool RecordDay { get; init; } = true;
    public bool Peak { get; init; } = true;
    public bool BigBooking { get; init; } = true;
    public bool Milestones { get; init; } = true;
    public bool NewRegion { get; init; } = true;
    /// <summary>A single confirmed booking at or over this amount is a "big booking" (per currency).</summary>
    public Dictionary<string, decimal> BigAmounts { get; init; } = new() { ["INR"] = 100000, ["AED"] = 5000, ["USD"] = 1500 };
    /// <summary>How long an event stays new (days).</summary>
    public int Days { get; init; } = 3;
}
public record CelebrationRegion(string Level, string Name, string? City, string? State, string Country);
public record CelebrationDto(string Id, string Kind, string Title, string Text, DateTime At, CelebrationRegion? Region = null, string? Agency = null, string? Link = null);
public record CelebrationsDto(List<CelebrationDto> Events, bool Enabled);

public class CelebrationService(AppDbContext db, SalesPulseService pulse, IMemoryCache cache)
{
    public const string Key = "celebrate.settings";
    /// <summary>Bumped on save so the 5-minute cache never shows old settings.</summary>
    private static int version;
    private static readonly int[] CountSteps = [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
    private static readonly Dictionary<string, decimal[]> MonthSteps = new()
    {
        ["INR"] = [100000, 500000, 1000000, 2500000, 5000000, 10000000, 50000000, 100000000],
        ["AED"] = [10000, 50000, 100000, 250000, 500000, 1000000, 5000000],
        ["USD"] = [5000, 10000, 50000, 100000, 250000, 1000000, 5000000],
    };

    public async Task<CelebrateSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new() : Json.Deserialize<CelebrateSettings>(raw) ?? new(); } catch { return new(); }
    }

    public async Task<CelebrateSettings> SaveAsync(CelebrateSettings s)
    {
        if (s.Days is < 1 or > 14) throw new AppException("Keep celebrations 1 to 14 days.");
        if (s.BigAmounts.Any(kv => kv.Value <= 0)) throw new AppException("Big-booking amounts must be more than 0.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        Interlocked.Increment(ref version);
        return s;
    }

    private static string Money(string cur, decimal v) => cur switch
    {
        "INR" => "₹" + v.ToString("#,##,##0", CultureInfo.GetCultureInfo("en-IN")),
        _ => $"{cur} {v.ToString("N0", CultureInfo.InvariantCulture)}",
    };
    private static string Short(string cur, decimal v) => cur == "INR"
        ? v >= 10000000 ? $"₹{v / 10000000:0.#} crore" : v >= 100000 ? $"₹{v / 100000:0.#} lakh" : Money(cur, v)
        : v >= 1000000 ? $"{cur} {v / 1000000:0.#} million" : Money(cur, v);

    /// <summary>The state of a known city (from the place list), else null.</summary>
    public static string? StateOf(string? city, string? country)
    {
        if (string.IsNullOrWhiteSpace(city)) return null;
        foreach (var c in Places.Tree.Where(c => country == null || c.Name.Equals(country, StringComparison.OrdinalIgnoreCase)))
            foreach (var s in c.States)
                if (s.Cities.Any(x => x.Equals(city.Trim(), StringComparison.OrdinalIgnoreCase))) return s.Name;
        return null;
    }

    private sealed record Ag(int Id, string Name, string City, string Country, DateTime At, bool Seller)
    {
        public string? State => StateOf(City, Country);
    }

    /// <summary>The level of "new" for an agency against the earlier ones: country, else state, else city; null = not new.</summary>
    private static CelebrationRegion? NewRegion(Ag a, IEnumerable<Ag> earlier)
    {
        var e = earlier.ToList();
        bool Same(string? x, string? y) => !string.IsNullOrWhiteSpace(x) && x.Trim().Equals(y?.Trim(), StringComparison.OrdinalIgnoreCase);
        if (!e.Any(x => Same(x.Country, a.Country))) return new("country", a.Country, a.City, a.State, a.Country);
        if (a.State != null && !e.Any(x => Same(x.State, a.State) && Same(x.Country, a.Country))) return new("state", a.State, a.City, a.State, a.Country);
        if (!string.IsNullOrWhiteSpace(a.City) && !e.Any(x => Same(x.City, a.City) && Same(x.Country, a.Country))) return new("city", a.City, a.City, a.State, a.Country);
        return null;
    }
    private static string Where(CelebrationRegion r)
    {
        string Join(params string?[] p) => string.Join(", ", p.Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!.Trim()).Distinct(StringComparer.OrdinalIgnoreCase));
        return r.Level switch
        {
            "country" => $"{Join(r.City, r.Country)} (a new country for {Brand.Name})",
            "state" => $"{Join(r.City, r.State)} (a new state)",
            _ => Join(r.City, r.State),
        };
    }

    /// <summary>What to celebrate now for MP4 admin (agencyId null) or one agency. Cached 5 minutes per viewer.</summary>
    public async Task<CelebrationsDto> ForAsync(int? agencyId, string zone, DateTime? at = null)
    {
        var s = await SettingsAsync();
        if (!s.Enabled || (agencyId == null ? !s.ForAdmins : !s.ForAgencies)) return new([], false);
        if (at != null) return new(await BuildAsync(s, agencyId, zone, at.Value), true);
        return (await cache.GetOrCreateAsync($"celebrate.{version}.{agencyId ?? 0}", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5);
            return new CelebrationsDto(await BuildAsync(s, agencyId, zone, DateTime.UtcNow), true);
        }))!;
    }

    private async Task<List<CelebrationDto>> BuildAsync(CelebrateSettings s, int? agencyId, string zone, DateTime now)
    {
        var list = new List<CelebrationDto>();
        var tz = AgencyTime.Info(zone);
        var local = TimeZoneInfo.ConvertTimeFromUtc(now, tz);
        var since = now.AddDays(-s.Days);
        var admin = agencyId == null;
        var link = admin ? "/admin/sales-pulse" : "/app/sales-pulse";

        // ---- Sales high: record day, sudden peak (from Sales pulse) ----
        if (s.RecordDay || s.Peak)
        {
            try
            {
                var r = await pulse.ReportAsync(new SalesPulseService.Viewer(admin ? "admin" : "sell", agencyId ?? 0, zone), null, SalesPulseService.All, null, forAlerts: true);
                var dayKey = local.ToString("yyyy-MM-dd");
                var pastDays = r.Days.Count(d => d.Day < local.Date && d.Value > 0);
                if (s.RecordDay && r.TodayValue > 0 && r.Record > 0 && r.TodayValue > r.Record && pastDays >= 7)
                    list.Add(new($"record:{dayKey}:{r.Currency}", "record", "Record day!", $"{Money(r.Currency, r.TodayValue)} confirmed today: the best day so far (the previous best was {Money(r.Currency, r.Record)}).", now, Link: link));
                if (s.Peak && r.Changes.FirstOrDefault(c => c.Kind == "peak" && c.Level == "today") is { } pk)
                    list.Add(new($"peak:{dayKey}:{r.Currency}", "peak", "Sudden peak in sales", pk.Text, now, Link: link));
            }
            catch (AppException) { /* no sales screen for this agency (plan) */ }
        }

        // ---- Big bookings and milestones ----
        var conf = db.Bookings.AsNoTracking().Where(b => b.Status == BookingStatus.Confirmed && b.ConfirmedAt != null);
        conf = admin ? conf.Where(b => b.Source == BookingSource.Network) : conf.Where(b => b.SellerId == agencyId);
        if (s.BigBooking)
        {
            var big = await conf.Where(b => b.ConfirmedAt >= since).OrderByDescending(b => b.TotalAmount)
                .Select(b => new { b.Id, b.Reference, b.TotalAmount, b.Currency, b.ConfirmedAt, Title = b.Inventory.Title, Seller = b.Seller.AgencyName, Buyer = b.Buyer.AgencyName }).Take(200).ToListAsync();
            foreach (var b in big.Where(b => s.BigAmounts.TryGetValue(b.Currency, out var min) && b.TotalAmount >= min).Take(5))
                list.Add(new($"big:{b.Id}", "big", "Big booking!", admin ? $"{Money(b.Currency, b.TotalAmount)} confirmed: {b.Title} ({b.Seller} → {b.Buyer}, {b.Reference})."
                    : $"{Money(b.Currency, b.TotalAmount)} confirmed: {b.Title} for {b.Buyer} ({b.Reference}).", b.ConfirmedAt!.Value, Link: admin ? "/admin/bookings" : $"/app/sales?booking={b.Id}"));
        }
        if (s.Milestones)
        {
            var total = await conf.CountAsync();
            var before = await conf.CountAsync(b => b.ConfirmedAt < since);
            foreach (var m in CountSteps.Where(m => total >= m && before < m).TakeLast(1))
                list.Add(new($"ms:count:{m}", "milestone", $"{m.ToString("N0", CultureInfo.InvariantCulture)} bookings!", admin ? $"{Brand.Name} has passed {m:N0} confirmed bookings between agencies." : $"You have passed {m:N0} confirmed sales.", now, Link: link));
            var monthStart = TimeZoneInfo.ConvertTimeToUtc(new DateTime(local.Year, local.Month, 1), tz);
            var month = await conf.Where(b => b.ConfirmedAt >= monthStart).Select(b => new { b.Currency, b.TotalAmount, b.ConfirmedAt }).ToListAsync();
            foreach (var g in month.GroupBy(x => x.Currency))
            {
                if (!MonthSteps.TryGetValue(g.Key, out var steps)) continue;
                var nowV = g.Sum(x => x.TotalAmount); var beforeV = g.Where(x => x.ConfirmedAt < since).Sum(x => x.TotalAmount);
                foreach (var m in steps.Where(m => nowV >= m && beforeV < m).TakeLast(1))
                    list.Add(new($"ms:month:{local:yyyy-MM}:{g.Key}:{m}", "milestone", $"{Short(g.Key, m)} this month!", admin ? $"Confirmed sales on {Brand.Name} this month passed {Short(g.Key, m)} ({Money(g.Key, nowV)} so far)." : $"Your confirmed sales this month passed {Short(g.Key, m)} ({Money(g.Key, nowV)} so far).", now, Link: link));
            }
        }

        // ---- New regions ----
        if (s.NewRegion)
        {
            if (admin)
            {
                var ags = (await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active).OrderBy(u => u.CreatedAt).ThenBy(u => u.Id)
                    .Select(u => new { u.Id, u.AgencyName, u.City, u.Country, u.CreatedAt, u.Plan }).ToListAsync())
                    .Select(u => new Ag(u.Id, u.AgencyName, u.City, u.Country, u.CreatedAt, u.Plan >= PlanTier.BasicPlus)).ToList();
                foreach (var a in ags.Where(a => a.At >= since))
                {
                    var earlier = ags.Where(x => x.Seller == a.Seller && (x.At < a.At || (x.At == a.At && x.Id < a.Id)));
                    if (NewRegion(a, earlier) is not { } reg) continue;
                    // Owner, 28 Nov 2026: the region is the news ("new city open", "new travel arrival"), the agency comes second.
                    list.Add(a.Seller
                        ? new($"supplier:{a.Id}", "newSupplier", $"New {reg.Level} open: {reg.Name}!", $"{a.Name} is the first supplier from {Where(reg)}.", a.At, reg, a.Name, $"/admin/users?q={Uri.EscapeDataString(a.Name)}")
                        : new($"buyer:{a.Id}", "newBuyer", $"New travel arrival from {reg.Name}!", $"{a.Name} is the first buyer from {Where(reg)}.", a.At, reg, a.Name, $"/admin/users?q={Uri.EscapeDataString(a.Name)}"));
                }
            }
            else
            {
                // A buyer from a region new to this agency books with it (first confirmed sale to an agency from that country / state / city).
                var sales = await db.Bookings.AsNoTracking().Where(b => b.SellerId == agencyId && b.BuyerId != agencyId && b.Status == BookingStatus.Confirmed && b.ConfirmedAt != null)
                    .OrderBy(b => b.ConfirmedAt).Select(b => new { b.BuyerId, b.ConfirmedAt, b.Buyer.AgencyName, b.Buyer.City, b.Buyer.Country }).ToListAsync();
                var firsts = sales.GroupBy(x => x.BuyerId).Select(g => g.First()).OrderBy(x => x.ConfirmedAt).Select(x => new Ag(x.BuyerId, x.AgencyName, x.City, x.Country, x.ConfirmedAt!.Value, false)).ToList();
                foreach (var a in firsts.Where(a => a.At >= since))
                    if (NewRegion(a, firsts.Where(x => x.At < a.At)) is { } reg && firsts.Count > 1)
                        list.Add(new($"mybuyer:{a.Id}", "newBuyer", $"New {reg.Level} open for you: {reg.Name}!", $"{a.Name} from {Where(reg).Replace($" for {Brand.Name}", " for you")} made its first booking with you.", a.At, reg, a.Name, "/app/sales"));
            }
        }
        // Each side keeps its place: at most 12 new-region events (newest first, suppliers first) and 8 sales events.
        var regions = list.Where(x => x.Kind is "newSupplier" or "newBuyer").OrderByDescending(x => x.Kind == "newSupplier").ThenByDescending(x => x.At).Take(12);
        var salesEv = list.Where(x => x.Kind is not ("newSupplier" or "newBuyer")).OrderByDescending(x => x.At).Take(8);
        return regions.Concat(salesEv).ToList();
    }
}

[ApiController]
[Authorize]
public class CelebrationsController(CelebrationService svc, AppDbContext db) : ControllerBase
{
    /// <summary>What to celebrate for whoever asks: MP4 admins the platform, an agency (and its staff logins) its own business.</summary>
    [HttpGet("api/celebrations")]
    public async Task<CelebrationsDto> Get()
    {
        if (User.IsInRole(nameof(UserRole.Admin))) return await svc.ForAsync(null, "Asia/Kolkata");
        if (!User.IsInRole(nameof(UserRole.Agent))) return new([], false);
        return await svc.ForAsync(User.UserId(), await AgencyTime.WorkZoneAsync(db, User.UserId(), User.StaffId()));
    }

    [HttpGet("api/admin/celebrations"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> Settings([FromQuery] DateTime? at, [FromQuery] int? agencyId) => new
    {
        settings = await svc.SettingsAsync(),
        preview = (await svc.ForAsync(agencyId, agencyId == null ? "Asia/Kolkata" : await AgencyTime.ZoneAsync(db, agencyId.Value), at ?? DateTime.UtcNow)).Events,
    };

    [HttpPut("api/admin/celebrations"), Authorize(Roles = nameof(UserRole.Admin))]
    /// <summary>Saving: the admin role gate lets only a Super admin change settings like these.</summary>
    public Task<CelebrateSettings> Save(CelebrateSettings s) => svc.SaveAsync(s);
}
