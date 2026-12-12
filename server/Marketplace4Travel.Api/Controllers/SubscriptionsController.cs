using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>The agent's plan and add-ons: status, expiry, day-based upgrade quotes and history.</summary>
[ApiController]
[Authorize]
[Route("api/subscriptions")]
public class SubscriptionsController(AppDbContext db, Subscriptions subs, NotificationService notify) : ControllerBase
{
    [HttpGet]
    public Task<SubscriptionsDto> Mine() => subs.GetAsync(User.UserId());

    public record UpgradeRequest(PlanTier Plan, BillingCycle Cycle = BillingCycle.Yearly);

    /// <summary>When the unused days cover the new plan in full, it is applied without a payment.</summary>
    [HttpPost("upgrade-with-credit")]
    public async Task<SubscriptionsDto> UpgradeWithCredit(UpgradeRequest r)
    {
        var u = await db.Users.FirstAsync(x => x.Id == User.UserId());
        var q = await subs.QuoteAsync(u, r.Plan, r.Cycle) ?? throw new AppException("This plan can't be bought online.");
        if (q.PayNow > 0) throw new AppException($"Pay {q.PayNow:N2} to move to {q.Name}.");
        var by = q.FeeCredit > 0 && q.FeeCredit >= q.Credit ? "your paid platform fees" : q.FeeCredit > 0 ? "unused days and your paid platform fees" : "unused days";
        await subs.ApplyPlanAsync(u, r.Plan, 0, null, $"Covered by {by}", r.Cycle);
        await notify.NotifyAsync(u.Id, "plan.approved", $"You're now on {q.Name}", $"Your credit ({by}) covered the price. {q.Name} is active until {u.PlanExpiresAt:dd MMM yyyy}.", "/app/plans");
        await db.SaveChangesAsync();
        return await subs.GetAsync(u.Id);
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/subscriptions")]
public class AdminSubscriptionsController(Subscriptions subs) : ControllerBase
{
    public record SettingsDto(int GraceDays);

    [HttpGet("settings")]
    public async Task<SettingsDto> Get() => new(await subs.GraceDaysAsync());

    [HttpPut("settings")]
    public async Task<SettingsDto> Save(SettingsDto s) { await subs.SetGraceDaysAsync(s.GraceDays); return new(await subs.GraceDaysAsync()); }

    /// <summary>Runs reminders / grace / expiry now instead of waiting for the job.</summary>
    [HttpPost("run")]
    public async Task<object> Run(CancellationToken ct) => new { handled = await subs.RunDailyAsync(ct) };
}
