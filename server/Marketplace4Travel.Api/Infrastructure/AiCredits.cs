using System.Globalization;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Admin rules for "bookings earn free AI". All amounts INR (Wallet & Services wallet).</summary>
public record AiCreditSettings(bool Enabled, int FreePerDay, int CreditsPerBooking, bool CountInHouse, int ExpiryDays, decimal PricePerRequest, decimal CostPer1kTokens);

/// <summary>An agency's AI balance: today's free requests, credits earned from bookings, and what a request beyond them costs.</summary>
public record AiBalanceDto(bool Enabled, int FreePerDay, int FreeUsedToday, int FreeLeft, int Credits, int CreditsPerBooking, int ExpiryDays,
    int? NextExpiring, DateTime? NextExpiryAt, decimal PricePerRequest, decimal WalletBalance, string? Blocked);

/// <summary>Admin: who used AI this month and how it was paid.</summary>
public record AiAgencyUseRow(int AgencyId, string Agency, int Requests, int Free, int Credit, int Wallet, decimal Charged, long Tokens, decimal CostEstimate, int CreditsLeft);

/// <summary>
/// AI cost: bookings earn free AI (owner, 26 Nov 2026: "If a booking happens can we discount AI cost? ... if someone not using [AI] and booking done
/// means also we consider"; chose bookings earn free AI). Off by default = AI free within the daily caps, as before.
/// On: each agency gets a few free AI requests a day; every confirmed booking it buys or sells (in-house too, admin switch) earns credits that
/// expire after N days; beyond both, each AI request is charged from the Wallet & Services wallet. Order: today's free → credits (oldest
/// first) → wallet. Only successful answers count. Credits are not stored: they are derived from confirmed bookings minus the AI requests
/// that used credits (AiUsages.PaidWith = "credit"), simulated oldest first, so nothing can be credited twice and nothing is clawed back
/// (a booking counts once it was confirmed, whatever happens to it later). Admins are never charged; staff logins use the agency's balance.
/// </summary>
public class AiCreditService(AppDbContext db)
{
    public const string Free = "free", Credit = "credit", Wallet = "wallet";
    private const string P = "ai.credits.";

    public async Task<AiCreditSettings> SettingsAsync()
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith(P)).ToDictionaryAsync(x => x.Key, x => x.Value);
        string G(string k, string d) => s.TryGetValue(P + k, out var v) ? v : d;
        int I(string k, int d) => int.TryParse(G(k, ""), out var v) ? v : d;
        decimal D(string k, decimal d) => decimal.TryParse(G(k, ""), NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v : d;
        return new AiCreditSettings(G("enabled", "false") == "true", I("free", 5), I("perBooking", 10), G("inHouse", "true") == "true", I("expiry", 90), D("price", 1), D("cost1k", 0.05m));
    }

    public async Task<AiCreditSettings> SaveAsync(AiCreditSettings u)
    {
        var values = new Dictionary<string, string>
        {
            [P + "enabled"] = u.Enabled ? "true" : "false",
            [P + "free"] = Math.Clamp(u.FreePerDay, 0, 10000).ToString(),
            [P + "perBooking"] = Math.Clamp(u.CreditsPerBooking, 0, 10000).ToString(),
            [P + "inHouse"] = u.CountInHouse ? "true" : "false",
            [P + "expiry"] = Math.Clamp(u.ExpiryDays, 0, 3650).ToString(),
            [P + "price"] = Math.Clamp(Math.Round(u.PricePerRequest, 2), 0, 10000).ToString(CultureInfo.InvariantCulture),
            [P + "cost1k"] = Math.Clamp(Math.Round(u.CostPer1kTokens, 4), 0, 1000).ToString(CultureInfo.InvariantCulture),
        };
        var rows = await db.SiteSettings.Where(x => x.Key.StartsWith(P)).ToListAsync();
        // The day it was first switched on: credits are counted from then (plus bookings of the expiry window before it, as a start).
        if (u.Enabled && !rows.Any(r => r.Key == P + "since")) values[P + "since"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(r => r.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
        return await SettingsAsync();
    }

    private async Task<DateTime> SinceAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == P + "since").Select(x => x.Value).FirstOrDefaultAsync();
        return DateTime.TryParse(v, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var d) ? d.ToUniversalTime() : DateTime.UtcNow;
    }

    /// <summary>Credits left now, oldest first: bookings add lots, AI requests paid with credits take one from the oldest lot not expired.</summary>
    public async Task<(int Left, int? NextAmount, DateTime? NextAt)> CreditsAsync(int agencyId, AiCreditSettings s)
    {
        var since = await SinceAsync();
        var window = s.ExpiryDays > 0 ? s.ExpiryDays : 90;
        var from = since.AddDays(-window);
        var q = db.Bookings.AsNoTracking().Where(b => b.ConfirmedAt != null && b.ConfirmedAt >= from && (b.BuyerId == agencyId || b.SellerId == agencyId));
        if (!s.CountInHouse) q = q.Where(b => b.Source != BookingSource.InHouse);
        var booked = await q.Select(b => b.ConfirmedAt!.Value).ToListAsync();
        var used = await db.AiUsages.AsNoTracking().Where(u => u.UserId == agencyId && u.PaidWith == Credit && u.At >= from).Select(u => u.At).ToListAsync();
        var events = booked.Select(t => (At: t, Add: true)).Concat(used.Select(t => (At: t, Add: false))).OrderBy(e => e.At).ThenBy(e => e.Add ? 0 : 1);
        var lots = new List<(int Left, DateTime Expires)>();
        DateTime Exp(DateTime t) => s.ExpiryDays > 0 ? t.AddDays(s.ExpiryDays) : DateTime.MaxValue;
        foreach (var e in events)
        {
            lots.RemoveAll(l => l.Expires <= e.At || l.Left <= 0);
            if (e.Add) { if (s.CreditsPerBooking > 0) lots.Add((s.CreditsPerBooking, Exp(e.At))); }
            else if (lots.Count > 0) lots[0] = (lots[0].Left - 1, lots[0].Expires);
        }
        var now = DateTime.UtcNow;
        lots.RemoveAll(l => l.Expires <= now || l.Left <= 0);
        var first = lots.Count > 0 && s.ExpiryDays > 0 ? lots[0] : ((int, DateTime)?)null;
        return (lots.Sum(l => l.Left), first?.Item1, first?.Item2);
    }

    /// <summary>Only agencies are charged (admins and unknown callers never).</summary>
    public async Task<bool> IsAgencyAsync(int? userId) =>
        userId != null && await db.Users.AsNoTracking().AnyAsync(u => u.Id == userId && u.Role == UserRole.Agent);

    public async Task<AiBalanceDto> BalanceAsync(int agencyId)
    {
        var s = await SettingsAsync();
        var today = DateTime.UtcNow.Date;
        var freeUsed = s.Enabled ? await db.AiUsages.CountAsync(u => u.UserId == agencyId && u.PaidWith == Free && u.At >= today) : 0;
        var (left, nextN, nextAt) = s.Enabled ? await CreditsAsync(agencyId, s) : (0, null, null);
        var wallet = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == agencyId).Select(a => (decimal?)a.WalletBalance).FirstOrDefaultAsync() ?? 0;
        var freeLeft = Math.Max(0, s.FreePerDay - freeUsed);
        string? blocked = s.Enabled && freeLeft == 0 && left == 0 && s.PricePerRequest > 0 && wallet < s.PricePerRequest ? NoBalance(s) : null;
        return new AiBalanceDto(s.Enabled, s.FreePerDay, freeUsed, freeLeft, left, s.CreditsPerBooking, s.ExpiryDays, nextN, nextAt, s.PricePerRequest, wallet, blocked);
    }

    private static string NoBalance(AiCreditSettings s) =>
        $"You have used today's free AI requests{(s.CreditsPerBooking > 0 ? " and your booking credits" : "")}. Add money to Wallet & Services (₹{s.PricePerRequest:0.##} per AI request)"
        + (s.CreditsPerBooking > 0 ? $" or make a booking to earn {s.CreditsPerBooking} free AI requests." : ".");

    /// <summary>
    /// Before calling a model: how this agency's request will be paid (null = not charged: switched off, admin or no agency).
    /// Throws when nothing can pay, so the provider is never called.
    /// </summary>
    public async Task<string?> DecideAsync(int? userId)
    {
        if (userId == null) return null;
        var s = await SettingsAsync();
        if (!s.Enabled || !await IsAgencyAsync(userId)) return null;
        var today = DateTime.UtcNow.Date;
        if (s.FreePerDay > 0 && await db.AiUsages.CountAsync(u => u.UserId == userId && u.PaidWith == Free && u.At >= today) < s.FreePerDay) return Free;
        if ((await CreditsAsync(userId.Value, s)).Left > 0) return Credit;
        if (s.PricePerRequest <= 0) return Wallet;
        var wallet = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == userId).Select(a => (decimal?)a.WalletBalance).FirstOrDefaultAsync() ?? 0;
        if (wallet < s.PricePerRequest) throw new AppException(NoBalance(s), 402);
        return Wallet;
    }

    /// <summary>After a successful answer: takes the wallet charge (the usage row is saved by the caller in the same SaveChanges).</summary>
    public async Task ChargeAsync(int userId, string paidWith, string featureLabel)
    {
        if (paidWith != Wallet) return;
        var s = await SettingsAsync();
        if (s.PricePerRequest <= 0) return;
        var acc = await db.SellerAccounts.FirstOrDefaultAsync(a => a.UserId == userId)
            ?? throw new AppException(NoBalance(s), 402);
        if (acc.WalletBalance < s.PricePerRequest) throw new AppException(NoBalance(s), 402);
        acc.WalletBalance -= s.PricePerRequest;
        db.ServiceUsages.Add(new ServiceUsage { UserId = userId, Kind = UsageKind.Ai, Description = $"AI request ({featureLabel})", Amount = s.PricePerRequest, Method = BillingMethod.Prepaid });
    }

    /// <summary>Top agencies by AI use this month (UTC), with how it was paid and the estimated provider cost.</summary>
    public async Task<List<AiAgencyUseRow>> TopAsync(int take = 20)
    {
        var s = await SettingsAsync();
        var month = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var rows = await db.AiUsages.AsNoTracking().Where(u => u.At >= month && u.Ok && u.UserId != null)
            .GroupBy(u => u.UserId!.Value)
            .Select(g => new
            {
                Id = g.Key, N = g.Count(), Free = g.Count(x => x.PaidWith == Free), Credit = g.Count(x => x.PaidWith == Credit), Wallet = g.Count(x => x.PaidWith == Wallet),
                Tokens = g.Sum(x => (long)x.InputTokens + x.OutputTokens),
            })
            .OrderByDescending(x => x.N).Take(take).ToListAsync();
        var ids = rows.Select(r => r.Id).ToList();
        var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.Role == UserRole.Agent).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        var charged = (await db.ServiceUsages.AsNoTracking().Where(u => ids.Contains(u.UserId) && u.Kind == UsageKind.Ai && u.CreatedAt >= month)
            .Select(u => new { u.UserId, u.Amount }).ToListAsync()).GroupBy(x => x.UserId).ToDictionary(g => g.Key, g => g.Sum(x => x.Amount));
        var list = new List<AiAgencyUseRow>();
        foreach (var r in rows.Where(r => names.ContainsKey(r.Id)))
        {
            var left = s.Enabled ? (await CreditsAsync(r.Id, s)).Left : 0;
            list.Add(new AiAgencyUseRow(r.Id, names[r.Id] ?? $"#{r.Id}", r.N, r.Free, r.Credit, r.Wallet, charged.GetValueOrDefault(r.Id),
                r.Tokens, Math.Round(r.Tokens / 1000m * s.CostPer1kTokens, 2), left));
        }
        return list;
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/ai/balance")]
public class AiBalanceController(AiCreditService credits) : ControllerBase
{
    /// <summary>The agency's AI balance (staff logins see their agency's).</summary>
    [HttpGet] public Task<AiBalanceDto> Get() => credits.BalanceAsync(User.UserId());
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/ai/credits")]
public class AdminAiCreditsController(AiCreditService credits) : ControllerBase
{
    [HttpGet] public Task<AiCreditSettings> Get() => credits.SettingsAsync();
    /// <summary>Only a Super admin may save (the admin role gate lets other roles change only their own areas).</summary>
    [HttpPut] public Task<AiCreditSettings> Save(AiCreditSettings s) => credits.SaveAsync(s);
    [HttpGet("top")] public Task<List<AiAgencyUseRow>> Top() => credits.TopAsync();
}
