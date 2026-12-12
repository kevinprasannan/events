using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record BrandLogo(string Id, string Name, string Url, bool BuiltIn = false);
public record BrandView(string ActiveId, string ActiveUrl, List<BrandLogo> Logos, int Max);
public record BrandLogoCreate(string Name, string Url);
public record BrandActive(string Id);

/// <summary>
/// Logo choices (owner, 25 Nov 2026: "add this logo in settings, we will put 5 logos when we demo, they will choose the good one; add the old
/// logo also; I will upload three more"): up to 5 logos (the new MP4 orbit logo and the classic one built in, plus uploads); admin presses
/// "Use this" and every page shows it at once (header, footer, portals, admin; GET /api/public/brand). Settings: SiteSettings brand.logos
/// (uploaded, JSON) and brand.active (id).
/// </summary>
[ApiController]
public class BrandingController(AppDbContext db, AuditService audit) : ControllerBase
{
    public const int Max = 5;
    private const string LogosKey = "brand.logos", ActiveKey = "brand.active";
    public static readonly BrandLogo[] BuiltIn =
    [
        new("tripgaruda", "Garuda wing logo", "/logo.png?v=3", true),
        new("mp4-orbit", "Orbit logo (old)", "/logo-mp4.png", true),
        new("classic", "Classic logo", "/logo-old.png", true),
    ];
    private static string? _cachedUrl;
    /// <summary>The logo in use (for emails); null until a page asked for it once (emails then use /logo.png).</summary>
    public static string? ActiveUrl => _cachedUrl;
    /// <summary>Cluster mode: another server changed the logo.</summary>
    public static void Reset() => _cachedUrl = null;

    private async Task<(List<BrandLogo> Uploaded, string Active)> LoadAsync()
    {
        var rows = await db.SiteSettings.AsNoTracking().Where(s => s.Key == LogosKey || s.Key == ActiveKey).ToDictionaryAsync(s => s.Key, s => s.Value);
        List<BrandLogo> up;
        try { up = rows.TryGetValue(LogosKey, out var j) ? Json.Deserialize<List<BrandLogo>>(j) ?? [] : []; } catch { up = []; }
        return (up, rows.GetValueOrDefault(ActiveKey) ?? BuiltIn[0].Id);
    }
    private async Task<BrandView> ViewAsync()
    {
        var (up, active) = await LoadAsync();
        var all = BuiltIn.Concat(up).ToList();
        var a = all.FirstOrDefault(l => l.Id == active) ?? all[0];
        return new BrandView(a.Id, a.Url, all, Max);
    }
    private async Task SetAsync(string key, string value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = value }); else row.Value = value;
    }

    /// <summary>The logo every page shows (no login).</summary>
    [HttpGet("/api/public/brand"), AllowAnonymous]
    public async Task<object> Public()
    {
        var b = Brand.Current;
        return new { logoUrl = _cachedUrl ??= (await ViewAsync()).ActiveUrl, name = b.Name, shortName = b.ShortName, tagline = b.Tagline, company = Brand.Company,
            taxNumber = b.TaxNumber, address = b.Address, supportEmail = b.SupportEmail, supportPhone = b.SupportPhone, domain = b.Domain, primary = b.Primary, accent = b.Accent,
            planNames = PlanRules.Names.ToDictionary(x => x.Key.ToString(), x => x.Value) };
    }

    [HttpGet("/api/admin/brand"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<BrandView> Get() => ViewAsync();

    [HttpPost("/api/admin/brand/logos"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<BrandView> Add(BrandLogoCreate r)
    {
        var (up, _) = await LoadAsync();
        if (BuiltIn.Length + up.Count >= Max) throw new AppException($"Up to {Max} logos: remove one first.");
        var url = (r.Url ?? "").Trim();
        if (!url.StartsWith("/uploads/") || url.Length > 300) throw new AppException("Upload the logo picture first.");
        var name = string.IsNullOrWhiteSpace(r.Name) ? $"Logo {up.Count + 3}" : r.Name.Trim()[..Math.Min(60, r.Name.Trim().Length)];
        up.Add(new BrandLogo(Guid.NewGuid().ToString("N")[..8], name, url));
        await SetAsync(LogosKey, Json.Serialize(up));
        await db.SaveChangesAsync();
        await audit.LogAsync(AuditCategory.Settings, "brand.logo", $"Logo added: {name}", null, actorRole: "Admin", actorUserId: User.UserId());
        return await ViewAsync();
    }

    [HttpDelete("/api/admin/brand/logos/{id}"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<BrandView> Remove(string id)
    {
        var (up, active) = await LoadAsync();
        var l = up.FirstOrDefault(x => x.Id == id) ?? throw new AppException(BuiltIn.Any(b => b.Id == id) ? "The built-in logos can't be removed." : "Logo not found.");
        if (active == id) throw new AppException("This logo is in use: choose another one first.");
        up.Remove(l);
        await SetAsync(LogosKey, Json.Serialize(up));
        await db.SaveChangesAsync();
        await audit.LogAsync(AuditCategory.Settings, "brand.logo", $"Logo removed: {l.Name}", null, actorRole: "Admin", actorUserId: User.UserId());
        return await ViewAsync();
    }

    [HttpPut("/api/admin/brand/active"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<BrandView> Use(BrandActive r)
    {
        var v = await ViewAsync();
        var l = v.Logos.FirstOrDefault(x => x.Id == r.Id) ?? throw new AppException("Logo not found.");
        await SetAsync(ActiveKey, l.Id);
        await db.SaveChangesAsync();
        _cachedUrl = l.Url;
        await audit.LogAsync(AuditCategory.Settings, "brand.logo", $"Logo changed to {l.Name}", null, AuditSeverity.Warning, actorRole: "Admin", actorUserId: User.UserId());
        return await ViewAsync();
    }
}
