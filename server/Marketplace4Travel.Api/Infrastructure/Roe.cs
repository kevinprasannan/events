using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One day's market rate: units of <see cref="Currency"/> per 1 USD (cross rates are worked out from these).</summary>
public class RoeRate
{
    public int Id { get; set; }
    public DateTime Day { get; set; }
    public string Currency { get; set; } = "";
    public decimal PerUsd { get; set; }
    public string Source { get; set; } = "";
    public DateTime FetchedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>1 <see cref="From"/> = <see cref="Rate"/> <see cref="To"/> (e.g. 1 AED = 22.80 INR).</summary>
public record RoePair(string From, string To, decimal Rate);
public record RoeAgencyRate(int UserId, string From, string To, decimal Rate, string? Note);
/// <summary>MarginPercent is added to every market cross rate (not to admin's fixed rates).</summary>
public record RoeSettingsDto(bool Auto, string SourceUrl, decimal MarginPercent, List<RoePair> Manual, List<RoeAgencyRate> Agency, string Disclaimer);
public record RoeRowDto(string Currency, decimal? PerUsd, decimal? PerInr, decimal? InrPer, DateTime? Day);
public record RoeAdminDto(RoeSettingsDto Settings, List<RoeRowDto> Market, DateTime? LastFetch, string? LastSource, List<string> Currencies, Dictionary<int, string> AgencyNames);
public record RoeHistoryPoint(DateTime Day, decimal Rate);
/// <summary>A converted rate: 1 From = Rate To, and where it came from (agency / admin / market / own).</summary>
public record RoeQuote(decimal Rate, string Source, DateTime? Day);

/// <summary>
/// Common exchange rates (owner, 21 Nov 2026: seller prices in INR, an AED buyer sees the equal amount; "ROE common but based on disclaimer";
/// chose automatic daily rates + admin control, admin override per agency, and the buyer's own view rate). Display and information only:
/// bookings are priced and paid in the seller's currency; a payment records its equivalent at that day's rate.
/// Order: admin rate for the agency → admin's fixed rate → market rate (+ margin).
/// </summary>
public class RoeService(AppDbContext db, IConfiguration config, IHttpClientFactory http, NotificationService notify, IMemoryCache cache, ILogger<RoeService> log)
{
    private const string Key = "roe.settings";
    public static readonly string[] Currencies = ["INR", "AED", "USD", "EUR", "GBP", "SAR", "QAR", "OMR", "SGD", "THB", "MYR", "LKR", "NPR", "AUD", "CAD"];
    public const string DefaultDisclaimer = "Exchange rates are indicative and updated daily from market rates. Bookings are priced and paid in the supplier's currency; the converted amount is for information only and may differ from your bank's rate on the payment day.";
    private bool Simulated => string.Equals(config["Roe:Provider"], "Simulated", StringComparison.OrdinalIgnoreCase);

    /// <summary>Fixed rates for tests / offline (per USD).</summary>
    public static readonly Dictionary<string, decimal> SimulatedPerUsd = new()
    {
        ["INR"] = 83.20m, ["AED"] = 3.6725m, ["USD"] = 1m, ["EUR"] = 0.92m, ["GBP"] = 0.79m, ["SAR"] = 3.75m, ["QAR"] = 3.64m, ["OMR"] = 0.385m,
        ["SGD"] = 1.34m, ["THB"] = 35.5m, ["MYR"] = 4.70m, ["LKR"] = 300m, ["NPR"] = 133m, ["AUD"] = 1.52m, ["CAD"] = 1.36m,
    };

    public RoeSettingsDto Defaults => new(true, "https://open.er-api.com/v6/latest/USD", 0, [], [], DefaultDisclaimer);

    public async Task<RoeSettingsDto> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        if (v == null) return Defaults;
        try { return JsonSerializer.Deserialize<RoeSettingsDto>(v, Json.Options) ?? Defaults; } catch { return Defaults; }
    }

    static string Cur(string c) => (c ?? "").Trim().ToUpperInvariant();

    public async Task<RoeSettingsDto> SaveAsync(RoeSettingsDto s)
    {
        if (s.MarginPercent is < -10 or > 20) throw new AppException("Margin: -10% to 20%.");
        if (!Uri.TryCreate(s.SourceUrl, UriKind.Absolute, out var u) || u.Scheme != "https") throw new AppException("The rate source must be an https address.");
        var manual = s.Manual.Select(p => p with { From = Cur(p.From), To = Cur(p.To), Rate = Math.Round(p.Rate, 6) }).ToList();
        var agency = s.Agency.Select(p => p with { From = Cur(p.From), To = Cur(p.To), Rate = Math.Round(p.Rate, 6), Note = string.IsNullOrWhiteSpace(p.Note) ? null : p.Note.Trim()[..Math.Min(200, p.Note.Trim().Length)] }).ToList();
        foreach (var p in manual.Select(m => (m.From, m.To, m.Rate)).Concat(agency.Select(a => (a.From, a.To, a.Rate))))
        {
            if (!Currencies.Contains(p.From) || !Currencies.Contains(p.To) || p.From == p.To) throw new AppException($"Choose two different currencies ({p.From} → {p.To}).");
            if (p.Rate <= 0) throw new AppException($"Enter a rate above 0 for {p.From} → {p.To}.");
        }
        if (manual.GroupBy(m => (m.From, m.To)).Any(g => g.Count() > 1)) throw new AppException("Each currency pair can have one fixed rate.");
        var ids = agency.Select(a => a.UserId).Distinct().ToList();
        if (await db.Users.CountAsync(x => ids.Contains(x.Id)) != ids.Count) throw new AppException("Pick an agency for each agency rate.");
        s = s with { Manual = manual, Agency = agency, SourceUrl = s.SourceUrl.Trim(), Disclaimer = string.IsNullOrWhiteSpace(s.Disclaimer) ? DefaultDisclaimer : s.Disclaimer.Trim()[..Math.Min(600, s.Disclaimer.Trim().Length)] };
        var json = Json.Serialize(s);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        cache.Remove("roe:market");
        return s;
    }

    /// <summary>The latest market rate per currency (per USD), and its day.</summary>
    public async Task<Dictionary<string, (decimal PerUsd, DateTime Day)>> MarketAsync()
    {
        if (cache.TryGetValue("roe:market", out Dictionary<string, (decimal, DateTime)>? hit) && hit != null) return hit;
        var day = await db.RoeRates.AsNoTracking().MaxAsync(r => (DateTime?)r.Day);
        var map = new Dictionary<string, (decimal, DateTime)>();
        if (day != null)
            foreach (var r in await db.RoeRates.AsNoTracking().Where(r => r.Day == day).ToListAsync()) map[r.Currency] = (r.PerUsd, r.Day);
        cache.Set("roe:market", map, TimeSpan.FromMinutes(10));
        return map;
    }

    /// <summary>1 <paramref name="from"/> = ? <paramref name="to"/> for this agency (null when no rate is known).</summary>
    public async Task<RoeQuote?> QuoteAsync(string from, string to, int? userId)
    {
        from = Cur(from); to = Cur(to);
        if (from == to) return new RoeQuote(1, "same", null);
        var s = await SettingsAsync();
        var market = await MarketAsync();
        return Quote(from, to, userId, s, market);
    }

    public static RoeQuote? Quote(string from, string to, int? userId, RoeSettingsDto s, Dictionary<string, (decimal PerUsd, DateTime Day)> market)
    {
        if (from == to) return new RoeQuote(1, "same", null);
        RoeQuote? Pair(IEnumerable<(string From, string To, decimal Rate)> list, string source)
        {
            foreach (var p in list)
            {
                if (p.From == from && p.To == to) return new RoeQuote(p.Rate, source, null);
                if (p.From == to && p.To == from && p.Rate > 0) return new RoeQuote(Math.Round(1 / p.Rate, 8), source, null);
            }
            return null;
        }
        if (userId != null && Pair(s.Agency.Where(a => a.UserId == userId).Select(a => (a.From, a.To, a.Rate)), "agency") is { } ag) return ag;
        if (Pair(s.Manual.Select(m => (m.From, m.To, m.Rate)), "admin") is { } fixedRate) return fixedRate;
        if (market.TryGetValue(from, out var f) && market.TryGetValue(to, out var t) && f.PerUsd > 0)
            return new RoeQuote(Math.Round(t.PerUsd / f.PerUsd * (1 + s.MarginPercent / 100m), 8), "market", t.Day);
        return null;
    }

    /// <summary>Rates into <paramref name="display"/> for every currency, for one agency.</summary>
    public async Task<List<(string Currency, RoeQuote Quote)>> RatesIntoAsync(string display, int? userId)
    {
        var s = await SettingsAsync();
        var market = await MarketAsync();
        return Currencies.Where(c => c != display).Select(c => (c, Quote(c, display, userId, s, market))).Where(x => x.Item2 != null).Select(x => (x.c, x.Item2!)).ToList();
    }

    /// <summary>"≈ AED 1,234.56 (1 AED = 22.71 INR, 21 Nov 2026)" for a payment, in the buyer's display currency; null when it is the same currency.</summary>
    public async Task<string?> InfoAsync(int buyerId, decimal amount, string currency)
    {
        if (await BuyerRateAsync(buyerId, currency) is not { } r) return null;
        var inverse = 1 / r.Rate;
        return $"≈ {r.Display} {amount * r.Rate:N2} at ROE 1 {r.Display} = {inverse:N4} {currency} ({DateTime.UtcNow:dd MMM yyyy}, for information)";
    }

    /// <summary>The platform ROE (agency rate → admin rate → market + margin; never the buyer's own view rates) from <paramref name="currency"/>
    /// into the buyer's display currency (else its market's); null when it is the same currency or no rate is known.</summary>
    public async Task<(string Display, decimal Rate)?> BuyerRateAsync(int buyerId, string currency)
    {
        var buyer = await db.Users.AsNoTracking().Where(u => u.Id == buyerId).Select(u => new { u.DisplayCurrency, u.MarketCode }).FirstOrDefaultAsync();
        if (buyer == null) return null;
        var display = buyer.DisplayCurrency ?? await db.Markets.AsNoTracking().Where(m => m.Code == buyer.MarketCode).Select(m => m.Currency).FirstOrDefaultAsync();
        if (display == null || Cur(display) == Cur(currency)) return null;
        var q = await QuoteAsync(currency, display, buyerId);
        return q == null || q.Rate <= 0 ? null : (Cur(display), q.Rate);
    }

    /// <summary>Once (marker roe.backfill): bookings made before the equal amount was kept get it from the daily market rate of their day
    /// (or the first day with rates after it), without margin or admin rates, which were not recorded per day.</summary>
    public async Task BackfillAsync(CancellationToken ct = default)
    {
        if (await db.SiteSettings.AnyAsync(s => s.Key == "roe.backfill", ct)) return;
        var days = await db.RoeRates.AsNoTracking().Select(r => r.Day).Distinct().OrderBy(d => d).ToListAsync(ct);
        if (days.Count == 0) return;
        var rates = (await db.RoeRates.AsNoTracking().ToListAsync(ct)).GroupBy(r => r.Day)
            .ToDictionary(g => g.Key, g => g.GroupBy(r => r.Currency).ToDictionary(x => x.Key, x => x.First().PerUsd));
        var markets = await db.Markets.AsNoTracking().ToDictionaryAsync(m => m.Code, m => m.Currency, ct);
        var list = await db.Bookings.Include(b => b.Buyer).Where(b => b.BuyerFxRate == null && b.Source == BookingSource.Network).ToListAsync(ct);
        var n = 0;
        foreach (var b in list)
        {
            var display = b.Buyer.DisplayCurrency ?? markets.GetValueOrDefault(b.Buyer.MarketCode);
            if (display == null || Cur(display) == Cur(b.Currency)) continue;
            var day = days.Where(d => d >= b.CreatedAt.Date).DefaultIfEmpty(days[^1]).First();
            var m = rates[day];
            if (!m.TryGetValue(Cur(b.Currency), out var f) || !m.TryGetValue(Cur(display), out var t) || f <= 0) continue;
            b.BuyerFxCurrency = Cur(display); b.BuyerFxRate = Math.Round(t / f, 8); b.BuyerFxAt = day < b.CreatedAt ? b.CreatedAt : day; n++;
        }
        db.SiteSettings.Add(new SiteSetting { Key = "roe.backfill", Value = $"{DateTime.UtcNow:O} ({n} bookings)" });
        await db.SaveChangesAsync(ct);
        log.LogInformation("ROE: equal amount filled in for {Count} older bookings", n);
    }

    public async Task<List<RoeHistoryPoint>> HistoryAsync(string from, string to, int days)
    {
        from = Cur(from); to = Cur(to);
        var since = DateTime.UtcNow.Date.AddDays(-Math.Clamp(days, 1, 365));
        var rows = await db.RoeRates.AsNoTracking().Where(r => r.Day >= since && (r.Currency == from || r.Currency == to)).ToListAsync();
        return rows.GroupBy(r => r.Day).Where(g => g.Any(x => x.Currency == from) && g.Any(x => x.Currency == to))
            .Select(g => new RoeHistoryPoint(g.Key, Math.Round(g.First(x => x.Currency == to).PerUsd / g.First(x => x.Currency == from).PerUsd, 6))).OrderBy(p => p.Day).ToList();
    }

    public async Task<RoeAdminDto> AdminAsync()
    {
        var s = await SettingsAsync();
        var market = await MarketAsync();
        var last = await db.RoeRates.AsNoTracking().OrderByDescending(r => r.FetchedAt).FirstOrDefaultAsync();
        var inr = market.TryGetValue("INR", out var i) ? i.PerUsd : (decimal?)null;
        var rows = Currencies.Select(c => market.TryGetValue(c, out var m)
            ? new RoeRowDto(c, m.PerUsd, inr is > 0 ? Math.Round(m.PerUsd / inr.Value, 6) : null, m.PerUsd > 0 && inr != null ? Math.Round(inr.Value / m.PerUsd, 4) : null, m.Day)
            : new RoeRowDto(c, null, null, null, null)).ToList();
        var ids = s.Agency.Select(a => a.UserId).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return new RoeAdminDto(s, rows, last?.FetchedAt, last?.Source, Currencies.ToList(), names);
    }

    /// <summary>Fetches today's market rates (or the fixed test rates) and stores them. Returns how many currencies were saved.</summary>
    public async Task<int> FetchAsync(CancellationToken ct = default)
    {
        var s = await SettingsAsync();
        Dictionary<string, decimal> perUsd;
        string source;
        if (Simulated) { perUsd = SimulatedPerUsd; source = "Simulated"; }
        else
        {
            using var res = await http.CreateClient("roe").GetAsync(s.SourceUrl, ct);
            var text = await res.Content.ReadAsStringAsync(ct);
            if (!res.IsSuccessStatusCode) throw new InvalidOperationException($"Rate source answered {(int)res.StatusCode}.");
            using var doc = JsonDocument.Parse(text);
            var root = doc.RootElement;
            if (root.TryGetProperty("result", out var r) && r.GetString() is { } st && st != "success") throw new InvalidOperationException($"Rate source: {st}.");
            var rates = root.TryGetProperty("rates", out var rr) ? rr : root.GetProperty("conversion_rates");
            var baseCur = root.TryGetProperty("base_code", out var b) ? b.GetString() : root.TryGetProperty("base", out var b2) ? b2.GetString() : "USD";
            var all = rates.EnumerateObject().Where(p => p.Value.ValueKind == JsonValueKind.Number).ToDictionary(p => p.Name.ToUpperInvariant(), p => p.Value.GetDecimal());
            if (!all.TryGetValue("USD", out var usd) || usd <= 0) usd = baseCur == "USD" ? 1 : throw new InvalidOperationException("No USD rate in the answer.");
            perUsd = all.Where(p => Currencies.Contains(p.Key) && p.Value > 0).ToDictionary(p => p.Key, p => p.Value / usd);
            source = new Uri(s.SourceUrl).Host;
        }
        if (perUsd.Count < 3) throw new InvalidOperationException("The rate source returned too few currencies.");
        var today = DateTime.UtcNow.Date;
        db.RoeRates.RemoveRange(await db.RoeRates.Where(x => x.Day == today).ToListAsync(ct));
        foreach (var (c, v) in perUsd) db.RoeRates.Add(new RoeRate { Day = today, Currency = c, PerUsd = Math.Round(v, 8), Source = source });
        await db.SaveChangesAsync(ct);
        cache.Remove("roe:market");
        return perUsd.Count;
    }

    /// <summary>Background: once a day (checks every 3 hours). Keeps the last rates on failure and alerts admins once a day.</summary>
    public async Task DailyAsync(CancellationToken ct)
    {
        try { await BackfillAsync(ct); } catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "ROE backfill failed"); }
        var s = await SettingsAsync();
        if (!s.Auto) return;
        var today = DateTime.UtcNow.Date;
        if (await db.RoeRates.AnyAsync(r => r.Day == today, ct)) return;
        try { var n = await FetchAsync(ct); log.LogInformation("ROE: {Count} rates for {Day:yyyy-MM-dd}", n, today); }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning(e, "ROE fetch failed");
            if (cache.TryGetValue($"roe:alert:{today:yyyyMMdd}", out _)) return;
            cache.Set($"roe:alert:{today:yyyyMMdd}", true, TimeSpan.FromDays(1));
            await notify.NotifyAdminsAsync("roe.failed", "Exchange rates not updated", $"Today's exchange rates could not be fetched ({e.Message}). The last rates stay in use. Check Admin → Exchange rates.", "/admin/roe");
        }
    }
}

public class RoeJob(IServiceScopeFactory scopes, ILogger<RoeJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(20), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<RoeService>().DailyAsync(ct); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "ROE job failed"); }
            try { await Task.Delay(TimeSpan.FromHours(3), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
[Route("api/roe")]
public class RoeController(RoeService roe) : ControllerBase
{
    /// <summary>1 from = ? to, for me (agency rate / admin / market).</summary>
    [HttpGet("quote")]
    public async Task<RoeQuote?> Quote([FromQuery] string from, [FromQuery] string to) => await roe.QuoteAsync(from, to, User.UserId());

    [HttpGet("history")]
    public Task<List<RoeHistoryPoint>> History([FromQuery] string from, [FromQuery] string to, [FromQuery] int days = 30) => roe.HistoryAsync(from, to, days);

    [HttpGet("/api/admin/roe"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<RoeAdminDto> Admin() => roe.AdminAsync();

    [HttpPut("/api/admin/roe"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<RoeSettingsDto> Save(RoeSettingsDto s) => roe.SaveAsync(s);

    [HttpPost("/api/admin/roe/fetch"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Fetch()
    {
        try { return Ok(new { saved = await roe.FetchAsync(), message = "Today's rates updated." }); }
        catch (Exception e) when (e is not AppException) { throw new AppException($"Could not fetch rates: {e.Message} The last rates stay in use."); }
    }
}
