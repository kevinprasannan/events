using System.Text;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// The agency-website chat as an add-on (owner, 30 Nov 2026: "need to enable support chat with some setting or add-on cost to the portal
/// website; customer can check availability, enquire through chat, based on access rights; main offline content enough and some booking
/// check"; chose add-on by plan + agency switch, free conversations a month then per conversation from the wallet, ask + listings, check
/// availability, enquiry in the chat, check my booking). A conversation = one visitor (IP) on one day. Over the free amount each new
/// conversation is charged once from Wallet &amp; Services (UsageKind.SiteChat); wallet short = "enquiry" mode (no answers, the enquiry form).
/// Settings: SiteSettings sitechat.settings (admin), sitechat.on.{agencyId} (the agency's switch; default on when its plan has free chats).
/// </summary>
public record SiteChatSettings(bool Enabled = true, List<string>? Plans = null, Dictionary<string, int>? FreePerMonth = null, decimal PricePerChat = 1m,
    bool Availability = true, bool Enquiry = true, bool BookingCheck = true);
public record SiteChatStatus(bool Available, string? WhyNot, bool On, string Mode, int FreePerMonth, int UsedThisMonth, int FreeLeft, decimal PricePerChat,
    decimal Wallet, decimal ChargedThisMonth, int ChargedChats, bool Availability, bool Enquiry, bool BookingCheck);
public record SiteChatToggle(bool On);
public record SiteChatAvailabilityReq(int ItemId, DateTime? Date, int Quantity = 1, int? Nights = null);
public record SiteChatAvailability(bool Available, string Message, decimal? Total, decimal? UnitPrice, string? Currency);
public record SiteChatBookingReq(string Reference, string Contact);
public record SiteChatBooking(string Reference, string Product, DateTime? TravelDate, int Quantity, string Status, bool Paid, string? VoucherLink, decimal Total, string Currency);

public class SiteChatAddon(AppDbContext db, ServiceBilling billing)
{
    public const string Key = "sitechat.settings";
    public static string OnKey(int id) => $"sitechat.on.{id}";
    private static readonly Dictionary<string, int> DefaultFree = new() { ["Basic"] = 0, ["BasicPlus"] = 0, ["Premium"] = 50, ["PremiumPlus"] = 200, ["PremiumPlusApi"] = 500 };

    public async Task<SiteChatSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        SiteChatSettings? s = null;
        try { if (v != null) s = JsonSerializer.Deserialize<SiteChatSettings>(v, Json.Options); } catch { }
        s ??= new SiteChatSettings();
        var free = new Dictionary<string, int>(DefaultFree);
        foreach (var kv in s.FreePerMonth ?? []) free[kv.Key] = kv.Value;
        return s with { Plans = s.Plans ?? [.. Enum.GetNames<PlanTier>()], FreePerMonth = free };
    }

    public async Task SaveSettingsAsync(SiteChatSettings s)
    {
        s = s with
        {
            Plans = (s.Plans ?? []).Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList(),
            PricePerChat = Math.Clamp(Math.Round(s.PricePerChat, 2), 0, 10000),
            FreePerMonth = (s.FreePerMonth ?? []).Where(kv => Enum.TryParse<PlanTier>(kv.Key, out _)).ToDictionary(kv => kv.Key, kv => Math.Clamp(kv.Value, 0, 1_000_000)),
        };
        await PutAsync(Key, JsonSerializer.Serialize(s, Json.Options));
    }

    private async Task PutAsync(string key, string value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        row.Value = value;
        await db.SaveChangesAsync();
    }

    private static DateTime MonthStart => new(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>Conversations this month: distinct visitor (IP) + day pairs that asked this agency's website chat.</summary>
    public async Task<int> UsedAsync(int ownerId)
    {
        var from = MonthStart;
        return (await db.Set<KbQuestion>().AsNoTracking().Where(q => q.Channel == "site" && q.UserId == ownerId && q.At >= from).Select(q => new { q.Ip, q.At }).ToListAsync())
            .Select(q => (q.Ip, q.At.Date)).Distinct().Count();
    }

    public async Task<SiteChatStatus> StatusAsync(int ownerId)
    {
        var s = await SettingsAsync();
        var plan = (await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => (PlanTier?)u.Plan).FirstOrDefaultAsync())?.ToString() ?? "Basic";
        var free = s.FreePerMonth!.GetValueOrDefault(plan);
        string? why = !s.Enabled ? $"{Brand.Name} hasn't switched the website chat on yet." : !s.Plans!.Contains(plan) ? "The website chat isn't part of your plan." : null;
        var flag = await db.SiteSettings.AsNoTracking().Where(x => x.Key == OnKey(ownerId)).Select(x => x.Value).FirstOrDefaultAsync();
        var on = why == null && (flag != null ? flag == "true" : free > 0);
        var used = await UsedAsync(ownerId);
        var wallet = await db.SellerAccounts.AsNoTracking().Where(a => a.UserId == ownerId).Select(a => (decimal?)a.WalletBalance).FirstOrDefaultAsync() ?? 0;
        var from = MonthStart;
        var charges = await db.ServiceUsages.AsNoTracking().Where(u => u.UserId == ownerId && u.Kind == UsageKind.SiteChat && u.CreatedAt >= from).Select(u => u.Amount).ToListAsync();
        var mode = !on ? "off" : used < free || s.PricePerChat <= 0 || wallet >= s.PricePerChat ? "full" : "enquiry";
        return new SiteChatStatus(why == null, why, on, mode, free, used, Math.Max(0, free - used), s.PricePerChat, wallet, charges.Sum(), charges.Count,
            s.Availability, s.Enquiry, s.BookingCheck);
    }

    public async Task<SiteChatStatus> ToggleAsync(int ownerId, bool on)
    {
        var st = await StatusAsync(ownerId);
        if (on && !st.Available) throw new AppException(st.WhyNot ?? "Not available.");
        await PutAsync(OnKey(ownerId), on ? "true" : "false");
        return await StatusAsync(ownerId);
    }

    /// <summary>
    /// Before answering a question: "off", "full" or "enquiry". A visitor already chatting today is let in (already counted / charged);
    /// a new conversation within the free amount is free; over it, it is charged once from the wallet, or "enquiry" when the wallet is short.
    /// </summary>
    public async Task<string> AdmitAsync(int ownerId, string? ip, string brand)
    {
        var st = await StatusAsync(ownerId);
        if (!st.On) return "off";
        var today = DateTime.UtcNow.Date;
        if (await db.Set<KbQuestion>().AsNoTracking().AnyAsync(q => q.Channel == "site" && q.UserId == ownerId && q.Ip == ip && q.At >= today)) return "full";
        if (st.UsedThisMonth < st.FreePerMonth || st.PricePerChat <= 0) return "full";
        var acc = await billing.AccountAsync(ownerId);
        if (acc.WalletBalance < st.PricePerChat) return "enquiry";
        acc.WalletBalance -= st.PricePerChat;
        db.ServiceUsages.Add(new ServiceUsage
        {
            UserId = ownerId, Kind = UsageKind.SiteChat, Amount = st.PricePerChat, Method = BillingMethod.Prepaid,
            Description = $"Website chat: a visitor conversation on {brand} (#{Hash(ip)})",
        });
        await db.SaveChangesAsync();
        return "full";
    }

    private static string Hash(string? ip) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(ip ?? "?")))[..8];

    /// <summary>The customer's own website order: the reference + their phone (last 8 digits) or email must match; nothing else is shown.</summary>
    public async Task<SiteChatBooking?> BookingAsync(int portalId, SiteChatBookingReq r)
    {
        var refc = (r.Reference ?? "").Trim().ToUpperInvariant();
        var contact = (r.Contact ?? "").Trim().ToLowerInvariant();
        if (refc.Length < 4 || contact.Length < 4) return null;
        var digits = new string(contact.Where(char.IsDigit).ToArray());
        var o = await db.ChannelOrders.AsNoTracking().Include(x => x.Inventory).Include(x => x.Booking)
            .FirstOrDefaultAsync(x => x.PortalId == portalId && x.Reference.ToUpper() == refc);
        if (o == null) return null;
        var phone = new string((o.CustomerPhone ?? "").Where(char.IsDigit).ToArray());
        var ok = (o.CustomerEmail != null && o.CustomerEmail.Trim().ToLower() == contact)
              || (digits.Length >= 8 && phone.Length >= 8 && phone[^8..] == digits[^8..]);
        if (!ok) return null;
        var status = o.CancelledAt != null ? "Cancelled" : o.CancelRequested ? "Cancellation requested" : o.Booking?.Status switch
        {
            BookingStatus.Confirmed => "Confirmed",
            BookingStatus.Rejected => "Not confirmed",
            BookingStatus.Cancelled => "Cancelled",
            _ => "Waiting for confirmation",
        };
        string? voucher = o.BookingId is int bid && o.Booking?.Status == BookingStatus.Confirmed && o.CancelledAt == null ? $"/voucher/{await VoucherLinks.TokenAsync(db, bid)}" : null;
        return new SiteChatBooking(o.Reference, o.Inventory.Title, o.TravelDate, o.Quantity, status, o.Paid, voucher, o.TotalAmount, o.Currency);
    }
}

[ApiController]
[Route("api")]
public class SiteChatController(SiteChatAddon addon, AppDbContext db) : ControllerBase
{
    [Authorize(Roles = nameof(UserRole.Agent)), HttpGet("site-chat")]
    public Task<SiteChatStatus> Mine() => addon.StatusAsync(User.UserId());

    [Authorize(Roles = nameof(UserRole.Agent)), HttpPut("site-chat")]
    public async Task<IActionResult> Toggle(SiteChatToggle r) =>
        Ok(new { status = await addon.ToggleAsync(User.UserId(), r.On), message = r.On ? "Website chat switched on" : "Website chat switched off" });

    [Authorize(Roles = nameof(UserRole.Admin)), HttpGet("admin/site-chat")]
    public async Task<object> Admin()
    {
        var on = await db.SiteSettings.AsNoTracking().CountAsync(x => x.Key.StartsWith("sitechat.on.") && x.Value == "true");
        var from = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var revenue = await db.ServiceUsages.AsNoTracking().Where(u => u.Kind == UsageKind.SiteChat && u.CreatedAt >= from).Select(u => u.Amount).ToListAsync();
        var chats = await db.Set<KbQuestion>().AsNoTracking().Where(q => q.Channel == "site" && q.At >= from).Select(q => new { q.UserId, q.Ip, q.At }).ToListAsync();
        return new
        {
            settings = await addon.SettingsAsync(), agenciesSwitchedOn = on, revenueThisMonth = revenue.Sum(), chargedChats = revenue.Count,
            conversationsThisMonth = chats.Select(c => (c.UserId, c.Ip, c.At.Date)).Distinct().Count(), allPlans = Enum.GetNames<PlanTier>(),
        };
    }

    [Authorize(Roles = nameof(UserRole.Admin)), HttpPut("admin/site-chat")]
    public async Task<IActionResult> Save(SiteChatSettings s)
    {
        if (await db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is not (null or AdminRole.SuperAdmin))
            return StatusCode(403, new { message = "Only a Super admin can change the website chat add-on." });
        await addon.SaveSettingsAsync(s);
        return Ok(new { message = "Website chat settings saved" });
    }
}
