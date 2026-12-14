using System.Security.Cryptography;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Gift cards & vouchers (owner, 2 Dec 2026: "gift card sales"; chose agencies → their customers, suppliers → buyer agencies and MP4 → agencies,
/// "not only gift card, food coupon voucher"; spent only on the issuer's own products; sold online, at the counter or in bulk with the code sent
/// by email / WhatsApp; an add-on, free now, price later). A card type is what an issuer sells (gift card, food / meal coupon or service voucher;
/// a money value or a number of uses); each card sold has its own code and balance. The issuer redeems at the counter; a buyer agency pays a
/// booking (paid separately) with a supplier's card; an agency adds an MP4 card to its Wallet & Services balance. IssuerId 0 = MP4.
/// Online purchase through the gateways is the next phase.
/// </summary>
public class GiftCardType
{
    public int Id { get; set; }
    public int IssuerId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(20)] public string Kind { get; set; } = "GiftCard";
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string Title { get; set; } = "";
    [System.ComponentModel.DataAnnotations.MaxLength(1000)] public string? Description { get; set; }
    /// <summary>"Money" (a value in Currency, used in parts) or "Uses" (a number of meals / services).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(10)] public string Unit { get; set; } = "Money";
    /// <summary>The values on offer, e.g. "500,1000,2000" (money) or "1,5,10" (uses).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(200)] public string Values { get; set; } = "";
    public bool AllowCustom { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(3)] public string Currency { get; set; } = "INR";
    /// <summary>Days a card stays valid from the day it is sold; 0 = no end date.</summary>
    public int ValidDays { get; set; } = 365;
    /// <summary>"Customers" (travellers: name / email / phone) or "Agencies" (held by an agency on MP4).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(12)] public string Audience { get; set; } = "Customers";
    /// <summary>Money cards held by an agency may pay that agency's bookings with the issuer (paid separately).</summary>
    public bool UseAtBooking { get; set; } = true;
    [System.ComponentModel.DataAnnotations.MaxLength(7)] public string Color { get; set; } = "#124e78";
    [System.ComponentModel.DataAnnotations.MaxLength(300)] public string? Image { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(2000)] public string? Terms { get; set; }
    public bool Active { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class GiftCard
{
    public int Id { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(24)] public string Code { get; set; } = "";
    public int TypeId { get; set; }
    public int IssuerId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(20)] public string Kind { get; set; } = "GiftCard";
    [System.ComponentModel.DataAnnotations.MaxLength(10)] public string Unit { get; set; } = "Money";
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string Title { get; set; } = "";
    public decimal Value { get; set; }
    public decimal Balance { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(3)] public string Currency { get; set; } = "INR";
    public int? HolderAgencyId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? HolderName { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(200)] public string? HolderEmail { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(30)] public string? HolderPhone { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(500)] public string? Message { get; set; }
    /// <summary>Who gives it (owner, 2 Dec 2026: "coupon like our gift voucher to give someone"): the buyer of the card when it is a present for
    /// someone else; shown on the card ("A gift from …"), named in the receiver's email, and the giver gets a copy by email.</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? GiverName { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(200)] public string? GiverEmail { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(30)] public string? GiverPhone { get; set; }
    /// <summary>Counter / Bulk / Online.</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(10)] public string SoldVia { get; set; } = "Counter";
    [System.ComponentModel.DataAnnotations.MaxLength(30)] public string? PaidHow { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(100)] public string? PaymentRef { get; set; }
    /// <summary>What the buyer paid for it (the value unless sold at a discount or given free).</summary>
    public decimal Price { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(30)] public string? BatchRef { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(12)] public string Status { get; set; } = "Active";
    [System.ComponentModel.DataAnnotations.MaxLength(300)] public string? CancelReason { get; set; }
    public DateTime? ExpiresAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public int CreatedById { get; set; }
    public int? CreatedByStaffId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? CreatedByName { get; set; }
    public DateTime? SentAt { get; set; }
}

public class GiftCardUse
{
    public int Id { get; set; }
    public int CardId { get; set; }
    public decimal Amount { get; set; }
    public int? BookingId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(300)] public string? Note { get; set; }
    public int? ByUserId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? ByName { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public DateTime? ReversedAt { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(300)] public string? ReverseNote { get; set; }
}

public record GiftCardSettings(bool Enabled = true, List<string>? Plans = null, decimal FeePerCard = 0, int MaxBulk = 500, decimal MaxValue = 100000, int MaxValidDays = 1095,
    bool SuppliersToAgencies = true, bool AgenciesToCustomers = true, string? Note = null);
public record GiftTypeRequest(string? Kind, string? Title, string? Description, string? Unit, string? Values, bool AllowCustom, string? Currency, int ValidDays, string? Audience,
    bool UseAtBooking, string? Color, string? Image, string? Terms, bool Active = true);
public record GiftTypeDto(int Id, string Kind, string Title, string? Description, string Unit, List<decimal> Values, bool AllowCustom, string Currency, int ValidDays, string Audience,
    bool UseAtBooking, string Color, string? Image, string? Terms, bool Active, int Sold, decimal SoldValue);
public record GiftIssueRequest(int TypeId, decimal Value, int Count = 1, int? HolderAgencyId = null, string? HolderName = null, string? HolderEmail = null, string? HolderPhone = null,
    string? Message = null, string? PaidHow = null, string? PaymentRef = null, decimal? Price = null, bool Send = true, string? BatchRef = null,
    string? GiverName = null, string? GiverEmail = null, string? GiverPhone = null);
public record GiftUseDto(int Id, decimal Amount, string? BookingRef, string? Note, string? ByName, DateTime At, DateTime? ReversedAt, string? ReverseNote);
public record GiftCardDto(int Id, string Code, int TypeId, string Kind, string Unit, string Title, decimal Value, decimal Balance, string Currency, string State,
    int? HolderAgencyId, string? HolderAgency, string? HolderName, string? HolderEmail, string? HolderPhone, string? Message, string SoldVia, string? PaidHow, string? PaymentRef,
    decimal Price, string? BatchRef, DateTime? ExpiresAt, DateTime CreatedAt, string? CreatedByName, DateTime? SentAt, string? CancelReason, string Issuer, int IssuerId, string Color,
    List<GiftUseDto>? Uses = null, string? GiverName = null, string? GiverEmail = null, string? GiverPhone = null);
public record GiftRedeemRequest(string Code, decimal Amount, string? Note);
public record GiftEntitlement(bool Available, string? WhyNot, GiftCardSettings Settings);
public record GiftOverviewDto(GiftEntitlement Entitlement, List<GiftTypeDto> Types, int Active, decimal ActiveBalance, int SoldThisMonth, decimal SoldValueThisMonth, string? Currency);
public record GiftPublicDto(string Code, string Title, string Kind, string Unit, decimal Value, decimal Balance, string Currency, string State, DateTime? ExpiresAt, string Issuer,
    string? IssuerLogo, string? HolderName, string? Message, string? Terms, string Color, string? Image, string? Description, string? GiverName = null);
public record GiftAdminDto(GiftCardSettings Settings, List<GiftTypeDto> Mp4Types, List<GiftCardDto> Cards, int Issuers, int ActiveCards, decimal ActiveBalanceInr);

public class GiftCardService(AppDbContext db, ServiceBilling billing, NotificationService notify, MessageQueue queue, IConfiguration config)
{
    public const string Key = "giftcard.settings";
    public static readonly string[] Kinds = ["GiftCard", "FoodCoupon", "ServiceVoucher"];
    private const string CodeChars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');
    public static string KindName(string k) => k switch { "FoodCoupon" => "Food coupon", "ServiceVoucher" => "Service voucher", _ => "Gift card" };
    private static string? Clean(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    public static string Amount(GiftCard c, decimal v) => c.Unit == "Uses" ? $"{v:0.##} use{(v == 1 ? "" : "s")}" : $"{c.Currency} {v:N2}";

    // ---------------- Settings & who may issue ----------------
    public async Task<GiftCardSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        GiftCardSettings? s = null;
        try { if (v != null) s = JsonSerializer.Deserialize<GiftCardSettings>(v, Json.Options); } catch { }
        s ??= new GiftCardSettings();
        return s with { Plans = s.Plans ?? Enum.GetNames<PlanTier>().Where(p => p != nameof(PlanTier.Basic)).ToList() };
    }

    public async Task<GiftCardSettings> SaveSettingsAsync(GiftCardSettings s)
    {
        if (s.FeePerCard < 0 || s.FeePerCard > 10000) throw new AppException("Fee per card: 0 to 10,000.");
        s = s with
        {
            Plans = (s.Plans ?? []).Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList(),
            MaxBulk = Math.Clamp(s.MaxBulk, 1, 5000), MaxValue = Math.Clamp(s.MaxValue, 1, 10_000_000), MaxValidDays = Math.Clamp(s.MaxValidDays, 1, 3650), Note = Clean(s.Note, 500)
        };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        var json = JsonSerializer.Serialize(s, Json.Options);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        return s;
    }

    public async Task<GiftEntitlement> EntitlementAsync(int userId)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return new(false, $"{Brand.Name} has switched coupons & vouchers off.", s);
        var plan = await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.Plan).FirstOrDefaultAsync();
        if (!s.Plans!.Contains(plan.ToString())) return new(false, $"Not in your plan ({PlanRules.Name(plan)}). See Plans.", s);
        return new(true, null, s);
    }

    // ---------------- Card types ----------------
    public static List<decimal> ParseValues(string v) => v.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(x => decimal.TryParse(x, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : 0).Where(d => d > 0).Distinct().OrderBy(d => d).ToList();

    public async Task<List<GiftTypeDto>> TypesAsync(int issuerId)
    {
        var types = await db.GiftCardTypes.AsNoTracking().Where(t => t.IssuerId == issuerId).OrderByDescending(t => t.Active).ThenBy(t => t.Title).ToListAsync();
        var ids = types.Select(t => t.Id).ToList();
        var sold = await db.GiftCards.AsNoTracking().Where(c => ids.Contains(c.TypeId) && c.Status != "Cancelled").GroupBy(c => c.TypeId)
            .Select(g => new { g.Key, N = g.Count(), V = g.Sum(c => c.Value) }).ToDictionaryAsync(x => x.Key);
        return types.Select(t => TypeDto(t, sold.TryGetValue(t.Id, out var x) ? x.N : 0, sold.TryGetValue(t.Id, out var y) ? y.V : 0)).ToList();
    }
    private static GiftTypeDto TypeDto(GiftCardType t, int n, decimal v) =>
        new(t.Id, t.Kind, t.Title, t.Description, t.Unit, ParseValues(t.Values), t.AllowCustom, t.Currency, t.ValidDays, t.Audience, t.UseAtBooking, t.Color, t.Image, t.Terms, t.Active, n, v);

    public async Task<GiftTypeDto> SaveTypeAsync(int issuerId, int? id, GiftTypeRequest r)
    {
        var s = await SettingsAsync();
        var t = id is { } tid ? await db.GiftCardTypes.FirstOrDefaultAsync(x => x.Id == tid && x.IssuerId == issuerId) ?? throw new AppException("Card type not found.", 404) : new GiftCardType { IssuerId = issuerId };
        t.Kind = Kinds.Contains(r.Kind) ? r.Kind! : "GiftCard";
        t.Title = Clean(r.Title, 120) ?? throw new AppException("Give the card a name, e.g. \"Lunch coupon\" or \"Holiday gift card\".");
        t.Description = Clean(r.Description, 1000);
        t.Unit = r.Unit == "Uses" ? "Uses" : "Money";
        var vals = ParseValues(r.Values ?? "");
        if (vals.Count == 0 && !r.AllowCustom) throw new AppException(t.Unit == "Uses" ? "Enter the number of uses on offer, e.g. 1, 5, 10." : "Enter the values on offer, e.g. 1000, 2000, 5000.");
        if (vals.Count > 10) throw new AppException("Up to 10 values.");
        if (t.Unit == "Money" && vals.Any(v => v > s.MaxValue)) throw new AppException($"{Brand.Name} allows cards up to {s.MaxValue:N0}.");
        if (t.Unit == "Uses" && vals.Any(v => v != Math.Floor(v) || v > 1000)) throw new AppException("Uses must be whole numbers up to 1,000.");
        t.Values = string.Join(",", vals.Select(v => v.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)));
        t.AllowCustom = r.AllowCustom;
        t.Currency = (Clean(r.Currency, 3) ?? "INR").ToUpperInvariant();
        if (!RoeService.Currencies.Contains(t.Currency)) throw new AppException("Pick a currency from the list.");
        t.ValidDays = Math.Clamp(r.ValidDays, 0, s.MaxValidDays);
        t.Audience = issuerId == 0 ? "Agencies" : r.Audience == "Agencies" ? "Agencies" : "Customers";
        if (issuerId != 0 && t.Audience == "Agencies" && !s.SuppliersToAgencies) throw new AppException($"{Brand.Name} has switched off cards for other agencies.");
        if (issuerId != 0 && t.Audience == "Customers" && !s.AgenciesToCustomers) throw new AppException($"{Brand.Name} has switched off cards for customers.");
        t.UseAtBooking = t.Unit == "Money" && t.Audience == "Agencies" && issuerId != 0 && r.UseAtBooking;
        t.Color = r.Color is { Length: 7 } c && c[0] == '#' && c[1..].All(Uri.IsHexDigit) ? c : "#124e78";
        t.Image = r.Image is { } im && (im.StartsWith("/uploads/") || im.StartsWith("/demo/")) && im.Length <= 300 ? im : null;
        t.Terms = Clean(r.Terms, 2000);
        t.Active = r.Active;
        if (t.Id == 0) db.GiftCardTypes.Add(t);
        await db.SaveChangesAsync();
        return TypeDto(t, 0, 0);
    }

    // ---------------- Issue (counter, bulk) ----------------
    private static string NewCode() => string.Join("-", Enumerable.Range(0, 3).Select(_ => new string(Enumerable.Range(0, 4).Select(_ => CodeChars[RandomNumberGenerator.GetInt32(CodeChars.Length)]).ToArray())));
    public static string Normal(string? code) => new string((code ?? "").ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray()) is { Length: 12 } n ? $"{n[..4]}-{n[4..8]}-{n[8..]}" : (code ?? "").Trim().ToUpperInvariant();

    public async Task<List<GiftCardDto>> IssueAsync(int issuerId, int actorId, int? staffId, string? actorName, GiftIssueRequest r)
    {
        var s = await SettingsAsync();
        if (issuerId != 0 && !(await EntitlementAsync(issuerId)).Available) throw new AppException((await EntitlementAsync(issuerId)).WhyNot!, 403);
        var t = await db.GiftCardTypes.FirstOrDefaultAsync(x => x.Id == r.TypeId && x.IssuerId == issuerId && x.Active) ?? throw new AppException("Pick an active card type.");
        var count = r.Count < 1 ? 1 : r.Count;
        if (count > s.MaxBulk) throw new AppException($"Up to {s.MaxBulk} cards at a time.");
        var value = Math.Round(r.Value, 2);
        if (value <= 0) throw new AppException("Enter the card's value.");
        if (!t.AllowCustom && !ParseValues(t.Values).Contains(value)) throw new AppException($"Pick one of the values of \"{t.Title}\".");
        if (t.Unit == "Money" && value > s.MaxValue) throw new AppException($"{Brand.Name} allows cards up to {s.MaxValue:N0}.");
        if (t.Unit == "Uses" && (value != Math.Floor(value) || value > 1000)) throw new AppException("Uses must be a whole number up to 1,000.");
        User? holder = null;
        if (t.Audience == "Agencies")
        {
            holder = r.HolderAgencyId is { } hid ? await db.Users.FirstOrDefaultAsync(u => u.Id == hid && u.Role == UserRole.Agent && u.Status == AccountStatus.Active) : null;
            if (holder == null) throw new AppException("Pick the agency the card is for.");
            if (holder.Id == issuerId) throw new AppException("A card for your own agency can't be issued.");
        }
        var email = Clean(r.HolderEmail, 200)?.ToLowerInvariant();
        if (email != null && !System.Text.RegularExpressions.Regex.IsMatch(email, @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new AppException("That email address doesn't look right.");
        var price = r.Price is { } p ? Math.Round(Math.Max(0, p), 2) : value;
        var giverEmail = Clean(r.GiverEmail, 200)?.ToLowerInvariant();
        if (giverEmail != null && !System.Text.RegularExpressions.Regex.IsMatch(giverEmail, @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new AppException("The giver's email address doesn't look right.");
        // MP4's fee per card (0 = free), from Wallet & Services.
        if (issuerId != 0 && s.FeePerCard > 0)
        {
            var fee = s.FeePerCard * count;
            var acc = await billing.AccountAsync(issuerId);
            if (acc.WalletBalance < fee) throw new AppException($"Issuing {count} card(s) costs ₹{fee:N0} (₹{s.FeePerCard:N0} each). Add money to Wallet & Services first (you have ₹{acc.WalletBalance:N0}).");
            acc.WalletBalance -= fee;
            db.ServiceUsages.Add(new ServiceUsage { UserId = issuerId, Kind = UsageKind.GiftCard, Amount = fee, Method = BillingMethod.Prepaid, Description = $"Coupons & vouchers: {count} × {t.Title}" });
        }
        var batch = count > 1 ? Clean(r.BatchRef, 30) ?? $"B{DateTime.UtcNow:yyMMddHHmm}" : Clean(r.BatchRef, 30);
        var cards = new List<GiftCard>();
        for (var i = 0; i < count; i++)
        {
            string code;
            do code = NewCode(); while (await db.GiftCards.AnyAsync(c => c.Code == code) || cards.Any(c => c.Code == code));
            cards.Add(new GiftCard
            {
                Code = code, TypeId = t.Id, IssuerId = issuerId, Kind = t.Kind, Unit = t.Unit, Title = t.Title, Value = value, Balance = value, Currency = t.Currency,
                HolderAgencyId = holder?.Id, HolderName = count == 1 ? Clean(r.HolderName, 120) ?? holder?.AgencyName : holder?.AgencyName, HolderEmail = count == 1 ? email : null,
                HolderPhone = count == 1 ? Clean(r.HolderPhone, 30) : null, Message = Clean(r.Message, 500), SoldVia = count > 1 ? "Bulk" : "Counter",
                PaidHow = Clean(r.PaidHow, 30), PaymentRef = Clean(r.PaymentRef, 100), Price = price, BatchRef = batch,
                GiverName = Clean(r.GiverName, 120), GiverEmail = giverEmail, GiverPhone = Clean(r.GiverPhone, 30),
                ExpiresAt = t.ValidDays > 0 ? DateTime.UtcNow.Date.AddDays(t.ValidDays + 1).AddSeconds(-1) : null,
                CreatedById = actorId, CreatedByStaffId = staffId, CreatedByName = Clean(actorName, 120)
            });
        }
        db.GiftCards.AddRange(cards);
        await db.SaveChangesAsync();
        var issuerName = await IssuerNameAsync(issuerId);
        if (holder != null)
            await notify.NotifyAsync(holder.Id, "giftcard.received", $"{KindName(t.Kind)} from {issuerName}",
                $"{issuerName} gave you {(count > 1 ? $"{count} cards" : "a card")}: {t.Title}, {Amount(cards[0], value)} each{(cards[0].ExpiresAt is { } ex ? $", valid until {ex:dd MMM yyyy}" : "")}. " +
                (issuerId == 0 ? "Add it to your Wallet & Services balance on Coupons & vouchers → Cards I hold." : t.UseAtBooking ? $"Use it to pay bookings with {issuerName} (paid separately)." : $"Show the code to {issuerName} to use it."),
                "/app/gift-cards?tab=held");
        if (r.Send && count == 1 && email != null) SendEmail(cards[0], issuerName, issuerId);
        if (r.Send && giverEmail != null) SendGiverCopy(cards, issuerName, issuerId);
        await db.SaveChangesAsync();
        return await CardDtosAsync(cards.Select(c => c.Id).ToList(), issuerName);
    }

    private void SendEmail(GiftCard c, string issuerName, int issuerId)
    {
        if (c.HolderEmail == null) return;
        var link = $"{BaseUrl}/gift/{c.Code}";
        var from = c.GiverName ?? issuerName;
        var body = $"Hello {c.HolderName ?? ""},\n\n{from} sent you a {KindName(c.Kind).ToLowerInvariant()}{(c.GiverName != null ? $" from {issuerName}" : "")}: {c.Title}.\n\n" +
                   $"Value: {Amount(c, c.Value)}\nCode: {c.Code}\n{(c.ExpiresAt is { } ex ? $"Valid until: {ex:dd MMM yyyy}\n" : "")}{(c.Message != null ? $"\n\"{c.Message}\"\n" : "")}\n" +
                   $"Open: {link}\n\nShow this code to {issuerName} to use it. Keep it safe: anyone with the code can use it.\n\n{issuerName}";
        queue.Enqueue(new OutgoingMessage("email", c.HolderEmail, c.GiverName != null ? $"{c.GiverName} sent you a {KindName(c.Kind).ToLowerInvariant()}" : $"Your {KindName(c.Kind).ToLowerInvariant()} from {issuerName}", body, null, false, issuerId == 0 ? null : issuerId, Kind: "giftcard.sent", Link: link));
        c.SentAt = DateTime.UtcNow;
    }

    /// <summary>The giver's copy: the code(s) and links, so they can hand them over themselves (or know the receiver got it).</summary>
    private void SendGiverCopy(List<GiftCard> cards, string issuerName, int issuerId)
    {
        var c = cards[0];
        var lines = string.Join("\n", cards.Take(50).Select(x => $"{x.Code} · {Amount(x, x.Value)} · {BaseUrl}/gift/{x.Code}"));
        var body = $"Hello {c.GiverName ?? ""},\n\nThank you for buying {(cards.Count > 1 ? $"{cards.Count} × " : "")}{c.Title} from {issuerName}.\n\n" +
                   (c.HolderEmail != null ? $"We've sent it to {c.HolderName ?? c.HolderEmail} ({c.HolderEmail}).\n\n" : "Give the code below to the person it's for.\n\n") +
                   $"{lines}\n{(c.ExpiresAt is { } ex ? $"Valid until: {ex:dd MMM yyyy}\n" : "")}\nKeep the code safe: anyone with it can use it.\n\n{issuerName}";
        queue.Enqueue(new OutgoingMessage("email", c.GiverEmail!, $"Your {KindName(c.Kind).ToLowerInvariant()} for {(cards.Count > 1 ? $"{cards.Count} people" : c.HolderName ?? "someone")} · {issuerName}", body,
            null, false, issuerId == 0 ? null : issuerId, Kind: "giftcard.sent", Link: $"{BaseUrl}/gift/{c.Code}"));
    }

    public async Task<GiftCardDto> ResendAsync(int issuerId, int id, string? email)
    {
        var c = await db.GiftCards.FirstOrDefaultAsync(x => x.Id == id && x.IssuerId == issuerId) ?? throw new AppException("Card not found.", 404);
        if (Clean(email, 200)?.ToLowerInvariant() is { } e)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(e, @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new AppException("That email address doesn't look right.");
            c.HolderEmail = e;
        }
        if (c.HolderEmail == null) throw new AppException("Enter the customer's email.");
        SendEmail(c, await IssuerNameAsync(issuerId), issuerId);
        await db.SaveChangesAsync();
        return (await CardDtosAsync([c.Id], null)).First();
    }

    // ---------------- Lists ----------------
    public static string StateOf(GiftCard c, DateTime now) =>
        c.Status == "Cancelled" ? "Cancelled" : c.ExpiresAt is { } ex && ex < now ? "Expired" : c.Balance <= 0 ? "Used" : c.Balance < c.Value ? "Part used" : "Active";

    private async Task<string> IssuerNameAsync(int issuerId) => issuerId == 0 ? $"{Brand.Name}" :
        await db.Users.AsNoTracking().Where(u => u.Id == issuerId).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? "Agency";

    public async Task<List<GiftCardDto>> CardDtosAsync(List<int> ids, string? issuerName, bool withUses = false)
    {
        var cards = await db.GiftCards.AsNoTracking().Where(c => ids.Contains(c.Id)).ToListAsync();
        return await ToDtosAsync(cards, withUses);
    }

    private async Task<List<GiftCardDto>> ToDtosAsync(List<GiftCard> cards, bool withUses = false)
    {
        var now = DateTime.UtcNow;
        var userIds = cards.SelectMany(c => new[] { c.IssuerId, c.HolderAgencyId ?? 0 }).Where(x => x > 0).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        var typeIds = cards.Select(c => c.TypeId).Distinct().ToList();
        var colors = await db.GiftCardTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.Color);
        Dictionary<int, List<GiftUseDto>> uses = [];
        if (withUses)
        {
            var cardIds = cards.Select(c => c.Id).ToList();
            var raw = await db.GiftCardUses.AsNoTracking().Where(u => cardIds.Contains(u.CardId)).OrderByDescending(u => u.At).ToListAsync();
            var bids = raw.Where(u => u.BookingId != null).Select(u => u.BookingId!.Value).Distinct().ToList();
            var refs = await db.Bookings.AsNoTracking().Where(b => bids.Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.Reference);
            uses = raw.GroupBy(u => u.CardId).ToDictionary(g => g.Key, g => g.Select(u => new GiftUseDto(u.Id, u.Amount, u.BookingId is { } b ? refs.GetValueOrDefault(b) : null, u.Note, u.ByName, u.At, u.ReversedAt, u.ReverseNote)).ToList());
        }
        return cards.OrderByDescending(c => c.Id).Select(c => new GiftCardDto(c.Id, c.Code, c.TypeId, c.Kind, c.Unit, c.Title, c.Value, c.Balance, c.Currency, StateOf(c, now),
            c.HolderAgencyId, c.HolderAgencyId is { } h ? names.GetValueOrDefault(h) : null, c.HolderName, c.HolderEmail, c.HolderPhone, c.Message, c.SoldVia, c.PaidHow, c.PaymentRef,
            c.Price, c.BatchRef, c.ExpiresAt, c.CreatedAt, c.CreatedByName, c.SentAt, c.CancelReason, c.IssuerId == 0 ? $"{Brand.Name}" : names.GetValueOrDefault(c.IssuerId) ?? "Agency",
            c.IssuerId, colors.GetValueOrDefault(c.TypeId) ?? "#124e78", withUses ? uses.GetValueOrDefault(c.Id) ?? [] : null, c.GiverName, c.GiverEmail, c.GiverPhone)).ToList();
    }

    /// <summary>issuerId &lt; 0 = every issuer (admin).</summary>
    public async Task<List<GiftCardDto>> IssuedAsync(int issuerId, string? q, string? state, int? typeId)
    {
        var query = db.GiftCards.AsNoTracking().Where(c => issuerId < 0 || c.IssuerId == issuerId);
        if (typeId != null) query = query.Where(c => c.TypeId == typeId);
        if (Clean(q, 100) is { } s)
        {
            var code = Normal(s);
            query = query.Where(c => c.Code == code || c.Code.Contains(s.ToUpper()) || (c.HolderName != null && c.HolderName.Contains(s)) || (c.HolderEmail != null && c.HolderEmail.Contains(s.ToLower()))
                                     || (c.HolderPhone != null && c.HolderPhone.Contains(s)) || (c.BatchRef != null && c.BatchRef == s)
                                     || (c.GiverName != null && c.GiverName.Contains(s)) || (c.GiverEmail != null && c.GiverEmail.Contains(s.ToLower())) || (c.GiverPhone != null && c.GiverPhone.Contains(s)));
        }
        var list = await query.OrderByDescending(c => c.Id).Take(500).ToListAsync();
        var dtos = await ToDtosAsync(list);
        return state is null or "" or "all" ? dtos : dtos.Where(d => d.State.Replace(" ", "").Equals(state.Replace(" ", ""), StringComparison.OrdinalIgnoreCase)).ToList();
    }

    public async Task<List<GiftCardDto>> HeldAsync(int agencyId) =>
        await ToDtosAsync(await db.GiftCards.AsNoTracking().Where(c => c.HolderAgencyId == agencyId && c.Status != "Cancelled").OrderByDescending(c => c.Id).Take(300).ToListAsync(), withUses: true);

    public async Task<GiftOverviewDto> OverviewAsync(int issuerId)
    {
        var now = DateTime.UtcNow; var month = new DateTime(now.Year, now.Month, 1);
        var cards = await db.GiftCards.AsNoTracking().Where(c => c.IssuerId == issuerId && c.Status != "Cancelled").Select(c => new { c.Balance, c.Value, c.ExpiresAt, c.CreatedAt, c.Currency, c.Unit }).ToListAsync();
        var active = cards.Where(c => c.Balance > 0 && (c.ExpiresAt == null || c.ExpiresAt > now)).ToList();
        var cur = cards.Where(c => c.Unit == "Money").GroupBy(c => c.Currency).OrderByDescending(g => g.Count()).Select(g => g.Key).FirstOrDefault();
        return new GiftOverviewDto(await EntitlementAsync(issuerId), await TypesAsync(issuerId), active.Count, active.Where(c => c.Unit == "Money" && c.Currency == cur).Sum(c => c.Balance),
            cards.Count(c => c.CreatedAt >= month), cards.Where(c => c.CreatedAt >= month && c.Unit == "Money" && c.Currency == cur).Sum(c => c.Value), cur);
    }

    // ---------------- Redeem ----------------
    public async Task<GiftCardDto> LookupAsync(int issuerId, string code)
    {
        var n = Normal(code);
        var c = await db.GiftCards.AsNoTracking().FirstOrDefaultAsync(x => x.Code == n) ?? throw new AppException("No card with that code.", 404);
        if (c.IssuerId != issuerId) throw new AppException("This card was issued by another agency: it can only be used there.", 403);
        return (await ToDtosAsync([c], withUses: true)).First();
    }

    public async Task<GiftCardDto> RedeemAsync(int issuerId, int actorId, string? actorName, GiftRedeemRequest r)
    {
        var n = Normal(r.Code);
        var c = await db.GiftCards.FirstOrDefaultAsync(x => x.Code == n) ?? throw new AppException("No card with that code.", 404);
        if (c.IssuerId != issuerId) throw new AppException("This card was issued by another agency: it can only be used there.", 403);
        var amount = Math.Round(r.Amount, 2);
        Usable(c, amount);
        if (c.Unit == "Uses" && amount != Math.Floor(amount)) throw new AppException("Uses are whole numbers.");
        c.Balance -= amount;
        db.GiftCardUses.Add(new GiftCardUse { CardId = c.Id, Amount = amount, Note = Clean(r.Note, 300) ?? "Used at the counter", ByUserId = actorId, ByName = Clean(actorName, 120) });
        if (c.HolderAgencyId is { } h)
            await notify.NotifyAsync(h, "giftcard.redeemed", $"{KindName(c.Kind)} used", $"{Amount(c, amount)} used from {c.Title} ({c.Code}). Left: {Amount(c, c.Balance)}.", "/app/gift-cards?tab=held", email: false);
        await db.SaveChangesAsync();
        return (await ToDtosAsync([c], withUses: true)).First();
    }

    private static void Usable(GiftCard c, decimal amount)
    {
        var state = StateOf(c, DateTime.UtcNow);
        if (state is "Cancelled" or "Expired" or "Used") throw new AppException($"This card is {state.ToLowerInvariant()}.");
        if (amount <= 0) throw new AppException("Enter how much to use.");
        if (amount > c.Balance) throw new AppException($"Only {Amount(c, c.Balance)} is left on this card.");
    }

    public async Task<GiftCardDto> CancelAsync(int issuerId, int id, string? reason)
    {
        var c = await db.GiftCards.FirstOrDefaultAsync(x => x.Id == id && (issuerId < 0 || x.IssuerId == issuerId)) ?? throw new AppException("Card not found.", 404);
        if (c.Status == "Cancelled") throw new AppException("Already cancelled.");
        c.Status = "Cancelled"; c.CancelReason = Clean(reason, 300) ?? throw new AppException("Say why the card is cancelled (the holder is told).");
        if (c.HolderAgencyId is { } h)
            await notify.NotifyAsync(h, "giftcard.cancelled", $"{KindName(c.Kind)} cancelled", $"{c.Title} ({c.Code}) was cancelled: {c.CancelReason}", "/app/gift-cards?tab=held");
        await db.SaveChangesAsync();
        return (await ToDtosAsync([c])).First();
    }

    // ---------------- Spend: MP4 cards into the wallet; supplier cards on bookings ----------------
    public async Task<GiftCardDto> ToWalletAsync(int agencyId, int id)
    {
        var c = await db.GiftCards.FirstOrDefaultAsync(x => x.Id == id && x.HolderAgencyId == agencyId) ?? throw new AppException("Card not found.", 404);
        if (c.IssuerId != 0) throw new AppException($"Only {Brand.Name} cards go into Wallet & Services. Use this card with its issuer.");
        if (c.Unit != "Money" || c.Currency != "INR") throw new AppException("This card can't be added to the wallet.");
        Usable(c, c.Balance);
        var amount = c.Balance;
        var acc = await billing.AccountAsync(agencyId);
        acc.WalletBalance += amount;
        c.Balance = 0;
        db.ServiceUsages.Add(new ServiceUsage { UserId = agencyId, Kind = UsageKind.GiftCard, Amount = -amount, Description = $"{KindName(c.Kind)} {c.Code} added to the wallet" });
        db.GiftCardUses.Add(new GiftCardUse { CardId = c.Id, Amount = amount, Note = "Added to Wallet & Services", ByUserId = agencyId });
        await db.SaveChangesAsync();
        return (await ToDtosAsync([c], withUses: true)).First();
    }

    /// <summary>The buyer agency's cards from this seller that can pay a booking now (money, in the booking's currency, not used up / expired).</summary>
    public async Task<List<GiftCardDto>> UsableForBookingAsync(int buyerId, int sellerId, string currency)
    {
        var now = DateTime.UtcNow;
        var typeIds = await db.GiftCardTypes.AsNoTracking().Where(t => t.IssuerId == sellerId && t.UseAtBooking).Select(t => t.Id).ToListAsync();
        var cards = await db.GiftCards.AsNoTracking().Where(c => c.HolderAgencyId == buyerId && c.IssuerId == sellerId && typeIds.Contains(c.TypeId) && c.Status == "Active"
            && c.Unit == "Money" && c.Currency == currency && c.Balance > 0 && (c.ExpiresAt == null || c.ExpiresAt > now)).OrderBy(c => c.ExpiresAt ?? DateTime.MaxValue).ToListAsync();
        return await ToDtosAsync(cards);
    }

    /// <summary>Pays (part of) a new booking with one of the buyer's cards from this seller: the booking must be paid separately; the card's balance goes down
    /// and the booking's paid amount up ("Gift card ABCD-…"). Called inside the booking's transaction.</summary>
    public async Task ApplyToBookingAsync(int buyerId, Booking b, int cardId)
    {
        var c = await db.GiftCards.FirstOrDefaultAsync(x => x.Id == cardId && x.HolderAgencyId == buyerId) ?? throw new AppException("Card not found.");
        if (c.IssuerId != b.SellerId) throw new AppException("This card can only be used with the agency that issued it.");
        if (!await db.GiftCardTypes.AnyAsync(t => t.Id == c.TypeId && t.UseAtBooking)) throw new AppException("This card can't pay bookings: show its code to the issuer instead.");
        if (c.Unit != "Money" || c.Currency != b.Currency) throw new AppException($"This card is in {c.Currency}; the booking is in {b.Currency}.");
        if (b.PaymentMethod != BookingPaymentMethod.Direct) throw new AppException("Cards pay bookings paid separately. Choose \"Request & pay separately\" to use one.");
        var due = b.TotalAmount - b.PaidAmount;
        if (due <= 0) return;
        var amount = Math.Min(c.Balance, due);
        Usable(c, amount);
        c.Balance -= amount;
        b.PaidAmount += amount;
        if (b.PaidAmount >= b.TotalAmount) { b.PaymentStatus = BookingPaymentStatus.Paid; b.PaidAt = DateTime.UtcNow; b.PaidVia = PaymentMode.Offline; }
        b.PaymentReference = $"{KindName(c.Kind)} {c.Code}";
        db.GiftCardUses.Add(new GiftCardUse { CardId = c.Id, Amount = amount, BookingId = b.Id, Note = $"Booking {b.Reference}", ByUserId = buyerId });
        await notify.NotifyAsync(b.SellerId, "giftcard.redeemed", "Booking paid with your coupon / voucher",
            $"{b.Reference}: {Amount(c, amount)} paid with your card {c.Code}{(b.PaymentStatus == BookingPaymentStatus.Paid ? " (fully paid)" : $"; {b.Currency} {b.TotalAmount - b.PaidAmount:N2} still to pay")}.", "/app/sales", email: false);
    }

    /// <summary>A booking paid with a card that is then rejected or cancelled gives the amount back to the card (each once).</summary>
    public async Task<int> RestoreClosedAsync(CancellationToken ct = default)
    {
        var uses = await db.GiftCardUses.Where(u => u.BookingId != null && u.ReversedAt == null && db.Bookings.Any(b => b.Id == u.BookingId && (b.Status == BookingStatus.Rejected || b.Status == BookingStatus.Cancelled)))
            .Take(200).ToListAsync(ct);
        foreach (var u in uses)
        {
            var c = await db.GiftCards.FirstAsync(x => x.Id == u.CardId, ct);
            var b = await db.Bookings.FirstAsync(x => x.Id == u.BookingId, ct);
            c.Balance += u.Amount; u.ReversedAt = DateTime.UtcNow; u.ReverseNote = $"Booking {b.Reference} {b.Status.ToString().ToLowerInvariant()}: back on the card";
            // Paid only with the card: the refund is the card's balance (so the refund isn't reported as overdue).
            if (b.RefundedAt == null && b.PaidAmount <= u.Amount + 0.01m) { b.RefundedAt = DateTime.UtcNow; b.RefundReference = $"Back to {KindName(c.Kind).ToLowerInvariant()} {c.Code}"; }
            if (c.HolderAgencyId is { } h)
                await notify.NotifyAsync(h, "giftcard.restored", "Coupon / voucher balance back", $"{b.Reference} was {b.Status.ToString().ToLowerInvariant()}: {Amount(c, u.Amount)} is back on {c.Title} ({c.Code}).", "/app/gift-cards?tab=held", email: false);
        }
        if (uses.Count > 0) await db.SaveChangesAsync(ct);
        return uses.Count;
    }

    // ---------------- Public card page ----------------
    public async Task<GiftPublicDto> PublicAsync(string code)
    {
        var n = Normal(code);
        var c = await db.GiftCards.AsNoTracking().FirstOrDefaultAsync(x => x.Code == n) ?? throw new AppException("This card doesn't exist.", 404);
        var t = await db.GiftCardTypes.AsNoTracking().FirstAsync(x => x.Id == c.TypeId);
        var issuer = c.IssuerId == 0 ? null : await db.Users.AsNoTracking().Where(u => u.Id == c.IssuerId).Select(u => new { u.AgencyName }).FirstOrDefaultAsync();
        var logo = c.IssuerId == 0 ? "/logo.png" : await db.Portals.AsNoTracking().Where(p => p.OwnerId == c.IssuerId).Select(p => p.LogoUrl).FirstOrDefaultAsync();
        return new GiftPublicDto(c.Code, c.Title, c.Kind, c.Unit, c.Value, c.Balance, c.Currency, StateOf(c, DateTime.UtcNow), c.ExpiresAt, issuer?.AgencyName ?? $"{Brand.Name}",
            logo, c.HolderName, c.Message, t.Terms, t.Color, t.Image, t.Description, c.GiverName);
    }

    // ---------------- Admin ----------------
    public async Task<GiftAdminDto> AdminAsync(string? q)
    {
        var query = db.GiftCards.AsNoTracking();
        if (Clean(q, 100) is { } s) { var code = Normal(s); query = query.Where(c => c.Code == code || c.Title.Contains(s) || (c.HolderName != null && c.HolderName.Contains(s))); }
        var cards = await ToDtosAsync(await query.OrderByDescending(c => c.Id).Take(300).ToListAsync());
        var now = DateTime.UtcNow;
        var act = await db.GiftCards.AsNoTracking().Where(c => c.Status == "Active" && c.Balance > 0 && (c.ExpiresAt == null || c.ExpiresAt > now)).Select(c => new { c.Unit, c.Currency, c.Balance }).ToListAsync();
        return new GiftAdminDto(await SettingsAsync(), await TypesAsync(0), cards, await db.GiftCards.AsNoTracking().Where(c => c.IssuerId > 0).Select(c => c.IssuerId).Distinct().CountAsync(),
            act.Count, act.Where(c => c.Unit == "Money" && c.Currency == "INR").Sum(c => c.Balance));
    }
}

public class GiftCardJob(IServiceScopeFactory scopes, ILogger<GiftCardJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(40), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<GiftCardService>().RestoreClosedAsync(ct); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Gift card job failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
[Route("api/gift-cards")]
public class GiftCardsController(GiftCardService svc, AppDbContext db) : ControllerBase
{
    private async Task<string?> ActorNameAsync()
    {
        var staff = User.StaffId();
        if (staff != null) return await db.StaffMembers.AsNoTracking().Where(s => s.Id == staff).Select(s => s.Name).FirstOrDefaultAsync();
        return await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.FirstName + " " + u.LastName).FirstOrDefaultAsync();
    }
    private async Task NeedAsync() { var e = await svc.EntitlementAsync(User.UserId()); if (!e.Available) throw new AppException(e.WhyNot!, 403); }

    [HttpGet] public Task<GiftOverviewDto> Overview() => svc.OverviewAsync(User.UserId());
    [HttpPost("types")] public async Task<GiftTypeDto> AddType(GiftTypeRequest r) { await NeedAsync(); return await svc.SaveTypeAsync(User.UserId(), null, r); }
    [HttpPut("types/{id:int}")] public async Task<GiftTypeDto> EditType(int id, GiftTypeRequest r) { await NeedAsync(); return await svc.SaveTypeAsync(User.UserId(), id, r); }
    [HttpPost("issue")] public async Task<List<GiftCardDto>> Issue(GiftIssueRequest r) { await NeedAsync(); return await svc.IssueAsync(User.UserId(), User.UserId(), User.StaffId(), await ActorNameAsync(), r); }
    [HttpGet("cards")] public Task<List<GiftCardDto>> Cards([FromQuery] string? q, [FromQuery] string? state, [FromQuery] int? typeId) => svc.IssuedAsync(User.UserId(), q, state, typeId);
    [HttpGet("cards/{id:int}")] public async Task<GiftCardDto> Card(int id) =>
        (await svc.CardDtosAsync([id], null, withUses: true)).FirstOrDefault(c => c.IssuerId == User.UserId() || c.HolderAgencyId == User.UserId()) ?? throw new AppException("Card not found.", 404);
    [HttpPost("cards/{id:int}/cancel")] public Task<GiftCardDto> Cancel(int id, [FromBody] GiftReasonRequest r) => svc.CancelAsync(User.UserId(), id, r.Reason);
    [HttpPost("cards/{id:int}/send")] public Task<GiftCardDto> Send(int id, [FromBody] GiftSendRequest r) => svc.ResendAsync(User.UserId(), id, r.Email);
    [HttpGet("lookup")] public Task<GiftCardDto> Lookup([FromQuery] string code) => svc.LookupAsync(User.UserId(), code);
    [HttpPost("redeem")] public async Task<GiftCardDto> Redeem(GiftRedeemRequest r) => await svc.RedeemAsync(User.UserId(), User.UserId(), await ActorNameAsync(), r);
    [HttpGet("held")] public Task<List<GiftCardDto>> Held() => svc.HeldAsync(User.UserId());
    [HttpPost("held/{id:int}/wallet")] public Task<GiftCardDto> ToWallet(int id) => svc.ToWalletAsync(User.UserId(), id);
    [HttpGet("usable")] public Task<List<GiftCardDto>> Usable([FromQuery] int sellerId, [FromQuery] string currency) => svc.UsableForBookingAsync(User.UserId(), sellerId, (currency ?? "").ToUpperInvariant());
    /// <summary>Agencies to give a card to (for agency cards): handshake buyers first, then any active agency matching the search.</summary>
    [HttpGet("agencies")]
    public async Task<List<GiftAgencyPick>> Agencies([FromQuery] string? q)
    {
        var me = User.UserId();
        var mine = await db.Connections.AsNoTracking().Where(c => c.SellerId == me && c.Status == ConnectionStatus.Accepted).Select(c => c.BuyerId).ToListAsync();
        var query = db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active && u.Id != me && !u.Email.EndsWith("@platform.test"));
        if (!string.IsNullOrWhiteSpace(q)) query = query.Where(u => u.AgencyName.Contains(q) || u.Email.Contains(q) || u.City!.Contains(q));
        else query = query.Where(u => mine.Contains(u.Id));
        return (await query.OrderBy(u => u.AgencyName).Take(30).Select(u => new { u.Id, u.AgencyName, u.City }).ToListAsync())
            .Select(u => new GiftAgencyPick(u.Id, u.AgencyName, u.City, mine.Contains(u.Id))).OrderByDescending(x => x.Handshake).ToList();
    }

    [HttpGet("/api/public/gift/{code}"), AllowAnonymous, EnableRateLimiting("places")]
    public Task<GiftPublicDto> Public(string code) => svc.PublicAsync(code);

    // ---- Admin (MP4's own cards to agencies, settings, every card) ----
    [HttpGet("/api/admin/gift-cards"), Authorize(Roles = nameof(UserRole.Admin))] public Task<GiftAdminDto> Admin([FromQuery] string? q) => svc.AdminAsync(q);
    [HttpPut("/api/admin/gift-cards/settings"), Authorize(Roles = nameof(UserRole.Admin))] public Task<GiftCardSettings> SaveSettings(GiftCardSettings s) => svc.SaveSettingsAsync(s);
    [HttpPost("/api/admin/gift-cards/types"), Authorize(Roles = nameof(UserRole.Admin))] public Task<GiftTypeDto> AdminAddType(GiftTypeRequest r) => svc.SaveTypeAsync(0, null, r);
    [HttpPut("/api/admin/gift-cards/types/{id:int}"), Authorize(Roles = nameof(UserRole.Admin))] public Task<GiftTypeDto> AdminEditType(int id, GiftTypeRequest r) => svc.SaveTypeAsync(0, id, r);
    [HttpPost("/api/admin/gift-cards/issue"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<List<GiftCardDto>> AdminIssue(GiftIssueRequest r) => await svc.IssueAsync(0, User.UserId(), null, await ActorNameAsync(), r);
    /// <summary>Runs the give-back check now (bookings paid with a card, then rejected / cancelled); also every 5 minutes by itself.</summary>
    [HttpPost("/api/admin/gift-cards/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> AdminRun() => new { restored = await svc.RestoreClosedAsync() };
    [HttpGet("/api/admin/gift-cards/all/cards"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<List<GiftCardDto>> AdminCards([FromQuery] string? q, [FromQuery] string? state) => svc.IssuedAsync(-1, q, state, null);
    [HttpPost("/api/admin/gift-cards/cards/{id:int}/cancel"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<GiftCardDto> AdminCancel(int id, [FromBody] GiftReasonRequest r) => svc.CancelAsync(-1, id, r.Reason);
    [HttpGet("/api/admin/gift-cards/agencies"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<List<GiftAgencyPick>> AdminAgencies([FromQuery] string? q) =>
        (await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active && !u.Email.EndsWith("@platform.test") && (q == null || u.AgencyName.Contains(q) || u.Email.Contains(q)))
            .OrderBy(u => u.AgencyName).Take(30).Select(u => new { u.Id, u.AgencyName, u.City }).ToListAsync()).Select(u => new GiftAgencyPick(u.Id, u.AgencyName, u.City, false)).ToList();
}

public record GiftReasonRequest(string? Reason);
public record GiftSendRequest(string? Email);
public record GiftAgencyPick(int Id, string AgencyName, string? City, bool Handshake);
