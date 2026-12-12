using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// "Check with Razorpay" (owner, 28 Nov 2026: "pending callback response will automatically process? manual status change there?" → "yes build
/// the check with razorpay button"). A payment whose browser never came back (tab closed, network lost) and whose webhook didn't arrive stays
/// "not finished" although the gateway has the money. This asks the gateway itself about the order (Razorpay `GET /v1/orders/{id}/payments`,
/// Paytm order status) and, when it was paid in full, completes it exactly like /verify and the webhook do (`PaymentFulfilment.MarkPaidAsync`,
/// safe to repeat). Admin → Payments &amp; payouts → "Didn't go through" / "All payments": a "Check with …" button per unfinished payment;
/// `PaymentRecheckJob` (once-only, every 5 min) checks unfinished payments of the last N hours by itself (`PaymentAttemptSettings.AutoCheck`).
/// A booking already cancelled ("Not paid in time") that turns out paid stays cancelled: admins get `refund.due` to refund it at the gateway.
/// </summary>
public record PaymentCheckResult(bool Paid, string Status, string Message, PaymentDto Payment);

public class PaymentRecheckService(AppDbContext db, PaymentGateway gateway, GatewayClient client, SellerGateways sellerGateways, PaymentFulfilment fulfilment,
    NotificationService notify, ILogger<PaymentRecheckService> log)
{
    /// <summary>Asks the gateway about one payment and completes it when paid. Throws AppException when the gateway can't be asked.</summary>
    public async Task<(bool Paid, string Status)> CheckAsync(Payment p, string by)
    {
        if (p.Status == PaymentStatus.Paid) return (true, "Already paid.");
        if (string.IsNullOrWhiteSpace(p.GatewayOrderId)) return (false, "This payment never reached the gateway (no order).");
        GatewayCredentials creds;
        if (p.SellerGatewayId != null)
        {
            var g = await db.SellerGateways.FirstOrDefaultAsync(x => x.Id == p.SellerGatewayId) ?? throw new AppException("The seller's gateway was removed, so it can't be asked.");
            creds = sellerGateways.Credentials(g);
        }
        else
        {
            if (!gateway.Enabled) throw new AppException($"{Brand.Name}'s gateway is not set up (Keys & Gateways).");
            creds = gateway.Credentials;
            // The order was made on another gateway than the one set up now (e.g. Paytm then Razorpay): it can't be asked.
            if (!string.IsNullOrEmpty(p.Provider) && !p.Provider.Equals(creds.Provider, StringComparison.OrdinalIgnoreCase))
                return (false, $"This order was made on {p.Provider}; {Brand.Name}'s gateway is now {creds.Provider}. Check it in the {p.Provider} dashboard.");
        }
        var minor = (long)Math.Round(p.Amount * 100m);
        var (paidId, status) = await client.CheckOrderAsync(creds, p.GatewayOrderId, minor);
        if (paidId == null) return (false, status);

        await fulfilment.MarkPaidAsync(p, paidId);
        p.FailureReason = null;
        await db.SaveChangesAsync();
        log.LogInformation("Payment {Id} completed by a gateway check ({By}): {PaidId}", p.Id, by, paidId);
        await notify.NotifyAdminsAsync("payment.recheck", "Payment completed by a gateway check",
            $"{await db.Users.Where(u => u.Id == p.UserId).Select(u => u.AgencyName).FirstAsync()} paid {p.Currency} {p.Amount:N2} for {PaymentAttemptService.What(p)}; the browser didn't come back, so it was completed by {by} ({paidId}).",
            "/admin/payments?tab=all");

        // Paid after the booking was already cancelled for not paying in time: the money must go back.
        if (p.BookingId is { } bid && await db.Bookings.Where(b => b.Id == bid).Select(b => new { b.Status, b.Reference }).FirstOrDefaultAsync() is { } bk
            && bk.Status is BookingStatus.Cancelled or BookingStatus.Rejected)
        {
            await notify.NotifyAdminsAsync("refund.due", "Refund due: paid after the booking was cancelled",
                $"Booking {bk.Reference} was {bk.Status.ToString().ToLowerInvariant()} before its payment of {p.Currency} {p.Amount:N2} arrived ({paidId}). Refund it in the {creds.Provider} dashboard{(p.SellerGatewayId != null ? " (the seller's own account: ask the seller)" : "")}.",
                "/admin/payments?tab=all");
            await db.SaveChangesAsync();
            return (true, $"{status} The booking {bk.Reference} was already {bk.Status.ToString().ToLowerInvariant()}: refund due (admins alerted).");
        }
        return (true, status);
    }

    /// <summary>Checks unfinished payments of the last hours by itself (every 5 minutes). Returns how many were completed.</summary>
    public async Task<int> RunAsync(DateTime? at = null)
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key == "payattempt.settings").Select(x => x.Value).FirstOrDefaultAsync();
        PaymentAttemptSettings set;
        try { set = s == null ? new() : Json.Deserialize<PaymentAttemptSettings>(s) ?? new(); } catch { set = new(); }
        if (!set.AutoCheck) return 0;
        var now = at ?? DateTime.UtcNow;
        var from = now.AddHours(-Math.Clamp(set.AutoCheckHours, 1, 72));
        var to = now.AddMinutes(-3); // give the browser its chance first
        var list = await db.Payments.Where(p => p.Status != PaymentStatus.Paid && p.CreatedAt >= from && p.CreatedAt <= to
                && (p.Provider == "Razorpay" || p.Provider == "Paytm") && p.GatewayOrderId != "")
            .OrderByDescending(p => p.Id).Take(40).ToListAsync();
        // Older ones less often: within the first hour every run, after that roughly every 30 minutes.
        var minute = now.Minute;
        var n = 0;
        foreach (var p in list)
        {
            if (now - p.CreatedAt > TimeSpan.FromHours(1) && minute % 30 >= 5) continue;
            try { if ((await CheckAsync(p, "the automatic check")).Paid) n++; }
            catch (Exception ex) { log.LogWarning(ex, "Gateway check of payment {Id} failed", p.Id); }
        }
        return n;
    }
}

/// <summary>Every 5 minutes (once-only job).</summary>
public class PaymentRecheckJob(IServiceScopeFactory scopes, ILogger<PaymentRecheckJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(40), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var n = await scope.ServiceProvider.GetRequiredService<PaymentRecheckService>().RunAsync();
                if (n > 0) log.LogInformation("Completed {Count} payment(s) by a gateway check", n);
            }
            catch (Exception ex) { log.LogWarning(ex, "Payment gateway checks failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/payments")]
public class PaymentRecheckController(AppDbContext db, PaymentRecheckService svc) : ControllerBase
{
    /// <summary>"Check with Razorpay": asks the gateway about this payment and completes it when it was paid.</summary>
    [HttpPost("{id:int}/check")]
    public async Task<PaymentCheckResult> Check(int id)
    {
        var p = await db.Payments.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        var (paid, status) = await svc.CheckAsync(p, $"admin #{User.UserId()}");
        var dto = PaymentDto.From(await db.Payments.Include(x => x.User).Include(x => x.Connection).ThenInclude(c => c!.Seller)
            .Include(x => x.Booking).ThenInclude(b => b!.Seller).FirstAsync(x => x.Id == id));
        return new(paid, status, paid ? $"Paid: completed now. {status}" : $"Not paid. {status}", dto);
    }

    /// <summary>Runs the automatic check now, as of a time (tests).</summary>
    [HttpPost("check/run")]
    public async Task<IActionResult> Run([FromQuery] DateTime? at) => Ok(new { completed = await svc.RunAsync(at?.ToUniversalTime()) });
}
