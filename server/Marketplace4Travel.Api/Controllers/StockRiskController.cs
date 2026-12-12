using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>A seller's stock risk report: what will go unsold before its date, the money at risk, and price suggestions / auto-pricing.</summary>
[ApiController]
[Authorize]
[Route("api/stock-risk")]
public class StockRiskController(AppDbContext db, StockRisk risk) : ControllerBase
{
    [HttpGet]
    public Task<RiskReportDto> Mine() => risk.ReportAsync(User.UserId());

    private async Task<Inventory> Own(int id) =>
        await db.Inventories.Include(i => i.Rates).FirstOrDefaultAsync(i => i.Id == id && i.SellerId == User.UserId() && i.SourceInventoryId == null)
        ?? throw new AppException("Not found", 404);

    /// <summary>Applies the suggested change (or the % given) to the seller's own price.</summary>
    [HttpPost("{id:int}/apply")]
    public async Task<RiskRowDto?> Apply(int id, ApplyPriceRequest req)
    {
        var inv = await Own(id);
        var s = await risk.GetSettingsAsync();
        var pct = req.Percent ?? (await risk.AnalyseAsync(inv, s))?.SuggestedPercent ?? 0;
        if (pct == 0) throw new AppException("There is no price change to apply.");
        await risk.ApplyAsync(inv, pct, "manual");
        return await risk.AnalyseAsync(inv, s);
    }

    [HttpPut("{id:int}/auto")]
    public async Task<RiskRowDto?> Auto(int id, AutoPricingRequest req)
    {
        var inv = await Own(id);
        await risk.SetAutoAsync(inv, req);
        return await risk.AnalyseAsync(inv, await risk.GetSettingsAsync());
    }
}

/// <summary>Admin: platform-wide stock risk and the auto-pricing settings.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/stock-risk")]
public class AdminStockRiskController(StockRisk risk) : ControllerBase
{
    [HttpGet]
    public Task<RiskReportDto> All() => risk.ReportAsync(null);

    /// <summary>Runs auto-pricing now instead of waiting for the hourly job.</summary>
    [HttpPost("run")]
    public async Task<object> Run(CancellationToken ct) => new { changed = await risk.RunAutoAsync(ct) };

    [HttpPut("settings")]
    public async Task<RiskSettingsDto> Save(RiskSettingsDto s)
    {
        await risk.SaveSettingsAsync(s);
        return await risk.GetSettingsAsync();
    }
}
