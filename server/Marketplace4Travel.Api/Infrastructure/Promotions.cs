using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Offers & vouchers (owner, 23 Nov 2026: "gift card and voucher and points approach ... all category level to attract the customer"; chose
/// agents and website customers, offers funded by MP4 or by the seller who creates them, voucher codes + loyalty points + gift cards + automatic
/// offers, the discount a line on every booking however it is paid). Built in phases; phase 1: voucher codes and automatic offers on Marketplace
/// bookings. One discount per booking: a code the buyer enters, else the best automatic offer. It is a line on the booking (Booking.Discount),
/// so the total, credit, ledger and invoice follow; never on in-house use or resale-chain legs. A seller's offer is on their own listings and the
/// seller gives the discount; an MP4 offer can cover any seller and MP4 owes the seller the discount (settled in phase 2).
/// </summary>
public enum PromotionKind { Code = 1, Auto = 2 }
public enum DiscountType { Percent = 1, Fixed = 2 }

public class Promotion
{
    public int Id { get; set; }
    /// <summary>The seller who created it; null = Marketplace4Travel (platform offer).</summary>
    public int? CreatorId { get; set; }
    public PromotionKind Kind { get; set; } = PromotionKind.Code;
    public string? Code { get; set; }
    public string Title { get; set; } = "";
    public string? Description { get; set; }
    public DiscountType DiscountType { get; set; } = DiscountType.Percent;
    public decimal Value { get; set; }
    public decimal? MaxDiscount { get; set; }
    public decimal? MinAmount { get; set; }
    /// <summary>Fixed amounts and min / max are in this currency; the offer then applies only to listings in it. Null = any currency (percent only).</summary>
    public string? Currency { get; set; }
    public string Categories { get; set; } = "";
    /// <summary>Platform offers: only these sellers (empty = all).</summary>
    public string SellerIds { get; set; } = "";
    public string InventoryIds { get; set; } = "";
    public DateTime? StartsAt { get; set; }
    public DateTime? EndsAt { get; set; }
    public int? MaxUses { get; set; }
    public int? MaxUsesPerBuyer { get; set; }
    public bool FirstBookingOnly { get; set; }
    public bool Active { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class PromotionRedemption
{
    public int Id { get; set; }
    public int PromotionId { get; set; }
    public Promotion Promotion { get; set; } = null!;
    public int BookingId { get; set; }
    public int BuyerId { get; set; }
    public int SellerId { get; set; }
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    public bool FundedByPlatform { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>Phase 2: an MP4-funded discount paid to the seller (e.g. on the fee bill).</summary>
    public DateTime? SettledAt { get; set; }
}

public record PromotionUpsert(PromotionKind Kind, string? Code, string Title, string? Description, DiscountType DiscountType, decimal Value, decimal? MaxDiscount, decimal? MinAmount,
    string? Currency, List<string>? Categories, List<int>? SellerIds, List<int>? InventoryIds, DateTime? StartsAt, DateTime? EndsAt, int? MaxUses, int? MaxUsesPerBuyer, bool FirstBookingOnly, bool Active);
public record PromotionDto(int Id, bool Platform, string? Creator, PromotionKind Kind, string? Code, string Title, string? Description, DiscountType DiscountType, decimal Value,
    decimal? MaxDiscount, decimal? MinAmount, string? Currency, List<string> Categories, List<int> SellerIds, List<int> InventoryIds, DateTime? StartsAt, DateTime? EndsAt,
    int? MaxUses, int? MaxUsesPerBuyer, bool FirstBookingOnly, bool Active, int Uses, decimal Given, string GivenCurrency, string State);
public record PromoSettingsDto(bool Enabled, bool SellerOffers, string MinSellerPlan, decimal MaxSellerPercent);
public record AppliedPromo(Promotion Promotion, decimal Amount, string Label);
public record ListingOfferDto(string Title, string Label, bool Platform);

public class PromotionService(AppDbContext db)
{
    // ---------------- Settings ----------------
    public async Task<PromoSettingsDto> SettingsAsync()
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("promo.")).ToDictionaryAsync(x => x.Key, x => x.Value);
        string G(string k, string d) => s.TryGetValue(k, out var v) ? v : d;
        return new PromoSettingsDto(G("promo.enabled", "true") == "true", G("promo.sellerOffers", "true") == "true",
            Enum.TryParse<PlanTier>(G("promo.minSellerPlan", "BasicPlus"), out var p) ? p.ToString() : "BasicPlus",
            decimal.TryParse(G("promo.maxSellerPercent", "50"), System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var m) ? m : 50);
    }

    public async Task SaveSettingsAsync(PromoSettingsDto x)
    {
        var values = new Dictionary<string, string>
        {
            ["promo.enabled"] = x.Enabled ? "true" : "false", ["promo.sellerOffers"] = x.SellerOffers ? "true" : "false",
            ["promo.minSellerPlan"] = Enum.TryParse<PlanTier>(x.MinSellerPlan, out var p) ? p.ToString() : "BasicPlus",
            ["promo.maxSellerPercent"] = Math.Clamp(x.MaxSellerPercent, 1, 100).ToString(System.Globalization.CultureInfo.InvariantCulture),
        };
        var rows = await db.SiteSettings.Where(r => values.Keys.Contains(r.Key)).ToListAsync();
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(r => r.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
    }

    // ---------------- Managing offers ----------------
    public async Task<List<PromotionDto>> ListAsync(int? creatorId, bool all = false)
    {
        var q = db.Promotions.AsNoTracking().AsQueryable();
        if (!all) q = creatorId == null ? q.Where(p => p.CreatorId == null) : q.Where(p => p.CreatorId == creatorId);
        var list = await q.OrderByDescending(p => p.Id).Take(500).ToListAsync();
        return await DtosAsync(list);
    }

    private async Task<List<PromotionDto>> DtosAsync(List<Promotion> list)
    {
        var ids = list.Select(p => p.Id).ToList();
        var used = (await LiveRedemptions().Where(r => ids.Contains(r.PromotionId)).GroupBy(r => r.PromotionId)
            .Select(g => new { g.Key, N = g.Count(), Sum = g.Sum(r => r.Amount), Cur = g.Max(r => r.Currency) }).ToListAsync()).ToDictionary(x => x.Key);
        var creators = list.Where(p => p.CreatorId != null).Select(p => p.CreatorId!.Value).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => creators.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        var now = DateTime.UtcNow;
        return list.Select(p =>
        {
            var u = used.GetValueOrDefault(p.Id);
            var state = !p.Active ? "Paused" : p.EndsAt < now ? "Ended" : p.StartsAt > now ? "Scheduled" : p.MaxUses is { } m && (u?.N ?? 0) >= m ? "Used up" : "Live";
            return new PromotionDto(p.Id, p.CreatorId == null, p.CreatorId is { } c ? names.GetValueOrDefault(c) : "Marketplace4Travel", p.Kind, p.Code, p.Title, p.Description,
                p.DiscountType, p.Value, p.MaxDiscount, p.MinAmount, p.Currency, Csv(p.Categories), Ints(p.SellerIds), Ints(p.InventoryIds), p.StartsAt, p.EndsAt,
                p.MaxUses, p.MaxUsesPerBuyer, p.FirstBookingOnly, p.Active, u?.N ?? 0, u?.Sum ?? 0, u?.Cur ?? p.Currency ?? "INR", state);
        }).ToList();
    }

    public async Task<PromotionDto> SaveAsync(int? creatorId, int? id, PromotionUpsert x)
    {
        var s = await SettingsAsync();
        if (creatorId != null)
        {
            if (!s.SellerOffers) throw new AppException("Seller offers are switched off by Marketplace4Travel.", 403);
            var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == creatorId);
            var min = Enum.Parse<PlanTier>(s.MinSellerPlan);
            if (me.Plan < min) throw new AppException($"Creating offers needs the {PlanRules.Name(min)} plan or higher.", 403);
            if (x.DiscountType == DiscountType.Percent && x.Value > s.MaxSellerPercent) throw new AppException($"A seller offer can give at most {s.MaxSellerPercent:0.##}% off.");
        }
        var title = (x.Title ?? "").Trim();
        if (title.Length < 3) throw new AppException("Give the offer a short name buyers will see, e.g. \"Monsoon 10% off\".");
        if (x.Value <= 0) throw new AppException("Enter the discount.");
        if (x.DiscountType == DiscountType.Percent && x.Value > 100) throw new AppException("A percentage can't be more than 100.");
        var cur = string.IsNullOrWhiteSpace(x.Currency) ? null : x.Currency.Trim().ToUpperInvariant();
        if (cur == null && (x.DiscountType == DiscountType.Fixed || x.MinAmount != null || x.MaxDiscount != null)) throw new AppException("Choose the currency for a fixed discount, a minimum amount or a maximum discount.");
        if (x.EndsAt != null && x.StartsAt != null && x.EndsAt <= x.StartsAt) throw new AppException("The end must be after the start.");
        string? code = null;
        if (x.Kind == PromotionKind.Code)
        {
            code = (x.Code ?? "").Trim().ToUpperInvariant();
            if (!System.Text.RegularExpressions.Regex.IsMatch(code, "^[A-Z0-9-]{4,20}$")) throw new AppException("Codes are 4-20 letters, numbers or dashes, e.g. GOA10.");
            if (await db.Promotions.AnyAsync(p => p.Code == code && p.Id != id)) throw new AppException("That code is already used. Choose another.");
        }
        var cats = (x.Categories ?? []).Where(c => Enum.TryParse<InventoryCategory>(c, out _)).Distinct().ToList();
        var invIds = (x.InventoryIds ?? []).Distinct().ToList();
        if (creatorId != null && invIds.Count > 0 && await db.Inventories.CountAsync(i => invIds.Contains(i.Id) && i.SellerId == creatorId) != invIds.Count)
            throw new AppException("Pick only your own listings.");
        var p = id == null ? new Promotion { CreatorId = creatorId } : await db.Promotions.FirstOrDefaultAsync(q => q.Id == id && q.CreatorId == creatorId) ?? throw new AppException("Offer not found.", 404);
        if (id == null) db.Promotions.Add(p);
        p.Kind = x.Kind; p.Code = code; p.Title = Cut(title, 100)!; p.Description = Cut(x.Description?.Trim(), 500); p.DiscountType = x.DiscountType; p.Value = Math.Round(x.Value, 2);
        p.MaxDiscount = x.MaxDiscount > 0 ? x.MaxDiscount : null; p.MinAmount = x.MinAmount > 0 ? x.MinAmount : null; p.Currency = cur;
        p.Categories = string.Join(",", cats); p.SellerIds = creatorId == null ? string.Join(",", (x.SellerIds ?? []).Distinct()) : ""; p.InventoryIds = string.Join(",", invIds);
        p.StartsAt = x.StartsAt; p.EndsAt = x.EndsAt; p.MaxUses = x.MaxUses > 0 ? x.MaxUses : null; p.MaxUsesPerBuyer = x.MaxUsesPerBuyer > 0 ? x.MaxUsesPerBuyer : null;
        p.FirstBookingOnly = x.FirstBookingOnly; p.Active = x.Active;
        await db.SaveChangesAsync();
        return (await DtosAsync([p]))[0];
    }

    // ---------------- Applying an offer ----------------
    /// <summary>Redemptions that count: their booking was not rejected or cancelled.</summary>
    private IQueryable<PromotionRedemption> LiveRedemptions() =>
        db.PromotionRedemptions.Where(r => db.Bookings.Any(b => b.Id == r.BookingId && b.Status != BookingStatus.Rejected && b.Status != BookingStatus.Cancelled));

    /// <summary>
    /// The discount for a buyer on a listing: the entered code if it fits (else an error explains why), otherwise the best automatic offer.
    /// Null when nothing applies.
    /// </summary>
    public async Task<AppliedPromo?> BestAsync(int buyerId, Inventory inv, decimal sale, string? code)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) { if (!string.IsNullOrWhiteSpace(code)) throw new AppException("Vouchers are switched off."); return null; }
        if (inv.SellerId == buyerId) return null;
        var now = DateTime.UtcNow;
        if (!string.IsNullOrWhiteSpace(code))
        {
            var c = code.Trim().ToUpperInvariant();
            var p = await db.Promotions.AsNoTracking().FirstOrDefaultAsync(x => x.Code == c && x.Kind == PromotionKind.Code) ?? throw new AppException("That voucher code doesn't exist.");
            var why = await WhyNotAsync(p, buyerId, inv, sale, now, s);
            if (why != null) throw new AppException($"Voucher {c}: {why}");
            return Apply(p, sale);
        }
        var autos = await db.Promotions.AsNoTracking().Where(x => x.Kind == PromotionKind.Auto && x.Active && (x.StartsAt == null || x.StartsAt <= now) && (x.EndsAt == null || x.EndsAt > now)
            && (x.CreatorId == null || x.CreatorId == inv.SellerId)).ToListAsync();
        AppliedPromo? best = null;
        foreach (var p in autos)
            if (await WhyNotAsync(p, buyerId, inv, sale, now, s) == null && Apply(p, sale) is { } a && (best == null || a.Amount > best.Amount)) best = a;
        return best;
    }

    private async Task<string?> WhyNotAsync(Promotion p, int buyerId, Inventory inv, decimal sale, DateTime now, PromoSettingsDto s)
    {
        if (!p.Active) return "this offer is paused.";
        if (p.StartsAt > now) return $"starts on {p.StartsAt:dd MMM yyyy}.";
        if (p.EndsAt <= now) return "this offer has ended.";
        if (p.CreatorId != null && (!s.SellerOffers || p.CreatorId != inv.SellerId)) return "it is for another supplier's listings.";
        if (p.CreatorId == null && Ints(p.SellerIds) is { Count: > 0 } sellers && !sellers.Contains(inv.SellerId)) return "it is not for this supplier.";
        if (Csv(p.Categories) is { Count: > 0 } cats && !cats.Contains(inv.Category.ToString())) return $"it is only for {string.Join(", ", cats)}.";
        if (Ints(p.InventoryIds) is { Count: > 0 } invs && !invs.Contains(inv.Id)) return "it is not for this listing.";
        if (p.Currency != null && p.Currency != inv.Currency) return $"it is for prices in {p.Currency}.";
        if (p.MinAmount is { } min && sale < min) return $"needs a booking of at least {p.Currency} {min:N0}.";
        if (p.MaxUses is { } max && await LiveRedemptions().CountAsync(r => r.PromotionId == p.Id) >= max) return "it has been used up.";
        if (p.MaxUsesPerBuyer is { } per && await LiveRedemptions().CountAsync(r => r.PromotionId == p.Id && r.BuyerId == buyerId) >= per) return "you have already used it.";
        if (p.FirstBookingOnly && await db.Bookings.AnyAsync(b => b.BuyerId == buyerId && b.Source == BookingSource.Network && b.Status != BookingStatus.Rejected && b.Status != BookingStatus.Cancelled))
            return "it is for a first booking only.";
        return null;
    }

    private static AppliedPromo? Apply(Promotion p, decimal sale)
    {
        var amount = p.DiscountType == DiscountType.Percent ? Math.Round(sale * p.Value / 100m, 2) : p.Value;
        if (p.MaxDiscount is { } cap) amount = Math.Min(amount, cap);
        amount = Math.Min(amount, sale);
        if (amount <= 0) return null;
        var label = p.DiscountType == DiscountType.Percent ? $"{p.Value:0.##}% off" : $"{p.Currency} {p.Value:N0} off";
        return new AppliedPromo(p, amount, $"{p.Title} ({(p.Code != null ? p.Code + ", " : "")}{label})");
    }

    /// <summary>Records the discount on a booking just created (MarketService).</summary>
    public void Record(Booking b, AppliedPromo a) =>
        db.PromotionRedemptions.Add(new PromotionRedemption { PromotionId = a.Promotion.Id, BookingId = b.Id, BuyerId = b.BuyerId, SellerId = b.SellerId, Amount = a.Amount, Currency = b.Currency, FundedByPlatform = a.Promotion.CreatorId == null });

    /// <summary>Automatic offers shown on a listing (the badge on the listing page).</summary>
    public async Task<List<ListingOfferDto>> ListingOffersAsync(Inventory inv)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return [];
        var now = DateTime.UtcNow;
        var autos = await db.Promotions.AsNoTracking().Where(x => x.Kind == PromotionKind.Auto && x.Active && (x.StartsAt == null || x.StartsAt <= now) && (x.EndsAt == null || x.EndsAt > now)
            && (x.CreatorId == null || x.CreatorId == inv.SellerId)).ToListAsync();
        return autos.Where(p => (p.CreatorId == null || s.SellerOffers)
                && (p.CreatorId != null || Ints(p.SellerIds) is not { Count: > 0 } sel || sel.Contains(inv.SellerId))
                && (Csv(p.Categories) is not { Count: > 0 } c || c.Contains(inv.Category.ToString()))
                && (Ints(p.InventoryIds) is not { Count: > 0 } ii || ii.Contains(inv.Id)) && (p.Currency == null || p.Currency == inv.Currency))
            .Select(p => new ListingOfferDto(p.Title, p.DiscountType == DiscountType.Percent ? $"{p.Value:0.##}% off" : $"{p.Currency} {p.Value:N0} off"
                + (p.MinAmount != null ? $" on {p.Currency} {p.MinAmount:N0}+" : "") + (p.FirstBookingOnly ? " · first booking" : ""), p.CreatorId == null)).ToList();
    }

    private static List<string> Csv(string s) => s.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
    private static List<int> Ints(string s) => Csv(s).Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n > 0).ToList();
    private static string? Cut(string? s, int n) => s == null ? null : s.Length <= n ? s : s[..n];
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/promotions")]
public class PromotionsController(PromotionService svc, AppDbContext db) : ControllerBase
{
    [HttpGet] public Task<List<PromotionDto>> Mine() => svc.ListAsync(User.UserId());
    [HttpGet("settings")] public Task<PromoSettingsDto> Settings() => svc.SettingsAsync();
    [HttpPost] public Task<PromotionDto> Create(PromotionUpsert x) => svc.SaveAsync(User.UserId(), null, x);
    [HttpPut("{id:int}")] public Task<PromotionDto> Update(int id, PromotionUpsert x) => svc.SaveAsync(User.UserId(), id, x);

    /// <summary>Automatic offers on a listing (badge on the listing page).</summary>
    [HttpGet("listing/{inventoryId:int}")]
    public async Task<List<ListingOfferDto>> Listing(int inventoryId)
    {
        var inv = await db.Inventories.AsNoTracking().FirstOrDefaultAsync(i => i.Id == inventoryId) ?? throw new AppException("Not found", 404);
        return inv.SellerId == User.UserId() ? [] : await svc.ListingOffersAsync(inv);
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/promotions")]
public class AdminPromotionsController(PromotionService svc) : ControllerBase
{
    [HttpGet] public Task<List<PromotionDto>> List([FromQuery] bool all = false) => svc.ListAsync(null, all);
    [HttpPost] public Task<PromotionDto> Create(PromotionUpsert x) => svc.SaveAsync(null, null, x);
    [HttpPut("{id:int}")] public Task<PromotionDto> Update(int id, PromotionUpsert x) => svc.SaveAsync(null, id, x);
    [HttpGet("settings")] public Task<PromoSettingsDto> Settings() => svc.SettingsAsync();
    [HttpPut("settings")] public async Task<PromoSettingsDto> Save(PromoSettingsDto s) { await svc.SaveSettingsAsync(s); return await svc.SettingsAsync(); }
}
