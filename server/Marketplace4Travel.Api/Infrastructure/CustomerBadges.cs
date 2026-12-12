using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Premium customer badges (owner, 29 Nov 2026: "all the customers we need to serve very good if it's a premium customer, need some badge all
/// level"; chose all three kinds, shown everywhere, support first + alert the account manager). Badges are worked out, not stored:
/// plan (Premium / Premium Plus / Premium Plus API, admin picks which plans), VIP (admin marks by hand with a reason, SiteSettings
/// badge.vip.{id}), Top buyer / Top seller (confirmed bookings in the last N days ≥ admin minimum). "Premium" for service = any badge.
/// Support first: their open support tickets and technical complaints sort to the top of admin's lists and to-do, with a shorter answer
/// target; their account manager is alerted at once. Settings SiteSettings badge.settings (Super admin).
/// </summary>
public record BadgeSettings(bool Enabled = true, bool PlanBadges = true, List<string>? Plans = null, bool Vip = true, bool Top = true, int TopDays = 90,
    int TopBuyerMin = 10, int TopSellerMin = 10, bool ShowToAgencies = true, bool SupportFirst = true, int SupportHours = 4, bool AlertManager = true);
public record VipMark(string Reason, string By, DateTime At);
/// <summary>p = plan key when it carries a badge, v = VIP, b = top buyer, s = top seller, r = VIP reason (admins only).</summary>
public record AgencyBadgeDto(string? P, bool V, bool B, bool S, string? R = null);
public record BadgeMapDto(bool Enabled, Dictionary<int, AgencyBadgeDto> Items);
public record VipRow(int Id, string Name, string Plan, string Reason, string By, DateTime At);
public record BadgeAdminView(BadgeSettings Settings, List<VipRow> Vips, Dictionary<string, int> Counts, List<string> AllPlans);
public record VipRequest(bool Vip, string? Reason);

public class CustomerBadgeService(AppDbContext db, IMemoryCache cache)
{
    public const string Key = "badge.settings";
    public static string VipKey(int id) => $"badge.vip.{id}";
    private const string CacheKey = "badges.map.v1";
    public static readonly string[] DefaultPlans = [nameof(PlanTier.Premium), nameof(PlanTier.PremiumPlus), nameof(PlanTier.PremiumPlusApi)];

    public async Task<BadgeSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        var s = (v != null ? Json.Deserialize<BadgeSettings>(v) : null) ?? new BadgeSettings();
        return s with { Plans = s.Plans ?? [.. DefaultPlans] };
    }

    private async Task PutAsync(string key, string? value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (value == null) { if (row != null) db.SiteSettings.Remove(row); }
        else { if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key }); row.Value = value; }
        await db.SaveChangesAsync();
        cache.Remove(CacheKey);
    }

    /// <summary>Every agency with at least one badge (full detail incl. VIP reasons; trimmed per viewer by the controller). Cached 2 minutes.</summary>
    public async Task<(BadgeSettings S, Dictionary<int, AgencyBadgeDto> Map)> MapAsync()
    {
        if (cache.TryGetValue(CacheKey, out (BadgeSettings, Dictionary<int, AgencyBadgeDto>) hit)) return hit;
        var s = await SettingsAsync();
        var map = new Dictionary<int, AgencyBadgeDto>();
        if (s.Enabled)
        {
            var agencies = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status != AccountStatus.Suspended && !u.Email.EndsWith("@platform.m4t"))
                .Select(u => new { u.Id, u.Plan }).ToListAsync();
            var ids = agencies.Select(a => a.Id).ToHashSet();
            var vips = new Dictionary<int, string>();
            if (s.Vip)
                foreach (var r in await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("badge.vip.")).ToListAsync())
                    if (int.TryParse(r.Key["badge.vip.".Length..], out var id) && Json.Deserialize<VipMark>(r.Value) is { } m) vips[id] = m.Reason;
            HashSet<int> buyers = [], sellers = [];
            if (s.Top)
            {
                var since = DateTime.UtcNow.AddDays(-Math.Clamp(s.TopDays, 7, 365));
                var conf = db.Bookings.AsNoTracking().Where(b => b.Status == BookingStatus.Confirmed && b.ConfirmedAt >= since && b.BuyerId != b.SellerId);
                buyers = (await conf.GroupBy(b => b.BuyerId).Where(g => g.Count() >= Math.Max(1, s.TopBuyerMin)).Select(g => g.Key).ToListAsync()).ToHashSet();
                sellers = (await conf.GroupBy(b => b.SellerId).Where(g => g.Count() >= Math.Max(1, s.TopSellerMin)).Select(g => g.Key).ToListAsync()).ToHashSet();
            }
            foreach (var a in agencies)
            {
                var plan = s.PlanBadges && s.Plans!.Contains(a.Plan.ToString()) ? a.Plan.ToString() : null;
                var vip = vips.TryGetValue(a.Id, out var reason);
                bool tb = buyers.Contains(a.Id), ts = sellers.Contains(a.Id);
                if (plan != null || vip || tb || ts) map[a.Id] = new AgencyBadgeDto(plan, vip, tb, ts, vip ? reason : null);
            }
        }
        var res = (s, map);
        cache.Set(CacheKey, res, TimeSpan.FromMinutes(2));
        return res;
    }

    /// <summary>True when the agency carries any badge (premium service applies).</summary>
    public async Task<bool> IsPremiumAsync(int agencyId) { var (_, m) = await MapAsync(); return m.ContainsKey(agencyId); }

    /// <summary>One short label for texts ("VIP", "Premium Plus", "Top buyer"…), null when none.</summary>
    public static string? Label(AgencyBadgeDto? b) => b == null ? null : b.V ? "VIP" : b.P != null ? b.P switch
    { nameof(PlanTier.PremiumPlusApi) => "Premium Plus API", nameof(PlanTier.PremiumPlus) => "Premium Plus", nameof(PlanTier.Premium) => "Premium", _ => b.P } : b.B ? "Top buyer" : b.S ? "Top seller" : null;

    public async Task<BadgeAdminView> AdminAsync()
    {
        var (s, map) = await MapAsync();
        var rows = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("badge.vip.")).ToListAsync();
        var marks = rows.Select(r => (Id: int.TryParse(r.Key["badge.vip.".Length..], out var id) ? id : 0, M: Json.Deserialize<VipMark>(r.Value))).Where(x => x.Id > 0 && x.M != null).ToList();
        var ids = marks.Select(m => m.Id).ToList();
        var users = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => new { u.AgencyName, u.Plan });
        var vips = marks.Where(m => users.ContainsKey(m.Id)).Select(m => new VipRow(m.Id, users[m.Id].AgencyName, users[m.Id].Plan.ToString(), m.M!.Reason, m.M.By, m.M.At)).OrderBy(v => v.Name).ToList();
        var counts = new Dictionary<string, int>
        {
            ["any"] = map.Count, ["vip"] = map.Values.Count(b => b.V), ["plan"] = map.Values.Count(b => b.P != null),
            ["topBuyer"] = map.Values.Count(b => b.B), ["topSeller"] = map.Values.Count(b => b.S),
        };
        return new BadgeAdminView(s, vips, counts, [.. Enum.GetNames<PlanTier>()]);
    }

    public async Task<BadgeAdminView> SaveAsync(BadgeSettings s)
    {
        var plans = (s.Plans ?? []).Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList();
        s = s with { Plans = plans, TopDays = Math.Clamp(s.TopDays, 7, 365), TopBuyerMin = Math.Clamp(s.TopBuyerMin, 1, 100000), TopSellerMin = Math.Clamp(s.TopSellerMin, 1, 100000),
            SupportHours = Math.Clamp(s.SupportHours, 1, 72) };
        await PutAsync(Key, Json.Serialize(s));
        return await AdminAsync();
    }

    public async Task SetVipAsync(int agencyId, bool vip, string? reason, string by)
    {
        var u = await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == agencyId && x.Role == UserRole.Agent) ?? throw new AppException("Agency not found.", 404);
        if (vip && string.IsNullOrWhiteSpace(reason)) throw new AppException("Write why this agency is VIP (your team sees it).");
        var r = reason?.Trim() ?? "";
        await PutAsync(VipKey(u.Id), vip ? Json.Serialize(new VipMark(r.Length > 300 ? r[..300] : r, by, DateTime.UtcNow)) : null);
    }

    /// <summary>A premium agency raised a support ticket / technical complaint: tell its account manager at once (setting).</summary>
    public async Task AlertManagerAsync(NotificationService notify, int agencyId, string what, string subject, string link)
    {
        var (s, map) = await MapAsync();
        if (!s.AlertManager || !map.TryGetValue(agencyId, out var b)) return;
        var a = await db.Users.AsNoTracking().Where(u => u.Id == agencyId).Select(u => new { u.AgencyName, u.AccountManagerId }).FirstOrDefaultAsync();
        if (a?.AccountManagerId is not { } mgr) return;
        await notify.NotifyAsync(mgr, "manager.premium", $"{Label(b)} agency needs help", $"{a.AgencyName} ({Label(b)}) raised {what}: {subject}. Serve them first.", link);
        await db.SaveChangesAsync(); // the notification is saved with SaveChanges; the ticket path calls this after its own save
    }
}

[ApiController]
[Route("api")]
public class CustomerBadgesController(CustomerBadgeService svc, AppDbContext db) : ControllerBase
{
    /// <summary>The badge map for the screens. Agencies get it only when "show to agencies" is on, never the VIP reasons.</summary>
    [Authorize, HttpGet("badges")]
    public async Task<BadgeMapDto> Map()
    {
        var (s, map) = await svc.MapAsync();
        var admin = User.IsInRole(nameof(UserRole.Admin));
        if (!s.Enabled || (!admin && !s.ShowToAgencies)) return new BadgeMapDto(s.Enabled, []);
        return new BadgeMapDto(true, admin ? map : map.ToDictionary(kv => kv.Key, kv => kv.Value with { R = null }));
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/badges")]
    public Task<BadgeAdminView> Admin() => svc.AdminAsync();

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/badges")]
    public async Task<IActionResult> Save(BadgeSettings s)
    {
        if (await Role() is not (null or AdminRole.SuperAdmin)) return StatusCode(403, new { message = "Only a Super admin can change the badge settings." });
        return Ok(await svc.SaveAsync(s));
    }

    /// <summary>Mark / unmark VIP (Super admin or Support; a reason is required).</summary>
    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/badges/vip/{id:int}")]
    public async Task<IActionResult> Vip(int id, VipRequest r)
    {
        if (await Role() is not (null or AdminRole.SuperAdmin or AdminRole.Support)) return StatusCode(403, new { message = "Only a Super admin or Support admin can mark VIP agencies." });
        var by = await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? "Admin";
        await svc.SetVipAsync(id, r.Vip, r.Reason, by);
        return Ok(new { message = r.Vip ? "Marked VIP" : "VIP removed" });
    }

    private Task<AdminRole?> Role() => db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync();
}
