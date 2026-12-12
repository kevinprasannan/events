using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

// Travel themes (owner, 9 Dec 2026, from a tour site's list: "All Inclusive 300+ tours, City Sightseeing 1,600+, Culture & Historical,
// Honeymoon, Medical Tourism …" → "build all three": one theme list the admin edits, theme tiles with counts on Search and the home page
// + a theme filter, and the missing optional tour facts (departure type, guiding method, physical level, age requirement)).
// A listing's themes = its "themes" attribute (comma separated; holidays already had it as free text, so old values like
// "Beach, Honeymoon" match). Counts follow the viewer's own visibility (an agent: what it may book; a visitor: the open marketplace,
// categories admin set Off in "What the public sees" left out). SiteSettings themes.settings. No schema change.

public record ThemeDef(string Name, string? Emoji = null, bool On = true);
public record ThemeSettings(bool Enabled = true, List<ThemeDef>? Themes = null, List<string>? Categories = null, bool OnHome = true, bool OnSearch = true);
public record ThemeCountDto(string Name, string? Emoji, int Count, Dictionary<string, int> ByCategory);
public record ThemesDto(bool Enabled, bool OnHome, bool OnSearch, List<string> Categories, List<ThemeCountDto> Themes);

public class ThemeService(AppDbContext db, CatalogService flights, PublicViewService view, IMemoryCache cache)
{
    public const string Key = "themes.settings";
    public static readonly string[] DefaultCategories = ["Holidays", "Sightseeing", "Activity"];
    public static readonly ThemeDef[] Defaults =
    [
        new("All Inclusive", "🍹"), new("City Sightseeing", "🏙️"), new("Culture & Historical", "🏛️"), new("Healthy Thermal & Beauty", "💆"),
        new("Luxury Travel", "💎"), new("Combined Country", "🗺️"), new("Culinary / Wine / Food & Tasting", "🍷"), new("Eco", "🌿"),
        new("Honeymoon", "💑"), new("Medical Tourism", "🩺"), new("Adventure", "🧗"), new("Family", "👨‍👩‍👧"), new("Beach", "🏖️"),
        new("Pilgrimage", "🛕"), new("Wildlife", "🐘"),
    ];
    public static readonly string[] DepartureTypes = ["Guaranteed", "On request", "Minimum group needed"];
    public static readonly string[] GuidingMethods = ["Fully guided", "Partially guided", "Driver-guide", "Audio guide", "Self-guided"];
    public static readonly string[] PhysicalLevels = ["Relaxed", "Easy", "Moderate", "Challenging", "Strenuous"];

    private static int _version;

    public async Task<ThemeSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        var s = (v != null ? Json.Deserialize<ThemeSettings>(v) : null) ?? new ThemeSettings();
        return s with { Themes = s.Themes is { Count: > 0 } ? s.Themes : [.. Defaults], Categories = s.Categories is { Count: > 0 } ? s.Categories : [.. DefaultCategories] };
    }

    public async Task<ThemeSettings> SaveAsync(ThemeSettings s)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var list = (s.Themes ?? []).Select(t => new ThemeDef((t.Name ?? "").Trim(), string.IsNullOrWhiteSpace(t.Emoji) ? null : t.Emoji.Trim()[..Math.Min(8, t.Emoji.Trim().Length)], t.On))
            .Where(t => t.Name.Length is > 1 and <= 40 && !t.Name.Contains(',') && seen.Add(t.Name)).Take(40).ToList();
        if (list.Count == 0) throw new AppException("Add at least one theme (2–40 characters, no commas).");
        var cats = (s.Categories ?? []).Where(c => Enum.TryParse<InventoryCategory>(c, out _)).Distinct().ToList();
        if (cats.Count == 0) throw new AppException("Pick at least one product.");
        var clean = new ThemeSettings(s.Enabled, list, cats, s.OnHome, s.OnSearch);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = Json.Serialize(clean);
        await db.SaveChangesAsync();
        Interlocked.Increment(ref _version);
        return clean;
    }

    private static string Norm(string s) => new(s.ToLowerInvariant().Replace("&", "and").Where(char.IsLetterOrDigit).ToArray());

    /// <summary>The themes written on a listing (its "themes" attribute).</summary>
    public static List<string> Of(Inventory i) =>
        (CatalogService.Attr(i, "themes") ?? "").Split([',', ';', '|', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();

    public static bool Has(Inventory i, string theme)
    {
        var n = Norm(theme);
        return n.Length > 0 && Of(i).Any(t => Norm(t) == n);
    }

    /// <summary>Theme tiles with counts for this viewer (null = a visitor). Cached 5 minutes per viewer.</summary>
    public async Task<ThemesDto> CountsAsync(int? agentId, bool own)
    {
        var s = await SettingsAsync();
        var on = s.Themes!.Where(t => t.On).ToList();
        if (!s.Enabled) return new ThemesDto(false, false, false, s.Categories!, []);
        return (await cache.GetOrCreateAsync($"themes:{_version}:{agentId?.ToString() ?? "public"}:{own}", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5);
            CatalogViewer viewer;
            if (agentId is { } id) viewer = new CatalogViewer.Agent(id, own);
            else
            {
                var o = await flights.OptionsAsync();
                if (o.PublicMode == PublicSearchMode.Off) return new ThemesDto(true, s.OnHome, s.OnSearch, s.Categories!, on.Select(t => new ThemeCountDto(t.Name, t.Emoji, 0, [])).ToList());
                viewer = new CatalogViewer.Public(o.PublicMode == PublicSearchMode.LoginToSee);
            }
            var today = DateTime.UtcNow.Date;
            var counts = on.ToDictionary(t => t.Name, _ => new Dictionary<string, int>());
            foreach (var cat in s.Categories!)
            {
                if (!Enum.TryParse<InventoryCategory>(cat, out var c)) continue;
                if (agentId == null)
                {
                    try { await view.RequireAsync(c); } catch (AppException) { continue; }
                }
                foreach (var cand in await flights.CandidatesAsync(viewer, c))
                {
                    if (cand.End != null && cand.End.Value.Date < today) continue;
                    foreach (var t in on)
                        if (Has(cand.Inv, t.Name)) counts[t.Name][cat] = counts[t.Name].GetValueOrDefault(cat) + 1;
                }
            }
            return new ThemesDto(true, s.OnHome, s.OnSearch, s.Categories!,
                on.Select(t => new ThemeCountDto(t.Name, t.Emoji, counts[t.Name].Values.Sum(), counts[t.Name])).ToList());
        }))!;
    }
}

/// <summary>Test servers (SampleData:Auto, marker demo.themes): themes and the new tour facts on the demo / showcase / test agencies'
/// holiday, sightseeing and activity listings, picked from words in the title and places, so "Travel by theme" has something to show.</summary>
public static class ThemeSamples
{
    public const string Marker = "demo.themes";
    public static Task<bool> AlreadyAsync(AppDbContext db) => db.SiteSettings.AnyAsync(s => s.Key == Marker);

    private static readonly (string[] Words, string[] Themes)[] Rules =
    [
        (["honeymoon", "maldives", "bali", "couple", "romantic"], ["Honeymoon", "Beach"]),
        (["goa", "beach", "andaman", "phuket", "island"], ["Beach", "Family"]),
        (["dubai", "abu dhabi", "yacht", "luxury", "burj"], ["Luxury Travel", "City Sightseeing"]),
        (["kerala", "backwater", "munnar", "nature", "eco", "jungle"], ["Eco", "Family"]),
        (["heritage", "fort", "palace", "museum", "rajasthan", "jaipur", "agra", "taj", "history", "old city"], ["Culture & Historical"]),
        (["temple", "pilgrim", "kumbh", "tirupati", "char dham", "kedarnath", "varanasi"], ["Pilgrimage", "Culture & Historical"]),
        (["safari", "desert", "rafting", "trek", "adventure", "paraglid", "dive", "skydiv"], ["Adventure"]),
        (["wildlife", "tiger", "elephant", "zoo", "national park"], ["Wildlife", "Eco"]),
        (["city tour", "sightseeing", "singapore", "new york", "london", "paris"], ["City Sightseeing"]),
        (["food", "wine", "dinner", "culinary", "cooking", "tasting"], ["Culinary / Wine / Food & Tasting"]),
        (["spa", "ayurved", "wellness", "thermal"], ["Healthy Thermal & Beauty"]),
        (["europe", "combo", "multi-country", "scandinavia", "twin centre"], ["Combined Country"]),
        (["all inclusive", "all-inclusive", "cruise", "resort"], ["All Inclusive"]),
    ];

    public static async Task RunAsync(IServiceProvider sp)
    {
        var db = sp.GetRequiredService<AppDbContext>();
        var cats = new[] { InventoryCategory.Holidays, InventoryCategory.Sightseeing, InventoryCategory.Activity };
        var items = await db.Inventories.Where(i => cats.Contains(i.Category) && (i.Seller.Email.EndsWith("@demo.m4t") || i.Seller.Email.EndsWith(ShowcaseData.Domain) || i.Seller.Email.StartsWith("test.") && i.Seller.Email.EndsWith("@test.m4t"))).ToListAsync();
        var k = 0;
        foreach (var i in items)
        {
            var text = $"{i.Title} {i.Origin} {i.Destination}".ToLowerInvariant();
            var picked = Rules.Where(r => r.Words.Any(text.Contains)).SelectMany(r => r.Themes).Distinct().Take(3).ToList();
            if (picked.Count == 0) picked = [i.Category == InventoryCategory.Holidays ? "Family" : "City Sightseeing"];
            var a = System.Text.Json.Nodes.JsonNode.Parse(string.IsNullOrWhiteSpace(i.AttributesJson) ? "{}" : i.AttributesJson) as System.Text.Json.Nodes.JsonObject ?? [];
            var had = ThemeService.Of(i);
            a["themes"] = string.Join(", ", had.Concat(picked.Where(p => !had.Any(h => h.Equals(p, StringComparison.OrdinalIgnoreCase)))));
            a["departureType"] ??= k % 3 == 2 ? "Minimum group needed" : "Guaranteed";
            a["guidingMethod"] ??= i.Category == InventoryCategory.Activity ? "Partially guided" : "Fully guided";
            if (i.Category != InventoryCategory.Activity) a["physicalLevel"] ??= text.Contains("trek") || text.Contains("adventure") ? "Challenging" : k % 2 == 0 ? "Relaxed" : "Easy";
            a["ageLimit"] ??= i.Category == InventoryCategory.Activity ? "12 - 65" : "5 - 99";
            i.AttributesJson = a.ToJsonString();
            k++;
        }
        db.SiteSettings.Add(new SiteSetting { Key = Marker, Value = DateTime.UtcNow.ToString("O") });
        await db.SaveChangesAsync();
    }
}

[ApiController]
[Route("api")]
public class ThemesController(ThemeService svc, AppDbContext db) : ControllerBase
{
    /// <summary>Theme tiles with counts: an agent's own visibility when logged in as an agency, else the public view.</summary>
    [AllowAnonymous, HttpGet("themes")]
    public Task<ThemesDto> Get() =>
        svc.CountsAsync(User.Identity?.IsAuthenticated == true && User.IsInRole(nameof(UserRole.Agent)) ? User.UserId() : null, Request.Headers["X-M4T-Own"] == "1");

    /// <summary>The theme names and the tour fact choices for the listing form.</summary>
    [Authorize, HttpGet("themes/options")]
    public async Task<object> Options()
    {
        var s = await svc.SettingsAsync();
        return new { themes = s.Themes!.Where(t => t.On).Select(t => new { t.Name, t.Emoji }), categories = s.Categories, departureTypes = ThemeService.DepartureTypes, guidingMethods = ThemeService.GuidingMethods, physicalLevels = ThemeService.PhysicalLevels };
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/themes")]
    public async Task<object> AdminGet() => new { settings = await svc.SettingsAsync(), counts = await svc.CountsAsync(null, false), defaults = ThemeService.Defaults };

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/themes")]
    public async Task<IActionResult> AdminSave(ThemeSettings s)
    {
        if (await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is not (null or AdminRole.SuperAdmin))
            return StatusCode(403, new { message = "Only a Super admin can change this." });
        return Ok(new { settings = await svc.SaveAsync(s), message = "Themes saved" });
    }
}
