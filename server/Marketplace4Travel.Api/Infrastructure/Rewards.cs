using System.Security.Cryptography;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Booking rewards (owner, 2 Dec 2026: "when we buy high value holiday we can give some gift voucher … or holiday travel will give food chain gift";
/// chose all three givers (the agency to its traveller, the supplier on its listings, MP4 to agencies), outside brand codes + own coupons (a brand
/// voucher API later), automatic by rule + by hand on a booking + shown on the listing). A <see cref="RewardPool"/> is stock of outside brand
/// e-voucher codes the owner bought (e.g. a food chain's ₹500 vouchers), uploaded as a list; a <see cref="RewardRule"/> gives one (or N) when a
/// booking matches (scope, product / listing, minimum total, confirmed or fully paid); each give is a <see cref="RewardGrant"/> with a private link
/// <c>/reward/{token}</c>. Outside codes, once given, stay with the customer (a later cancellation doesn't take them back). OwnerId 0 = MP4.
/// </summary>
public class RewardPool
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(80)] public string Brand { get; set; } = "";
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string Title { get; set; } = "";
    public decimal Value { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(3)] public string Currency { get; set; } = "INR";
    [System.ComponentModel.DataAnnotations.MaxLength(1000)] public string? Terms { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(500)] public string? HowToUse { get; set; }
    /// <summary>Alert the owner when free codes fall to this many (0 = only when empty).</summary>
    public int LowAt { get; set; } = 10;
    public bool Active { get; set; } = true;
    public DateTime? LowAlertOn { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class RewardCode
{
    public int Id { get; set; }
    public int PoolId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(80)] public string Code { get; set; } = "";
    [System.ComponentModel.DataAnnotations.MaxLength(40)] public string? Pin { get; set; }
    public DateTime? ValidUntil { get; set; }
    public int? GrantId { get; set; }
    public DateTime AddedAt { get; set; } = DateTime.UtcNow;
}

public class RewardRule
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    /// <summary>"Purchases" (the agency rewards its traveller on bookings it makes, in-house too), "Sales" (a supplier rewards the buyer's traveller
    /// on its listings), "Mp4" (MP4 rewards the buying agency).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(12)] public string Scope { get; set; } = "Purchases";
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string Title { get; set; } = "";
    /// <summary>"Pool" (an outside brand code) or "Coupon" (one of the owner's own coupon types).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(10)] public string Source { get; set; } = "Pool";
    public int? PoolId { get; set; }
    public int? CouponTypeId { get; set; }
    public decimal? CouponValue { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(300)] public string? Categories { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(500)] public string? ListingIds { get; set; }
    public decimal MinTotal { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(3)] public string Currency { get; set; } = "INR";
    /// <summary>"Confirmed" or "Paid" (fully paid; credit bookings count as paid when confirmed).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(10)] public string Trigger { get; set; } = "Paid";
    public int Quantity { get; set; } = 1;
    public bool ShowOnListing { get; set; } = true;
    public bool Active { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class RewardGrant
{
    public int Id { get; set; }
    public int? RuleId { get; set; }
    public int OwnerId { get; set; }
    public int? BookingId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(10)] public string Source { get; set; } = "Pool";
    public int? PoolId { get; set; }
    public int? RewardCodeId { get; set; }
    public int? CouponTypeId { get; set; }
    public decimal? CouponValue { get; set; }
    public int? GiftCardId { get; set; }
    public int? ToAgencyId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? ToName { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(200)] public string? ToEmail { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(30)] public string? ToPhone { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(40)] public string Token { get; set; } = "";
    /// <summary>Given / Waiting (no stock or coupon couldn't be issued; retried) / Cancelled.</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(12)] public string Status { get; set; } = "Given";
    [System.ComponentModel.DataAnnotations.MaxLength(300)] public string? WaitReason { get; set; }
    public DateTime? SentAt { get; set; }
    public DateTime? ViewedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public int? ByUserId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? ByName { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(300)] public string? Note { get; set; }
}

public record RewardPoolRequest(string? Brand, string? Title, decimal Value, string? Currency, string? Terms, string? HowToUse, int LowAt = 10, bool Active = true);
public record RewardPoolDto(int Id, string Brand, string Title, decimal Value, string Currency, string? Terms, string? HowToUse, int LowAt, bool Active, int Free, int Given, int Expired, DateTime? NextExpiry);
public record RewardCodesRequest(string? Text);
public record RewardCodesResult(int Added, int Skipped, List<string> Problems, RewardPoolDto Pool);
public record RewardRuleRequest(string? Scope, string? Title, string? Source, int? PoolId, int? CouponTypeId, decimal? CouponValue, List<string>? Categories, List<int>? ListingIds,
    decimal MinTotal, string? Currency, string? Trigger, int Quantity = 1, bool ShowOnListing = true, bool Active = true);
public record RewardRuleDto(int Id, string Scope, string Title, string Source, int? PoolId, string? PoolName, int? CouponTypeId, string? CouponName, decimal? CouponValue,
    List<string> Categories, List<int> ListingIds, decimal MinTotal, string Currency, string Trigger, int Quantity, bool ShowOnListing, bool Active, int Given, int Waiting, DateTime CreatedAt);
public record RewardGiveRequest(int? BookingId, string? Source, int? PoolId, int? CouponTypeId, decimal? CouponValue, string? ToName, string? ToEmail, string? ToPhone, int? ToAgencyId, string? Note);
public record RewardGrantDto(int Id, int? RuleId, string? RuleTitle, int? BookingId, string? BookingRef, string Source, string What, string? Brand, decimal? Value, string? Currency,
    string? Code, string? Pin, DateTime? ValidUntil, string? ToName, string? ToEmail, string? ToPhone, string? ToAgency, string Status, string? WaitReason, DateTime? SentAt,
    DateTime? ViewedAt, DateTime CreatedAt, string? ByName, string Link, string Giver, bool Mine);
public record RewardOfferDto(string Title, string What, decimal MinTotal, string Currency, string Trigger, bool Yours);
public record RewardPublicDto(string What, string? Brand, decimal? Value, string? Currency, string? Code, string? Pin, DateTime? ValidUntil, string? Terms, string? HowToUse,
    string From, string? ToName, string Status, string? CouponLink, string? BookingFor);
public record RewardOverviewDto(List<RewardRuleDto> Rules, List<RewardPoolDto> Pools, int GivenThisMonth, int Waiting);

public class RewardService(AppDbContext db, NotificationService notify, MessageQueue queue, IConfiguration config, GiftCardService gifts, RoeService roe)
{
    public static readonly string[] Scopes = ["Purchases", "Sales", "Mp4"];
    private const string TokenChars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');
    private static string? Clean(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static string NewToken() => new(Enumerable.Range(0, 24).Select(_ => TokenChars[RandomNumberGenerator.GetInt32(TokenChars.Length)]).ToArray());

    private async Task NeedAsync(int ownerId)
    {
        if (ownerId == 0) return;
        var e = await gifts.EntitlementAsync(ownerId);
        if (!e.Available) throw new AppException(e.WhyNot!, 403);
    }
    private async Task<string> OwnerNameAsync(int ownerId) => ownerId == 0 ? $"{Brand.Name}" :
        await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? "Agency";

    // ---------------- Brand voucher stock ----------------
    public async Task<List<RewardPoolDto>> PoolsAsync(int ownerId)
    {
        var pools = await db.RewardPools.AsNoTracking().Where(p => p.OwnerId == ownerId).OrderByDescending(p => p.Active).ThenBy(p => p.Brand).ToListAsync();
        var ids = pools.Select(p => p.Id).ToList();
        var now = DateTime.UtcNow;
        var codes = await db.RewardCodes.AsNoTracking().Where(c => ids.Contains(c.PoolId)).Select(c => new { c.PoolId, c.GrantId, c.ValidUntil }).ToListAsync();
        return pools.Select(p =>
        {
            var mine = codes.Where(c => c.PoolId == p.Id).ToList();
            var free = mine.Where(c => c.GrantId == null && (c.ValidUntil == null || c.ValidUntil > now)).ToList();
            return new RewardPoolDto(p.Id, p.Brand, p.Title, p.Value, p.Currency, p.Terms, p.HowToUse, p.LowAt, p.Active, free.Count, mine.Count(c => c.GrantId != null),
                mine.Count(c => c.GrantId == null && c.ValidUntil != null && c.ValidUntil <= now), free.Where(c => c.ValidUntil != null).Min(c => c.ValidUntil));
        }).ToList();
    }

    public async Task<RewardPoolDto> SavePoolAsync(int ownerId, int? id, RewardPoolRequest r)
    {
        await NeedAsync(ownerId);
        var p = id is { } pid ? await db.RewardPools.FirstOrDefaultAsync(x => x.Id == pid && x.OwnerId == ownerId) ?? throw new AppException("Voucher stock not found.", 404) : new RewardPool { OwnerId = ownerId };
        p.Brand = Clean(r.Brand, 80) ?? throw new AppException("Enter the brand, e.g. Domino's, Starbucks, Saravana Bhavan.");
        p.Title = Clean(r.Title, 120) ?? $"{p.Brand} e-voucher";
        if (r.Value <= 0 || r.Value > 1_000_000) throw new AppException("Enter the voucher's value.");
        p.Value = Math.Round(r.Value, 2);
        p.Currency = (Clean(r.Currency, 3) ?? "INR").ToUpperInvariant();
        if (!RoeService.Currencies.Contains(p.Currency)) throw new AppException("Pick a currency from the list.");
        p.Terms = Clean(r.Terms, 1000); p.HowToUse = Clean(r.HowToUse, 500); p.LowAt = Math.Clamp(r.LowAt, 0, 10000); p.Active = r.Active;
        if (p.Id == 0) db.RewardPools.Add(p);
        await db.SaveChangesAsync();
        return (await PoolsAsync(ownerId)).First(x => x.Id == p.Id);
    }

    /// <summary>One code per line: "CODE", "CODE, PIN" or "CODE, PIN, valid until" (yyyy-mm-dd or dd/mm/yyyy); commas, tabs or semicolons.</summary>
    public async Task<RewardCodesResult> AddCodesAsync(int ownerId, int poolId, string? text)
    {
        await NeedAsync(ownerId);
        var p = await db.RewardPools.FirstOrDefaultAsync(x => x.Id == poolId && x.OwnerId == ownerId) ?? throw new AppException("Voucher stock not found.", 404);
        var lines = (text ?? "").Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0).ToList();
        if (lines.Count == 0) throw new AppException("Paste the codes, one per line.");
        if (lines.Count > 5000) throw new AppException("Up to 5,000 codes at a time.");
        var existing = (await db.RewardCodes.AsNoTracking().Where(c => c.PoolId == poolId).Select(c => c.Code).ToListAsync()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        int added = 0, skipped = 0; var problems = new List<string>();
        foreach (var (line, i) in lines.Select((l, i) => (l, i)))
        {
            var parts = line.Split([',', '\t', ';'], StringSplitOptions.TrimEntries);
            var code = parts[0].Trim('"');
            if (i == 0 && code.Equals("code", StringComparison.OrdinalIgnoreCase)) continue; // a header row
            if (code.Length is < 3 or > 80) { skipped++; if (problems.Count < 10) problems.Add($"Line {i + 1}: \"{Cut(code)}\" isn't a code."); continue; }
            if (!existing.Add(code)) { skipped++; if (problems.Count < 10) problems.Add($"Line {i + 1}: {Cut(code)} is already in this stock."); continue; }
            DateTime? until = null;
            if (parts.Length > 2 && parts[2].Length > 0)
            {
                if (DateTime.TryParseExact(parts[2], ["yyyy-MM-dd", "dd/MM/yyyy", "dd-MM-yyyy", "d/M/yyyy"], System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var d))
                    until = d.Date.AddDays(1).AddSeconds(-1);
                else if (problems.Count < 10) problems.Add($"Line {i + 1}: date \"{Cut(parts[2])}\" not read; kept without an end date.");
            }
            db.RewardCodes.Add(new RewardCode { PoolId = poolId, Code = code, Pin = parts.Length > 1 ? Clean(parts[1].Trim('"'), 40) : null, ValidUntil = until });
            added++;
        }
        p.LowAlertOn = null;
        await db.SaveChangesAsync();
        if (added > 0) await RetryWaitingAsync(poolId);
        return new RewardCodesResult(added, skipped, problems, (await PoolsAsync(ownerId)).First(x => x.Id == poolId));
        static string Cut(string s) => s.Length > 30 ? s[..30] + "…" : s;
    }

    // ---------------- Rules ----------------
    public async Task<List<RewardRuleDto>> RulesAsync(int ownerId)
    {
        var rules = await db.RewardRules.AsNoTracking().Where(r => r.OwnerId == ownerId).OrderByDescending(r => r.Active).ThenByDescending(r => r.Id).ToListAsync();
        var ids = rules.Select(r => r.Id).ToList();
        var counts = await db.RewardGrants.AsNoTracking().Where(g => g.RuleId != null && ids.Contains(g.RuleId.Value)).GroupBy(g => new { g.RuleId, g.Status })
            .Select(g => new { g.Key.RuleId, g.Key.Status, N = g.Count() }).ToListAsync();
        var pools = await db.RewardPools.AsNoTracking().Where(p => p.OwnerId == ownerId).ToDictionaryAsync(p => p.Id, p => $"{p.Brand} · {p.Currency} {p.Value:0.##}");
        var types = await db.GiftCardTypes.AsNoTracking().Where(t => t.IssuerId == ownerId).ToDictionaryAsync(t => t.Id, t => t.Title);
        return rules.Select(r => new RewardRuleDto(r.Id, r.Scope, r.Title, r.Source, r.PoolId, r.PoolId is { } pi ? pools.GetValueOrDefault(pi) : null, r.CouponTypeId,
            r.CouponTypeId is { } ti ? types.GetValueOrDefault(ti) : null, r.CouponValue, Split(r.Categories), SplitInts(r.ListingIds), r.MinTotal, r.Currency, r.Trigger, r.Quantity,
            r.ShowOnListing, r.Active, counts.Where(c => c.RuleId == r.Id && c.Status == "Given").Sum(c => c.N), counts.Where(c => c.RuleId == r.Id && c.Status == "Waiting").Sum(c => c.N), r.CreatedAt)).ToList();
    }
    private static List<string> Split(string? s) => (s ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
    private static List<int> SplitInts(string? s) => Split(s).Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n > 0).ToList();

    public async Task<RewardRuleDto> SaveRuleAsync(int ownerId, int? id, RewardRuleRequest r)
    {
        await NeedAsync(ownerId);
        var rule = id is { } rid ? await db.RewardRules.FirstOrDefaultAsync(x => x.Id == rid && x.OwnerId == ownerId) ?? throw new AppException("Rule not found.", 404) : new RewardRule { OwnerId = ownerId };
        rule.Scope = ownerId == 0 ? "Mp4" : r.Scope == "Sales" ? "Sales" : "Purchases";
        if (rule.Scope == "Sales")
        {
            var plan = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => u.Plan).FirstOrDefaultAsync();
            if (plan < PlanTier.BasicPlus) throw new AppException($"Rewards on your listings need a selling plan ({PlanRules.Name(PlanTier.BasicPlus)} or higher).", 403);
        }
        rule.Source = r.Source == "Coupon" ? "Coupon" : "Pool";
        if (rule.Source == "Pool")
        {
            if (r.PoolId is not { } pid || !await db.RewardPools.AnyAsync(p => p.Id == pid && p.OwnerId == ownerId)) throw new AppException("Pick the brand voucher stock to give.");
            rule.PoolId = pid; rule.CouponTypeId = null; rule.CouponValue = null;
        }
        else
        {
            var t = r.CouponTypeId is { } tid ? await db.GiftCardTypes.AsNoTracking().FirstOrDefaultAsync(x => x.Id == tid && x.IssuerId == ownerId && x.Active) : null;
            if (t == null) throw new AppException("Pick one of your coupon types.");
            if (ownerId != 0 && t.Audience != "Customers") throw new AppException("Pick a coupon type sold to customers (travellers).");
            var v = r.CouponValue ?? GiftCardService.ParseValues(t.Values).FirstOrDefault();
            if (v <= 0 || (!t.AllowCustom && !GiftCardService.ParseValues(t.Values).Contains(v))) throw new AppException($"Pick one of the values of \"{t.Title}\".");
            rule.CouponTypeId = t.Id; rule.CouponValue = v; rule.PoolId = null;
        }
        rule.Categories = string.Join(",", (r.Categories ?? []).Where(c => Enum.TryParse<InventoryCategory>(c, out _)).Distinct());
        rule.ListingIds = string.Join(",", (r.ListingIds ?? []).Where(x => x > 0).Distinct().Take(50));
        if (rule.Scope == "Sales" && rule.ListingIds.Length > 0)
        {
            var ids = SplitInts(rule.ListingIds);
            if (await db.Inventories.CountAsync(i => ids.Contains(i.Id) && i.SellerId == ownerId) != ids.Count) throw new AppException("Pick your own listings only.");
        }
        if (r.MinTotal < 0) throw new AppException("The minimum booking amount can't be below 0.");
        rule.MinTotal = Math.Round(r.MinTotal, 2);
        rule.Currency = (Clean(r.Currency, 3) ?? "INR").ToUpperInvariant();
        if (!RoeService.Currencies.Contains(rule.Currency)) throw new AppException("Pick a currency from the list.");
        rule.Trigger = r.Trigger == "Confirmed" ? "Confirmed" : "Paid";
        rule.Quantity = Math.Clamp(r.Quantity, 1, 10);
        rule.ShowOnListing = r.ShowOnListing && rule.Scope != "Mp4";
        rule.Active = r.Active;
        rule.Title = Clean(r.Title, 120) ?? (rule.Source == "Pool" ? $"Free {await db.RewardPools.Where(p => p.Id == rule.PoolId).Select(p => p.Brand + " " + p.Currency + " " + p.Value.ToString("0.##")).FirstAsync()} voucher" : "Free coupon");
        if (rule.Id == 0) db.RewardRules.Add(rule);
        await db.SaveChangesAsync();
        return (await RulesAsync(ownerId)).First(x => x.Id == rule.Id);
    }

    // ---------------- Giving ----------------
    /// <summary>Checks the rules against bookings confirmed since each rule was made (last 30 days), gives what is due, retries waiting gives.</summary>
    public async Task<int> RunAsync(CancellationToken ct = default)
    {
        await RetryWaitingAsync(null);
        var rules = await db.RewardRules.AsNoTracking().Where(r => r.Active).ToListAsync(ct);
        if (rules.Count == 0) return 0;
        var since = DateTime.UtcNow.AddDays(-30);
        var from = rules.Min(r => r.CreatedAt);
        if (from < since) from = since;
        var bookings = await db.Bookings.AsNoTracking().Include(b => b.Inventory)
            .Where(b => b.Status == BookingStatus.Confirmed && b.ConfirmedAt != null && b.ConfirmedAt >= from).OrderBy(b => b.ConfirmedAt).Take(3000).ToListAsync(ct);
        if (bookings.Count == 0) return 0;
        var bids = bookings.Select(b => b.Id).ToList();
        var done = (await db.RewardGrants.AsNoTracking().Where(g => g.RuleId != null && g.BookingId != null && bids.Contains(g.BookingId.Value))
            .GroupBy(g => new { g.RuleId, g.BookingId }).Select(g => new { g.Key.RuleId, g.Key.BookingId, N = g.Count() }).ToListAsync(ct))
            .ToDictionary(x => (x.RuleId!.Value, x.BookingId!.Value), x => x.N);
        var platform = (await db.Users.AsNoTracking().Where(u => u.Email.EndsWith("@platform.m4t")).Select(u => u.Id).ToListAsync(ct)).ToHashSet();
        var given = 0;
        foreach (var rule in rules)
        {
            var cats = Split(rule.Categories); var listings = SplitInts(rule.ListingIds);
            foreach (var b in bookings.Where(b => b.ConfirmedAt >= rule.CreatedAt))
            {
                var match = rule.Scope switch
                {
                    "Purchases" => b.BuyerId == rule.OwnerId,
                    "Sales" => b.SellerId == rule.OwnerId && b.Source == BookingSource.Network,
                    _ => b.Source == BookingSource.Network && !platform.Contains(b.BuyerId)
                };
                if (!match) continue;
                if (cats.Count > 0 && !cats.Contains(b.Inventory.Category.ToString())) continue;
                if (listings.Count > 0 && !listings.Contains(b.InventoryId) && !(b.Inventory.RootInventoryId is { } root && listings.Contains(root))) continue;
                if (rule.Trigger == "Paid" && !(b.PaymentStatus is BookingPaymentStatus.Paid or BookingPaymentStatus.NotRequired)) continue;
                var have = done.GetValueOrDefault((rule.Id, b.Id));
                if (have >= rule.Quantity) continue;
                if (rule.MinTotal > 0)
                {
                    var total = b.TotalAmount;
                    if (b.Currency != rule.Currency) { var q = await roe.QuoteAsync(b.Currency, rule.Currency, null); if (q == null) continue; total *= q.Rate; }
                    if (total < rule.MinTotal) continue;
                }
                var full = await db.Bookings.AsNoTracking().Include(x => x.Buyer).FirstAsync(x => x.Id == b.Id, ct);
                for (var n = have; n < rule.Quantity; n++)
                {
                    await GiveAsync(rule.OwnerId, rule.Source, rule.PoolId, rule.CouponTypeId, rule.CouponValue, full,
                        rule.Scope == "Mp4" ? full.BuyerId : null, full.CustomerName, full.CustomerEmail, full.CustomerPhone, rule.Id, null, null, null);
                    given++;
                }
                done[(rule.Id, b.Id)] = rule.Quantity;
            }
        }
        return given;
    }

    /// <summary>Gives one reward now: an outside code from the stock (or Waiting when none is free) or one of the owner's coupons; tells everyone.</summary>
    public async Task<RewardGrant> GiveAsync(int ownerId, string source, int? poolId, int? couponTypeId, decimal? couponValue, Booking? b, int? toAgencyId,
        string? toName, string? toEmail, string? toPhone, int? ruleId, int? byUserId, string? byName, string? note)
    {
        var g = new RewardGrant
        {
            RuleId = ruleId, OwnerId = ownerId, BookingId = b?.Id, Source = source, PoolId = poolId, CouponTypeId = couponTypeId, CouponValue = couponValue, ToAgencyId = toAgencyId,
            ToName = Clean(toName, 120), ToEmail = Clean(toEmail, 200)?.ToLowerInvariant(), ToPhone = Clean(toPhone, 30), Token = NewToken(), ByUserId = byUserId, ByName = Clean(byName, 120), Note = Clean(note, 300)
        };
        db.RewardGrants.Add(g);
        await db.SaveChangesAsync();
        await FulfilAsync(g, b);
        return g;
    }

    private async Task FulfilAsync(RewardGrant g, Booking? b)
    {
        var owner = await OwnerNameAsync(g.OwnerId);
        b ??= g.BookingId is { } bid ? await db.Bookings.AsNoTracking().Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == bid) : null;
        string what;
        if (g.Source == "Pool")
        {
            var pool = await db.RewardPools.FirstAsync(p => p.Id == g.PoolId);
            var now = DateTime.UtcNow;
            var code = await db.RewardCodes.Where(c => c.PoolId == pool.Id && c.GrantId == null && (c.ValidUntil == null || c.ValidUntil > now))
                .OrderBy(c => c.ValidUntil == null).ThenBy(c => c.ValidUntil).ThenBy(c => c.Id).FirstOrDefaultAsync();
            if (code == null)
            {
                g.Status = "Waiting"; g.WaitReason = $"No {pool.Brand} codes left: add codes and it goes out by itself.";
                await db.SaveChangesAsync();
                await StockAlertAsync(pool, 0);
                return;
            }
            code.GrantId = g.Id; g.RewardCodeId = code.Id; g.Status = "Given"; g.WaitReason = null;
            what = $"{pool.Brand} e-voucher {pool.Currency} {pool.Value:N0}";
            await db.SaveChangesAsync();
            var free = await db.RewardCodes.CountAsync(c => c.PoolId == pool.Id && c.GrantId == null && (c.ValidUntil == null || c.ValidUntil > now));
            if (free <= pool.LowAt) await StockAlertAsync(pool, free);
        }
        else
        {
            try
            {
                var issue = await gifts.IssueAsync(g.OwnerId, g.OwnerId, null, "Booking reward", new GiftIssueRequest(g.CouponTypeId!.Value, g.CouponValue ?? 0, 1, g.ToAgencyId,
                    g.ToAgencyId == null ? g.ToName : null, g.ToAgencyId == null ? g.ToEmail : null, g.ToAgencyId == null ? g.ToPhone : null,
                    b != null ? $"A thank-you for your booking {b.Reference}" : null, "Free / reward", b?.Reference, 0, g.ToAgencyId == null && g.ToEmail != null));
                g.GiftCardId = issue[0].Id; g.Status = "Given"; g.WaitReason = null;
                what = $"{GiftCardService.KindName(issue[0].Kind).ToLowerInvariant()} \"{issue[0].Title}\"";
                if (g.ToEmail != null) g.SentAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
            }
            catch (AppException ex)
            {
                g.Status = "Waiting"; g.WaitReason = Clean(ex.Message, 300);
                await db.SaveChangesAsync();
                if (g.OwnerId > 0) await notify.NotifyAsync(g.OwnerId, "reward.stock", "Reward not given yet", $"A reward coupon couldn't be issued: {ex.Message}", "/app/gift-cards?tab=given", email: false);
                return;
            }
        }
        var link = $"{BaseUrl}/reward/{g.Token}";
        if (g.Source == "Pool" && g.ToEmail != null) { SendEmail(g, owner, link); g.SentAt = DateTime.UtcNow; await db.SaveChangesAsync(); }
        var forWhom = g.ToAgencyId is { } aid ? await OwnerNameAsync(aid) : g.ToName ?? g.ToEmail ?? "the traveller";
        if (g.OwnerId > 0)
            await notify.NotifyAsync(g.OwnerId, "reward.given", "Reward given", $"{what} given to {forWhom}{(b != null ? $" for booking {b.Reference}" : "")}.{(g.ToEmail == null && g.ToAgencyId == null ? " No email on the booking: share the link with the customer." : "")}",
                "/app/gift-cards?tab=given", email: false);
        if (g.ToAgencyId is { } toAgency)
            await notify.NotifyAsync(toAgency, "reward.received", $"A reward from {owner}", $"{owner} gave you a {what}{(b != null ? $" for booking {b.Reference}" : "")}. Open it: {link}", g.Source == "Pool" ? link : "/app/gift-cards?tab=held");
        else if (b != null && b.BuyerId != g.OwnerId)
            await notify.NotifyAsync(b.BuyerId, "reward.received", $"A reward for your traveller from {owner}", $"{owner} gave {forWhom} a {what} with booking {b.Reference}.{(g.ToEmail == null ? $" Share it with your customer: {link}" : " It was emailed to them.")}",
                link, email: g.ToEmail == null);
    }

    private void SendEmail(RewardGrant g, string owner, string link)
    {
        var body = $"Hello {g.ToName ?? ""},\n\nThank you for travelling with {owner}! Here is a gift for you.\n\nOpen: {link}\n\n" +
                   "Your voucher code is on that page. Keep it safe: anyone with the code can use it.\n\n" + owner;
        queue.Enqueue(new OutgoingMessage("email", g.ToEmail!, $"A gift for you from {owner}", body, null, false, g.OwnerId == 0 ? null : g.OwnerId, Kind: "reward.sent", Link: link));
    }

    private async Task StockAlertAsync(RewardPool pool, int free)
    {
        if (pool.LowAlertOn == DateTime.UtcNow.Date) return;
        pool.LowAlertOn = DateTime.UtcNow.Date;
        await db.SaveChangesAsync();
        var text = free == 0 ? $"No {pool.Brand} voucher codes are left; rewards wait until you add more." : $"Only {free} {pool.Brand} voucher codes are left.";
        if (pool.OwnerId == 0) await notify.NotifyAdminsAsync("reward.stock", "Reward voucher stock low", text, "/admin/gift-cards?tab=pools");
        else await notify.NotifyAsync(pool.OwnerId, "reward.stock", "Reward voucher stock low", text, "/app/gift-cards?tab=pools");
    }

    public async Task<int> RetryWaitingAsync(int? poolId)
    {
        var waiting = await db.RewardGrants.Where(g => g.Status == "Waiting" && (poolId == null || g.PoolId == poolId)).OrderBy(g => g.Id).Take(200).ToListAsync();
        foreach (var g in waiting) await FulfilAsync(g, null);
        return waiting.Count(g => g.Status == "Given");
    }

    /// <summary>By hand (the "Give a voucher" button): the owner gives one now, for a booking it sold or bought, or without a booking.</summary>
    public async Task<RewardGrantDto> GiveByHandAsync(int ownerId, int byUserId, string? byName, RewardGiveRequest r)
    {
        await NeedAsync(ownerId);
        Booking? b = null;
        if (r.BookingId is { } bid)
        {
            b = await db.Bookings.AsNoTracking().Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == bid && (ownerId == 0 || x.SellerId == ownerId || x.BuyerId == ownerId))
                ?? throw new AppException("Booking not found.", 404);
        }
        var source = r.Source == "Coupon" ? "Coupon" : "Pool";
        if (source == "Pool" && (r.PoolId is not { } pid || !await db.RewardPools.AnyAsync(p => p.Id == pid && p.OwnerId == ownerId && p.Active))) throw new AppException("Pick the brand voucher stock.");
        if (source == "Coupon" && (r.CouponTypeId is not { } tid || !await db.GiftCardTypes.AnyAsync(t => t.Id == tid && t.IssuerId == ownerId && t.Active))) throw new AppException("Pick one of your coupon types.");
        var toAgency = ownerId == 0 ? r.ToAgencyId ?? b?.BuyerId : null;
        var toEmail = Clean(r.ToEmail, 200) ?? (toAgency == null ? b?.CustomerEmail : null);
        if (toEmail != null && !System.Text.RegularExpressions.Regex.IsMatch(toEmail, @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new AppException("That email address doesn't look right.");
        if (toAgency == null && toEmail == null && Clean(r.ToPhone, 30) == null && Clean(r.ToName, 120) == null && b?.CustomerName == null)
            throw new AppException("Say who gets it: a name, email or mobile.");
        var g = await GiveAsync(ownerId, source, source == "Pool" ? r.PoolId : null, source == "Coupon" ? r.CouponTypeId : null, r.CouponValue, b, toAgency,
            Clean(r.ToName, 120) ?? b?.CustomerName, toEmail, Clean(r.ToPhone, 30) ?? b?.CustomerPhone, null, byUserId, byName, r.Note);
        return (await GrantDtosAsync(db.RewardGrants.Where(x => x.Id == g.Id), ownerId)).First();
    }

    public async Task<RewardGrantDto> ResendAsync(int ownerId, int id, string? email)
    {
        var g = await db.RewardGrants.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == ownerId) ?? throw new AppException("Not found.", 404);
        if (g.Status != "Given") throw new AppException("This reward hasn't gone out yet.");
        if (Clean(email, 200)?.ToLowerInvariant() is { } e)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(e, @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new AppException("That email address doesn't look right.");
            g.ToEmail = e;
        }
        if (g.ToEmail == null) throw new AppException("Enter the customer's email.");
        SendEmail(g, await OwnerNameAsync(ownerId), $"{BaseUrl}/reward/{g.Token}");
        g.SentAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return (await GrantDtosAsync(db.RewardGrants.Where(x => x.Id == g.Id), ownerId)).First();
    }

    public async Task CancelWaitingAsync(int ownerId, int id)
    {
        var g = await db.RewardGrants.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == ownerId) ?? throw new AppException("Not found.", 404);
        if (g.Status != "Waiting") throw new AppException("Only a reward still waiting can be cancelled (a code already given stays with the customer).");
        g.Status = "Cancelled";
        await db.SaveChangesAsync();
    }

    // ---------------- Lists ----------------
    private async Task<List<RewardGrantDto>> GrantDtosAsync(IQueryable<RewardGrant> q, int viewerId)
    {
        var list = await q.AsNoTracking().OrderByDescending(g => g.Id).Take(500).ToListAsync();
        var codeIds = list.Where(g => g.RewardCodeId != null).Select(g => g.RewardCodeId!.Value).ToList();
        var codes = await db.RewardCodes.AsNoTracking().Where(c => codeIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var poolIds = list.Where(g => g.PoolId != null).Select(g => g.PoolId!.Value).Distinct().ToList();
        var pools = await db.RewardPools.AsNoTracking().Where(p => poolIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
        var cardIds = list.Where(g => g.GiftCardId != null).Select(g => g.GiftCardId!.Value).ToList();
        var cards = await db.GiftCards.AsNoTracking().Where(c => cardIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id);
        var bids = list.Where(g => g.BookingId != null).Select(g => g.BookingId!.Value).Distinct().ToList();
        var refs = await db.Bookings.AsNoTracking().Where(b => bids.Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.Reference);
        var ruleIds = list.Where(g => g.RuleId != null).Select(g => g.RuleId!.Value).Distinct().ToList();
        var rules = await db.RewardRules.AsNoTracking().Where(r => ruleIds.Contains(r.Id)).ToDictionaryAsync(r => r.Id, r => r.Title);
        var users = list.SelectMany(g => new[] { g.OwnerId, g.ToAgencyId ?? 0 }).Where(x => x > 0).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => users.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return list.Select(g =>
        {
            var pool = g.PoolId is { } pi ? pools.GetValueOrDefault(pi) : null;
            var code = g.RewardCodeId is { } ci ? codes.GetValueOrDefault(ci) : null;
            var card = g.GiftCardId is { } gi ? cards.GetValueOrDefault(gi) : null;
            var what = pool != null ? $"{pool.Brand} e-voucher" : card != null ? $"{GiftCardService.KindName(card.Kind)}: {card.Title}" : "Coupon";
            return new RewardGrantDto(g.Id, g.RuleId, g.RuleId is { } ri ? rules.GetValueOrDefault(ri) : null, g.BookingId, g.BookingId is { } b ? refs.GetValueOrDefault(b) : null,
                g.Source, what, pool?.Brand, pool?.Value ?? card?.Value, pool?.Currency ?? card?.Currency, code?.Code ?? card?.Code, code?.Pin, code?.ValidUntil ?? card?.ExpiresAt,
                g.ToName, g.ToEmail, g.ToPhone, g.ToAgencyId is { } ta ? names.GetValueOrDefault(ta) : null, g.Status, g.WaitReason, g.SentAt, g.ViewedAt, g.CreatedAt, g.ByName,
                card != null ? $"/gift/{card.Code}" : $"/reward/{g.Token}", g.OwnerId == 0 ? $"{Brand.Name}" : names.GetValueOrDefault(g.OwnerId) ?? "Agency", g.OwnerId == viewerId);
        }).ToList();
    }

    public Task<List<RewardGrantDto>> GivenAsync(int ownerId, string? q)
    {
        var query = db.RewardGrants.Where(g => g.OwnerId == ownerId);
        if (Clean(q, 100) is { } s)
            query = query.Where(g => (g.ToName != null && g.ToName.Contains(s)) || (g.ToEmail != null && g.ToEmail.Contains(s.ToLower())) || (g.ToPhone != null && g.ToPhone.Contains(s))
                                     || db.Bookings.Any(b => b.Id == g.BookingId && b.Reference.Contains(s.ToUpper())));
        return GrantDtosAsync(query, ownerId);
    }

    /// <summary>Rewards on one booking: the seller's and the buyer agency's (it's for their traveller), and MP4's to the buyer.</summary>
    public async Task<List<RewardGrantDto>> ForBookingAsync(int bookingId, int viewerId, bool isAdmin)
    {
        var b = await db.Bookings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == bookingId && (isAdmin || x.BuyerId == viewerId || x.SellerId == viewerId)) ?? throw new AppException("Booking not found.", 404);
        var list = await GrantDtosAsync(db.RewardGrants.Where(g => g.BookingId == bookingId && g.Status != "Cancelled"), viewerId);
        // The seller sees its own rewards; the buyer sees all on its booking (for its traveller); a code is shown only to the giver and the buyer agency.
        return list.Where(g => isAdmin || g.Mine || b.BuyerId == viewerId).ToList();
    }

    /// <summary>What a listing's buyer will get: the seller's rules shown on its listings, and the viewer's own reward rules for this product.</summary>
    public async Task<List<RewardOfferDto>> OffersForListingAsync(int listingId, int viewerId)
    {
        var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == listingId) ?? throw new AppException("Not found.", 404);
        var cat = inv.Category.ToString();
        var rules = await db.RewardRules.AsNoTracking().Where(r => r.Active && r.ShowOnListing && ((r.Scope == "Sales" && r.OwnerId == inv.SellerId && r.OwnerId != viewerId) || (r.Scope == "Purchases" && r.OwnerId == viewerId))).ToListAsync();
        var pools = await db.RewardPools.AsNoTracking().Where(p => rules.Select(r => r.PoolId).Contains(p.Id)).ToDictionaryAsync(p => p.Id);
        var types = await db.GiftCardTypes.AsNoTracking().Where(t => rules.Select(r => r.CouponTypeId).Contains(t.Id)).ToDictionaryAsync(t => t.Id);
        return rules.Where(r => (Split(r.Categories) is var c && (c.Count == 0 || c.Contains(cat))) && (SplitInts(r.ListingIds) is var l && (l.Count == 0 || l.Contains(inv.Id) || (inv.RootInventoryId is { } root && l.Contains(root)))))
            .Select(r => new RewardOfferDto(r.Title,
                r.PoolId is { } pi && pools.TryGetValue(pi, out var p) ? $"{p.Brand} e-voucher {p.Currency} {p.Value:N0}" : r.CouponTypeId is { } ti && types.TryGetValue(ti, out var t) ? $"{GiftCardService.KindName(t.Kind)} \"{t.Title}\"" : "Voucher",
                r.MinTotal, r.Currency, r.Trigger, r.OwnerId == viewerId)).ToList();
    }

    public async Task<RewardOverviewDto> OverviewAsync(int ownerId)
    {
        var month = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1);
        return new RewardOverviewDto(await RulesAsync(ownerId), await PoolsAsync(ownerId),
            await db.RewardGrants.CountAsync(g => g.OwnerId == ownerId && g.Status == "Given" && g.CreatedAt >= month),
            await db.RewardGrants.CountAsync(g => g.OwnerId == ownerId && g.Status == "Waiting"));
    }

    public async Task<RewardPublicDto> PublicAsync(string token)
    {
        var g = await db.RewardGrants.FirstOrDefaultAsync(x => x.Token == token && x.Status != "Cancelled") ?? throw new AppException("This reward doesn't exist.", 404);
        var owner = await OwnerNameAsync(g.OwnerId);
        if (g.Status != "Given") return new RewardPublicDto("Voucher", null, null, null, null, null, null, null, null, owner, g.ToName, "Coming soon", null, null);
        g.ViewedAt ??= DateTime.UtcNow;
        await db.SaveChangesAsync();
        var bookingFor = g.BookingId is { } bid ? await db.Bookings.AsNoTracking().Where(b => b.Id == bid).Select(b => b.Inventory.Title).FirstOrDefaultAsync() : null;
        if (g.GiftCardId is { } gc)
        {
            var card = await db.GiftCards.AsNoTracking().FirstAsync(c => c.Id == gc);
            return new RewardPublicDto($"{GiftCardService.KindName(card.Kind)}: {card.Title}", null, card.Value, card.Currency, card.Code, null, card.ExpiresAt, null, null, owner, g.ToName, "Given", $"/gift/{card.Code}", bookingFor);
        }
        var pool = await db.RewardPools.AsNoTracking().FirstAsync(p => p.Id == g.PoolId);
        var code = await db.RewardCodes.AsNoTracking().FirstAsync(c => c.Id == g.RewardCodeId);
        return new RewardPublicDto(pool.Title, pool.Brand, pool.Value, pool.Currency, code.Code, code.Pin, code.ValidUntil, pool.Terms, pool.HowToUse, owner, g.ToName, "Given", null, bookingFor);
    }
}

public class RewardJob(IServiceScopeFactory scopes, ILogger<RewardJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(50), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<RewardService>().RunAsync(ct); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Reward job failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
[Route("api/rewards")]
public class RewardsController(RewardService svc, AppDbContext db) : ControllerBase
{
    private async Task<string?> ActorNameAsync()
    {
        if (User.StaffId() is { } staff) return await db.StaffMembers.AsNoTracking().Where(s => s.Id == staff).Select(s => s.Name).FirstOrDefaultAsync();
        return await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.FirstName + " " + u.LastName).FirstOrDefaultAsync();
    }
    [HttpGet] public Task<RewardOverviewDto> Overview() => svc.OverviewAsync(User.UserId());
    [HttpPost("pools")] public Task<RewardPoolDto> AddPool(RewardPoolRequest r) => svc.SavePoolAsync(User.UserId(), null, r);
    [HttpPut("pools/{id:int}")] public Task<RewardPoolDto> EditPool(int id, RewardPoolRequest r) => svc.SavePoolAsync(User.UserId(), id, r);
    [HttpPost("pools/{id:int}/codes")] public Task<RewardCodesResult> AddCodes(int id, RewardCodesRequest r) => svc.AddCodesAsync(User.UserId(), id, r.Text);
    [HttpPost("rules")] public Task<RewardRuleDto> AddRule(RewardRuleRequest r) => svc.SaveRuleAsync(User.UserId(), null, r);
    [HttpPut("rules/{id:int}")] public Task<RewardRuleDto> EditRule(int id, RewardRuleRequest r) => svc.SaveRuleAsync(User.UserId(), id, r);
    [HttpGet("given")] public Task<List<RewardGrantDto>> Given([FromQuery] string? q) => svc.GivenAsync(User.UserId(), q);
    [HttpPost("give")] public async Task<RewardGrantDto> Give(RewardGiveRequest r) => await svc.GiveByHandAsync(User.UserId(), User.UserId(), await ActorNameAsync(), r);
    [HttpPost("given/{id:int}/send")] public Task<RewardGrantDto> Send(int id, [FromBody] GiftSendRequest r) => svc.ResendAsync(User.UserId(), id, r.Email);
    [HttpPost("given/{id:int}/cancel")] public async Task<IActionResult> Cancel(int id) { await svc.CancelWaitingAsync(User.UserId(), id); return Ok(new { message = "Cancelled" }); }
    [HttpGet("booking/{id:int}")] public Task<List<RewardGrantDto>> ForBooking(int id) => svc.ForBookingAsync(id, User.UserId(), User.IsInRole(nameof(UserRole.Admin)));
    [HttpGet("listing/{id:int}")] public Task<List<RewardOfferDto>> ForListing(int id) => svc.OffersForListingAsync(id, User.UserId());

    [HttpGet("/api/public/reward/{token}"), AllowAnonymous, EnableRateLimiting("places")]
    public Task<RewardPublicDto> Public(string token) => svc.PublicAsync(token);

    // ---- MP4's own rewards to agencies ----
    [HttpGet("/api/admin/rewards"), Authorize(Roles = nameof(UserRole.Admin))] public Task<RewardOverviewDto> AdminOverview() => svc.OverviewAsync(0);
    [HttpPost("/api/admin/rewards/pools"), Authorize(Roles = nameof(UserRole.Admin))] public Task<RewardPoolDto> AdminAddPool(RewardPoolRequest r) => svc.SavePoolAsync(0, null, r);
    [HttpPut("/api/admin/rewards/pools/{id:int}"), Authorize(Roles = nameof(UserRole.Admin))] public Task<RewardPoolDto> AdminEditPool(int id, RewardPoolRequest r) => svc.SavePoolAsync(0, id, r);
    [HttpPost("/api/admin/rewards/pools/{id:int}/codes"), Authorize(Roles = nameof(UserRole.Admin))] public Task<RewardCodesResult> AdminAddCodes(int id, RewardCodesRequest r) => svc.AddCodesAsync(0, id, r.Text);
    [HttpPost("/api/admin/rewards/rules"), Authorize(Roles = nameof(UserRole.Admin))] public Task<RewardRuleDto> AdminAddRule(RewardRuleRequest r) => svc.SaveRuleAsync(0, null, r);
    [HttpPut("/api/admin/rewards/rules/{id:int}"), Authorize(Roles = nameof(UserRole.Admin))] public Task<RewardRuleDto> AdminEditRule(int id, RewardRuleRequest r) => svc.SaveRuleAsync(0, id, r);
    [HttpGet("/api/admin/rewards/given"), Authorize(Roles = nameof(UserRole.Admin))] public Task<List<RewardGrantDto>> AdminGiven([FromQuery] string? q) => svc.GivenAsync(0, q);
    [HttpPost("/api/admin/rewards/give"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<RewardGrantDto> AdminGive(RewardGiveRequest r) => await svc.GiveByHandAsync(0, User.UserId(), await ActorNameAsync(), r);
    [HttpPost("/api/admin/rewards/given/{id:int}/send"), Authorize(Roles = nameof(UserRole.Admin))] public Task<RewardGrantDto> AdminSend(int id, [FromBody] GiftSendRequest r) => svc.ResendAsync(0, id, r.Email);
    [HttpPost("/api/admin/rewards/given/{id:int}/cancel"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> AdminCancel(int id) { await svc.CancelWaitingAsync(0, id); return Ok(new { message = "Cancelled" }); }
    /// <summary>Runs the rules now (also every 5 minutes by itself).</summary>
    [HttpPost("/api/admin/rewards/run"), Authorize(Roles = nameof(UserRole.Admin))] public async Task<object> Run() => new { given = await svc.RunAsync() };
}
