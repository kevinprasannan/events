using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Payments &amp; payouts made easier (owner, 28 Nov 2026: "screen difficult, if someone tried, pending also not getting information on
/// notification, also screen important goes last"): the page opens with what needs action (payouts due, payments started but not finished,
/// failed ones, manual payments waiting for MP4) and the settings go last; a payment started on MP4's gateway and not finished after
/// N minutes (default 15), or one that failed, is announced once: the payer (bell + email: what to do, where to try again; "if money was
/// deducted...") and MP4 admins (bell; email by the email guard, in the admin digest unless switched to "at once").
/// Settings `SiteSettings payattempt.settings` (minutes, alert payer, alert admins); progress `payattempt.last` (the last payment id handled).
/// </summary>
public class PaymentAttemptSettings
{
    public bool Enabled { get; set; } = true;
    public int Minutes { get; set; } = 15;
    public bool AlertPayer { get; set; } = true;
    public bool AlertAdmins { get; set; } = true;
    /// <summary>Ask the gateway about unfinished payments by itself every 5 minutes, and complete the paid ones (`PaymentRecheckJob`).</summary>
    public bool AutoCheck { get; set; } = true;
    /// <summary>How far back the automatic check looks (hours, 1–72).</summary>
    public int AutoCheckHours { get; set; } = 24;
}
public record PaymentMoney(string Currency, decimal Amount, int Count);
public record PaymentSummary(int PayoutsDue, List<PaymentMoney> PayoutsDueAmounts, int NotCompleted, int FailedWeek, int PaidToday, List<PaymentMoney> PaidTodayAmounts,
    int ManualNeedsMp4, PaymentAttemptSettings Settings);

public class PaymentAttemptService(AppDbContext db, NotificationService notify)
{
    private const string Key = "payattempt.settings", LastKey = "payattempt.last";

    public async Task<PaymentAttemptSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        try { return raw == null ? new() : Json.Deserialize<PaymentAttemptSettings>(raw) ?? new(); } catch { return new(); }
    }
    public async Task SaveAsync(PaymentAttemptSettings s)
    {
        s.Minutes = Math.Clamp(s.Minutes, 5, 1440);
        s.AutoCheckHours = Math.Clamp(s.AutoCheckHours, 1, 72);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key });
        row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
    }

    public static string What(Payment p) => p.Purpose switch
    {
        PaymentPurpose.PlanUpgrade => $"the {(p.PlanTier is { } t ? PlanRules.Name(t) : "")} plan".Replace("the  plan", "a plan"),
        PaymentPurpose.CreditSettlement => "a credit-account payment",
        PaymentPurpose.BookingPayment => $"booking {p.Booking?.Reference}".TrimEnd(),
        PaymentPurpose.WalletTopUp => "a Wallet & Services top-up",
        PaymentPurpose.ServiceBill => "a Wallet & Services bill",
        PaymentPurpose.PortalOrder => "a website order",
        PaymentPurpose.TicketResale => "a resale ticket",
        PaymentPurpose.PlatformBill => "a platform-fee bill",
        PaymentPurpose.AdCampaign => "an advertising campaign",
        _ => "a payment",
    };
    private static string RetryLink(Payment p) => p.Purpose switch
    {
        PaymentPurpose.PlanUpgrade => "/app/plans",
        PaymentPurpose.PlatformBill => "/app/platform-fees",
        PaymentPurpose.BookingPayment => p.BookingId != null ? $"/app/trips?booking={p.BookingId}" : "/app/trips",
        PaymentPurpose.CreditSettlement => "/app/payments",
        PaymentPurpose.WalletTopUp or PaymentPurpose.ServiceBill => "/app/price-service",
        PaymentPurpose.AdCampaign => "/ads",
        _ => "/app/payments",
    };

    /// <summary>Announces each payment that was started and not finished after the minutes, or that failed, once (in id order).</summary>
    public async Task<int> RunAsync(DateTime? at = null)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return 0;
        var now = at ?? DateTime.UtcNow;
        var lastRow = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == LastKey);
        // First run: start from now (no alerts about old history).
        if (lastRow == null)
        {
            var max = await db.Payments.MaxAsync(p => (int?)p.Id) ?? 0;
            db.SiteSettings.Add(new SiteSetting { Key = LastKey, Value = max.ToString() });
            await db.SaveChangesAsync();
            return 0;
        }
        var last = int.TryParse(lastRow.Value, out var l) ? l : 0;
        var cutoff = now.AddMinutes(-s.Minutes);
        var list = await db.Payments.Include(p => p.User).Include(p => p.Booking).Where(p => p.Id > last).OrderBy(p => p.Id).Take(200).ToListAsync();
        var n = 0;
        foreach (var p in list)
        {
            // A newer payment still within its minutes (and not failed yet): stop here, look again next time.
            if (p.Status == PaymentStatus.Created && p.CreatedAt > cutoff) break;
            last = p.Id;
            if (p.Status == PaymentStatus.Paid || p.User.Role == UserRole.Admin) continue;
            // Paid into a seller's own gateway: not MP4's money, the seller sees it.
            if (p.SellerGatewayId != null) continue;
            var what = What(p);
            var amount = $"{p.Currency} {p.Amount:N2}";
            var when = AgencyTime.Format(p.CreatedAt, "Asia/Kolkata", "dd MMM yyyy, HH:mm");
            var failed = p.Status == PaymentStatus.Failed;
            var reason = failed ? (string.IsNullOrWhiteSpace(p.FailureReason) ? "failed" : p.FailureReason!) : $"not finished after {s.Minutes} minutes";
            if (s.AlertPayer && !(failed && p.FailureReason == "Cancelled"))
                await notify.NotifyAsync(p.UserId, "payment.incomplete", "Your payment didn't go through",
                    $"Your payment of {amount} for {what} (started {when} India time) {(failed ? "failed" : "was not completed")}. Nothing is marked paid. You can try again. If money was taken from your account, it is either confirmed here automatically within a few minutes or returned by your bank; contact support with order {p.GatewayOrderId} if it isn't.",
                    RetryLink(p), facts: [new("Amount", amount), new("For", what), new("Order", p.GatewayOrderId)]);
            if (s.AlertAdmins)
                await notify.NotifyAdminsAsync("payment.attempt", $"Payment not completed: {p.User.AgencyName}",
                    $"{p.User.AgencyName} tried to pay {amount} for {what} on {when} (India time): {reason}. Order {p.GatewayOrderId} ({p.Provider}).", "/admin/payments?tab=attempts");
            n++;
        }
        lastRow.Value = last.ToString();
        await db.SaveChangesAsync();
        return n;
    }

    public async Task<PaymentSummary> SummaryAsync()
    {
        var s = await SettingsAsync();
        var now = DateTime.UtcNow;
        var due = await db.Payments.Where(p => p.PayoutStatus == PayoutStatus.Pending).GroupBy(p => p.Currency)
            .Select(g => new PaymentMoney(g.Key, g.Sum(x => x.Amount), g.Count())).ToListAsync();
        var since = now.AddDays(-7);
        var cutoff = now.AddMinutes(-Math.Min(s.Minutes, 15));
        var notDone = await db.Payments.CountAsync(p => p.Status == PaymentStatus.Created && p.CreatedAt >= since && p.CreatedAt <= cutoff);
        var failed = await db.Payments.CountAsync(p => p.Status == PaymentStatus.Failed && p.CreatedAt >= since);
        var today = now.Date;
        var paid = await db.Payments.Where(p => p.Status == PaymentStatus.Paid && p.PaidAt >= today).GroupBy(p => p.Currency)
            .Select(g => new PaymentMoney(g.Key, g.Sum(x => x.Amount), g.Count())).ToListAsync();
        var manual = await db.PaymentClaims.CountAsync(c => c.Status == PaymentClaimStatus.Disputed);
        return new PaymentSummary(due.Sum(x => x.Count), due, notDone, failed, paid.Sum(x => x.Count), paid, manual, s);
    }
}

/// <summary>Every 5 minutes (once-only job).</summary>
public class PaymentAttemptJob(IServiceScopeFactory scopes, ILogger<PaymentAttemptJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(50), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<PaymentAttemptService>().RunAsync(); }
            catch (Exception ex) { log.LogWarning(ex, "Payment attempt alerts failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/payments")]
public class PaymentAttemptController(PaymentAttemptService svc) : ControllerBase
{
    [HttpGet("summary")] public Task<PaymentSummary> Summary() => svc.SummaryAsync();
    [HttpPut("attempt-settings")] public async Task<PaymentAttemptSettings> Save(PaymentAttemptSettings s) { await svc.SaveAsync(s); return await svc.SettingsAsync(); }
    /// <summary>Runs the alerts now, as of a time (tests).</summary>
    [HttpPost("attempts/run")] public async Task<IActionResult> Run([FromQuery] DateTime? at) => Ok(new { alerted = await svc.RunAsync(at?.ToUniversalTime()) });
}
