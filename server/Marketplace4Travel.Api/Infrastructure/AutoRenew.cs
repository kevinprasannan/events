using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// How MP4 collects its own money (owner decision): plans and platform / service bills through MP4's payment gateway only,
/// and plans can renew automatically. Online-only applies once the gateway is switched on (otherwise offline stays possible).
/// </summary>
public record CollectionSettingsDto(bool PlansOnlineOnly, bool FeesOnlineOnly, bool AutoRenew, int ReminderDays);
public record AutoRenewDto(int Id, string Plan, string Cycle, decimal Amount, string Status, string Provider, DateTime StartsAt, DateTime? LastChargedAt, int Charges,
    DateTime CreatedAt, DateTime? CancelledAt, string? Agency = null);
/// <summary>What the browser needs to open the gateway's mandate checkout (Razorpay: subscription_id).</summary>
public record AutoRenewStartDto(int Id, string Provider, string SubscriptionId, string? KeyId, string? ShortUrl, decimal Amount, DateTime StartsAt, string Description,
    string Name, string Email, string Phone);

public class AutoRenewService(AppDbContext db, PaymentGateway gateway, IHttpClientFactory http, Subscriptions subscriptions, PaymentFulfilment fulfilment,
    NotificationService notify, IMemoryCache cache, IHostEnvironment env, ILogger<AutoRenewService> log)
{
    private const string Key = "payments.collection";
    private const string PlansKey = "autorenew.rzpPlans";
    public static CollectionSettingsDto Defaults => new(true, true, true, 3);

    public async Task<CollectionSettingsDto> GetSettingsAsync() =>
        (await cache.GetOrCreateAsync(Key, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
            return (v == null ? null : Json.Deserialize<CollectionSettingsDto>(v)) ?? Defaults;
        }))!;

    public async Task<CollectionSettingsDto> SaveSettingsAsync(CollectionSettingsDto s)
    {
        if (s.ReminderDays is < 0 or > 30) throw new AppException("Reminder days must be 0 to 30.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(s) }); else row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
        cache.Remove(Key);
        return await GetSettingsAsync();
    }

    /// <summary>Plans must be paid online (gateway on and admin rule on).</summary>
    public async Task<bool> PlansOnlineOnlyAsync() => gateway.Enabled && (await GetSettingsAsync()).PlansOnlineOnly;
    public async Task<bool> FeesOnlineOnlyAsync() => gateway.Enabled && (await GetSettingsAsync()).FeesOnlineOnly;
    public bool CanAutoRenew => gateway.Provider is "Razorpay" or "Simulated";

    public static AutoRenewDto ToDto(AutoRenewal a, string? agency = null) => new(a.Id, PlanRules.Name(a.Tier), a.Cycle.ToString(), a.Amount, a.Status.ToString(), a.Provider,
        a.StartsAt, a.LastChargedAt, a.Charges, a.CreatedAt, a.CancelledAt, agency);

    public async Task<AutoRenewDto?> MineAsync(int userId) =>
        await db.AutoRenewals.AsNoTracking().Where(a => a.UserId == userId && a.Status != AutoRenewStatus.Cancelled && a.Status != AutoRenewStatus.Completed)
            .OrderByDescending(a => a.Id).Select(a => ToDto(a, null)).FirstOrDefaultAsync();

    public async Task<List<AutoRenewDto>> AdminListAsync()
    {
        var rows = await db.AutoRenewals.AsNoTracking().Include(a => a.User).OrderByDescending(a => a.Id).Take(300).ToListAsync();
        return rows.Select(a => ToDto(a, a.User.AgencyName)).ToList();
    }

    private AuthenticationHeaderValue Basic()
    {
        var c = gateway.Credentials;
        return new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.ASCII.GetBytes($"{c.KeyId}:{c.Secret}")));
    }

    private async Task<JsonDocument> RazorpayAsync(HttpMethod method, string path, object? body)
    {
        using var req = new HttpRequestMessage(method, "https://api.razorpay.com/v1/" + path) { Content = body == null ? null : JsonContent.Create(body) };
        req.Headers.Authorization = Basic();
        using var res = await http.CreateClient("razorpay").SendAsync(req);
        var text = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
        {
            log.LogWarning("Razorpay {Path} failed: {Status} {Body}", path, (int)res.StatusCode, text.Length > 300 ? text[..300] : text);
            throw new AppException("The payment gateway could not set up auto-renew. Please try again in a moment.", 502);
        }
        return JsonDocument.Parse(text);
    }

    /// <summary>A Razorpay plan for this tier, cycle and amount (created once, then reused).</summary>
    private async Task<string> RazorpayPlanAsync(PlanTier tier, BillingCycle cycle, long amountMinor)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == PlansKey);
        var map = (row == null ? null : Json.Deserialize<Dictionary<string, string>>(row.Value)) ?? [];
        var k = $"{tier}-{cycle}-{amountMinor}";
        if (map.TryGetValue(k, out var id)) return id;
        using var doc = await RazorpayAsync(HttpMethod.Post, "plans", new
        {
            period = cycle == BillingCycle.Monthly ? "monthly" : "yearly", interval = 1,
            item = new { name = $"{Brand.Name} {PlanRules.Name(tier)} ({cycle})", amount = amountMinor, currency = "INR" },
        });
        id = doc.RootElement.GetProperty("id").GetString()!;
        map[k] = id;
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = PlansKey, Value = Json.Serialize(map) }); else row.Value = Json.Serialize(map);
        await db.SaveChangesAsync();
        return id;
    }

    /// <summary>
    /// Auto-renew for the agency's current plan and cycle: the first charge falls on the plan's expiry (the mandate is authorised now).
    /// Upgrades are paid with the normal checkout first; auto-renew then continues the new plan.
    /// </summary>
    public async Task<AutoRenewStartDto> StartAsync(User u)
    {
        var s = await GetSettingsAsync();
        if (!s.AutoRenew) throw new AppException("Auto-renew is switched off.");
        if (!gateway.Enabled) throw new AppException("Online payment is not enabled yet.", 503);
        if (!CanAutoRenew) throw new AppException("Auto-renew works with Razorpay. Renew from the Plans page when it is due.");
        if (u.Plan == PlanTier.Basic) throw new AppException($"{PlanRules.Name(PlanTier.Basic)} is free: nothing to renew.");
        if (await db.AutoRenewals.AnyAsync(a => a.UserId == u.Id && (a.Status == AutoRenewStatus.Created || a.Status == AutoRenewStatus.Active)))
            throw new AppException("Auto-renew is already on.");
        var cycle = await db.SubscriptionPeriods.Where(p => p.UserId == u.Id && p.Kind == SubscriptionKind.Plan).OrderByDescending(p => p.Id).Select(p => (BillingCycle?)p.Cycle).FirstOrDefaultAsync() ?? BillingCycle.Yearly;
        var price = await subscriptions.PriceAsync(u.Plan, cycle);
        if (price <= 0) throw new AppException("This plan's price is not set yet.");
        var startsAt = u.PlanExpiresAt is { } exp && exp > DateTime.UtcNow.AddMinutes(10) ? exp : DateTime.UtcNow.AddMinutes(10);
        var minor = (long)Math.Round(price * 100m);
        string subId; string? shortUrl = null;
        if (gateway.Provider == "Simulated")
        {
            subId = "sub_sim_" + Crypto.RandomCode(12).ToLowerInvariant();
        }
        else
        {
            var planId = await RazorpayPlanAsync(u.Plan, cycle, minor);
            using var doc = await RazorpayAsync(HttpMethod.Post, "subscriptions", new
            {
                plan_id = planId, total_count = cycle == BillingCycle.Monthly ? 120 : 10, quantity = 1, customer_notify = 1,
                start_at = new DateTimeOffset(DateTime.SpecifyKind(startsAt, DateTimeKind.Utc)).ToUnixTimeSeconds(),
                notes = new { userId = u.Id.ToString(), plan = u.Plan.ToString(), cycle = cycle.ToString() },
            });
            subId = doc.RootElement.GetProperty("id").GetString()!;
            shortUrl = doc.RootElement.TryGetProperty("short_url", out var su) ? su.GetString() : null;
        }
        var a = new AutoRenewal { UserId = u.Id, Tier = u.Plan, Cycle = cycle, Amount = price, Provider = gateway.Provider, GatewaySubscriptionId = subId, StartsAt = startsAt };
        db.AutoRenewals.Add(a);
        await db.SaveChangesAsync();
        return new AutoRenewStartDto(a.Id, a.Provider, subId, gateway.PublicKey, shortUrl, price, startsAt,
            $"{PlanRules.Name(u.Plan)} plan, renews {(cycle == BillingCycle.Monthly ? "monthly" : "yearly")}", u.FullName, u.Email, u.Phone);
    }

    /// <summary>The mandate was authorised (Razorpay subscription.authenticated / activated, or the browser came back with success).</summary>
    public async Task ActivateAsync(string subscriptionId)
    {
        var a = await db.AutoRenewals.Include(x => x.User).FirstOrDefaultAsync(x => x.GatewaySubscriptionId == subscriptionId);
        if (a == null || a.Status != AutoRenewStatus.Created) return;
        a.Status = AutoRenewStatus.Active;
        await notify.NotifyAsync(a.UserId, "plan.autorenew", "Auto-renew is on",
            $"Your {PlanRules.Name(a.Tier)} plan will renew automatically on {a.StartsAt:dd MMM yyyy} for INR {a.Amount:N0}{(a.Cycle == BillingCycle.Monthly ? " a month" : " a year")}. Turn it off any time on the Plans page.", "/app/plans");
        await db.SaveChangesAsync();
    }

    /// <summary>A renewal was charged (Razorpay subscription.charged). Extends the plan by one cycle; safe to receive twice.</summary>
    public async Task ChargedAsync(string subscriptionId, string paymentId, long amountMinor)
    {
        var a = await db.AutoRenewals.Include(x => x.User).FirstOrDefaultAsync(x => x.GatewaySubscriptionId == subscriptionId);
        if (a == null) return;
        if (await db.Payments.AnyAsync(p => p.GatewayPaymentId == paymentId)) return;
        if (a.Status == AutoRenewStatus.Created) a.Status = AutoRenewStatus.Active;
        var amount = amountMinor / 100m;
        // A charge for a plan the agency has left (upgraded / downgraded since) is recorded but does not change the plan: admin refunds it.
        var p = new Payment { UserId = a.UserId, Purpose = PaymentPurpose.PlanUpgrade, Amount = amount, PlanTier = a.Tier, PlanCycle = a.Cycle, Provider = a.Provider, GatewayOrderId = subscriptionId };
        db.Payments.Add(p);
        a.Charges++; a.LastChargedAt = DateTime.UtcNow;
        if (a.User.Plan == a.Tier || a.User.Plan == PlanTier.Basic)
            await fulfilment.MarkPaidAsync(p, paymentId);
        else
        {
            p.Status = PaymentStatus.Paid; p.GatewayPaymentId = paymentId; p.PaidAt = DateTime.UtcNow;
            await notify.NotifyAdminsAsync("autorenew.mismatch", "Auto-renew charged for an old plan", $"{a.User.AgencyName} was charged INR {amount:N0} for {PlanRules.Name(a.Tier)} but is now on {PlanRules.Name(a.User.Plan)}. Refund or adjust.", "/admin/payments");
        }
        await db.SaveChangesAsync();
    }

    /// <summary>Halted (payments failing), cancelled or completed at the gateway.</summary>
    public async Task StatusAsync(string subscriptionId, AutoRenewStatus status)
    {
        var a = await db.AutoRenewals.FirstOrDefaultAsync(x => x.GatewaySubscriptionId == subscriptionId);
        if (a == null || a.Status == status) return;
        a.Status = status;
        if (status == AutoRenewStatus.Cancelled) a.CancelledAt ??= DateTime.UtcNow;
        if (status == AutoRenewStatus.Halted)
        {
            await notify.NotifyAsync(a.UserId, "plan.autorenew.failed", "Auto-renew payment failed",
                $"We couldn't charge your {PlanRules.Name(a.Tier)} renewal. Update your card / UPI mandate, or renew from the Plans page before the plan expires.", "/app/plans", sms: true);
            await notify.NotifyAdminsAsync("autorenew.halted", "Auto-renew halted", $"Seller #{a.UserId}: renewal payments are failing ({subscriptionId}).", "/admin/payments");
        }
        await db.SaveChangesAsync();
    }

    public async Task CancelAsync(int userId)
    {
        var a = await db.AutoRenewals.FirstOrDefaultAsync(x => x.UserId == userId && (x.Status == AutoRenewStatus.Created || x.Status == AutoRenewStatus.Active || x.Status == AutoRenewStatus.Halted))
                ?? throw new AppException("Auto-renew is not on.");
        if (a.Provider == "Razorpay" && gateway.Provider == "Razorpay")
            using (await RazorpayAsync(HttpMethod.Post, $"subscriptions/{a.GatewaySubscriptionId}/cancel", new { cancel_at_cycle_end = 0 })) { }
        a.Status = AutoRenewStatus.Cancelled; a.CancelledAt = DateTime.UtcNow;
        await notify.NotifyAsync(userId, "plan.autorenew.off", "Auto-renew is off", $"Your plan will not renew automatically. It stays active until it expires.", "/app/plans", email: false);
        await db.SaveChangesAsync();
    }

    /// <summary>Development / simulated gateway only: behave as if the gateway charged a renewal now.</summary>
    public async Task SimulateChargeAsync(int id)
    {
        if (gateway.Provider != "Simulated") throw new AppException("Only for the simulated gateway.");
        var a = await db.AutoRenewals.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        await ChargedAsync(a.GatewaySubscriptionId, "pay_sim_" + Crypto.RandomCode(12).ToLowerInvariant(), (long)Math.Round(a.Amount * 100m));
    }

    /// <summary>Razorpay webhook events for subscriptions. Returns true when handled.</summary>
    public async Task<bool> HandleWebhookAsync(JsonElement root)
    {
        var evt = root.GetProperty("event").GetString() ?? "";
        if (!evt.StartsWith("subscription.")) return false;
        var payload = root.GetProperty("payload");
        var subId = payload.GetProperty("subscription").GetProperty("entity").GetProperty("id").GetString();
        if (subId == null) return true;
        switch (evt)
        {
            case "subscription.authenticated" or "subscription.activated": await ActivateAsync(subId); break;
            case "subscription.charged":
                var pay = payload.GetProperty("payment").GetProperty("entity");
                await ChargedAsync(subId, pay.GetProperty("id").GetString()!, pay.GetProperty("amount").GetInt64());
                break;
            case "subscription.halted": await StatusAsync(subId, AutoRenewStatus.Halted); break;
            case "subscription.cancelled": await StatusAsync(subId, AutoRenewStatus.Cancelled); break;
            case "subscription.completed": await StatusAsync(subId, AutoRenewStatus.Completed); break;
        }
        return true;
    }
}
