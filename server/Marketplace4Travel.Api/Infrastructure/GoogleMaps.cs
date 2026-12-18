using System.Globalization;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Google Maps (owner, 21 Nov 2026: "having google map key, can you integrate? settings we will add the key"; chose one key in Keys &amp; Gateways,
/// place search everywhere, Google maps on screens, location pins, and a switch per feature with a daily limit).
/// Two keys: the server key (web services: places, geocoding, distances; restrict it to the server's IP in Google Cloud) and the browser key
/// (maps shown in the browser, which Google requires to be visible in the page; restrict it to the website address). One key may serve both.
/// Every web-service call and every map shown counts against the admin's daily limit; over it, the site quietly uses the free place list
/// and OpenStreetMap. The old key saved in Admin → Transfers keeps working until a key is saved here.
/// </summary>
public enum GoogleFeature { Distance, PlaceSearch, Maps, Geocode }

public record GoogleMapsStored(string? ServerKey, string? BrowserKey, bool PlaceSearch, bool Maps, bool Geocode, int DailyLimit);
public record GoogleMapsSettingsDto(bool ServerKeySet, string? ServerKeyLast4, bool BrowserKeySet, string? BrowserKeyLast4, bool UsingTransfersKey,
    bool Distance, bool PlaceSearch, bool Maps, bool Geocode, int DailyLimit, int UsedToday);
/// <summary>Keys: null = keep, "" = remove.</summary>
public record GoogleMapsUpdate(string? ServerKey, string? BrowserKey, bool PlaceSearch, bool Maps, bool Geocode, int DailyLimit);
public record MapsConfigDto(bool Google, string? BrowserKey);
public record PlaceSuggestionDto(string Label, string? Main, string? Secondary);
public record GeocodeDto(double Lat, double Lng, string Address);

public class GoogleMapsService(AppDbContext db, IDataProtectionProvider protection, IHttpClientFactory http, IMemoryCache cache, ILogger<GoogleMapsService> log)
{
    private const string Key = "google.maps";
    private const string UsageKey = "google.calls";
    private static readonly SemaphoreSlim UsageLock = new(1, 1);
    /// <summary>Same protector as Admin → Transfers, so its saved key still decrypts.</summary>
    private IDataProtector P => protection.CreateProtector("google-maps-key");

    private string? Dec(string? v) { if (string.IsNullOrWhiteSpace(v)) return null; try { return P.Unprotect(v); } catch { return null; } }

    private async Task<GoogleMapsStored> StoredAsync() =>
        (await cache.GetOrCreateAsync("google:stored", async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(1);
            var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
            return raw == null ? new GoogleMapsStored(null, null, true, true, true, 1000) : Json.Deserialize<GoogleMapsStored>(raw) ?? new GoogleMapsStored(null, null, true, true, true, 1000);
        }))!;

    // Older keys saved on the removed Admin → Transfers page (transfers.googleKey, transfers.distance) are still read.
    private async Task<Dictionary<string, string>> TransfersAsync() =>
        await db.SiteSettings.AsNoTracking().Where(s => s.Key == "transfers.googleKey" || s.Key == "transfers.distance").ToDictionaryAsync(s => s.Key, s => s.Value);

    /// <summary>The server key: saved here, else the one saved in Admin → Transfers.</summary>
    public async Task<string?> ServerKeyAsync()
    {
        var s = await StoredAsync();
        return Dec(s.ServerKey) ?? Dec((await TransfersAsync()).GetValueOrDefault("transfers.googleKey"));
    }

    private async Task<string?> BrowserKeyAsync() => Dec((await StoredAsync()).BrowserKey) ?? await ServerKeyAsync();

    private async Task<bool> OnAsync(GoogleFeature f)
    {
        var s = await StoredAsync();
        return f switch
        {
            GoogleFeature.Distance => (await TransfersAsync()).GetValueOrDefault("transfers.distance") == "Google", // switched in Admin → Transfers
            GoogleFeature.PlaceSearch => s.PlaceSearch, GoogleFeature.Maps => s.Maps, GoogleFeature.Geocode => s.Geocode, _ => false,
        };
    }

    private static string Today => DateTime.UtcNow.ToString("yyyyMMdd", CultureInfo.InvariantCulture);

    public async Task<int> UsedTodayAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == UsageKey).Select(s => s.Value).FirstOrDefaultAsync();
        return raw?.Split(':') is [var day, var n] && day == Today && int.TryParse(n, out var c) ? c : 0;
    }

    /// <summary>Counts one call if the feature is on, a key is set and today's limit allows it; returns the server key to use, or null.</summary>
    public async Task<string?> UseAsync(GoogleFeature f, bool browser = false)
    {
        if (!await OnAsync(f)) return null;
        var key = browser ? await BrowserKeyAsync() : await ServerKeyAsync();
        if (key == null) return null;
        return await CountAsync((await StoredAsync()).DailyLimit) ? key : null;
    }

    /// <summary>AI Travel Planner (27 Nov 2026): the server key for one counted call (planner has its own switch), or null (no key / limit reached).</summary>
    public async Task<string?> UseKeyAsync()
    {
        var key = await ServerKeyAsync();
        if (key == null) return null;
        return await CountAsync((await StoredAsync()).DailyLimit) ? key : null;
    }

    /// <summary>Adds one call to today's count; false (and not counted) when the limit is reached (limit 0 = none).</summary>
    private async Task<bool> CountAsync(int limit)
    {
        await UsageLock.WaitAsync();
        try
        {
            var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == UsageKey);
            var used = row?.Value.Split(':') is [var day, var n] && day == Today && int.TryParse(n, out var c) ? c : 0;
            if (limit > 0 && used >= limit) return false;
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = UsageKey, Value = $"{Today}:1" });
            else row.Value = $"{Today}:{used + 1}";
            await db.SaveChangesAsync();
            return true;
        }
        finally { UsageLock.Release(); }
    }

    // ---------------- Admin ----------------
    private static string? Last4(string? k) => k is { Length: >= 8 } ? k[^4..] : null;

    public async Task<GoogleMapsSettingsDto> SettingsAsync()
    {
        var s = await StoredAsync();
        var server = Dec(s.ServerKey); var browser = Dec(s.BrowserKey);
        var transfers = server == null ? Dec((await TransfersAsync()).GetValueOrDefault("transfers.googleKey")) : null;
        return new GoogleMapsSettingsDto(server != null || transfers != null, Last4(server ?? transfers), browser != null, Last4(browser), server == null && transfers != null,
            await OnAsync(GoogleFeature.Distance), s.PlaceSearch, s.Maps, s.Geocode, s.DailyLimit, await UsedTodayAsync());
    }

    public async Task<GoogleMapsSettingsDto> SaveAsync(GoogleMapsUpdate u)
    {
        if (u.DailyLimit is < 0 or > 1_000_000) throw new AppException("Daily limit: 0 (no limit) to 1,000,000 calls.");
        var s = await StoredAsync();
        string? Next(string? current, string? input) => input == null ? current : input.Trim().Length == 0 ? null : P.Protect(input.Trim());
        foreach (var k in new[] { u.ServerKey, u.BrowserKey })
            if (!string.IsNullOrWhiteSpace(k) && (k.Trim().Length < 20 || k.Trim().Length > 200 || k.Contains(' '))) throw new AppException("That doesn't look like a Google API key (it usually starts with \"AIza\").");
        var stored = new GoogleMapsStored(Next(s.ServerKey, u.ServerKey), Next(s.BrowserKey, u.BrowserKey), u.PlaceSearch, u.Maps, u.Geocode, u.DailyLimit);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(stored) });
        else row.Value = Json.Serialize(stored);
        await db.SaveChangesAsync();
        cache.Remove("google:stored");
        return await SettingsAsync();
    }

    /// <summary>"Test": one geocoding call with the server key, with Google's own message when it fails.</summary>
    public async Task<object> TestAsync()
    {
        var key = await ServerKeyAsync() ?? throw new AppException("Save a server key first.");
        await CountAsync(0); // a real Google call: counted (the test runs even over the limit)
        try
        {
            using var doc = await GetAsync($"https://maps.googleapis.com/maps/api/geocode/json?address={Uri.EscapeDataString("India Gate, New Delhi")}&key={Uri.EscapeDataString(key)}");
            var status = doc.RootElement.GetProperty("status").GetString();
            if (status == "OK") return new { ok = true, message = "The key works: Geocoding answered (India Gate, New Delhi found)." };
            var err = doc.RootElement.TryGetProperty("error_message", out var e) ? e.GetString() : null;
            return new { ok = false, message = $"Google answered {status}{(err != null ? $": {err}" : "")}. Check that the Geocoding, Places and Distance Matrix APIs are enabled for this key and billing is on." };
        }
        catch (Exception ex) { return new { ok = false, message = $"Google could not be reached: {ex.Message}" }; }
    }

    private async Task<JsonDocument> GetAsync(string url)
    {
        using var res = await http.CreateClient("maps").GetAsync(url);
        return JsonDocument.Parse(await res.Content.ReadAsStringAsync());
    }

    // ---------------- Features ----------------
    /// <summary>For the browser: Google maps on screens (counted per page that shows one), else OpenStreetMap.</summary>
    public async Task<MapsConfigDto> MapsConfigAsync()
    {
        var key = await UseAsync(GoogleFeature.Maps, browser: true);
        return new MapsConfigDto(key != null, key);
    }

    /// <summary>Place suggestions from Google Places for any place box (cached; empty when switched off or over the limit).</summary>
    public async Task<List<PlaceSuggestionDto>> SuggestAsync(string? q)
    {
        q = (q ?? "").Trim();
        if (q.Length is < 3 or > 80) return [];
        var ck = "google:s:" + q.ToLowerInvariant();
        if (cache.TryGetValue(ck, out List<PlaceSuggestionDto>? hit) && hit != null) return hit;
        if (await UseAsync(GoogleFeature.PlaceSearch) is not { } key) return [];
        try
        {
            using var doc = await GetAsync($"https://maps.googleapis.com/maps/api/place/autocomplete/json?input={Uri.EscapeDataString(q)}&key={Uri.EscapeDataString(key)}");
            var list = doc.RootElement.TryGetProperty("predictions", out var p) ? p.EnumerateArray().Take(6).Select(x =>
            {
                var sf = x.TryGetProperty("structured_formatting", out var f) ? f : default;
                return new PlaceSuggestionDto(x.GetProperty("description").GetString() ?? "", sf.ValueKind == JsonValueKind.Object ? sf.GetProperty("main_text").GetString() : null,
                    sf.ValueKind == JsonValueKind.Object && sf.TryGetProperty("secondary_text", out var st) ? st.GetString() : null);
            }).ToList() : [];
            cache.Set(ck, list, TimeSpan.FromHours(12));
            return list;
        }
        catch (Exception e) { log.LogWarning(e, "Google place suggestions failed"); return []; }
    }

    /// <summary>An address → map position (for a listing's location pin).</summary>
    /// <summary>A name for a point dropped on the map: Google's address when "find on map" is on, else "near" the closest known place.</summary>
    public async Task<GeocodeDto> ReverseAsync(double lat, double lng)
    {
        if (lat is < -90 or > 90 || lng is < -180 or > 180) throw new AppException("That point is not on the map.");
        var near = Places.Nearest(lat, lng);
        var far = near == null ? Places.Nearest(lat, lng, 5000) : null;
        var label = near != null ? (near.Name == near.City ? $"Pinned in {near.City}" : $"Pinned near {near.Name}, {near.City}")
            : far != null ? $"Pinned point, {Math.Round(Places.Km(lat, lng, far.Lat, far.Lng))} km from {far.City}" : "Pinned location";
        if (await UseAsync(GoogleFeature.Geocode) is { } key)
        {
            try
            {
                using var doc = await GetAsync(FormattableString.Invariant($"https://maps.googleapis.com/maps/api/geocode/json?latlng={lat},{lng}&key={Uri.EscapeDataString(key)}"));
                if (doc.RootElement.GetProperty("status").GetString() == "OK" && doc.RootElement.GetProperty("results")[0].GetProperty("formatted_address").GetString() is { Length: > 0 } a)
                    label = a.Length > 140 ? a[..140] : a;
            }
            catch (Exception e) { log.LogWarning(e, "Google reverse geocode failed"); }
        }
        return new GeocodeDto(Math.Round(lat, 6), Math.Round(lng, 6), label);
    }

    public async Task<GeocodeDto> GeocodeAsync(string? address)
    {
        address = (address ?? "").Trim();
        if (address.Length is < 3 or > 300) throw new AppException("Type the address to find.");
        if (await UseAsync(GoogleFeature.Geocode) is not { } key) return await OsmGeocodeAsync(address);
        using var doc = await GetAsync($"https://maps.googleapis.com/maps/api/geocode/json?address={Uri.EscapeDataString(address)}&key={Uri.EscapeDataString(key)}");
        var status = doc.RootElement.GetProperty("status").GetString();
        if (status == "ZERO_RESULTS") throw new AppException("Google couldn't find this address. Add the city or the area.");
        if (status != "OK") throw new AppException("The map search is not available right now.");
        var r = doc.RootElement.GetProperty("results")[0];
        var loc = r.GetProperty("geometry").GetProperty("location");
        return new GeocodeDto(Math.Round(loc.GetProperty("lat").GetDouble(), 6), Math.Round(loc.GetProperty("lng").GetDouble(), 6), r.GetProperty("formatted_address").GetString() ?? address);
    }

    private static readonly SemaphoreSlim OsmGate = new(1, 1);
    private static DateTime _osmLast = DateTime.MinValue;

    /// <summary>
    /// Without Google (no key, switched off or over the daily limit): OpenStreetMap's free search (Nominatim), at most one call a second as its
    /// rules ask, with the brand as the program name. Only the typed address is sent, never who asks.
    /// </summary>
    private async Task<GeocodeDto> OsmGeocodeAsync(string address)
    {
        await OsmGate.WaitAsync();
        try
        {
            var wait = _osmLast.AddSeconds(1.1) - DateTime.UtcNow;
            if (wait > TimeSpan.Zero) await Task.Delay(wait);
            _osmLast = DateTime.UtcNow;
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q={Uri.EscapeDataString(address)}");
            req.Headers.UserAgent.ParseAdd($"{Brand.Token}/1.0");
            if (Brand.SiteUrl.Length > 0) req.Headers.Referrer = new Uri(Brand.SiteUrl);
            req.Headers.AcceptLanguage.ParseAdd("en");
            using var res = await http.CreateClient("maps").SendAsync(req);
            if (!res.IsSuccessStatusCode) throw new AppException("The map search is not available right now. Click on the map to place the pin yourself.");
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
            if (doc.RootElement.ValueKind != JsonValueKind.Array || doc.RootElement.GetArrayLength() == 0)
                throw new AppException("This address wasn't found on the map. Add the area or city, or click on the map to place the pin.");
            var r = doc.RootElement[0];
            double D(string k) => double.Parse(r.GetProperty(k).GetString()!, System.Globalization.CultureInfo.InvariantCulture);
            var label = r.TryGetProperty("display_name", out var n) ? n.GetString() ?? address : address;
            return new GeocodeDto(Math.Round(D("lat"), 6), Math.Round(D("lon"), 6), label.Length > 140 ? label[..140] : label);
        }
        catch (AppException) { throw; }
        catch (Exception e) { log.LogWarning(e, "OpenStreetMap geocode failed"); throw new AppException("The map search is not available right now. Click on the map to place the pin yourself."); }
        finally { OsmGate.Release(); }
    }
}

[ApiController]
public class GoogleMapsController(GoogleMapsService maps) : ControllerBase
{
    [HttpGet("api/maps/config"), AllowAnonymous] public Task<MapsConfigDto> Config() => maps.MapsConfigAsync();
    [HttpGet("api/places/google"), AllowAnonymous, Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("places")] public Task<List<PlaceSuggestionDto>> Suggest([FromQuery] string? q) => maps.SuggestAsync(q);
    [HttpGet("api/places/geocode"), Authorize] public Task<GeocodeDto> Geocode([FromQuery] string? address) => maps.GeocodeAsync(address);
    /// <summary>A name for a point dropped on the map (transfer pickup / drop; anyone, rate-limited).</summary>
    [HttpGet("api/places/reverse"), AllowAnonymous, Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("auth")] public Task<GeocodeDto> Reverse([FromQuery] double lat, [FromQuery] double lng) => maps.ReverseAsync(lat, lng);

    [HttpGet("api/admin/google-maps"), Authorize(Roles = nameof(UserRole.Admin))] public Task<GoogleMapsSettingsDto> Settings() => maps.SettingsAsync();
    [HttpPut("api/admin/google-maps"), Authorize(Roles = nameof(UserRole.Admin))] public Task<GoogleMapsSettingsDto> Save(GoogleMapsUpdate u) => maps.SaveAsync(u);
    [HttpPost("api/admin/google-maps/test"), Authorize(Roles = nameof(UserRole.Admin))] public Task<object> Test() => maps.TestAsync();
}
