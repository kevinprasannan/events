using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>A seller connects their own Razorpay / Paytm account (live as soon as the keys test fine) and their payment link.</summary>
[ApiController]
[Authorize]
[Route("api/account/payments")]
public class SellerPaymentsController(SellerGateways gateways) : ControllerBase
{
    [HttpGet]
    public Task<SellerPaymentsDto> Get() => gateways.GetAsync(User.UserId());

    [HttpPut("link")]
    public async Task<SellerPaymentsDto> Link(PaymentLinkRequest req)
    {
        User.BlockWhenSwitched("change the agency's payment link");
        await gateways.SetPaymentLinkAsync(User.UserId(), req.Link);
        return await gateways.GetAsync(User.UserId());
    }

    [HttpPost("gateways")]
    public async Task<SellerGatewayDto> Add(SellerGatewaySave req) { User.BlockWhenSwitched("connect a payment gateway"); return gateways.ToDto(await gateways.SaveAsync(User.UserId(), null, req)); }

    [HttpPut("gateways/{id:int}")]
    public async Task<SellerGatewayDto> Update(int id, SellerGatewaySave req) { User.BlockWhenSwitched("change a payment gateway"); return gateways.ToDto(await gateways.SaveAsync(User.UserId(), id, req)); }

    [HttpDelete("gateways/{id:int}")]
    public async Task<IActionResult> Delete(int id)
    {
        User.BlockWhenSwitched("remove a payment gateway");
        await gateways.DeleteAsync(User.UserId(), id);
        return NoContent();
    }
}

/// <summary>Admin: every seller's connected gateway, switch any off (or back on), and the platform-wide switch.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/seller-gateways")]
public class AdminSellerGatewaysController(AppDbContext db, SellerGateways gateways, NotificationService notify) : ControllerBase
{
    public record SettingsDto(bool Allowed);

    [HttpGet]
    public async Task<object> List()
    {
        var rows = await db.SellerGateways.AsNoTracking().Include(g => g.User).OrderByDescending(g => g.Id).Take(500).ToListAsync();
        return new
        {
            allowed = await gateways.AllowedAsync(),
            gateways = rows.Select(g => new AdminSellerGatewayDto(g.Id, AgentSummary.From(g.User), g.Provider, g.KeyId, g.Live, g.Status, g.LastError, g.VerifiedAt, g.CreatedAt)),
        };
    }

    [HttpPut("settings")]
    public async Task<SettingsDto> Settings(SettingsDto s)
    {
        await gateways.SetAllowedAsync(s.Allowed);
        return new SettingsDto(await gateways.AllowedAsync());
    }

    [HttpPost("{id:int}/disable")]
    public async Task<IActionResult> Disable(int id, BookingActionRequest req)
    {
        var g = await db.SellerGateways.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        g.Status = SellerGatewayStatus.DisabledByAdmin;
        g.LastError = string.IsNullOrWhiteSpace(req.Note) ? "Switched off by the platform" : req.Note.Trim();
        await notify.NotifyAsync(g.UserId, "gateway.disabled", "Your payment gateway was switched off",
            $"Your {g.Provider} account ({g.KeyId}) can't take booking payments right now. {g.LastError}. Please contact support.", "/app/receive-payments");
        await db.SaveChangesAsync();
        return NoContent();
    }

    [HttpPost("{id:int}/enable")]
    public async Task<IActionResult> Enable(int id, [FromServices] GatewayClient client)
    {
        var g = await db.SellerGateways.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        var error = await client.TestAsync(gateways.Credentials(g));
        g.Status = error == null ? SellerGatewayStatus.Active : SellerGatewayStatus.Failed;
        g.LastError = error; if (error == null) g.VerifiedAt = DateTime.UtcNow;
        if (error == null)
            await notify.NotifyAsync(g.UserId, "gateway.enabled", "Your payment gateway is live again", $"Buyers can pay you through {g.Provider} again.", "/app/receive-payments");
        await db.SaveChangesAsync();
        return error == null ? NoContent() : throw new AppException($"The keys didn't pass the test: {error}");
    }
}
