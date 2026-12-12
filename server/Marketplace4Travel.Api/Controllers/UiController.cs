using Marketplace4Travel.Api.Infrastructure;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>
/// Appearance of the agent / admin portal (owner, 21 Nov 2026: "horizontal menu layout", then "Menu layout for everyone need in
/// setting Appearance ... with font multiple choose"; chose menu layout, font + text size, density + theme colour + light / dark,
/// admin default + each user's own choice). Admin sets the defaults here; each person can change them for themselves (kept in their browser).
/// </summary>
[ApiController]
[Authorize]
[Route("api/ui")]
public class UiController(AppDbContext db) : ControllerBase
{
    public const string MenuKey = "ui.menuLayout";
    public record UiSettingsDto(string MenuLayout, string Font = "outfit", string Size = "normal", string Density = "comfortable", string Theme = "garuda", string Mode = "light",
        string Buy = "sky", string Sell = "emerald", string Pay = "orange", string Receive = "teal", string SideButtons = "on", string TripTemplate = "2", string SearchLook = "2", string Model = "1", string PublicModel = "1", string SiteModel = "1", string Arrow = "on",
        string Motion = "on", string CeleSales = "on", string CeleRegion = "on", string CeleTarget = "on");

    public static readonly string[] Fonts = ["outfit", "jakarta", "inter", "poppins", "roboto", "open-sans", "lato", "nunito", "montserrat", "noto-sans", "source-sans", "system"];
    public static readonly string[] Sizes = ["small", "normal", "large", "xlarge"];
    public static readonly string[] Densities = ["compact", "comfortable", "spacious"];
    public static readonly string[] Themes = ["garuda", "purple", "blue", "teal", "green", "maroon", "orange", "charcoal"];
    public static readonly string[] Modes = ["light", "dark", "system"];
    /// <summary>Colours for Buying / Selling and Paying / Receiving (client: MenuLayout.SIDE_COLORS).</summary>
    public static readonly string[] SideColors = ["sky", "emerald", "orange", "teal", "indigo", "violet", "rose", "amber", "cyan", "lime", "pink", "slate"];

    private static readonly (string Key, string[] Allowed, string Default)[] Fields =
    [
        (MenuKey, ["top", "side"], "side"), ("ui.font", Fonts, "outfit"), ("ui.size", Sizes, "normal"),
        ("ui.density", Densities, "comfortable"), ("ui.theme", Themes, "garuda"), ("ui.mode", Modes, "light"),
        ("ui.side.buy", SideColors, "sky"), ("ui.side.sell", SideColors, "emerald"), ("ui.side.pay", SideColors, "orange"), ("ui.side.receive", SideColors, "teal"),
        // Buttons in the Buy / Sell colour (owner, 25 Nov 2026): main buttons and the selected tab follow the page colour.
        ("ui.side.buttons", ["on", "off"], "on"),
        // Trip pages (holidays / sightseeing / activities; owner, 27 Nov 2026): Template 1 Classic, Template 2 Showcase.
        ("ui.tripTemplate", ["1", "2"], "2"),
        // Search results look (27 Nov 2026): 1 Classic, 2 Showcase.
        ("ui.searchLook", ["1", "2"], "2"),
        // Design model of every portal / admin screen (27 Nov 2026): 1 Classic, 2 Studio.
        ("ui.model", ["1", "2"], "1"),
        // The MP4 public website (27 Nov 2026): 1 Classic, 2 Studio.
        ("ui.publicModel", ["1", "2"], "1"),
        // Agency websites (27 Nov 2026): the default design for agencies that haven't chosen; 1 Classic, 2 Studio.
        ("ui.siteModel", ["1", "2"], "1"),
        // Arjuna's arrow on page titles and the active menu item in Model 2 · Studio (owner, 8 Dec 2026: on / off).
        ("ui.arrow", ["on", "off"], "on"),
        // Animations & celebrations (owner, 8 Dec 2026: "not only arrow, high sales ... all need to switch on off, new customer"):
        // every animation on the portal / admin screens, and the automatic pop-ups for sales highs, new regions / customers and targets achieved.
        ("ui.motion", ["on", "off"], "on"), ("ui.cele.sales", ["on", "off"], "on"), ("ui.cele.region", ["on", "off"], "on"), ("ui.cele.target", ["on", "off"], "on"),
    ];

    [HttpGet]
    public async Task<UiSettingsDto> Get()
    {
        var keys = Fields.Select(f => f.Key).ToList();
        var rows = await db.SiteSettings.AsNoTracking().Where(s => keys.Contains(s.Key)).ToDictionaryAsync(s => s.Key, s => s.Value);
        string V(int i) => rows.TryGetValue(Fields[i].Key, out var v) && Fields[i].Allowed.Contains(v) ? v : Fields[i].Default;
        return new UiSettingsDto(V(0), V(1), V(2), V(3), V(4), V(5), V(6), V(7), V(8), V(9), V(10), V(11), V(12), V(13), V(14), V(15), V(16), V(17), V(18), V(19), V(20));
    }

    [HttpPut]
    [Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<UiSettingsDto> Save(UiSettingsDto s)
    {
        string[] values = [s.MenuLayout, s.Font, s.Size, s.Density, s.Theme, s.Mode, s.Buy, s.Sell, s.Pay, s.Receive, s.SideButtons, s.TripTemplate, s.SearchLook, s.Model, s.PublicModel, s.SiteModel, s.Arrow, s.Motion, s.CeleSales, s.CeleRegion, s.CeleTarget];
        var keys = Fields.Select(f => f.Key).ToList();
        var rows = await db.SiteSettings.Where(x => keys.Contains(x.Key)).ToListAsync();
        for (var i = 0; i < Fields.Length; i++)
        {
            var v = Fields[i].Allowed.Contains(values[i]) ? values[i] : Fields[i].Default;
            var row = rows.FirstOrDefault(r => r.Key == Fields[i].Key);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Fields[i].Key, Value = v });
            else if (row.Value != v) row.Value = v;
        }
        await db.SaveChangesAsync();
        return await Get();
    }

    /// <summary>The public website's design model, for visitors (no login).</summary>
    [HttpGet("public")]
    [AllowAnonymous]
    public async Task<object> PublicLook() =>
        new { model = await db.SiteSettings.AsNoTracking().Where(x => x.Key == "ui.publicModel").Select(x => x.Value).FirstOrDefaultAsync() is "2" ? "2" : "1" };

    // ---- Agency websites: the trip-page template of the agency's own site (SiteSettings site.tripTemplate.{agencyId}; empty = admin default) ----
    public record SiteTemplateDto(string? Template, string Default);
    private async Task<string> DefaultTemplateAsync() =>
        await db.SiteSettings.AsNoTracking().Where(x => x.Key == "ui.tripTemplate").Select(x => x.Value).FirstOrDefaultAsync() is "1" ? "1" : "2";

    [HttpGet("trip-template/site/{slug}")]
    [AllowAnonymous]
    public async Task<object> SiteTemplate(string slug)
    {
        var owner = await db.Portals.AsNoTracking().Where(p => p.Slug == slug.ToLower()).Select(p => (int?)p.OwnerId).FirstOrDefaultAsync();
        var own = owner == null ? null : await db.SiteSettings.AsNoTracking().Where(x => x.Key == $"site.tripTemplate.{owner}").Select(x => x.Value).FirstOrDefaultAsync();
        var ownModel = owner == null ? null : await db.SiteSettings.AsNoTracking().Where(x => x.Key == $"site.model.{owner}").Select(x => x.Value).FirstOrDefaultAsync();
        return new { template = own is "1" or "2" ? own : await DefaultTemplateAsync(), model = ownModel is "1" or "2" ? ownModel : await DefaultSiteModelAsync() };
    }

    private async Task<string> DefaultSiteModelAsync() =>
        await db.SiteSettings.AsNoTracking().Where(x => x.Key == "ui.siteModel").Select(x => x.Value).FirstOrDefaultAsync() is "1" ? "1" : "2";

    /// <summary>The design of the agency's own website (Model 1 Classic / 2 Studio; null = the platform default).</summary>
    public record SiteModelDto(string? Model, string Default);

    [HttpGet("site-model/mine")]
    [Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<SiteModelDto> MySiteModel()
    {
        var me = User.UserId();
        var own = await db.SiteSettings.AsNoTracking().Where(x => x.Key == $"site.model.{me}").Select(x => x.Value).FirstOrDefaultAsync();
        return new SiteModelDto(own is "1" or "2" ? own : null, await DefaultSiteModelAsync());
    }

    [HttpPut("site-model/mine")]
    [Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<SiteModelDto> SaveMySiteModel(SiteModelDto r)
    {
        var me = User.UserId();
        var key = $"site.model.{me}";
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (r.Model is "1" or "2") { if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = r.Model }); else row.Value = r.Model; }
        else if (row != null) db.SiteSettings.Remove(row);
        await db.SaveChangesAsync();
        return await MySiteModel();
    }

    [HttpGet("trip-template/mine")]
    [Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<SiteTemplateDto> MySiteTemplate()
    {
        var me = User.UserId();
        var own = await db.SiteSettings.AsNoTracking().Where(x => x.Key == $"site.tripTemplate.{me}").Select(x => x.Value).FirstOrDefaultAsync();
        return new SiteTemplateDto(own is "1" or "2" ? own : null, await DefaultTemplateAsync());
    }

    [HttpPut("trip-template/mine")]
    [Authorize(Roles = nameof(UserRole.Agent))]
    public async Task<SiteTemplateDto> SaveMySiteTemplate(SiteTemplateDto r)
    {
        var me = User.UserId();
        var key = $"site.tripTemplate.{me}";
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (r.Template is "1" or "2") { if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = r.Template }); else row.Value = r.Template; }
        else if (row != null) db.SiteSettings.Remove(row);
        await db.SaveChangesAsync();
        return await MySiteTemplate();
    }
}
