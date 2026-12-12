using System.Globalization;
using System.Text.Json;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>Admin pricing for the price-check service. All amounts are INR.</summary>
public record BillingSettingsDto(
    bool Enabled,
    bool ChargeAutoChecks, bool ChargeManualChecks, bool ChargeFeatured,
    bool PrepaidEnabled, decimal PrepaidRate,
    bool PayLaterEnabled, decimal PayLaterRate, decimal PayLaterLimit,
    bool SubscriptionEnabled, decimal SubscriptionFee, int SubscriptionChecks,
    decimal FeaturedPrepaid, decimal FeaturedPayLater, int FeaturedDays,
    decimal MinTopUp,
    Dictionary<PlanTier, int> PlanFreeChecks);

public record ChargeResult(bool Allowed, decimal Amount, string? CoveredBy, string Message);

/// <summary>What the seller's next check would cost (shown before they click "Check now").</summary>
public record CheckPreview(bool Allowed, decimal Amount, string? CoveredBy, string Message);

/// <summary>
/// Charges sellers for the price-check service, by the admin's rules:
/// plan free checks first, then an active subscription, then the wallet (prepaid rate) or the pay-later bill (pay-later rate).
/// </summary>
public class ServiceBilling(AppDbContext db, NotificationService notify)
{
    private static readonly Dictionary<PlanTier, int> DefaultQuota = new()
    {
        [PlanTier.Basic] = 0, [PlanTier.BasicPlus] = 5, [PlanTier.Premium] = 20, [PlanTier.PremiumPlus] = 50, [PlanTier.PremiumPlusApi] = 150,
    };

    public async Task<BillingSettingsDto> GetSettingsAsync()
    {
        var all = await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("billing.")).ToDictionaryAsync(s => s.Key, s => s.Value);
        string S(string k, string d) => all.TryGetValue("billing." + k, out var v) ? v : d;
        bool B(string k, bool d) => S(k, d ? "true" : "false") == "true";
        decimal M(string k, decimal d) => decimal.TryParse(S(k, d.ToString(CultureInfo.InvariantCulture)), NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v : d;
        int I(string k, int d) => int.TryParse(S(k, d.ToString(CultureInfo.InvariantCulture)), out var v) ? v : d;
        var quota = DefaultQuota.ToDictionary(kv => kv.Key, kv => I($"quota.{kv.Key}", kv.Value));
        return new BillingSettingsDto(
            B("enabled", true),
            B("chargeAuto", true), B("chargeManual", true), B("chargeFeatured", true),
            B("prepaid", true), M("prepaidRate", 3),
            B("payLater", true), M("payLaterRate", 5), M("payLaterLimit", 2000),
            B("subscription", true), M("subscriptionFee", 499), I("subscriptionChecks", 300),
            M("featuredPrepaid", 499), M("featuredPayLater", 699), I("featuredDays", 30),
            M("minTopUp", 200), quota);
    }

    public async Task SaveSettingsAsync(BillingSettingsDto s)
    {
        if (new[] { s.PrepaidRate, s.PayLaterRate, s.PayLaterLimit, s.SubscriptionFee, s.FeaturedPrepaid, s.FeaturedPayLater, s.MinTopUp }.Any(x => x < 0))
            throw new AppException("Amounts can't be negative.");
        if (s.SubscriptionChecks < 0 || s.PlanFreeChecks.Values.Any(v => v < 0)) throw new AppException("Check counts can't be negative.");
        if (s.FeaturedDays is < 1 or > 365) throw new AppException("Featured days must be between 1 and 365.");
        if (s.Enabled && !s.PrepaidEnabled && !s.PayLaterEnabled && !s.SubscriptionEnabled)
            throw new AppException("Switch on at least one way to pay (prepaid, pay later or subscription), or turn charging off.");

        string D(decimal v) => v.ToString(CultureInfo.InvariantCulture);
        string Bo(bool v) => v ? "true" : "false";
        var values = new Dictionary<string, string>
        {
            ["billing.enabled"] = Bo(s.Enabled),
            ["billing.chargeAuto"] = Bo(s.ChargeAutoChecks), ["billing.chargeManual"] = Bo(s.ChargeManualChecks), ["billing.chargeFeatured"] = Bo(s.ChargeFeatured),
            ["billing.prepaid"] = Bo(s.PrepaidEnabled), ["billing.prepaidRate"] = D(s.PrepaidRate),
            ["billing.payLater"] = Bo(s.PayLaterEnabled), ["billing.payLaterRate"] = D(s.PayLaterRate), ["billing.payLaterLimit"] = D(s.PayLaterLimit),
            ["billing.subscription"] = Bo(s.SubscriptionEnabled), ["billing.subscriptionFee"] = D(s.SubscriptionFee), ["billing.subscriptionChecks"] = s.SubscriptionChecks.ToString(CultureInfo.InvariantCulture),
            ["billing.featuredPrepaid"] = D(s.FeaturedPrepaid), ["billing.featuredPayLater"] = D(s.FeaturedPayLater), ["billing.featuredDays"] = s.FeaturedDays.ToString(CultureInfo.InvariantCulture),
            ["billing.minTopUp"] = D(s.MinTopUp),
        };
        foreach (var (tier, n) in s.PlanFreeChecks) values[$"billing.quota.{tier}"] = n.ToString(CultureInfo.InvariantCulture);
        var existing = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (existing.TryGetValue(k, out var row)) row.Value = v;
            else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
    }

    public async Task<SellerAccount> AccountAsync(int userId)
    {
        var acc = await db.SellerAccounts.FirstOrDefaultAsync(a => a.UserId == userId)
                  ?? db.SellerAccounts.Local.FirstOrDefault(a => a.UserId == userId);
        if (acc != null) return acc;
        acc = new SellerAccount { UserId = userId };
        db.SellerAccounts.Add(acc);
        return acc;
    }

    private static DateTime MonthStart => new(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
    public static bool SubscriptionActive(SellerAccount a) => a.SubscriptionUntil > DateTime.UtcNow;

    private IQueryable<ServiceUsage> Checks(int userId) =>
        db.ServiceUsages.Where(u => u.UserId == userId && (u.Kind == UsageKind.AutoCheck || u.Kind == UsageKind.ManualCheck));

    public async Task<int> PlanChecksUsedAsync(int userId) =>
        await Checks(userId).CountAsync(u => u.CoveredBy == "plan" && u.CreatedAt >= MonthStart) +
        db.ServiceUsages.Local.Count(u => u.UserId == userId && u.CoveredBy == "plan" && u.Id == 0);

    public async Task<int> SubscriptionChecksUsedAsync(SellerAccount a) => a.SubscriptionStart == null ? 0 :
        await Checks(a.UserId).CountAsync(u => u.CoveredBy == "subscription" && u.CreatedAt >= a.SubscriptionStart) +
        db.ServiceUsages.Local.Count(u => u.UserId == a.UserId && u.CoveredBy == "subscription" && u.Id == 0);

    public async Task<decimal> OutstandingAsync(int userId) =>
        (await db.ServiceUsages.Where(u => u.UserId == userId && u.Method == BillingMethod.PayLater && !u.Settled).Select(u => u.Amount).ToListAsync()).Sum()
        + db.ServiceUsages.Local.Where(u => u.UserId == userId && u.Method == BillingMethod.PayLater && !u.Settled && u.Id == 0).Sum(u => u.Amount);

    public static decimal LimitOf(SellerAccount a, BillingSettingsDto s) => a.PayLaterLimit ?? s.PayLaterLimit;

    /// <summary>Works out how a check would be paid, without charging.</summary>
    private async Task<(bool Allowed, decimal Amount, string? CoveredBy, BillingMethod? Method, string Message)> Decide(int userId, bool charged, BillingSettingsDto s, SellerAccount a)
    {
        if (!s.Enabled || !charged) return (true, 0, "free", null, "Free");
        var plan = await db.Users.Where(u => u.Id == userId).Select(u => u.Plan).FirstAsync();
        var quota = s.PlanFreeChecks.GetValueOrDefault(plan);
        var used = await PlanChecksUsedAsync(userId);
        if (used < quota) return (true, 0, "plan", null, $"Free with your plan ({quota - used} of {quota} left this month)");
        if (s.SubscriptionEnabled && SubscriptionActive(a))
        {
            var subUsed = await SubscriptionChecksUsedAsync(a);
            if (subUsed < s.SubscriptionChecks) return (true, 0, "subscription", BillingMethod.Subscription, $"Included in your subscription ({s.SubscriptionChecks - subUsed} left)");
        }
        if (a.Method == BillingMethod.PayLater && s.PayLaterEnabled)
        {
            var owed = await OutstandingAsync(userId);
            return owed + s.PayLaterRate <= LimitOf(a, s)
                ? (true, s.PayLaterRate, null, BillingMethod.PayLater, $"₹{s.PayLaterRate:0.##} added to your pay-later bill")
                : (false, s.PayLaterRate, null, BillingMethod.PayLater, $"Your pay-later bill has reached its ₹{LimitOf(a, s):N0} limit. Pay the bill to continue.");
        }
        if (s.PrepaidEnabled)
            return a.WalletBalance >= s.PrepaidRate
                ? (true, s.PrepaidRate, null, BillingMethod.Prepaid, $"₹{s.PrepaidRate:0.##} from your wallet (balance ₹{a.WalletBalance:N2})")
                : (false, s.PrepaidRate, null, BillingMethod.Prepaid, $"Not enough wallet balance (₹{a.WalletBalance:N2}). Top up to continue; each check costs ₹{s.PrepaidRate:0.##}.");
        return (false, 0, null, null, "No way to pay for checks is available. Contact support.");
    }

    public async Task<CheckPreview> PreviewCheckAsync(int userId, bool manual)
    {
        var s = await GetSettingsAsync();
        var a = await AccountAsync(userId);
        var d = await Decide(userId, manual ? s.ChargeManualChecks : s.ChargeAutoChecks, s, a);
        return new CheckPreview(d.Allowed, d.Amount, d.CoveredBy, d.Message);
    }

    /// <summary>Charges one price check. Not saved: the caller saves (so a failed lookup can skip saving).</summary>
    public async Task<ChargeResult> ChargeCheckAsync(int userId, int inventoryId, string title, bool manual)
    {
        var s = await GetSettingsAsync();
        var a = await AccountAsync(userId);
        var d = await Decide(userId, manual ? s.ChargeManualChecks : s.ChargeAutoChecks, s, a);
        if (!d.Allowed)
        {
            if (a.LastDeniedNoticeAt == null || a.LastDeniedNoticeAt < DateTime.UtcNow.AddDays(-1))
            {
                a.LastDeniedNoticeAt = DateTime.UtcNow;
                await notify.NotifyAsync(userId, "service.denied", "Price checks paused",
                    $"{d.Message} Until then your listings compare with the market price you entered.", "/app/price-service");
            }
            return new ChargeResult(false, d.Amount, null, d.Message);
        }
        if (d.CoveredBy == "free") return new ChargeResult(true, 0, "free", d.Message); // not logged: nothing to bill

        if (d.Method == BillingMethod.Prepaid) a.WalletBalance -= d.Amount;
        db.ServiceUsages.Add(new ServiceUsage
        {
            UserId = userId, Kind = manual ? UsageKind.ManualCheck : UsageKind.AutoCheck, InventoryId = inventoryId,
            Description = $"{(manual ? "Price check" : "Auto price check")}: {title}", Amount = d.Amount, Method = d.Method, CoveredBy = d.CoveredBy,
            Settled = d.Method != BillingMethod.PayLater,
        });
        if (d.Method == BillingMethod.Prepaid && a.WalletBalance < s.PrepaidRate * 5 && a.WalletBalance + d.Amount >= s.PrepaidRate * 5)
            await notify.NotifyAsync(userId, "service.lowbalance", "Wallet running low",
                $"Your price-service wallet has ₹{a.WalletBalance:N2} left (about {(int)(a.WalletBalance / Math.Max(0.01m, s.PrepaidRate))} checks).", "/app/price-service", email: false);
        return new ChargeResult(true, d.Amount, d.CoveredBy, d.Message);
    }

    /// <summary>Charges an add-on or other item (saved by the caller).</summary>
    public async Task ChargeAsync(SellerAccount a, BillingMethod payWith, decimal prepaidAmount, decimal payLaterAmount, UsageKind kind, int? inventoryId, string description)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) { db.ServiceUsages.Add(new ServiceUsage { UserId = a.UserId, Kind = kind, InventoryId = inventoryId, Description = description, Amount = 0, CoveredBy = "free" }); return; }
        if (payWith == BillingMethod.Prepaid && prepaidAmount > 0 && a.WalletBalance < prepaidAmount)
            throw new AppException($"Not enough wallet balance (₹{a.WalletBalance:N2}). Top up ₹{prepaidAmount - a.WalletBalance:N2} or more under Price Service, or add it to your bill.");
        await PayAsync(a, s, payWith == BillingMethod.Subscription ? BillingMethod.Prepaid : payWith, prepaidAmount, payLaterAmount, kind, inventoryId, description);
    }

    /// <summary>Pays for something from the wallet or the pay-later bill.</summary>
    private async Task PayAsync(SellerAccount a, BillingSettingsDto s, BillingMethod payWith, decimal prepaidAmount, decimal payLaterAmount, UsageKind kind, int? inventoryId, string description)
    {
        if (payWith == BillingMethod.PayLater)
        {
            if (!s.PayLaterEnabled) throw new AppException("Pay later is not available.");
            var owed = await OutstandingAsync(a.UserId);
            if (owed + payLaterAmount > LimitOf(a, s))
                throw new AppException($"This would take your pay-later bill over its ₹{LimitOf(a, s):N0} limit (currently ₹{owed:N2}). Pay the bill or use your wallet.");
            db.ServiceUsages.Add(new ServiceUsage { UserId = a.UserId, Kind = kind, InventoryId = inventoryId, Description = description, Amount = payLaterAmount, Method = BillingMethod.PayLater, Settled = false });
        }
        else
        {
            if (!s.PrepaidEnabled && kind is not (UsageKind.Subscription or UsageKind.Addon)) throw new AppException("Wallet payments are not available.");
            if (a.WalletBalance < prepaidAmount) throw new AppException($"Not enough wallet balance (₹{a.WalletBalance:N2}). Top up ₹{prepaidAmount - a.WalletBalance:N2} or more.");
            a.WalletBalance -= prepaidAmount;
            db.ServiceUsages.Add(new ServiceUsage { UserId = a.UserId, Kind = kind, InventoryId = inventoryId, Description = description, Amount = prepaidAmount, Method = BillingMethod.Prepaid });
        }
    }

    public async Task<DateTime> BuyFeaturedAsync(int userId, Inventory inv, BillingMethod payWith)
    {
        var s = await GetSettingsAsync();
        if (inv.Visibility != Visibility.Marketplace || !inv.AdvertiseDeal) throw new AppException("Only listings shared with all agents that are advertised in deals can be featured.");
        if (inv.Status != InventoryStatus.Active) throw new AppException("Only active listings can be featured.");
        var a = await AccountAsync(userId);
        var from = inv.FeaturedUntil > DateTime.UtcNow ? inv.FeaturedUntil.Value : DateTime.UtcNow;
        if (s.Enabled && s.ChargeFeatured)
            await PayAsync(a, s, payWith, s.FeaturedPrepaid, s.FeaturedPayLater, UsageKind.Featured, inv.Id, $"Featured for {s.FeaturedDays} days: {inv.Title}");
        inv.FeaturedUntil = from.AddDays(s.FeaturedDays);
        await db.SaveChangesAsync();
        return inv.FeaturedUntil.Value;
    }

    public async Task<DateTime> BuySubscriptionAsync(int userId, BillingMethod payWith)
    {
        var s = await GetSettingsAsync();
        if (!s.SubscriptionEnabled) throw new AppException("Subscriptions are not available.");
        var a = await AccountAsync(userId);
        await PayAsync(a, s, payWith, s.SubscriptionFee, s.SubscriptionFee, UsageKind.Subscription, null, $"Price Insights subscription · {s.SubscriptionChecks} checks / 30 days");
        // Renewing early starts a fresh 30-day period now (unused checks don't carry over).
        a.SubscriptionStart = DateTime.UtcNow;
        a.SubscriptionUntil = DateTime.UtcNow.AddDays(30);
        Subscriptions.RecordAddon(db, userId, SubscriptionKind.PriceService, a.SubscriptionStart.Value, a.SubscriptionUntil.Value, s.SubscriptionFee, payWith.ToString());
        a.Method = BillingMethod.Subscription;
        await db.SaveChangesAsync();
        return a.SubscriptionUntil.Value;
    }

    public async Task SetMethodAsync(int userId, BillingMethod method)
    {
        var s = await GetSettingsAsync();
        if (method == BillingMethod.PayLater && !s.PayLaterEnabled) throw new AppException("Pay later is not available.");
        if (method == BillingMethod.Prepaid && !s.PrepaidEnabled) throw new AppException("Prepaid is not available.");
        var a = await AccountAsync(userId);
        if (method == BillingMethod.Subscription && !SubscriptionActive(a)) throw new AppException("Buy a subscription first.");
        a.Method = method;
        await db.SaveChangesAsync();
    }

    /// <summary>Online top-up confirmed by the payment gateway.</summary>
    public async Task CreditWalletAsync(int userId, decimal amount, int paymentId, string reference)
    {
        var a = await AccountAsync(userId);
        a.WalletBalance += amount;
        db.ServiceUsages.Add(new ServiceUsage { UserId = userId, Kind = UsageKind.TopUp, Description = $"Wallet top-up ({reference})", Amount = -amount, PaymentId = paymentId });
        await notify.NotifyAsync(userId, "service.topup", "Wallet topped up", $"₹{amount:N2} added. Balance: ₹{a.WalletBalance:N2}.", "/app/price-service", email: false);
    }

    /// <summary>Pay-later bill paid online: settles every open charge up to the payment amount, oldest first.</summary>
    public async Task SettleBillAsync(int userId, decimal amount, int paymentId, string reference)
    {
        var open = await db.ServiceUsages.Where(u => u.UserId == userId && u.Method == BillingMethod.PayLater && !u.Settled).OrderBy(u => u.Id).ToListAsync();
        var left = amount;
        foreach (var u in open)
        {
            if (u.Amount > left + 0.001m) break;
            u.Settled = true; u.PaymentId = paymentId; left -= u.Amount;
        }
        db.ServiceUsages.Add(new ServiceUsage { UserId = userId, Kind = UsageKind.BillPayment, Description = $"Pay-later bill paid ({reference})", Amount = -amount, PaymentId = paymentId });
        await notify.NotifyAsync(userId, "service.billpaid", "Bill paid", $"₹{amount:N2} received for your price-service bill. Thank you!", "/app/price-service", email: false);
    }

    /// <summary>Admin credit or debit on a seller's wallet (goodwill, correction).</summary>
    public async Task AdjustAsync(int userId, decimal amount, string note)
    {
        if (amount == 0) throw new AppException("Enter an amount.");
        var a = await AccountAsync(userId);
        if (a.WalletBalance + amount < 0) throw new AppException("That would make the wallet negative.");
        a.WalletBalance += amount;
        db.ServiceUsages.Add(new ServiceUsage { UserId = userId, Kind = UsageKind.Adjustment, Description = string.IsNullOrWhiteSpace(note) ? "Adjustment by admin" : note.Trim(), Amount = -amount });
        await notify.NotifyAsync(userId, "service.adjust", amount > 0 ? "Wallet credited" : "Wallet debited",
            $"Marketplace4Travel {(amount > 0 ? "added" : "deducted")} ₹{Math.Abs(amount):N2}{(string.IsNullOrWhiteSpace(note) ? "" : $": {note.Trim()}")}. Balance ₹{a.WalletBalance:N2}.", "/app/price-service", email: false);
        await db.SaveChangesAsync();
    }
}
