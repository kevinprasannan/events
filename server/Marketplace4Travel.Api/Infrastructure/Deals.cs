using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>How lowest fares are shown to the public (website visitors who are not logged in).</summary>
public enum PublicDealsMode { Off, Savings, Prices }
/// <summary>Where a category's market price comes from: an outside price API, the seller's own entry, or nowhere.</summary>
public enum CompareSource { Off, Api, Manual }

public record DealSettingsDto(
    PublicDealsMode PublicMode, bool PortalEnabled, bool OnlyWhenCheaper, int CacheHours, int DailyBudget,
    Dictionary<InventoryCategory, CompareSource> Compare, Dictionary<InventoryCategory, int?>? Providers = null,
    // Market fare watch (owner, 22 Nov 2026: "when I put inventory get a market fare just to watch automatically"): check right after a
    // listing is saved, and keep checking every listing of an API category, not only those advertised in deals. Usual seller billing.
    bool WatchOnSave = true, bool WatchAllListings = true);

/// <summary>Admin-controlled settings for deals and price comparison, stored in SiteSettings.</summary>
public class DealSettings(AppDbContext db, IConfiguration config)
{
    /// <summary>Market fare watch is on unless the admin turns it off; <c>Deals:Watch=false</c> (the older test suites) starts it off.</summary>
    private string WatchDefault => config.GetValue("Deals:Watch", true) ? "true" : "false";

    public async Task<DealSettingsDto> GetAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        string Get(string k, string def) => all.TryGetValue(k, out var v) ? v : def;
        var defaultApi = new[] { InventoryCategory.Airline, InventoryCategory.Hotel };
        var compare = Enum.GetValues<InventoryCategory>().ToDictionary(c => c, c =>
            Enum.TryParse<CompareSource>(Get($"compare.{c}", defaultApi.Contains(c) ? "Api" : "Manual"), out var cs) ? cs : CompareSource.Manual);
        var providers = Enum.GetValues<InventoryCategory>().ToDictionary(c => c, c => int.TryParse(Get($"provider.{c}", ""), out var id) ? (int?)id : null);
        return new DealSettingsDto(
            Enum.TryParse<PublicDealsMode>(Get("deals.publicMode", "Prices"), out var pm) ? pm : PublicDealsMode.Prices,
            Get("deals.portal", "true") == "true",
            Get("deals.onlyWhenCheaper", "true") == "true",
            int.TryParse(Get("deals.cacheHours", "12"), out var ch) ? ch : 12,
            int.TryParse(Get("deals.dailyBudget", "150"), out var db2) ? db2 : 150,
            compare, providers, Get("deals.watchOnSave", WatchDefault) == "true", Get("deals.watchAll", WatchDefault) == "true");
    }

    public async Task SaveAsync(DealSettingsDto s, IReadOnlyCollection<InventoryCategory> apiCapable)
    {
        if (s.CacheHours is < 1 or > 168) throw new AppException("Refresh interval must be between 1 and 168 hours.");
        if (s.DailyBudget is < 0 or > 100000) throw new AppException("Daily lookup limit must be between 0 and 100,000.");
        foreach (var (cat, src) in s.Compare)
            if (src == CompareSource.Api && !apiCapable.Contains(cat))
                throw new AppException($"No active price API covers {cat}. Add one under Price APIs, or use the seller's price.");

        var values = new Dictionary<string, string>
        {
            ["deals.publicMode"] = s.PublicMode.ToString(),
            ["deals.portal"] = s.PortalEnabled ? "true" : "false",
            ["deals.onlyWhenCheaper"] = s.OnlyWhenCheaper ? "true" : "false",
            ["deals.cacheHours"] = s.CacheHours.ToString(CultureInfo.InvariantCulture),
            ["deals.dailyBudget"] = s.DailyBudget.ToString(CultureInfo.InvariantCulture),
            ["deals.watchOnSave"] = s.WatchOnSave ? "true" : "false",
            ["deals.watchAll"] = s.WatchAllListings ? "true" : "false",
        };
        foreach (var (cat, src) in s.Compare) values[$"compare.{cat}"] = src.ToString();
        foreach (var (cat, id) in s.Providers ?? new()) values[$"provider.{cat}"] = id?.ToString(CultureInfo.InvariantCulture) ?? "";

        var existing = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (existing.TryGetValue(k, out var row)) row.Value = v;
            else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
    }
}

public class PriceCompareOptions
{
    /// <summary>Seeds the first provider on a fresh database: "SerpApi" (with SerpApiKey) or "Simulated" (development only).</summary>
    public string Provider { get; set; } = "";
    public string SerpApiKey { get; set; } = "";
    /// <summary>Fills the STSNP card on a fresh database (keep these in user-secrets / the env file, never in appsettings).</summary>
    public string StsnpUsername { get; set; } = "";
    public string StsnpPassword { get; set; } = "";
    public string StsnpTenant { get; set; } = "";
    /// <summary>STSNP hotels' login when it differs from the flights login (else the flights login is used).</summary>
    public string StsnpHotelUsername { get; set; } = "";
    public string StsnpHotelPassword { get; set; } = "";
}

/// <summary>One outside price search for a listing. Fields feed the provider's request (and a custom API's URL placeholders).</summary>
public record MarketLookup(string Key, InventoryCategory Category, string Label, Dictionary<string, string> Fields, string Currency,
    decimal SimulationBase, string? MatchName);

/// <summary>Looks up and caches market prices through the admin's price APIs, and charges sellers for checks.</summary>
public partial class MarketPriceService(AppDbContext db, DealSettings settings, ServiceBilling billing, IOptions<PriceCompareOptions> options,
    IHttpClientFactory http, ILogger<MarketPriceService> log, IWebHostEnvironment env, IDataProtectionProvider protection)
{
    public static readonly string[] Kinds = ["SerpApi", "Custom", "Stsnp", "StsnpHotel", "Simulated"];
    private IDataProtector Protector => protection.CreateProtector("price-provider-keys");

    public string Protect(string key) => Protector.Protect(key);
    private string? KeyOf(PriceProvider p)
    {
        if (string.IsNullOrEmpty(p.ApiKeyEncrypted)) return null;
        try { return Protector.Unprotect(p.ApiKeyEncrypted); }
        catch (Exception ex) { log.LogWarning(ex, "Could not decrypt the API key of provider {Id}", p.Id); return null; }
    }

    /// <summary>Categories a provider can price.</summary>
    public IReadOnlyCollection<InventoryCategory> CategoriesOf(PriceProvider p) => p.Kind switch
    {
        "SerpApi" or "Simulated" => [InventoryCategory.Airline, InventoryCategory.Hotel],
        "Stsnp" => [InventoryCategory.Airline],
        "StsnpHotel" => [InventoryCategory.Hotel],
        _ => p.Categories.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(c => Enum.TryParse<InventoryCategory>(c, out var x) ? (InventoryCategory?)x : null).OfType<InventoryCategory>().ToList(),
    };

    /// <summary>Usable right now: active, configured, and (for test mode) only in development.</summary>
    public bool Usable(PriceProvider p) => p.IsActive && p.Kind switch
    {
        "SerpApi" => KeyOf(p) != null,
        "Simulated" => env.IsDevelopment(),
        "Custom" => !string.IsNullOrWhiteSpace(p.UrlTemplate) && !string.IsNullOrWhiteSpace(p.PricePath),
        "Stsnp" or "StsnpHotel" => StsnpUsable(p),
        _ => false,
    };

    public async Task<List<PriceProvider>> ActiveProvidersAsync() =>
        (await db.PriceProviders.AsNoTracking().Where(p => p.IsActive).OrderBy(p => p.Id).ToListAsync()).Where(Usable).ToList();

    /// <summary>Which provider prices each category right now (null = none / seller's price).</summary>
    public async Task<Dictionary<InventoryCategory, int?>> EffectiveProvidersAsync()
    {
        var s = await settings.GetAsync(); var active = await ActiveProvidersAsync();
        return s.Compare.Keys.ToDictionary(c => c, c => ProviderFor(c, s, active, CategoriesOf)?.Id);
    }

    /// <summary>
    /// After the admin switches APIs: listings whose category is now priced by a different API become due again,
    /// so "Refresh now" and the background job fetch the new API's prices at once.
    /// </summary>
    public async Task<int> ResetChecksIfChangedAsync(Dictionary<InventoryCategory, int?> before)
    {
        var after = await EffectiveProvidersAsync();
        var cats = after.Where(a => a.Value != null && before.GetValueOrDefault(a.Key) != a.Value).Select(a => a.Key).ToList();
        if (cats.Count == 0) return 0;
        return await db.Inventories.Where(i => cats.Contains(i.Category) && (i.MarketCheckValidUntil != null || i.MarketCheckAttemptAt != null))
            .ExecuteUpdateAsync(u => u.SetProperty(i => i.MarketCheckValidUntil, (DateTime?)null).SetProperty(i => i.MarketCheckAttemptAt, (DateTime?)null));
    }

    private static string SourceOf(PriceProvider p) => p.Kind is "Custom" or "Stsnp" or "StsnpHotel" ? p.Label ?? p.Name : p.Kind;

    public async Task<HashSet<InventoryCategory>> ApiCapableAsync() =>
        (await ActiveProvidersAsync()).SelectMany(CategoriesOf).ToHashSet();

    /// <summary>The provider the admin picked for the category, or the first active one that covers it.</summary>
    public static PriceProvider? ProviderFor(InventoryCategory cat, DealSettingsDto s, List<PriceProvider> active, Func<PriceProvider, IReadOnlyCollection<InventoryCategory>> cats)
    {
        if (s.Compare[cat] != CompareSource.Api) return null;
        var chosen = s.Providers?.GetValueOrDefault(cat);
        return active.FirstOrDefault(p => p.Id == chosen && cats(p).Contains(cat)) ?? active.FirstOrDefault(p => cats(p).Contains(cat));
    }

    /// <summary>Seeds providers on a fresh database from configuration.</summary>
    public async Task EnsureProvidersAsync()
    {
        // STSNP (owner's OTA search): one card, off until the admin enters the login. Added once, also on existing databases;
        // if the admin deletes it, it stays deleted.
        if (!await db.SiteSettings.AnyAsync(x => x.Key == "stsnp.added"))
        {
            var so = options.Value;
            var login = !string.IsNullOrWhiteSpace(so.StsnpUsername) && !string.IsNullOrWhiteSpace(so.StsnpPassword);
            if (!await db.PriceProviders.AnyAsync(p => p.Kind == "Stsnp"))
                db.PriceProviders.Add(new PriceProvider
                {
                    Name = "STSNP (OTA flight search)", Kind = "Stsnp", IsActive = false, Label = "STSNP", UrlTemplate = StsnpDefaultUrl,
                    ConfigJson = Json.Serialize(new StsnpConfig(StsnpDefaultLoginUrl, login ? so.StsnpUsername.Trim() : null, null, null, "web-guest", login ? so.StsnpTenant.Trim() : null, null, "E")),
                    ApiKeyEncrypted = login ? Protect(so.StsnpPassword) : null, ApiKeyHint = login ? "password saved" : null,
                });
            db.SiteSettings.Add(new SiteSetting { Key = "stsnp.added", Value = DateTime.UtcNow.ToString("O") });
            await db.SaveChangesAsync();
        }
        if (!await db.SiteSettings.AnyAsync(x => x.Key == "stsnphotel.added"))
        {
            var so = options.Value;
            var user = string.IsNullOrWhiteSpace(so.StsnpHotelUsername) ? so.StsnpUsername : so.StsnpHotelUsername;
            var pass = string.IsNullOrWhiteSpace(so.StsnpHotelPassword) ? so.StsnpPassword : so.StsnpHotelPassword;
            var login = !string.IsNullOrWhiteSpace(user) && !string.IsNullOrWhiteSpace(pass);
            if (!await db.PriceProviders.AnyAsync(p => p.Kind == "StsnpHotel"))
                db.PriceProviders.Add(new PriceProvider
                {
                    Name = "STSNP Hotels (OTA hotel search)", Kind = "StsnpHotel", IsActive = false, Label = "STSNP", UrlTemplate = StsnpHotelDefaultUrl,
                    ConfigJson = Json.Serialize(new StsnpConfig(StsnpHotelDefaultLoginUrl, login ? user.Trim() : null, StsnpHotelDefaultLoginBody, null, null, login ? so.StsnpTenant.Trim() : null, null, null)),
                    ApiKeyEncrypted = login ? Protect(pass) : null, ApiKeyHint = login ? "password saved" : null,
                });
            db.SiteSettings.Add(new SiteSetting { Key = "stsnphotel.added", Value = DateTime.UtcNow.ToString("O") });
            await db.SaveChangesAsync();
        }
        if (await db.PriceProviders.AnyAsync(p => p.Kind != "Stsnp" && p.Kind != "StsnpHotel")) return;
        var o = options.Value;
        db.PriceProviders.Add(new PriceProvider
        {
            Name = "SerpApi (Google Flights & Hotels)", Kind = "SerpApi", IsActive = !string.IsNullOrWhiteSpace(o.SerpApiKey),
            ApiKeyEncrypted = string.IsNullOrWhiteSpace(o.SerpApiKey) ? null : Protect(o.SerpApiKey.Trim()),
            ApiKeyHint = string.IsNullOrWhiteSpace(o.SerpApiKey) ? null : "…" + o.SerpApiKey.Trim()[^4..],
            CostPerCall = 2.1m, FreeCallsPerMonth = 250,
        });
        if (env.IsDevelopment() && o.Provider.Equals("Simulated", StringComparison.OrdinalIgnoreCase))
            db.PriceProviders.Add(new PriceProvider { Name = "Test prices (simulated)", Kind = "Simulated", IsActive = true, CostPerCall = 0 });
        await db.SaveChangesAsync();
    }

    [GeneratedRegex(@"\(([A-Za-z]{3})\)")] private static partial Regex IataInBrackets();
    [GeneratedRegex(@"^\s*([A-Za-z]{3})\s*$")] private static partial Regex IataOnly();
    [GeneratedRegex(@"\{(\w+)\}")] private static partial Regex Placeholder();

    private static string? Iata(string? place)
    {
        if (string.IsNullOrWhiteSpace(place)) return null;
        var m = IataInBrackets().Match(place);
        if (m.Success) return m.Groups[1].Value.ToUpperInvariant();
        m = IataOnly().Match(place);
        return m.Success ? m.Groups[1].Value.ToUpperInvariant() : null;
    }

    private static string Gl(string market) => market switch { "AE" => "ae", "US" => "us", _ => "in" };

    /// <summary>The search for a listing with a given provider, or null when it can't be priced (missing codes, past date, unsupported).</summary>
    public MarketLookup? BuildLookup(Inventory inv, string sellerMarket, PriceProvider provider)
    {
        var today = DateTime.UtcNow.Date;
        var start = inv.StartDate?.Date;
        if (start != null && start < today) return null;
        if (!CategoriesOf(provider).Contains(inv.Category)) return null;
        var attrs = Json.ParseObject(inv.AttributesJson) as System.Text.Json.Nodes.JsonObject;
        string? Attr(string k) => attrs?[k]?.ToString();
        var simBase = inv.IsResale ? 0 : inv.TierPrice(CustomerTier.Open, inv.NetPrice);
        var f = new Dictionary<string, string> { ["currency"] = inv.Currency, ["gl"] = Gl(sellerMarket), ["title"] = inv.Title };
        if (inv.Origin != null) f["city"] = inv.Origin;
        if (inv.Destination != null) f["destination"] = inv.Destination;
        if (start != null) f["date"] = start.Value.ToString("yyyy-MM-dd");

        string key; string label; string? match = null;
        if (inv.Category == InventoryCategory.Airline)
        {
            var from = Iata(inv.Origin); var to = Iata(inv.Destination);
            if (from == null || to == null || start == null) return null;
            var ret = inv.EndDate?.Date;
            var roundTrip = ret != null && ret > start;
            f["from"] = from; f["to"] = to;
            if (roundTrip) f["return"] = ret!.Value.ToString("yyyy-MM-dd");
            f["trip"] = roundTrip ? "round" : "oneway";
            match = Attr("airline");
            if (match != null) f["airline"] = match;
            if (FlightNo(Attr("flightNumber")) is { } fn) f["flight"] = fn;
            if (roundTrip && FlightNo(Attr("returnFlightNumber")) is { } rfn) f["returnFlight"] = rfn;
            key = $"flight:{from}-{to}:{start:yyyy-MM-dd}:{(roundTrip ? $"RT{ret:yyyy-MM-dd}" : "OW")}:{inv.Currency}";
            // STSNP compares like for like: same airline (and flight when known), so each airline / flight has its own price.
            if (provider.Kind == "Stsnp") key += $":{AirlineCode(match, f.GetValueOrDefault("flight")) ?? "any"}:{f.GetValueOrDefault("flight") ?? ""}:{f.GetValueOrDefault("returnFlight") ?? ""}";
            label = "Google Flights";
        }
        else if (inv.Category == InventoryCategory.Hotel)
        {
            var name = Attr("hotelName");
            if (string.IsNullOrWhiteSpace(name) || start == null) return null;
            f["hotel"] = name; f["checkin"] = start.Value.ToString("yyyy-MM-dd"); f["checkout"] = start.Value.AddDays(1).ToString("yyyy-MM-dd");
            match = name;
            key = $"hotel:{name.Trim().ToLowerInvariant()}|{(inv.Origin ?? "").Trim().ToLowerInvariant()}:{start:yyyy-MM-dd}:{inv.Currency}";
            label = "Google Hotels";
        }
        else
        {
            key = $"{inv.Category.ToString().ToLowerInvariant()}:{inv.Title.Trim().ToLowerInvariant()}|{(inv.Origin ?? "").Trim().ToLowerInvariant()}:{start:yyyy-MM-dd}:{inv.Currency}";
            label = inv.Category.ToString();
        }

        if (provider.Kind is "Stsnp" or "StsnpHotel") label = string.IsNullOrWhiteSpace(provider.Label) ? "STSNP" : provider.Label!;
        if (provider.Kind == "Custom")
        {
            // Every placeholder in the URL must have a value, or this listing can't be looked up with this API.
            var needed = Placeholder().Matches(provider.UrlTemplate ?? "").Select(m => m.Groups[1].Value).Where(n => n != "key");
            if (needed.Any(n => !f.ContainsKey(n))) return null;
            label = string.IsNullOrWhiteSpace(provider.Label) ? provider.Name : provider.Label!;
        }
        return new MarketLookup($"p{provider.Id}:{key}", inv.Category, label, f, inv.Currency, simBase, match);
    }

    private static string Today => DateTime.UtcNow.ToString("yyyyMMdd");
    private static string ThisMonth => DateTime.UtcNow.ToString("yyyyMM");

    public async Task<int> CallsTodayAsync() =>
        (await db.PriceProviders.AsNoTracking().Where(p => p.Kind != "Simulated").ToListAsync()).Where(p => p.CallsDay == Today).Sum(p => p.CallsToday);

    private static void Count(PriceProvider p)
    {
        if (p.CallsDay != Today) { p.CallsDay = Today; p.CallsToday = 0; }
        if (p.CallsMonthKey != ThisMonth) { p.CallsMonthKey = ThisMonth; p.CallsMonth = 0; }
        p.CallsToday++; p.CallsMonth++;
    }

    /// <summary>Calls the provider now and stores the price. Respects the platform's daily limit.</summary>
    public async Task<MarketPriceQuote> FetchAsync(PriceProvider providerRef, MarketLookup l, CancellationToken ct = default)
    {
        var provider = await db.PriceProviders.FirstAsync(p => p.Id == providerRef.Id, ct);
        if (!Usable(provider)) throw new AppException($"{provider.Name} is not set up or switched off.");
        if (provider.Kind == "Simulated" && l.SimulationBase <= 0) throw new AppException("Test mode can't simulate a price for this listing.");
        if (provider.Kind != "Simulated")
        {
            var s = await settings.GetAsync();
            if (await CallsTodayAsync() >= s.DailyBudget) throw new AppException("Today's price lookup limit has been reached. Raise it under Admin → Deals or try tomorrow.");
        }

        var quote = await db.MarketPriceQuotes.FirstOrDefaultAsync(q => q.Key == l.Key, ct);
        if (quote == null) { quote = new MarketPriceQuote { Key = l.Key }; db.MarketPriceQuotes.Add(quote); }
        quote.Category = l.Category; quote.Currency = l.Currency; quote.FetchedAt = DateTime.UtcNow; quote.Source = SourceOf(provider);
        quote.Error = null; quote.LowestPrice = null; quote.TypicalLow = null; quote.TypicalHigh = null; quote.PriceLevel = null; quote.Carrier = null; quote.Link = null;

        try
        {
            switch (provider.Kind)
            {
                case "Simulated": Simulate(l, quote); break;
                case "SerpApi": Count(provider); await FetchSerpApiAsync(KeyOf(provider)!, l, quote, ct); break;
                case "Stsnp": Count(provider); await FetchStsnpAsync(provider, l, quote, ct); break;
                case "StsnpHotel": Count(provider); await FetchStsnpHotelAsync(provider, l, quote, ct); break;
                default: Count(provider); await FetchCustomAsync(provider, l, quote, ct); break;
            }
        }
        catch (Exception ex) when (ex is not AppException)
        {
            log.LogWarning(ex, "Market price lookup failed for {Key}", l.Key);
            quote.Error = "Lookup failed. It will be retried later.";
        }
        await db.SaveChangesAsync(ct);
        return quote;
    }

    /// <summary>Development stand-in: a stable pseudo price around the listing's open price.</summary>
    private static void Simulate(MarketLookup l, MarketPriceQuote q)
    {
        var h = 0u;
        foreach (var ch in l.Key[(l.Key.IndexOf(':') + 1)..]) h = h * 31 + ch;
        var factor = 0.96m + (h % 32) / 100m; // 0.96 – 1.27
        q.LowestPrice = Math.Round(l.SimulationBase * factor, 0);
        q.TypicalLow = Math.Round(l.SimulationBase * 1.02m, 0);
        q.TypicalHigh = Math.Round(l.SimulationBase * 1.30m, 0);
        q.PriceLevel = factor < 1.02m ? "low" : factor > 1.2m ? "high" : "typical";
        q.Carrier = l.MatchName;
        q.Link = l.Category == InventoryCategory.Airline ? "https://www.google.com/travel/flights" : "https://www.google.com/travel/hotels";
    }

    // ---------------- SerpApi (Google Flights / Google Hotels) ----------------

    private async Task FetchSerpApiAsync(string apiKey, MarketLookup l, MarketPriceQuote q, CancellationToken ct)
    {
        var f = l.Fields;
        var query = l.Category == InventoryCategory.Airline
            ? new Dictionary<string, string>
            {
                ["engine"] = "google_flights", ["departure_id"] = f["from"], ["arrival_id"] = f["to"], ["outbound_date"] = f["date"],
                ["type"] = f["trip"] == "round" ? "1" : "2", ["currency"] = f["currency"], ["hl"] = "en", ["gl"] = f["gl"], ["adults"] = "1",
            }
            : new Dictionary<string, string>
            {
                ["engine"] = "google_hotels", ["q"] = $"{f["hotel"]} {f.GetValueOrDefault("city")}".Trim(), ["check_in_date"] = f["checkin"], ["check_out_date"] = f["checkout"],
                ["adults"] = "2", ["currency"] = f["currency"], ["hl"] = "en", ["gl"] = f["gl"],
            };
        if (f.TryGetValue("return", out var ret)) query["return_date"] = ret;
        query["api_key"] = apiKey;
        var url = "https://serpapi.com/search.json?" + string.Join("&", query.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
        using var res = await http.CreateClient("priceapi").GetAsync(url, ct);
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
        var root = doc.RootElement;
        if (root.TryGetProperty("error", out var err)) { q.Error = err.GetString(); return; }
        if (root.TryGetProperty("search_metadata", out var meta))
            q.Link = Str(meta, "google_flights_url") ?? Str(meta, "google_hotels_url");
        if (l.Category == InventoryCategory.Airline) ParseFlights(root, q);
        else ParseHotels(root, q, l.MatchName);
        if (q.LowestPrice == null && q.Error == null) q.Error = "No price found on Google for this search.";
    }

    private static void ParseFlights(JsonElement root, MarketPriceQuote q)
    {
        foreach (var listName in new[] { "best_flights", "other_flights" })
        {
            if (!root.TryGetProperty(listName, out var list) || list.ValueKind != JsonValueKind.Array) continue;
            foreach (var f in list.EnumerateArray())
            {
                if (!f.TryGetProperty("price", out var p) || p.ValueKind != JsonValueKind.Number) continue;
                var v = p.GetDecimal();
                if (q.LowestPrice != null && v >= q.LowestPrice) continue;
                q.LowestPrice = v;
                q.Carrier = f.TryGetProperty("flights", out var legs) && legs.ValueKind == JsonValueKind.Array && legs.GetArrayLength() > 0 ? Str(legs[0], "airline") : null;
            }
        }
        if (root.TryGetProperty("price_insights", out var pi))
        {
            if (q.LowestPrice == null && pi.TryGetProperty("lowest_price", out var lp) && lp.ValueKind == JsonValueKind.Number) q.LowestPrice = lp.GetDecimal();
            q.PriceLevel = Str(pi, "price_level");
            if (pi.TryGetProperty("typical_price_range", out var r) && r.ValueKind == JsonValueKind.Array && r.GetArrayLength() == 2
                && r[0].ValueKind == JsonValueKind.Number && r[1].ValueKind == JsonValueKind.Number)
            { q.TypicalLow = r[0].GetDecimal(); q.TypicalHigh = r[1].GetDecimal(); }
        }
    }

    private static void ParseHotels(JsonElement root, MarketPriceQuote q, string? hotelName)
    {
        if (root.TryGetProperty("name", out _) && root.TryGetProperty("rate_per_night", out var direct))
        {
            q.LowestPrice = Num(direct, "extracted_lowest");
            q.Carrier = Str(root, "name");
            return;
        }
        if (!root.TryGetProperty("properties", out var props) || props.ValueKind != JsonValueKind.Array) return;
        var words = (hotelName ?? "").ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => w.Length > 2 && w != "hotel" && w != "resort").Take(3).ToList();
        foreach (var p in props.EnumerateArray())
        {
            var name = Str(p, "name") ?? "";
            if (words.Count == 0 || !words.All(w => name.Contains(w, StringComparison.OrdinalIgnoreCase))) continue;
            if (p.TryGetProperty("rate_per_night", out var rate)) q.LowestPrice = Num(rate, "extracted_lowest");
            q.Carrier = name;
            q.Link = Str(p, "link") ?? q.Link;
            return;
        }
        q.Error = "This hotel was not found on Google Hotels. Add a market price on the listing instead.";
    }

    // ---------------- Custom JSON API ----------------

    public string BuildCustomUrl(PriceProvider p, MarketLookup l, bool maskKey = false)
    {
        var key = maskKey ? "•••" : KeyOf(p) ?? "";
        return Placeholder().Replace(p.UrlTemplate ?? "", m =>
        {
            var name = m.Groups[1].Value;
            if (name == "key") return string.IsNullOrEmpty(p.AuthHeader) ? Uri.EscapeDataString(key) : "";
            return l.Fields.TryGetValue(name, out var v) ? Uri.EscapeDataString(v) : "";
        });
    }

    private async Task FetchCustomAsync(PriceProvider p, MarketLookup l, MarketPriceQuote q, CancellationToken ct, Action<string>? raw = null)
    {
        var url = BuildCustomUrl(p, l);
        if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) throw new AppException("Custom API URLs must start with https://");
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (!string.IsNullOrWhiteSpace(p.AuthHeader) && KeyOf(p) is { } k) req.Headers.TryAddWithoutValidation(p.AuthHeader, k);
        req.Headers.Accept.ParseAdd("application/json");
        using var res = await http.CreateClient("priceapi").SendAsync(req, ct);
        var body = await res.Content.ReadAsStringAsync(ct);
        raw?.Invoke(body.Length > 3000 ? body[..3000] + "…" : body);
        if (!res.IsSuccessStatusCode) { q.Error = $"The API answered {(int)res.StatusCode}."; return; }
        using var doc = JsonDocument.Parse(body);
        q.LowestPrice = JsonPath.Numbers(doc.RootElement, p.PricePath!).Where(v => v > 0).DefaultIfEmpty().Min() is var min && min > 0 ? min : null;
        if (!string.IsNullOrWhiteSpace(p.CarrierPath)) q.Carrier = JsonPath.Strings(doc.RootElement, p.CarrierPath).FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(p.LinkPath)) q.Link = JsonPath.Strings(doc.RootElement, p.LinkPath).FirstOrDefault(s => s.StartsWith("http"));
        if (q.LowestPrice == null) q.Error = $"No number found at \"{p.PricePath}\" in the response.";
    }

    /// <summary>Admin "Test" button: runs a provider against one listing and shows what came back (not cached, not charged).</summary>
    public async Task<object> TestAsync(PriceProvider p, Inventory inv, string sellerMarket, CancellationToken ct)
    {
        var l = BuildLookup(inv, sellerMarket, p) ?? throw new AppException("This listing can't be looked up with this API (missing codes, a past date, or a placeholder the listing has no value for).");
        var q = new MarketPriceQuote { Key = l.Key, Category = l.Category, Currency = l.Currency };
        string? raw = null;
        try
        {
            switch (p.Kind)
            {
                case "Simulated": if (l.SimulationBase <= 0) throw new AppException("Test mode can't simulate resale listings."); Simulate(l, q); break;
                case "SerpApi": if (KeyOf(p) is not { } key) throw new AppException("Add the SerpApi key first."); await FetchSerpApiAsync(key, l, q, ct); break;
                case "Stsnp": await FetchStsnpAsync(p, l, q, ct, r => raw = r); break;
                case "StsnpHotel": await FetchStsnpHotelAsync(p, l, q, ct, r => raw = r); break;
                default: await FetchCustomAsync(p, l, q, ct, r => raw = r); break;
            }
        }
        catch (JsonException) { q.Error = "The response was not valid JSON."; }
        catch (HttpRequestException ex) { q.Error = $"Could not reach the API: {ex.Message}"; }
        catch (TaskCanceledException) { q.Error = "The API took too long to answer."; }
        return new
        {
            listing = inv.Title, label = l.Label, fields = l.Fields,
            url = p.Kind == "Custom" ? BuildCustomUrl(p, l, maskKey: true) : p.Kind is "Stsnp" or "StsnpHotel" ? p.UrlTemplate : null,
            price = q.LowestPrice, currency = q.Currency, carrier = q.Carrier, link = q.Link, level = q.PriceLevel, error = q.Error, raw,
        };
    }

    private static string? Str(JsonElement e, string p) => e.TryGetProperty(p, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    private static decimal? Num(JsonElement e, string p) => e.TryGetProperty(p, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDecimal() : null;

    // ---------------- Checks (charged to sellers) ----------------

    /// <summary>A seller's check on one listing: charge it (per the admin's billing rules), then use or fetch the price.</summary>
    public async Task<(ChargeResult Charge, MarketPriceQuote? Quote)> CheckListingAsync(Inventory inv, bool manual, CancellationToken ct = default)
    {
        var s = await settings.GetAsync();
        var active = await ActiveProvidersAsync();
        var provider = ProviderFor(inv.Category, s, active, CategoriesOf) ?? throw new AppException("No price API is set up for this kind of product.");
        var market = await db.Users.Where(u => u.Id == inv.SellerId).Select(u => u.MarketCode).FirstAsync(ct);
        var l = BuildLookup(inv, market, provider) ?? throw new AppException(inv.Category == InventoryCategory.Airline
            ? "Needs airport codes in From/To, e.g. 'New Delhi (DEL)', and a future date."
            : "This listing is missing details the price API needs (name, city or a future date).");

        var quote = await db.MarketPriceQuotes.FirstOrDefaultAsync(q => q.Key == l.Key, ct);
        var maxAge = manual ? TimeSpan.FromHours(1) : TimeSpan.FromHours(s.CacheHours);
        // A price saved from another API (the admin switched) is out of date too.
        var needFetch = quote == null || quote.Error != null || quote.FetchedAt < DateTime.UtcNow - maxAge || quote.Source != SourceOf(provider);
        if (needFetch && provider.Kind != "Simulated" && await CallsTodayAsync() >= s.DailyBudget)
            throw new AppException("Today's price lookup limit has been reached. Try again tomorrow.");

        var charge = await billing.ChargeCheckAsync(inv.SellerId, inv.Id, inv.Title, manual);
        if (!charge.Allowed) { await db.SaveChangesAsync(ct); return (charge, quote); }
        if (needFetch) quote = await FetchAsync(provider, l, ct);
        inv.MarketCheckValidUntil = DateTime.UtcNow.AddHours(s.CacheHours * 2);
        await db.SaveChangesAsync(ct);
        return (charge, quote);
    }

    /// <summary>
    /// Market fare watch on save: right after a seller saves a listing of a category compared by a price API, its market fare is
    /// looked up (an automatic check: plan free checks, then the seller's billing). Quietly skipped when switched off, not set up,
    /// over the daily limit or not allowed by billing.
    /// </summary>
    public async Task<bool> WatchOnSaveAsync(int inventoryId, CancellationToken ct = default)
    {
        var s = await settings.GetAsync();
        if (!s.WatchOnSave) return false;
        var inv = await db.Inventories.FirstOrDefaultAsync(i => i.Id == inventoryId, ct);
        if (inv == null || inv.IsResale || inv.SupplierConnectionId != null || inv.Status != InventoryStatus.Active) return false;
        if (!s.Compare.TryGetValue(inv.Category, out var src) || src != CompareSource.Api) return false;
        if (await db.SellerAccounts.AnyAsync(a => a.UserId == inv.SellerId && !a.AutoChecks, ct)) return false;
        try { var (charge, quote) = await CheckListingAsync(inv, manual: false, ct); return charge.Allowed && quote != null; }
        catch (AppException ex) { log.LogInformation("Fare watch on save skipped for listing {Id}: {Reason}", inventoryId, ex.Message); return false; }
    }

    /// <summary>Runs <see cref="WatchOnSaveAsync"/> in the background so saving a listing never waits for the price API.</summary>
    public static void QueueWatch(IServiceScopeFactory scopes, int inventoryId) => _ = Task.Run(async () =>
    {
        try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<MarketPriceService>().WatchOnSaveAsync(inventoryId); }
        catch { /* never break a save */ }
    });

    /// <summary>Background job: automatic checks for advertised listings that are due, within the daily limit.</summary>
    public async Task<int> RefreshDueAsync(int maxPerRun, CancellationToken ct, TimeSpan? budget = null)
    {
        var stopAt = budget == null ? DateTime.MaxValue : DateTime.UtcNow + budget.Value;
        var s = await settings.GetAsync();
        var active = await ActiveProvidersAsync();
        if (active.Count == 0) return 0;
        var apiCats = s.Compare.Where(c => c.Value == CompareSource.Api).Select(c => c.Key).ToList();
        var today = DateTime.UtcNow.Date;
        var due = DateTime.UtcNow.AddHours(s.CacheHours);
        var retryBefore = DateTime.UtcNow.AddHours(-Math.Max(1, s.CacheHours / 2));
        var optedOut = await db.SellerAccounts.Where(a => !a.AutoChecks).Select(a => a.UserId).ToListAsync(ct);
        var candidates = await db.Inventories
            .Where(i => i.Status == InventoryStatus.Active && (s.WatchAllListings || (i.AdvertiseDeal && i.Visibility == Visibility.Marketplace)) &&
                        i.SourceInventoryId == null && i.SupplierConnectionId == null &&
                        apiCats.Contains(i.Category) && (i.StartDate == null || i.StartDate >= today) &&
                        (i.MarketCheckValidUntil == null || i.MarketCheckValidUntil < due) && !optedOut.Contains(i.SellerId) &&
                        (i.MarketCheckAttemptAt == null || i.MarketCheckAttemptAt < retryBefore))
            .OrderBy(i => i.MarketCheckAttemptAt).Take(maxPerRun * 2).ToListAsync(ct);
        var n = 0;
        foreach (var inv in candidates)
        {
            if (n >= maxPerRun || DateTime.UtcNow > stopAt) break; // the admin's "Refresh now" stops after its time; the background job does the rest
            var provider = ProviderFor(inv.Category, s, active, CategoriesOf);
            if (provider == null) continue;
            var market = await db.Users.Where(u => u.Id == inv.SellerId).Select(u => u.MarketCode).FirstAsync(ct);
            var l = BuildLookup(inv, market, provider);
            inv.MarketCheckAttemptAt = DateTime.UtcNow;
            if (l == null || (provider.Kind == "Simulated" && l.SimulationBase <= 0)) { await db.SaveChangesAsync(ct); continue; }
            try { var (charge, _) = await CheckListingAsync(inv, manual: false, ct); if (charge.Allowed) n++; }
            catch (AppException ex) { log.LogInformation("Auto check skipped for listing {Id}: {Reason}", inv.Id, ex.Message); if (ex.Message.Contains("limit")) break; }
        }
        return n;
    }
}

/// <summary>Tiny JSON path reader for custom APIs: "data.items[0].price", "offers[].price" (all items), "min:" prefix allowed.</summary>
public static class JsonPath
{
    private static IEnumerable<JsonElement> Walk(JsonElement root, string path)
    {
        path = path.Trim();
        if (path.StartsWith("min:", StringComparison.OrdinalIgnoreCase)) path = path[4..];
        var current = new List<JsonElement> { root };
        foreach (var raw in Regex.Split(path, @"\.(?![^\[]*\])").Where(t => t.Length > 0))
        {
            var m = Regex.Match(raw, @"^([^\[]*)((\[\d*\])*)$");
            var name = m.Groups[1].Value;
            var next = new List<JsonElement>();
            foreach (var el in current)
            {
                var e = el;
                if (name.Length > 0)
                {
                    if (int.TryParse(name, out var idx) && e.ValueKind == JsonValueKind.Array) { if (idx < e.GetArrayLength()) next.Add(e[idx]); continue; }
                    if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty(name, out e)) continue;
                }
                var items = new List<JsonElement> { e };
                foreach (Match b in Regex.Matches(m.Groups[2].Value, @"\[(\d*)\]"))
                {
                    var expanded = new List<JsonElement>();
                    foreach (var it in items.Where(x => x.ValueKind == JsonValueKind.Array))
                        if (b.Groups[1].Value == "") expanded.AddRange(it.EnumerateArray());
                        else if (int.TryParse(b.Groups[1].Value, out var i) && i < it.GetArrayLength()) expanded.Add(it[i]);
                    items = expanded;
                }
                next.AddRange(items);
            }
            current = next;
        }
        return current;
    }

    public static IEnumerable<JsonElement> Elements(JsonElement root, string path) => string.IsNullOrWhiteSpace(path) ? [root] : Walk(root, path);

    public static IEnumerable<decimal> Numbers(JsonElement root, string path) => Walk(root, path).Select(e => e.ValueKind switch
    {
        JsonValueKind.Number => e.GetDecimal(),
        JsonValueKind.String when decimal.TryParse(e.GetString(), NumberStyles.Number, CultureInfo.InvariantCulture, out var d) => d,
        _ => -1m,
    }).Where(v => v >= 0);

    public static IEnumerable<string> Strings(JsonElement root, string path) =>
        Walk(root, path).Where(e => e.ValueKind is JsonValueKind.String or JsonValueKind.Number).Select(e => e.ToString());
}

public class MarketPriceRefresher(IServiceScopeFactory scopes, ILogger<MarketPriceRefresher> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(10), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var n = await scope.ServiceProvider.GetRequiredService<MarketPriceService>().RefreshDueAsync(25, ct);
                if (n > 0) log.LogInformation("Ran {Count} automatic price check(s)", n);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Market price refresh failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(20), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

/// <summary>Lowest fare per route, featured listings and the market comparison.</summary>
public class DealService(AppDbContext db, DealSettings settings, ServiceBilling billing, MarketService market, MarketPriceService prices, PublicViewService publicView)
{
    private static string Norm(string? s) => Regex.Replace((s ?? "").ToLowerInvariant(), @"[^a-z0-9]+", " ").Trim();
    /// <summary>Offers on the same route are compared. A round-trip airfare is its own route (never compared with one-way fares).</summary>
    public static string RouteKey(Inventory i) => $"{i.Category}|{Norm(i.Origin)}|{Norm(i.Destination)}|{i.Currency}" +
        (i.Category == InventoryCategory.Airline && i.AttributesJson.Contains("\"Round trip\"", StringComparison.OrdinalIgnoreCase) ? "|return" : "");
    private static bool Featured(Inventory i) => i.FeaturedUntil > DateTime.UtcNow;

    private record Mp(decimal Price, string Label, string? Level, string? Carrier, DateTime At, string? Link, bool Manual);

    /// <summary>Market price per listing: the API price (when the seller's check is current) or the seller's own reference price.</summary>
    private async Task<Dictionary<int, Mp>> MarketPricesAsync(IEnumerable<Inventory> items, DealSettingsDto s)
    {
        var list = items.ToList();
        var bill = await billing.GetSettingsAsync();
        var active = await prices.ActiveProvidersAsync();
        var sellerIds = list.Select(i => i.SellerId).Distinct().ToList();
        var markets = await db.Users.AsNoTracking().Where(u => sellerIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.MarketCode);
        var lookups = list.ToDictionary(i => i.Id, i =>
        {
            var p = MarketPriceService.ProviderFor(i.Category, s, active, prices.CategoriesOf);
            return p == null ? null : prices.BuildLookup(i, markets.GetValueOrDefault(i.SellerId, "IN"), p);
        });
        var keys = lookups.Values.OfType<MarketLookup>().Select(l => l.Key).Distinct().ToList();
        var quotes = await db.MarketPriceQuotes.AsNoTracking().Where(q => keys.Contains(q.Key) && q.LowestPrice != null).ToDictionaryAsync(q => q.Key);

        var result = new Dictionary<int, Mp>();
        foreach (var i in list)
        {
            if (s.Compare[i.Category] == CompareSource.Off) continue;
            // With charging on, the API price shows only while the seller's own check is current.
            var entitled = !bill.Enabled || i.MarketCheckValidUntil > DateTime.UtcNow;
            if (entitled && lookups[i.Id] is { } l && quotes.TryGetValue(l.Key, out var q) && q.Currency == i.Currency)
                result[i.Id] = new Mp(q.LowestPrice!.Value, l.Label, q.PriceLevel, q.Carrier, q.FetchedAt, q.Link, false);
            else if (i.MarketReferencePrice is > 0)
                result[i.Id] = new Mp(i.MarketReferencePrice.Value, string.IsNullOrWhiteSpace(i.MarketReferenceSource) ? "market price" : i.MarketReferenceSource!, null, null,
                    i.MarketReferenceAt ?? i.UpdatedAt, null, true);
        }
        return result;
    }

    private static DealInfoDto Info(Inventory inv, decimal? price, int offers, decimal? lowest, Mp? mp)
    {
        decimal? savings = null; int? pct = null;
        if (price is > 0 && mp != null && mp.Price > 0)
        {
            savings = Math.Round(mp.Price - price.Value, 2);
            pct = (int)Math.Round(savings.Value / mp.Price * 100);
        }
        return new DealInfoDto(price != null && lowest != null && offers > 1 && price <= lowest, offers, lowest,
            mp?.Price, mp?.Label, mp?.Level, mp?.Carrier, savings, pct, mp?.At, mp?.Link, mp?.Manual ?? false, Featured(inv));
    }

    // ---------------- Portal (logged-in agents) ----------------

    private async Task<List<(Inventory Inv, MarketItemDto Dto)>> ViewerPoolAsync(int me)
    {
        var items = await market.VisibleTo(me, await market.MarketOf(me)).Include(i => i.Seller)
            .OrderByDescending(i => i.Id).Take(500).ToListAsync();
        var conns = await market.ConnectionsAsBuyer(me);
        var pool = new List<(Inventory, MarketItemDto)>();
        foreach (var i in items)
        {
            var rv = await market.ResaleViewAsync(i);
            if (i.IsResale && rv == null) continue;
            pool.Add((i, MarketService.ToMarketItem(i, me, conns.GetValueOrDefault(i.SellerId), false, rv)));
        }
        return pool;
    }

    public async Task<List<MarketItemDto>> EnrichAsync(int me, List<MarketItemDto> page)
    {
        var s = await settings.GetAsync();
        if (!s.PortalEnabled || page.Count == 0) return page;
        var pool = await ViewerPoolAsync(me);
        var groups = pool.Where(p => p.Dto.Price != null).GroupBy(p => RouteKey(p.Inv))
            .ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(x => x.Dto.Price!.Value)));
        var ids = page.Select(p => p.Id).ToHashSet();
        var invs = pool.Where(p => ids.Contains(p.Inv.Id)).Select(p => p.Inv).ToList();
        var missing = ids.Except(invs.Select(i => i.Id)).ToList();
        if (missing.Count > 0) invs.AddRange(await db.Inventories.AsNoTracking().Where(i => missing.Contains(i.Id)).ToListAsync());
        var byId = invs.ToDictionary(i => i.Id);
        var mps = await MarketPricesAsync(invs, s);
        return page.Select(d =>
        {
            if (!byId.TryGetValue(d.Id, out var inv)) return d;
            var g = groups.GetValueOrDefault(RouteKey(inv));
            return d with { Deal = Info(inv, d.Price, g.Count, g.Count > 0 ? g.Min : null, mps.GetValueOrDefault(d.Id)) };
        }).ToList();
    }

    /// <summary>Best deals for a logged-in agent: featured listings, then the lowest offer per route, biggest saving first.</summary>
    public async Task<List<MarketItemDto>> PortalDealsAsync(int me, InventoryCategory? category, int take)
    {
        var s = await settings.GetAsync();
        if (!s.PortalEnabled) return [];
        var pool = (await ViewerPoolAsync(me)).Where(p => p.Dto.Price != null && !p.Dto.IsOwn && p.Inv.AdvertiseDeal && p.Dto.AvailableQuantity > 0 &&
                                                          (category == null || p.Inv.Category == category)).ToList();
        var groups = pool.GroupBy(p => RouteKey(p.Inv)).ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(x => x.Dto.Price!.Value)));
        var chosen = pool.GroupBy(p => RouteKey(p.Inv)).Select(g => g.OrderBy(x => x.Dto.Price).First())
            .Concat(pool.Where(p => Featured(p.Inv))).DistinctBy(p => p.Inv.Id).ToList();
        var mps = await MarketPricesAsync(chosen.Select(b => b.Inv), s);
        var items = chosen.Select(b =>
        {
            var g = groups[RouteKey(b.Inv)];
            return b.Dto with { Deal = Info(b.Inv, b.Dto.Price, g.Count, g.Min, mps.GetValueOrDefault(b.Inv.Id)) };
        });
        return items.Where(d => d.Deal!.IsFeatured || !s.OnlyWhenCheaper || d.Deal.Savings is null || d.Deal.Savings > 0)
            .OrderByDescending(d => d.Deal!.IsFeatured)
            .ThenByDescending(d => d.Deal!.SavingsPercent ?? int.MinValue)
            .ThenBy(d => d.StartDate ?? DateTime.MaxValue)
            .Take(take).ToList();
    }

    // ---------------- Public website ----------------

    /// <summary>
    /// Home page snapshot (HomeShowcaseService): the lowest offer per route from the given listings, with the market comparison, prices
    /// always filled in. Lowest fare first, taking each product's cheapest before its second cheapest so one product doesn't fill the row.
    /// </summary>
    public async Task<List<PublicDealDto>> SnapshotDealsAsync(List<Inventory> items, int take)
    {
        var s = await settings.GetAsync();
        decimal Open(Inventory i) => i.TierPrice(CustomerTier.Open, i.NetPrice);
        items = items.Where(i => Open(i) > 0).ToList();
        var groups = items.GroupBy(RouteKey).ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(Open)));
        var chosen = items.GroupBy(RouteKey).Select(g => g.OrderBy(Open).First()).ToList();
        var mps = await MarketPricesAsync(chosen, s);
        var list = chosen.Select(i =>
        {
            var g = groups[RouteKey(i)];
            var price = Open(i);
            var info = Info(i, price, g.Count, g.Min, mps.GetValueOrDefault(i.Id));
            var attrs = Json.ParseObject(i.AttributesJson) as System.Text.Json.Nodes.JsonObject;
            var brand = attrs?["airline"]?.ToString() ?? attrs?["hotelName"]?.ToString() ?? attrs?["cruiseLine"]?.ToString();
            return new PublicDealDto(i.Id, i.Category, i.Title, i.Origin, i.Destination, i.StartDate, i.EndDate, i.Currency, price, i.Unit, i.IsPerNight,
                info.IsLowest ? g.Count : 1, i.Seller.MarketCode, brand, info.MarketPrice, info.MarketLabel, info.PriceLevel, info.Savings, info.SavingsPercent,
                info.IsFeatured, info.Savings);
        }).ToList();
        return list.GroupBy(d => d.Category)
            .SelectMany(g => g.OrderBy(d => d.Currency == "INR" ? 0 : 1).ThenBy(d => d.Price).Select((d, rank) => (d, rank)))
            .OrderBy(x => x.rank).ThenBy(x => x.d.Currency == "INR" ? 0 : 1).ThenBy(x => x.d.Price)
            .Select(x => x.d).Take(take).ToList();
    }

    public async Task<PublicDealsDto> PublicDealsAsync(string? marketCode, InventoryCategory? category, int take)
    {
        var s = await settings.GetAsync();
        if (s.PublicMode == PublicDealsMode.Off) return new PublicDealsDto(s.PublicMode, []);
        // What visitors may see (owner, 21 Nov 2026): only a few deals, none from categories closed to visitors.
        var view = await publicView.GetAsync();
        var closed = view.Categories.Where(c => c.Mode == PublicViewMode.Off).Select(c => c.Category).ToList();
        var teaser = view.Categories.Where(c => c.Mode == PublicViewMode.Teaser).Select(c => c.Category).ToHashSet();
        take = Math.Min(take, view.DealsOnHome);
        if (take <= 0 || (category.HasValue && closed.Contains(category.Value))) return new PublicDealsDto(s.PublicMode, []);
        var today = DateTime.UtcNow.Date;
        var q = db.Inventories.AsNoTracking().Include(i => i.Seller)
            .Where(i => i.Status == InventoryStatus.Active && i.Visibility == Visibility.Marketplace && i.AdvertiseDeal && !i.TrustHold &&
                        i.SourceInventoryId == null && i.AvailableQuantity > 0 &&
                        (i.UseRateCalendar ? i.EndDate == null || i.EndDate >= today : i.StartDate == null || i.StartDate >= today));
        if (category.HasValue) q = q.Where(i => i.Category == category);
        if (closed.Count > 0) q = q.Where(i => !closed.Contains(i.Category));
        if (!string.IsNullOrWhiteSpace(marketCode))
        {
            var m = $",{marketCode.Trim().ToUpperInvariant()},";
            q = q.Where(i => i.AllMarkets || i.Markets.Contains(m));
        }
        var items = await q.OrderByDescending(i => i.Id).Take(500).ToListAsync();
        decimal Open(Inventory i) => i.TierPrice(CustomerTier.Open, i.NetPrice);
        var groups = items.GroupBy(RouteKey).ToDictionary(g => g.Key, g => (Count: g.Count(), Min: g.Min(Open)));
        var chosen = items.GroupBy(RouteKey).Select(g => g.OrderBy(Open).First()).Concat(items.Where(Featured)).DistinctBy(i => i.Id).ToList();
        var mps = await MarketPricesAsync(chosen, s);
        var showPrices = s.PublicMode == PublicDealsMode.Prices;

        var deals = chosen.Select(i =>
        {
            var g = groups[RouteKey(i)];
            var price = Open(i);
            var info = Info(i, price, g.Count, g.Min, mps.GetValueOrDefault(i.Id));
            var attrs = Json.ParseObject(i.AttributesJson) as System.Text.Json.Nodes.JsonObject;
            var brand = attrs?["airline"]?.ToString() ?? attrs?["hotelName"]?.ToString() ?? attrs?["cruiseLine"]?.ToString();
            return new PublicDealDto(i.Id, i.Category, i.Title, i.Origin, i.Destination, i.StartDate, i.EndDate,
                i.Currency, showPrices ? price : null, i.Unit, i.IsPerNight, info.IsLowest && !teaser.Contains(i.Category) ? g.Count : 1, i.Seller.MarketCode, brand,
                showPrices ? info.MarketPrice : null, info.MarketLabel, info.PriceLevel, showPrices ? info.Savings : null, info.SavingsPercent,
                info.IsFeatured, info.Savings);
        })
        .Where(d => d.IsFeatured || !s.OnlyWhenCheaper || d.RawSavings is null || d.RawSavings > 0)
        .OrderByDescending(d => d.IsFeatured)
        .ThenByDescending(d => d.SavingsPercent is > 0 ? d.SavingsPercent : int.MinValue)
        .ThenBy(d => d.StartDate ?? DateTime.MaxValue)
        .Take(take).ToList();
        return new PublicDealsDto(s.PublicMode, deals);
    }
}
