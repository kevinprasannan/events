using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>A seller's platform fees and monthly bills.</summary>
[ApiController]
[Authorize]
[Route("api/platform-fees")]
public class PlatformFeesController(AppDbContext db, PlatformFees fees) : ControllerBase
{
    [HttpGet]
    public Task<PlatformFeeSummaryDto> Mine() => fees.SummaryAsync(User.UserId());

    public record FeeFromBuyerRequest(bool FromBuyer);

    /// <summary>Supplier: collect the platform fee from buyers (a separate line on the booking) by default; each listing can override it.</summary>
    [HttpPut("collect-from-buyer")]
    public async Task<IActionResult> CollectFromBuyer(FeeFromBuyerRequest r)
    {
        await fees.SetFeeFromBuyerAsync(User.UserId(), r.FromBuyer);
        return Ok(new { message = r.FromBuyer ? "Buyers now pay the platform fee on your listings (unless a listing says otherwise)." : "You pay the platform fee on your listings (unless a listing says otherwise)." });
    }

    public record BillDetailDto(PlatformBillDto Bill, List<PlatformFeeDto> Fees);

    [HttpGet("bills/{id:int}")]
    public async Task<BillDetailDto> Bill(int id)
    {
        var me = User.UserId();
        var b = await db.PlatformBills.AsNoTracking().Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == id && (x.SellerId == me || User.IsInRole(nameof(UserRole.Admin))))
                ?? throw new AppException("Bill not found.", 404);
        var rows = await db.PlatformFees.AsNoTracking().Include(f => f.Booking).ThenInclude(x => x.Inventory).Include(f => f.Booking).ThenInclude(x => x.Buyer).Include(f => f.Bill)
            .Where(f => f.BillId == id).OrderBy(f => f.ChargedAt).ToListAsync();
        return new BillDetailDto(PlatformFees.ToDto(b), rows.Select(PlatformFees.ToDto).ToList());
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/platform-fees")]
public class AdminPlatformFeesController(AppDbContext db, PlatformFees fees) : ControllerBase
{
    [HttpGet]
    public Task<AdminFeeOverviewDto> Overview() => fees.OverviewAsync();

    [HttpGet("settings")]
    public Task<PlatformFeeSettingsDto> Settings() => fees.GetSettingsAsync();

    [HttpPut("settings")]
    public Task<PlatformFeeSettingsDto> SaveSettings(PlatformFeeSettingsDto s) => fees.SaveSettingsAsync(s);

    /// <summary>Charges new sales, bills unbilled fees (this month too when asked) and runs overdue notices now.</summary>
    [HttpPost("run")]
    public async Task<FeeRunResult> Run([FromQuery] bool includeCurrentMonth = false)
    {
        var (c, r) = await fees.SyncAsync();
        var b = await fees.RunBillingAsync(includeCurrentMonth);
        var (o, p) = await fees.RunOverdueAsync();
        return new FeeRunResult(c, r, b, o, p);
    }

    public record BillAction(string? Reference, string? Note);

    [HttpPost("bills/{id:int}/mark-paid")]
    public async Task<PlatformBillDto> MarkPaid(int id, BillAction req)
    {
        var b = await db.PlatformBills.Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Bill not found.", 404);
        if (string.IsNullOrWhiteSpace(req.Reference)) throw new AppException("Enter the payment reference (UTR / cheque / transaction number).");
        if (await HttpContext.RequestServices.GetRequiredService<AutoRenewService>().FeesOnlineOnlyAsync())
            throw new AppException("Fees are collected through the payment gateway only (Admin → Payments → Collection). Waive the bill instead if needed.");
        await fees.MarkPaidAsync(b, "Offline (admin)", req.Reference.Trim(), note: req.Note?.Trim());
        await db.SaveChangesAsync();
        return PlatformFees.ToDto(b);
    }

    [HttpPost("bills/{id:int}/waive")]
    public async Task<PlatformBillDto> Waive(int id, BillAction req)
    {
        var b = await db.PlatformBills.Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Bill not found.", 404);
        if (string.IsNullOrWhiteSpace(req.Note)) throw new AppException("Give a reason for waiving the bill.");
        await fees.MarkPaidAsync(b, "Waived (admin)", null, waived: true, note: req.Note.Trim());
        await db.SaveChangesAsync();
        return PlatformFees.ToDto(b);
    }
}
