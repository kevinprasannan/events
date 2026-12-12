using System.Globalization;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record CreditLineDto(string Label, int Days, decimal Amount);
public record PlanQuoteDto(PlanTier Tier, string Name, bool IsRenewal, decimal FullPrice, decimal Credit, decimal PayNow,
    DateTime ValidFrom, DateTime ValidUntil, List<CreditLineDto> CreditLines, BillingCycle Cycle = BillingCycle.Yearly, decimal FeeCredit = 0, decimal PointsCredit = 0);
public record SubscriptionItemDto(string Kind, string Name, string Status, DateTime? StartAt, DateTime? EndsAt, int? DaysLeft, DateTime? GraceEndsAt,
    decimal? Price, string PriceUnit, string? ManageUrl);
public record PeriodDto(string Kind, string Name, DateTime StartAt, DateTime EndAt, decimal Value, decimal Paid, decimal Credit, string Source, DateTime CreatedAt, string Cycle = "Yearly", decimal FeeCredit = 0);
public record SubscriptionsDto(SubscriptionItemDto Plan, List<SubscriptionItemDto> AddOns, List<PlanQuoteDto> Quotes, List<PeriodDto> History, int GraceDays, string Cycle = "Yearly", decimal FeeCreditAvailable = 0);

/// <summary>
/// Plans and add-ons as subscriptions. Upgrading mid-term: the new plan runs one year from that day, and the unused days of the
/// old plan (and of any add-on the new plan includes) are worked out per day and deducted from the price (owner decision).
/// Reminders go out before expiry; after a grace period an unpaid account drops to Basic and its listings are paused (restored on renewal).
/// </summary>
public class Subscriptions(AppDbContext db, NotificationService notify, ChannelService channels, ServiceBilling billing, PlatformFees fees, AdService ads)
{
    public static readonly int[] PlanReminderDays = [30, 7, 1];

    public async Task<int> GraceDaysAsync() =>
        int.TryParse(await db.SiteSettings.Where(s => s.Key == "subs.graceDays").Select(s => s.Value).FirstOrDefaultAsync(), out var d) ? d : 7;

    public async Task SetGraceDaysAsync(int days)
    {
        if (days is < 0 or > 90) throw new AppException("Grace days must be between 0 and 90.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == "subs.graceDays");
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = "subs.graceDays", Value = days.ToString(CultureInfo.InvariantCulture) });
        else row.Value = days.ToString(CultureInfo.InvariantCulture);
        await db.SaveChangesAsync();
    }

    public async Task<decimal> PriceAsync(PlanTier t, BillingCycle cycle = BillingCycle.Yearly) =>
        await db.PlanPrices.Where(p => p.Tier == t).Select(p => (decimal?)(cycle == BillingCycle.Monthly ? p.AmountPerMonth : p.AmountPerYear)).FirstOrDefaultAsync() ?? 0;

    public static int Months(BillingCycle c) => c == BillingCycle.Monthly ? 1 : 12;
    public static string CycleWord(BillingCycle c) => c == BillingCycle.Monthly ? "month" : "year";

    /// <summary>The cycle the agent's current plan runs on (from its latest period).</summary>
    public async Task<BillingCycle> CurrentCycleAsync(User u) =>
        await db.SubscriptionPeriods.AsNoTracking().Where(x => x.UserId == u.Id && x.Kind == SubscriptionKind.Plan && x.Tier == u.Plan)
            .OrderByDescending(x => x.EndAt).Select(x => (BillingCycle?)x.Cycle).FirstOrDefaultAsync() ?? BillingCycle.Yearly;

    public static string PlanStatus(User u, DateTime now, int grace) =>
        u.Plan == PlanTier.Basic ? "Free" : u.PlanExpiresAt == null ? "Active" : now <= u.PlanExpiresAt ? "Active"
        : now <= u.PlanExpiresAt.Value.AddDays(grace) ? "Grace" : "Expired";

    /// <summary>The paid period of the current plan (value, start, end). Older accounts without a record use the list price over one year.</summary>
    private async Task<(decimal Value, DateTime Start, DateTime End)?> PlanPeriodAsync(User u)
    {
        if (u.Plan == PlanTier.Basic || u.PlanExpiresAt == null) return null;
        var p = await db.SubscriptionPeriods.AsNoTracking().Where(x => x.UserId == u.Id && x.Kind == SubscriptionKind.Plan && x.Tier == u.Plan)
            .OrderByDescending(x => x.EndAt).FirstOrDefaultAsync();
        if (p != null && p.EndAt > p.StartAt) return (p.Value, p.StartAt, p.EndAt);
        return (await PriceAsync(u.Plan), u.PlanExpiresAt.Value.AddYears(-1), u.PlanExpiresAt.Value);
    }

    private static (decimal Credit, int Days) Unused(decimal value, DateTime start, DateTime end, DateTime now)
    {
        if (now >= end || value <= 0) return (0, 0);
        var total = Math.Max(1, (end - start).TotalDays);
        var left = (end - (now > start ? now : start)).TotalDays;
        return (Math.Round(value * (decimal)(left / total), 2), (int)Math.Floor(left));
    }

    /// <summary>Unused add-ons the new plan includes (Portal / Partner API): credited and ended on upgrade.</summary>
    private async Task<List<(SubscriptionKind Kind, string Name, decimal Credit, int Days)>> AddonCreditsAsync(int userId, PlanTier newTier, DateTime now)
    {
        var list = new List<(SubscriptionKind, string, decimal, int)>();
        var acc = await db.SellerAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.UserId == userId);
        if (acc == null) return list;
        var s = await channels.GetSettingsAsync();
        async Task Add(SubscriptionKind kind, string name, DateTime? until, bool included, decimal listPrice)
        {
            if (!included || until == null || until <= now) return;
            var p = await db.SubscriptionPeriods.AsNoTracking().Where(x => x.UserId == userId && x.Kind == kind).OrderByDescending(x => x.EndAt).FirstOrDefaultAsync();
            var (value, start) = p != null && p.EndAt >= until.Value.AddMinutes(-1) ? (p.Value, p.StartAt) : (listPrice, until.Value.AddDays(-30));
            var (credit, days) = Unused(value, start, until.Value, now);
            if (credit > 0) list.Add((kind, name, credit, days));
        }
        await Add(SubscriptionKind.Portal, "Own portal add-on", acc.PortalAddonUntil, s.PortalPlans.GetValueOrDefault(newTier), s.PortalAddonPrepaid);
        await Add(SubscriptionKind.Api, "Partner API add-on", acc.ApiAddonUntil, s.ApiPlans.GetValueOrDefault(newTier), s.ApiAddonPrepaid);
        return list;
    }

    /// <summary>What the agent pays now to move to (or renew) a plan, and until when it runs. Null when it can't be bought online.</summary>
    public async Task<PlanQuoteDto?> QuoteAsync(User u, PlanTier tier, BillingCycle cycle = BillingCycle.Yearly)
    {
        var price = await PriceAsync(tier, cycle);
        if (price <= 0 || tier == PlanTier.Basic || tier < u.Plan && PlanStatus(u, DateTime.UtcNow, await GraceDaysAsync()) is "Active" or "Grace") return null;
        var now = DateTime.UtcNow;
        var status = PlanStatus(u, now, await GraceDaysAsync());
        var months = Months(cycle);
        // Booking fees the seller has paid count toward the plan (admin setting, per cycle).
        async Task<decimal> FeeCreditAsync(List<CreditLineDto> lines, decimal room)
        {
            if (room <= 0) return 0;
            var (amount, count) = await fees.RedeemableAsync(u.Id, cycle);
            var use = Math.Min(amount, room);
            if (use > 0) lines.Add(new CreditLineDto($"Platform fees you paid ({count} booking{(count == 1 ? "" : "s")})", 0, use));
            return use;
        }
        // Reward points from ads on ticket copies (admin switch) go toward the plan too.
        async Task<decimal> PointsCreditAsync(List<CreditLineDto> lines, decimal room)
        {
            var (value, points) = await ads.PlanCreditAsync(u.Id, room);
            if (value > 0) lines.Add(new CreditLineDto($"Reward points ({points:N0})", 0, value));
            return value;
        }
        if (tier == u.Plan && status != "Expired" && u.PlanExpiresAt != null)
        {
            // Renewal: the new period starts when the current one ends (or now, if it already ended).
            var from = u.PlanExpiresAt > now ? u.PlanExpiresAt.Value : now;
            var rl = new List<CreditLineDto>();
            var fc = await FeeCreditAsync(rl, price);
            var pc = await PointsCreditAsync(rl, price - fc);
            return new PlanQuoteDto(tier, PlanRules.Name(tier), true, price, fc + pc, Math.Round(price - fc - pc, 2), from, from.AddMonths(months), rl, cycle, fc, pc);
        }
        var lines = new List<CreditLineDto>(); decimal credit = 0;
        if (tier > u.Plan && status == "Active" && await PlanPeriodAsync(u) is { } period)
        {
            var (c, days) = Unused(period.Value, period.Start, period.End, now);
            if (c > 0) { credit += c; lines.Add(new CreditLineDto($"{PlanRules.Name(u.Plan)} plan", days, c)); }
        }
        foreach (var a in await AddonCreditsAsync(u.Id, tier, now)) { credit += a.Credit; lines.Add(new CreditLineDto($"{a.Name} (included in {PlanRules.Name(tier)})", a.Days, a.Credit)); }
        credit = Math.Min(credit, price);
        var feeCredit = await FeeCreditAsync(lines, price - credit);
        credit += feeCredit;
        var pointsCredit = await PointsCreditAsync(lines, price - credit);
        credit += pointsCredit;
        return new PlanQuoteDto(tier, PlanRules.Name(tier), false, price, credit, Math.Round(price - credit, 2), now, now.AddMonths(months), lines, cycle, feeCredit, pointsCredit);
    }

    /// <summary>Puts the agent on a plan for a year (renewal: from the current end), records the period, ends credited add-ons and restores paused listings.</summary>
    public async Task ApplyPlanAsync(User u, PlanTier tier, decimal paid, int? paymentId, string source, BillingCycle cycle = BillingCycle.Yearly)
    {
        var now = DateTime.UtcNow;
        var quote = await QuoteAsync(u, tier, cycle);
        var price = quote?.FullPrice ?? await PriceAsync(tier, cycle);
        var renewal = quote?.IsRenewal == true;
        var start = renewal ? quote!.ValidFrom : now;
        if (!renewal)
        {
            // Close the old plan's period and any add-on the new plan includes (their unused days were credited).
            var old = await db.SubscriptionPeriods.Where(x => x.UserId == u.Id && x.Kind == SubscriptionKind.Plan && x.EndAt > now).ToListAsync();
            foreach (var o in old) o.EndAt = now;
            var credited = await AddonCreditsAsync(u.Id, tier, now);
            if (credited.Count > 0)
            {
                var acc = await billing.AccountAsync(u.Id);
                foreach (var c in credited)
                {
                    if (c.Kind == SubscriptionKind.Portal) acc.PortalAddonUntil = now; else acc.ApiAddonUntil = now;
                    foreach (var p in await db.SubscriptionPeriods.Where(x => x.UserId == u.Id && x.Kind == c.Kind && x.EndAt > now).ToListAsync()) p.EndAt = now;
                }
            }
        }
        u.Plan = tier;
        u.PlanExpiresAt = start.AddMonths(Months(cycle));
        var feeCredit = quote?.FeeCredit ?? 0;
        db.SubscriptionPeriods.Add(new SubscriptionPeriod
        {
            UserId = u.Id, Kind = SubscriptionKind.Plan, Tier = tier, Cycle = cycle, StartAt = start, EndAt = u.PlanExpiresAt.Value,
            Value = price, Paid = paid, Credit = Math.Max(0, price - paid), FeeCredit = feeCredit, PaymentId = paymentId, Source = source,
        });
        if (feeCredit > 0) await fees.RedeemAsync(u.Id, feeCredit);
        if (quote?.PointsCredit > 0) await ads.RedeemForPlanAsync(u.Id, quote.PointsCredit, PlanRules.Name(tier));
        // Listings paused for an unpaid platform-fee bill stay paused until that bill is paid.
        if (await fees.HasBlockingBillAsync(u.Id)) return;
        var paused = await db.Inventories.Where(i => i.SellerId == u.Id && i.PausedForPlan).ToListAsync();
        foreach (var i in paused)
        {
            i.PausedForPlan = false;
            i.Status = !i.UseRateCalendar && i.AvailableQuantity == 0 && i.SourceInventoryId == null ? InventoryStatus.SoldOut : InventoryStatus.Active;
        }
        if (paused.Count > 0)
            await notify.NotifyAsync(u.Id, "plan.restored", "Your listings are back", $"{paused.Count} listing(s) paused when your plan expired are active again.", "/app/inventory", email: false);
    }

    /// <summary>Admin sets an agent's plan directly (no online payment): any plan, valid until the chosen date.
    /// Basic closes the plan period and pauses the agent's own listings (restored when a selling plan is set again).</summary>
    public async Task<(PlanTier Old, PlanTier New, DateTime? Until, int Paused, int Restored)> AdminSetPlanAsync(User u, PlanTier tier, DateTime? until, decimal paid, string source)
    {
        var now = DateTime.UtcNow;
        var old = u.Plan;
        foreach (var o in await db.SubscriptionPeriods.Where(x => x.UserId == u.Id && x.Kind == SubscriptionKind.Plan && x.EndAt > now).ToListAsync()) o.EndAt = now;
        if (tier == PlanTier.Basic)
        {
            u.Plan = PlanTier.Basic; u.PlanExpiresAt = null;
            var own = await db.Inventories.Where(i => i.SellerId == u.Id && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.SoldOut)).ToListAsync();
            foreach (var i in own) { i.Status = InventoryStatus.Paused; i.PausedForPlan = true; }
            return (old, tier, null, own.Count, 0);
        }
        var end = (until ?? now.AddYears(1)).Date.AddDays(1).AddSeconds(-1); // valid to the end of the chosen day
        if (end <= now) throw new AppException("The valid-until date must be in the future.");
        u.Plan = tier;
        u.PlanExpiresAt = end;
        var price = await PriceAsync(tier);
        db.SubscriptionPeriods.Add(new SubscriptionPeriod
        {
            UserId = u.Id, Kind = SubscriptionKind.Plan, Tier = tier, StartAt = now, EndAt = end,
            Value = price, Paid = paid, Credit = 0, Source = source,
        });
        // A lower selling plan: listings shared further than the new plan allows (or resale below Premium) are paused.
        bool Fits(Inventory i) => PlanRules.Allows(tier, i.Visibility) && (i.SourceInventoryId == null || tier >= PlanTier.Premium);
        var live = await db.Inventories.Where(i => i.SellerId == u.Id && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.SoldOut)).ToListAsync();
        var tooWide = live.Where(i => !Fits(i)).ToList();
        foreach (var i in tooWide) { i.Status = InventoryStatus.Paused; i.PausedForPlan = true; }
        if (await fees.HasBlockingBillAsync(u.Id)) return (old, tier, end, tooWide.Count, 0);
        var paused = (await db.Inventories.Where(i => i.SellerId == u.Id && i.PausedForPlan).ToListAsync()).Where(i => Fits(i) && !tooWide.Contains(i)).ToList();
        foreach (var i in paused)
        {
            i.PausedForPlan = false;
            i.Status = !i.UseRateCalendar && i.AvailableQuantity == 0 && i.SourceInventoryId == null ? InventoryStatus.SoldOut : InventoryStatus.Active;
        }
        return (old, tier, end, tooWide.Count, paused.Count);
    }

    /// <summary>Records a paid add-on period (used for credits and expiry reminders).</summary>
    public static void RecordAddon(AppDbContext db, int userId, SubscriptionKind kind, DateTime start, DateTime end, decimal value, string source) =>
        db.SubscriptionPeriods.Add(new SubscriptionPeriod { UserId = userId, Kind = kind, StartAt = start, EndAt = end, Value = value, Paid = value, Source = source });

    // ---------------- What the agent sees ----------------

    public async Task<SubscriptionsDto> GetAsync(int userId)
    {
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        var now = DateTime.UtcNow;
        var grace = await GraceDaysAsync();
        var status = PlanStatus(u, now, grace);
        var period = await PlanPeriodAsync(u);
        var cycle = await CurrentCycleAsync(u);
        var plan = new SubscriptionItemDto("Plan", PlanRules.Name(u.Plan), status, period?.Start, u.PlanExpiresAt,
            u.PlanExpiresAt == null ? null : (int)Math.Ceiling((u.PlanExpiresAt.Value - now).TotalDays),
            u.PlanExpiresAt?.AddDays(grace), u.Plan == PlanTier.Basic ? null : await PriceAsync(u.Plan, cycle), CycleWord(cycle), "/app/plans");

        var acc = await db.SellerAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.UserId == userId);
        var cs = await channels.GetSettingsAsync();
        var bs = await billing.GetSettingsAsync();
        var addOns = new List<SubscriptionItemDto>();
        SubscriptionItemDto Addon(string kind, string name, DateTime? start, DateTime? until, decimal price, string url, bool included) =>
            new(kind, name, included ? "Included in plan" : until > now ? "Active" : until != null ? "Expired" : "Not active", start, included ? null : until,
                until > now && !included ? (int)Math.Ceiling((until.Value - now).TotalDays) : null, null, price, "30 days", url);
        async Task<DateTime?> StartOf(SubscriptionKind k, DateTime? until) =>
            until == null ? null : await db.SubscriptionPeriods.AsNoTracking().Where(x => x.UserId == userId && x.Kind == k).OrderByDescending(x => x.EndAt).Select(x => (DateTime?)x.StartAt).FirstOrDefaultAsync() ?? until.Value.AddDays(-30);
        // below the floor: only an add-on already running is shown (website from the first paid plan, API from Premium Plus)
        if ((cs.PortalAddonEnabled && (ChannelService.WebsiteAllowed(u.Plan) || acc?.PortalAddonUntil > now)) || cs.PortalPlans.GetValueOrDefault(u.Plan))
            addOns.Add(Addon("Portal", "Own portal (website)", await StartOf(SubscriptionKind.Portal, acc?.PortalAddonUntil), acc?.PortalAddonUntil, cs.PortalAddonPrepaid, "/app/my-portal", cs.PortalPlans.GetValueOrDefault(u.Plan)));
        if ((cs.ApiAddonEnabled && (ChannelService.ApiAllowed(u.Plan) || acc?.ApiAddonUntil > now)) || cs.ApiPlans.GetValueOrDefault(u.Plan))
            addOns.Add(Addon("Api", "Partner API", await StartOf(SubscriptionKind.Api, acc?.ApiAddonUntil), acc?.ApiAddonUntil, cs.ApiAddonPrepaid, "/app/partner-api", cs.ApiPlans.GetValueOrDefault(u.Plan)));
        if (bs.SubscriptionEnabled)
            addOns.Add(Addon("PriceService", "Price Insights subscription", acc?.SubscriptionStart, acc?.SubscriptionUntil, bs.SubscriptionFee, "/app/price-service", false));

        var quotes = new List<PlanQuoteDto>();
        foreach (var t in Enum.GetValues<PlanTier>().Where(t => t >= u.Plan && t != PlanTier.Basic))
            foreach (var c in new[] { BillingCycle.Yearly, BillingCycle.Monthly })
                if (await QuoteAsync(u, t, c) is { } q) quotes.Add(q);

        var history = (await db.SubscriptionPeriods.AsNoTracking().Where(x => x.UserId == userId).OrderByDescending(x => x.Id).Take(50).ToListAsync())
            .Select(p => new PeriodDto(p.Kind.ToString(), p.Kind == SubscriptionKind.Plan ? PlanRules.Name(p.Tier ?? PlanTier.Basic) : p.Kind switch
            {
                SubscriptionKind.Portal => "Own portal add-on", SubscriptionKind.Api => "Partner API add-on", _ => "Price Insights subscription",
            }, p.StartAt, p.EndAt, p.Value, p.Paid, p.Credit, p.Source, p.CreatedAt, p.Cycle.ToString(), p.FeeCredit)).ToList();
        var (feeCredit, _) = await fees.RedeemableAsync(userId, cycle);
        return new SubscriptionsDto(plan, addOns, quotes, history, grace, cycle.ToString(), feeCredit);
    }

    // ---------------- Daily: reminders, grace, expiry ----------------

    public async Task<int> RunDailyAsync(CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var grace = await GraceDaysAsync();
        var done = 0;
        var users = await db.Users.Where(u => u.Role == UserRole.Agent && u.Plan != PlanTier.Basic && u.PlanExpiresAt != null && u.PlanExpiresAt < now.AddDays(31)).ToListAsync(ct);
        foreach (var u in users)
        {
            var exp = u.PlanExpiresAt!.Value;
            var p = await db.SubscriptionPeriods.Where(x => x.UserId == u.Id && x.Kind == SubscriptionKind.Plan && x.Tier == u.Plan).OrderByDescending(x => x.EndAt).FirstOrDefaultAsync(ct);
            if (p == null)
            {
                p = new SubscriptionPeriod { UserId = u.Id, Kind = SubscriptionKind.Plan, Tier = u.Plan, StartAt = exp.AddYears(-1), EndAt = exp, Value = await PriceAsync(u.Plan), Source = "Existing plan" };
                db.SubscriptionPeriods.Add(p);
            }
            var name = PlanRules.Name(u.Plan);
            // A free trial from sign-up (30 Nov 2026) has no grace days: it ends on its date.
            var trial = p.Source == SignupInterestService.TrialSource;
            if (trial) name = $"free {name} trial";
            if (now > exp.AddDays(trial ? 0 : grace))
            {
                // Grace over: drop to Basic and pause the listings (kept, and restored when they renew).
                var listings = await db.Inventories.Where(i => i.SellerId == u.Id && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.SoldOut)).ToListAsync(ct);
                foreach (var i in listings) { i.Status = InventoryStatus.Paused; i.PausedForPlan = true; }
                u.Plan = PlanTier.Basic; u.PlanExpiresAt = null; p.ReminderStage = 9;
                await notify.NotifyAsync(u.Id, "plan.downgraded", "Your plan has ended",
                    $"Your {name}{(trial ? "" : " plan")} {(trial ? "ended" : "expired")} on {exp:dd MMM yyyy}{(trial ? "" : " and the grace period is over")}. You're now on {PlanRules.Name(PlanTier.Basic)} (buy only). {listings.Count} listing(s) are paused, not deleted: renew to bring them back.", "/app/plans", sms: true);
                done++;
            }
            else if (now > exp && p.ReminderStage < 4)
            {
                p.ReminderStage = 4;
                await notify.NotifyAsync(u.Id, "plan.expired", "Your plan has expired",
                    $"Your {name} plan expired on {exp:dd MMM yyyy}. Renew within {grace} day(s) (by {exp.AddDays(grace):dd MMM yyyy}) to keep selling; after that your listings are paused.", "/app/plans", sms: true);
                done++;
            }
            else
            {
                var daysLeft = (exp - now).TotalDays;
                if (p.Cycle == BillingCycle.Monthly && p.ReminderStage < 1) p.ReminderStage = 1; // no "30 days left" on a monthly plan
                for (var k = 0; k < PlanReminderDays.Length; k++)
                    if (daysLeft <= PlanReminderDays[k] && p.ReminderStage < k + 1)
                    {
                        p.ReminderStage = k + 1;
                        await notify.NotifyAsync(u.Id, "plan.expiring", $"Your plan ends in {Math.Max(1, (int)Math.Ceiling(daysLeft))} day(s)",
                            $"Your {name} plan ends on {exp:dd MMM yyyy}. Renew now so your listings stay live.", "/app/plans", sms: k == PlanReminderDays.Length - 1);
                        done++;
                    }
            }
        }

        // Add-ons (30 days): reminders 3 days and 1 day before, and when they end.
        var addons = await db.SubscriptionPeriods.Where(x => x.Kind != SubscriptionKind.Plan && x.EndAt > now.AddDays(-2) && x.EndAt < now.AddDays(4) && x.ReminderStage < 3).ToListAsync(ct);
        foreach (var a in addons.GroupBy(x => (x.UserId, x.Kind)).Select(g => g.OrderByDescending(x => x.EndAt).First()))
        {
            var name = a.Kind switch { SubscriptionKind.Portal => "Own portal add-on", SubscriptionKind.Api => "Partner API add-on", _ => "Price Insights subscription" };
            var left = (a.EndAt - now).TotalDays;
            var stage = left <= 0 ? 3 : left <= 1 ? 2 : 1;
            if (a.ReminderStage >= stage) continue;
            a.ReminderStage = stage;
            await notify.NotifyAsync(a.UserId, "addon.expiring", left <= 0 ? $"{name} has ended" : $"{name} ends in {Math.Ceiling(left)} day(s)",
                left <= 0 ? $"Your {name} ended on {a.EndAt:dd MMM yyyy}. Renew it to switch it back on." : $"Your {name} ends on {a.EndAt:dd MMM yyyy}. Renew to keep it running.", "/app/plans");
            done++;
        }
        await db.SaveChangesAsync(ct);
        return done;
    }
}

/// <summary>Plan and add-on reminders, grace period and expiry: every few hours.</summary>
public class SubscriptionJobs(IServiceScopeFactory scopes, ILogger<SubscriptionJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(2), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var n = await scope.ServiceProvider.GetRequiredService<Subscriptions>().RunDailyAsync(ct);
                if (n > 0) log.LogInformation("Subscriptions: {Count} reminder(s) / expiries handled", n);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Subscription job failed"); }
            try { await Task.Delay(TimeSpan.FromHours(6), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
