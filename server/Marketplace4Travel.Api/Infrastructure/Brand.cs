using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// The brand in one place (EventGaruda phase 3): the name "will change any time", so screens, emails, alerts, invoices and help read it from
/// here, never from hard-coded text. Defaults come from the <c>Brand</c> section of the settings file; admin's saved values
/// (SiteSettings <c>brand.settings</c>, Admin → All settings → Brand) win over them.
/// </summary>
public record BrandSettings(
    string Name, string ShortName, string Tagline, string Company, string TaxNumber, string Address,
    string SupportEmail, string SupportPhone, string Domain, string Primary, string Accent);

public static class Brand
{
    public const string Key = "brand.settings";
    private static BrandSettings? _defaults;
    private static BrandSettings _current = Fallback;

    public static BrandSettings Fallback => new("EventGaruda", "EG", "Event tickets, sold together", "", "", "", "", "", "", "#124e78", "#f29f05");

    /// <summary>The brand in use now.</summary>
    public static BrandSettings Current => _current;
    public static string Name => _current.Name;
    public static string ShortName => _current.ShortName;
    /// <summary>The name as one word of letters and digits (web request agents, export prefixes): "Event Garuda" → "EventGaruda".</summary>
    public static string Token => new string(_current.Name.Where(char.IsAsciiLetterOrDigit).ToArray()) is { Length: > 0 } t ? t : "App";
    /// <summary>The company that issues invoices: the company name, else the brand name.</summary>
    public static string Company => string.IsNullOrWhiteSpace(_current.Company) ? _current.Name : _current.Company;
    /// <summary>The site's own address (https://domain), or empty when no domain is set yet.</summary>
    /// <summary>Text with {brand} in it (website pages, help articles) with the brand name filled in.</summary>
    public static string Fill(string text) => PlanRx.Replace(text.Replace("{brand}", _current.Name), m => Enum.TryParse<PlanTier>(m.Groups[1].Value, out var t) ? PlanRules.Name(t) : m.Value);
    private static readonly Regex PlanRx = new(@"\{plan:(\w+)\}");
    public static string SiteUrl => string.IsNullOrWhiteSpace(_current.Domain) ? "" : $"https://{_current.Domain}";

    public static BrandSettings Defaults(IConfiguration config)
    {
        if (_defaults != null) return _defaults;
        var s = config.GetSection("Brand");
        var f = Fallback;
        string V(string key, string d) => string.IsNullOrWhiteSpace(s[key]) ? d : s[key]!.Trim();
        return _defaults = new(V("Name", f.Name), V("ShortName", f.ShortName), V("Tagline", f.Tagline), V("Company", f.Company), V("TaxNumber", f.TaxNumber),
            V("Address", f.Address), V("SupportEmail", f.SupportEmail), V("SupportPhone", f.SupportPhone), V("Domain", f.Domain), V("Primary", f.Primary), V("Accent", f.Accent));
    }

    /// <summary>At start, after a save and when another server saved (cluster mode).</summary>
    public static async Task LoadAsync(AppDbContext db, IConfiguration config)
    {
        var d = Defaults(config);
        var json = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        BrandSettings? saved = null;
        if (!string.IsNullOrWhiteSpace(json)) { try { saved = Json.Deserialize<BrandSettings>(json); } catch { /* bad value: use the defaults */ } }
        _current = saved == null ? d : Merge(saved, d);
    }

    /// <summary>Empty saved fields fall back to the defaults (name, short name and colours always have a value).</summary>
    private static BrandSettings Merge(BrandSettings s, BrandSettings d)
    {
        static string Or(string? v, string d) => string.IsNullOrWhiteSpace(v) ? d : v.Trim();
        return new(Or(s.Name, d.Name), Or(s.ShortName, d.ShortName), s.Tagline?.Trim() ?? "", s.Company?.Trim() ?? "", s.TaxNumber?.Trim() ?? "", s.Address?.Trim() ?? "",
            s.SupportEmail?.Trim() ?? "", s.SupportPhone?.Trim() ?? "", (s.Domain ?? "").Trim().ToLowerInvariant(), Or(s.Primary, d.Primary), Or(s.Accent, d.Accent));
    }

    private static readonly Regex Hex = new("^#[0-9a-fA-F]{6}$");
    private static readonly Regex DomainRx = new(@"^([a-z0-9-]+\.)+[a-z]{2,}$");

    public static BrandSettings Check(BrandSettings r)
    {
        string T(string? v, int max, string label) { v = (v ?? "").Trim(); if (v.Length > max) throw new AppException($"{label}: at most {max} characters."); return v; }
        var name = T(r.Name, 40, "Name");
        if (name.Length < 2) throw new AppException("Give the brand a name (2 characters or more).");
        var shortName = T(r.ShortName, 8, "Short name");
        var domain = T(r.Domain, 100, "Domain").ToLowerInvariant().Replace("https://", "").Replace("http://", "").TrimEnd('/');
        if (domain.Length > 0 && !DomainRx.IsMatch(domain)) throw new AppException("Domain: just the address, e.g. eventgaruda.com.");
        var email = T(r.SupportEmail, 120, "Support email");
        if (email.Length > 0 && !email.Contains('@')) throw new AppException("Support email: enter a valid email address.");
        var primary = T(r.Primary, 7, "Main colour"); var accent = T(r.Accent, 7, "Accent colour");
        if (primary.Length > 0 && !Hex.IsMatch(primary)) throw new AppException("Main colour: a colour like #124e78.");
        if (accent.Length > 0 && !Hex.IsMatch(accent)) throw new AppException("Accent colour: a colour like #f29f05.");
        return new(name, shortName, T(r.Tagline, 80, "Tagline"), T(r.Company, 120, "Company name"), T(r.TaxNumber, 40, "Tax number"), T(r.Address, 300, "Address"),
            email, T(r.SupportPhone, 30, "Support phone"), domain, primary, accent);
    }
}

/// <summary>Admin → All settings → Brand: everyone reads it, the Super admin saves it.</summary>
[ApiController]
public class BrandSettingsController(AppDbContext db, IConfiguration config, AuditService audit) : ControllerBase
{
    [HttpGet("/api/admin/brand/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public object Get() => new { settings = Brand.Current, defaults = Brand.Defaults(config) };

    [HttpPut("/api/admin/brand/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> Save(BrandSettings r)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var s = Brand.Check(r);
        var old = Brand.Current;
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Brand.Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Brand.Key, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        await Brand.LoadAsync(db, config);
        BrandingController.Reset();
        await audit.LogAsync(AuditCategory.Settings, "brand.settings", old.Name == Brand.Name ? "Brand details changed" : $"Brand renamed: {old.Name} → {Brand.Name}",
            null, AuditSeverity.Critical, actorRole: "Admin", actorUserId: User.UserId());
        return new { settings = Brand.Current, defaults = Brand.Defaults(config), message = "Brand saved" };
    }
}

/// <summary>Admin's plan names (Plan pricing page): stored in SiteSettings plans.names, read by PlanRules.Name everywhere.</summary>
public static class PlanNames
{
    public const string Key = "plans.names";
    public static async Task LoadAsync(AppDbContext db)
    {
        var json = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        var saved = Json.Deserialize<Dictionary<PlanTier, string>>(json) ?? [];
        PlanRules.SetNames(Enum.GetValues<PlanTier>().ToDictionary(t => t, t => saved.TryGetValue(t, out var n) && !string.IsNullOrWhiteSpace(n) ? n.Trim() : PlanRules.DefaultNames[t]));
    }
}

[ApiController]
public class PlanNamesController(AppDbContext db, AuditService audit) : ControllerBase
{
    public record PlanNameRow(PlanTier Tier, string Name, string Default);
    private static List<PlanNameRow> Rows() => Enum.GetValues<PlanTier>().Select(t => new PlanNameRow(t, PlanRules.Name(t), PlanRules.DefaultNames[t])).ToList();

    [HttpGet("/api/admin/plan-prices/names"), Authorize(Roles = nameof(UserRole.Admin))]
    public object Get() => Rows();

    [HttpPut("/api/admin/plan-prices/names"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> Save(Dictionary<PlanTier, string> names)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var clean = new Dictionary<PlanTier, string>();
        foreach (var t in Enum.GetValues<PlanTier>())
        {
            var n = (names.GetValueOrDefault(t) ?? "").Trim();
            if (n.Length == 0) n = PlanRules.DefaultNames[t];
            if (n.Length > 30 || n.Any(c => c is '<' or '>' or '{' or '}')) throw new AppException("A plan name is at most 30 characters, without < > { }.");
            clean[t] = n;
        }
        if (clean.Values.Distinct(StringComparer.OrdinalIgnoreCase).Count() != clean.Count) throw new AppException("Give each plan a different name.");
        var old = string.Join(", ", Rows().Select(r => r.Name));
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == PlanNames.Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = PlanNames.Key, Value = Json.Serialize(clean) }); else row.Value = Json.Serialize(clean);
        await db.SaveChangesAsync();
        await PlanNames.LoadAsync(db);
        await audit.LogAsync(AuditCategory.Settings, "plans.names", $"Plan names changed: {old} → {string.Join(", ", Rows().Select(r => r.Name))}", null, AuditSeverity.Warning, actorRole: "Admin", actorUserId: User.UserId());
        return new { rows = Rows(), message = "Plan names saved" };
    }
}
