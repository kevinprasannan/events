using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Lowest-fare deals with the market price comparison.</summary>
[ApiController]
[Route("api/deals")]
public class DealsController(DealService deals) : ControllerBase
{
    /// <summary>For the public website. Respects the admin's public mode (off / savings only / with prices).</summary>
    [AllowAnonymous]
    [HttpGet("public")]
    public Task<PublicDealsDto> Public([FromQuery] string? market, [FromQuery] InventoryCategory? category, [FromQuery] int take = 8) =>
        deals.PublicDealsAsync(market, category, Math.Clamp(take, 1, 24));

    /// <summary>For logged-in agents: featured listings and the cheapest offer per route, priced for them.</summary>
    [Authorize]
    [HttpGet]
    public Task<List<MarketItemDto>> Portal([FromQuery] InventoryCategory? category, [FromQuery] int take = 8) =>
        deals.PortalDealsAsync(User.UserId(), category, Math.Clamp(take, 1, 24));
}

/// <summary>The seller's price-service account: billing method, wallet, pay-later bill, subscription, statement.</summary>
[ApiController]
[Authorize]
[Route("api/price-service")]
public class PriceServiceController(AppDbContext db, ServiceBilling billing) : ControllerBase
{
    [HttpGet]
    public async Task<PriceServiceDto> Get()
    {
        var me = User.UserId();
        var s = await billing.GetSettingsAsync();
        var a = await billing.AccountAsync(me);
        await db.SaveChangesAsync();
        var plan = await db.Users.Where(u => u.Id == me).Select(u => u.Plan).FirstAsync();
        var monthStart = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var month = await db.ServiceUsages.Where(u => u.UserId == me && u.CreatedAt >= monthStart).ToListAsync();
        var recent = await db.ServiceUsages.Where(u => u.UserId == me).OrderByDescending(u => u.Id).Take(50).ToListAsync();
        return new PriceServiceDto(s, a.Method, a.WalletBalance, await billing.OutstandingAsync(me), ServiceBilling.LimitOf(a, s),
            a.SubscriptionUntil, ServiceBilling.SubscriptionActive(a) ? await billing.SubscriptionChecksUsedAsync(a) : 0,
            s.PlanFreeChecks.GetValueOrDefault(plan), await billing.PlanChecksUsedAsync(me), a.AutoChecks,
            month.Count(u => u.Kind is UsageKind.AutoCheck or UsageKind.ManualCheck), month.Where(u => u.Amount > 0).Sum(u => u.Amount),
            recent.Select(UsageDto.From).ToList());
    }

    [HttpPut("method")]
    public async Task<IActionResult> Method(SetMethodRequest req)
    {
        await billing.SetMethodAsync(User.UserId(), req.Method);
        return Ok(new { message = "Payment method updated." });
    }

    [HttpPut("auto-checks")]
    public async Task<IActionResult> AutoChecks(AutoChecksRequest req)
    {
        var a = await billing.AccountAsync(User.UserId());
        a.AutoChecks = req.Enabled;
        await db.SaveChangesAsync();
        return Ok(new { message = req.Enabled ? "Automatic checks are on." : "Automatic checks are off." });
    }

    [HttpPost("subscribe")]
    public async Task<IActionResult> Subscribe(PayWithRequest req)
    {
        var until = await billing.BuySubscriptionAsync(User.UserId(), req.PayWith);
        return Ok(new { message = $"Subscribed until {until:dd MMM yyyy}." });
    }
}

/// <summary>Admin controls for deals, price APIs and seller billing.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/deals")]
public class AdminDealsController(AppDbContext db, DealSettings settings, ServiceBilling billing) : ControllerBase
{
    // ---------- Deal settings ----------

    [HttpGet("settings")]
    public async Task<IActionResult> Get() => Ok(new { settings = await settings.GetAsync(), providers = Array.Empty<object>(), apiCategories = Array.Empty<string>(), callsToday = 0 });

    [HttpPut("settings")]
    public async Task<IActionResult> Save(DealSettingsDto s)
    {
        await settings.SaveAsync(s);
        return Ok(new { message = "Deal settings saved." });
    }

    [HttpGet("billing")]
    public Task<BillingSettingsDto> Billing() => billing.GetSettingsAsync();

    [HttpPut("billing")]
    public async Task<IActionResult> SaveBilling(BillingSettingsDto s)
    {
        await billing.SaveSettingsAsync(s);
        return Ok(new { message = "Billing settings saved." });
    }

    [HttpGet("accounts")]
    public async Task<List<SellerAccountRow>> Accounts()
    {
        var s = await billing.GetSettingsAsync();
        var monthStart = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var accounts = await db.SellerAccounts.AsNoTracking().Include(a => a.User).ToListAsync();
        var usage = await db.ServiceUsages.AsNoTracking().Select(u => new { u.UserId, u.Kind, u.Amount, u.Method, u.Settled, u.CreatedAt }).ToListAsync();
        return accounts.Select(a =>
        {
            var mine = usage.Where(u => u.UserId == a.UserId).ToList();
            return new SellerAccountRow(a.UserId, a.User.AgencyName, a.User.Plan, a.Method, a.WalletBalance,
                mine.Where(u => u.Method == BillingMethod.PayLater && !u.Settled).Sum(u => u.Amount), ServiceBilling.LimitOf(a, s), a.SubscriptionUntil,
                mine.Count(u => u.CreatedAt >= monthStart && u.Kind is UsageKind.AutoCheck or UsageKind.ManualCheck),
                mine.Where(u => u.CreatedAt >= monthStart && u.Amount > 0).Sum(u => u.Amount), mine.Where(u => u.Amount > 0).Sum(u => u.Amount));
        }).OrderByDescending(r => r.SpentThisMonth).ThenBy(r => r.AgencyName).ToList();
    }

    [HttpGet("accounts/{userId:int}/usage")]
    public async Task<List<UsageDto>> AccountUsage(int userId) =>
        (await db.ServiceUsages.AsNoTracking().Where(u => u.UserId == userId).OrderByDescending(u => u.Id).Take(200).ToListAsync()).Select(UsageDto.From).ToList();

    /// <summary>Credit/debit a seller's wallet and/or set their own pay-later limit.</summary>
    [HttpPost("accounts/{userId:int}/adjust")]
    public async Task<IActionResult> Adjust(int userId, AdjustRequest r)
    {
        if (!await db.Users.AnyAsync(u => u.Id == userId)) throw new AppException("Not found", 404);
        if (r.Amount != 0) await billing.AdjustAsync(userId, r.Amount, r.Note ?? "");
        if (r.PayLaterLimit.HasValue || r.ClearLimit)
        {
            if (r.PayLaterLimit < 0) throw new AppException("The limit can't be negative.");
            var a = await billing.AccountAsync(userId);
            a.PayLaterLimit = r.ClearLimit ? null : r.PayLaterLimit;
            await db.SaveChangesAsync();
        }
        return Ok(new { message = "Seller account updated." });
    }
}
