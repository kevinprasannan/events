using System.Text.Json;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Transfer limits (owner, 2 Dec 2026: "for transfer set alert different country max km .. some restriction needed .. while create based on
/// that alert need to show or restrictions"; chose search & booking, transfer requests, the seller's car rate card and Pick on map;
/// warn + block; different country, max km per trip (platform + per country), per vehicle type and the seller's own limit).
/// A trip is judged on the pickup and drop places (their countries from our place list, or the last part of a Google address) and the
/// server's road distance: **block** = refused with the reason, **warn** = shown, the agent may go on (a transfer request asks to
/// confirm). Settings SiteSettings transfers.limits (Admin → Transfers → Limits, Super admin). The seller's own limit is the existing
/// "longest trip" on the per-km price (KmRate.MaxKm), which may not be above the platform's block limit.
/// </summary>
public record KmLimit(int WarnKm = 0, int BlockKm = 0);
public record TransferLimitSettings(bool Enabled = true, string CrossBorder = "warn", List<string>? AllowedPairs = null, int WarnKm = 400, int BlockKm = 1500,
    Dictionary<string, KmLimit>? Countries = null, Dictionary<string, KmLimit>? Vehicles = null);
public record TransferLimitCheck(string Level, List<string> Reasons, string? FromCountry, string? ToCountry, decimal? Km, int? BlockKm, int? WarnKm)
{
    public bool Blocked => Level == "block";
    public static TransferLimitCheck Ok(string? a, string? b, decimal? km) => new("ok", [], a, b, km, null, null);
}
public record TransferLimitAsk(string From, string To, string? VehicleType = null);

public class TransferLimitService(AppDbContext db, TransferDistance distance)
{
    public const string Key = "transfers.limits";

    public async Task<TransferLimitSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        TransferLimitSettings? s = null;
        try { if (v != null) s = JsonSerializer.Deserialize<TransferLimitSettings>(v, Contracts.Json.Options); } catch { }
        s ??= new TransferLimitSettings();
        return s with { AllowedPairs = s.AllowedPairs ?? [], Countries = s.Countries ?? [], Vehicles = s.Vehicles ?? [] };
    }

    public async Task<TransferLimitSettings> SaveAsync(TransferLimitSettings s)
    {
        static KmLimit Clean(KmLimit k) => new(Math.Clamp(k.WarnKm, 0, 20000), Math.Clamp(k.BlockKm, 0, 20000));
        if (s.CrossBorder is not ("allow" or "warn" or "block")) throw new AppException("Different country: choose allow, warn or block.");
        void Order(int w, int b, string what) { if (w > 0 && b > 0 && w >= b) throw new AppException($"{what}: the warning distance must be below the block distance."); }
        Order(s.WarnKm, s.BlockKm, "Every trip");
        var countries = (s.Countries ?? []).Where(kv => !string.IsNullOrWhiteSpace(kv.Key)).ToDictionary(kv => kv.Key.Trim(), kv => Clean(kv.Value), StringComparer.OrdinalIgnoreCase);
        var vehicles = (s.Vehicles ?? []).Where(kv => !string.IsNullOrWhiteSpace(kv.Key)).ToDictionary(kv => kv.Key.Trim(), kv => Clean(kv.Value), StringComparer.OrdinalIgnoreCase);
        foreach (var kv in countries) Order(kv.Value.WarnKm, kv.Value.BlockKm, kv.Key);
        foreach (var kv in vehicles) Order(kv.Value.WarnKm, kv.Value.BlockKm, kv.Key);
        var pairs = (s.AllowedPairs ?? []).Select(p => string.Join(" ↔ ", p.Split(['↔', '|', ',', '-'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Take(2).Select(CountryName)))
            .Where(p => p.Contains(" ↔ ")).Distinct(StringComparer.OrdinalIgnoreCase).Take(100).ToList();
        var clean = new TransferLimitSettings(s.Enabled, s.CrossBorder, pairs, Math.Clamp(s.WarnKm, 0, 20000), Math.Clamp(s.BlockKm, 0, 20000), countries, vehicles);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = JsonSerializer.Serialize(clean, Contracts.Json.Options);
        await db.SaveChangesAsync();
        return clean;
    }

    // ---- countries ----
    private static readonly Dictionary<string, string> Alias = new(StringComparer.OrdinalIgnoreCase)
    {
        ["UAE"] = "United Arab Emirates", ["U.A.E."] = "United Arab Emirates", ["USA"] = "United States", ["US"] = "United States", ["U.S.A."] = "United States",
        ["United States of America"] = "United States", ["UK"] = "United Kingdom", ["KSA"] = "Saudi Arabia", ["Bharat"] = "India",
    };
    private static HashSet<string>? _known;
    private static HashSet<string> Known => _known ??= new(Places.Tree.Select(c => c.Name).Append("Oman").Append("Saudi Arabia").Append("Qatar").Append("Bahrain").Append("Kuwait")
        .Append("Nepal").Append("Bhutan").Append("Sri Lanka").Append("Bangladesh").Append("United Kingdom").Append("Canada").Append("Mexico"), StringComparer.OrdinalIgnoreCase);
    public static string CountryName(string s) { s = s.Trim(); return Alias.TryGetValue(s, out var a) ? a : Known.FirstOrDefault(k => k.Equals(s, StringComparison.OrdinalIgnoreCase)) ?? s; }

    /// <summary>The country of a place: our place list, else the last part of a typed / Google address ("…, Tamil Nadu 600003, India").</summary>
    public static string? CountryOf(string? place)
    {
        if (string.IsNullOrWhiteSpace(place)) return null;
        var p = Places.Find(place);
        if (p?.Country is { Length: > 0 } c) return CountryName(c);
        var last = Places.StripPin(place).Split(',').Select(x => x.Trim()).LastOrDefault(x => x.Length > 1);
        if (last == null) return null;
        var name = CountryName(System.Text.RegularExpressions.Regex.Replace(last, @"\s*\d[\d\s-]*$", ""));
        return Known.Contains(name) ? name : null;
    }

    private static bool PairAllowed(TransferLimitSettings s, string a, string b) =>
        (s.AllowedPairs ?? []).Any(p => p.Split(" ↔ ") is [var x, var y] && ((x.Equals(a, StringComparison.OrdinalIgnoreCase) && y.Equals(b, StringComparison.OrdinalIgnoreCase)) || (x.Equals(b, StringComparison.OrdinalIgnoreCase) && y.Equals(a, StringComparison.OrdinalIgnoreCase))));

    /// <summary>The km limits that apply: the pickup country's own limits when set, else the platform's; a vehicle type's limits on top (the lower wins).</summary>
    public static (int Warn, int Block) KmLimits(TransferLimitSettings s, string? fromCountry, string? vehicleType)
    {
        var w = s.WarnKm; var b = s.BlockKm;
        if (fromCountry != null && (s.Countries ?? []).FirstOrDefault(kv => kv.Key.Equals(fromCountry, StringComparison.OrdinalIgnoreCase)).Value is { } c)
        { if (c.WarnKm > 0) w = c.WarnKm; if (c.BlockKm > 0) b = c.BlockKm; }
        if (!string.IsNullOrWhiteSpace(vehicleType) && (s.Vehicles ?? []).FirstOrDefault(kv => vehicleType.Contains(kv.Key, StringComparison.OrdinalIgnoreCase)).Value is { } v)
        { if (v.WarnKm > 0) w = w > 0 ? Math.Min(w, v.WarnKm) : v.WarnKm; if (v.BlockKm > 0) b = b > 0 ? Math.Min(b, v.BlockKm) : v.BlockKm; }
        return (w, b);
    }

    /// <summary>Judges a trip. km = the server's road distance (worked out here when not given).</summary>
    public async Task<TransferLimitCheck> CheckAsync(string? from, string? to, decimal? km = null, string? vehicleType = null, TransferLimitSettings? s = null)
    {
        s ??= await SettingsAsync();
        var a = CountryOf(from); var b = CountryOf(to);
        if (!s.Enabled || string.IsNullOrWhiteSpace(from) || string.IsNullOrWhiteSpace(to)) return TransferLimitCheck.Ok(a, b, km);
        km ??= (await distance.KmAsync(from, to))?.Km;
        var level = "ok"; var reasons = new List<string>();
        // A block reason goes first (search and booking show the first one).
        void Raise(string l, string why) { if (l == "block") reasons.Insert(0, why); else reasons.Add(why); if (l == "block" || (l == "warn" && level == "ok")) level = l; }
        if (a != null && b != null && !a.Equals(b, StringComparison.OrdinalIgnoreCase) && !PairAllowed(s, a, b) && s.CrossBorder != "allow")
            Raise(s.CrossBorder, s.CrossBorder == "block"
                ? $"Transfers between countries ({a} → {b}) aren't allowed on Marketplace4Travel."
                : $"This trip crosses a border ({a} → {b}): check visas, permits and the vehicle's papers with the supplier.");
        var (warn, block) = KmLimits(s, a, vehicleType);
        var forWhat = string.IsNullOrWhiteSpace(vehicleType) ? "" : $" for a {vehicleType}";
        if (km is { } k)
        {
            if (block > 0 && k > block) Raise("block", $"This trip is about {k:0} km; the longest transfer allowed{forWhat}{(a != null ? $" in {a}" : "")} is {block:N0} km.");
            else if (warn > 0 && k > warn) Raise("warn", $"This is a long trip (about {k:0} km). Check the driver's hours, breaks and night driving with the supplier.");
        }
        return new TransferLimitCheck(level, reasons, a, b, km, block > 0 ? block : null, warn > 0 ? warn : null);
    }

    /// <summary>A seller's car rate card on save: routes can't break a block limit, the "longest trip" can't be above the platform's block distance.</summary>
    public async Task CheckRateCardAsync(RateCard card, string? listingVehicleType)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return;
        void Longest(KmRate? k, string? type, string? who)
        {
            if (k == null) return;
            var (_, block) = KmLimits(s, null, type);
            if (block > 0 && k.MaxKm > block) throw new AppException($"Price per km{(who != null ? $" ({who})" : "")}: the longest trip can be at most {block:N0} km (Marketplace4Travel's limit{(type != null ? $" for a {type}" : "")}).");
        }
        Longest(card.Km, listingVehicleType, null);
        foreach (var v in card.Vehicles ?? []) Longest(v.Km, v.Name, v.Name);
        foreach (var o in card.Options.Where(o => RateCards.IsTransfer(o.Group) && o.Place != null))
        {
            var c = await CheckAsync(o.Place, o.Title, null, listingVehicleType, s);
            if (c.Blocked) throw new AppException($"Transfer {o.Place} → {o.Title}: {c.Reasons.First()}");
        }
    }
}

[ApiController]
public class TransferLimitsController(TransferLimitService limits, AppDbContext db, TransferDistance distance) : ControllerBase
{
    /// <summary>Check a trip before searching / booking / sending a request (any visitor; the transfer search is public too).</summary>
    [HttpPost("api/transfer-limits/check"), AllowAnonymous, EnableRateLimiting("places")]
    public Task<TransferLimitCheck> Check(TransferLimitAsk a) => limits.CheckAsync(a.From, a.To, null, a.VehicleType);

    /// <summary>
    /// A trip's road distance, time and map positions (Google Distance Matrix when Admin → Transfers is on Google, else the estimate) with the
    /// limits check: for the transfer search on mini-sites (2 Dec 2026: "map matrix not coming"). Any visitor, rate limited; Google calls count
    /// against the daily Google limit.
    /// </summary>
    [HttpPost("api/transfer-limits/route"), AllowAnonymous, EnableRateLimiting("places")]
    public async Task<object> Route(TransferLimitAsk a)
    {
        var d = await distance.KmAsync(a.From, a.To);
        return new { distance = d, limit = await limits.CheckAsync(a.From, a.To, d?.Km, a.VehicleType) };
    }

    /// <summary>The limits as numbers, for the seller's rate card form.</summary>
    [HttpGet("api/transfer-limits"), Authorize]
    public async Task<object> Limits() { var s = await limits.SettingsAsync(); return new { s.Enabled, s.CrossBorder, s.WarnKm, s.BlockKm, s.Vehicles }; }

    [HttpGet("api/admin/transfer-limits"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<TransferLimitSettings> Get() => limits.SettingsAsync();

    [HttpPut("api/admin/transfer-limits"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Save(TransferLimitSettings s)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        return Ok(new { settings = await limits.SaveAsync(s), message = "Transfer limits saved" });
    }
}
