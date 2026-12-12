using System.Text.Json;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/payments")]
public class PaymentsController(AppDbContext db, PaymentGateway gateway, PaymentFulfilment fulfilment, GatewayClient client, SellerGateways sellerGateways, Subscriptions subscriptions, ILogger<PaymentsController> logger) : ControllerBase
{
    [AllowAnonymous]
    [HttpGet("config")]
    public async Task<IActionResult> Config([FromServices] AutoRenewService renew)
    {
        var s = await renew.GetSettingsAsync();
        return Ok(new { enabled = gateway.Enabled, provider = gateway.Provider, keyId = gateway.PublicKey,
            plansOnlineOnly = gateway.Enabled && s.PlansOnlineOnly, feesOnlineOnly = gateway.Enabled && s.FeesOnlineOnly, autoRenew = gateway.Enabled && s.AutoRenew && renew.CanAutoRenew });
    }

    // ---------- Auto-renew (plans) ----------

    [HttpGet("autorenew")]
    public async Task<IActionResult> AutoRenew([FromServices] AutoRenewService renew) => Ok(new { current = await renew.MineAsync(User.UserId()) });

    [HttpPost("autorenew/start")]
    public async Task<AutoRenewStartDto> StartAutoRenew([FromServices] AutoRenewService renew)
    {
        User.BlockWhenSwitched("set up auto-renew");
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        return await renew.StartAsync(me);
    }

    public record AutoRenewConfirm(string SubscriptionId, string? PaymentId, string? Signature);

    /// <summary>The browser came back from the gateway's mandate checkout. Razorpay: signature = HMAC(payment_id|subscription_id).</summary>
    [HttpPost("autorenew/confirm")]
    public async Task<IActionResult> ConfirmAutoRenew(AutoRenewConfirm r, [FromServices] AutoRenewService renew)
    {
        var a = await db.AutoRenewals.FirstOrDefaultAsync(x => x.GatewaySubscriptionId == r.SubscriptionId && x.UserId == User.UserId()) ?? throw new AppException("Not found", 404);
        var ok = a.Provider == "Simulated" ? r.Signature == PaymentGateway.SimulatedSignature
            : r.PaymentId != null && r.Signature != null && GatewayClient.VerifyRazorpayWebhook(gateway.Credentials.Secret, $"{r.PaymentId}|{r.SubscriptionId}", r.Signature);
        if (!ok) throw new AppException("We couldn't confirm the mandate with the gateway.");
        await renew.ActivateAsync(r.SubscriptionId);
        return Ok(new { current = await renew.MineAsync(User.UserId()) });
    }

    [HttpPost("autorenew/cancel")]
    public async Task<IActionResult> CancelAutoRenew([FromServices] AutoRenewService renew)
    {
        User.BlockWhenSwitched("change auto-renew");
        await renew.CancelAsync(User.UserId());
        return Ok(new { message = "Auto-renew is off." });
    }

    [HttpGet("mine")]
    public async Task<ActionResult<List<PaymentDto>>> Mine()
    {
        var me = User.UserId();
        var list = await db.Payments.Include(p => p.User).Include(p => p.Connection).ThenInclude(c => c!.Seller)
            .Include(p => p.Booking).ThenInclude(b => b!.Seller)
            .Where(p => p.UserId == me).OrderByDescending(p => p.Id).Take(100).ToListAsync();
        return list.Select(PaymentDto.From).ToList();
    }

    /// <summary>Starts an online plan purchase at the admin-set yearly price.</summary>
    [HttpPost("plan-checkout")]
    public async Task<ActionResult<CheckoutDto>> PlanCheckout(PlanCheckoutRequest req)
    {
        EnsureEnabled();
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var quote = await subscriptions.QuoteAsync(me, req.Plan, req.Cycle)
                    ?? throw new AppException(req.Plan < me.Plan ? "Online payment is for upgrades or renewals. Contact support to move to a lower plan."
                        : req.Cycle == BillingCycle.Monthly ? "This plan is sold yearly only." : "This plan's price has not been set yet. Use offline payment or contact support.");
        if (quote.PayNow <= 0) throw new AppException("Your credit covers this plan in full. Use 'Upgrade with credit'.");
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.PlanUpgrade, Amount = quote.PayNow, PlanTier = req.Plan, PlanCycle = req.Cycle };
        var term = req.Cycle == BillingCycle.Monthly ? "1 month" : "1 year";
        return await StartCheckout(payment, me, quote.Credit > 0 ? $"{PlanRules.Name(req.Plan)} plan · {term} (less {quote.Credit:N0} credit)" : $"{PlanRules.Name(req.Plan)} plan · {term}");
    }

    /// <summary>Seller pays a monthly platform-fee bill.</summary>
    [HttpPost("platform-bill-checkout")]
    public async Task<ActionResult<CheckoutDto>> PlatformBillCheckout(PlatformBillCheckoutRequest req)
    {
        EnsureEnabled();
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var bill = await db.PlatformBills.FirstOrDefaultAsync(b => b.Id == req.BillId && b.SellerId == me.Id) ?? throw new AppException("Bill not found.", 404);
        if (bill.Status is not (PlatformBillStatus.Open or PlatformBillStatus.Overdue) || bill.Amount <= 0) throw new AppException("This bill has nothing to pay.");
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.PlatformBill, Amount = bill.Amount, PlatformBillId = bill.Id };
        return await StartCheckout(payment, me, $"Platform fees {bill.Number}");
    }

    /// <summary>Buyer pays part or all of their outstanding credit with a seller, for the bookings it picks (else oldest due first); on a Top-up /
    /// Both account anything more is top-up balance (3 Dec 2026). The seller's own gateway first, else MP4's (INR).</summary>
    [HttpPost("settlement-checkout")]
    public async Task<ActionResult<CheckoutDto>> SettlementCheckout(SettlementCheckoutRequest req)
    {
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var conn = await db.Connections.Include(c => c.Seller).FirstOrDefaultAsync(c => c.Id == req.ConnectionId && c.BuyerId == me.Id)
                   ?? throw new AppException("Not found", 404);
        if (req.Amount <= 0) throw new AppException("Enter an amount greater than zero.");
        if (req.Amount > AgencyAccountService.MaxPayment(conn)) throw new AppException($"You owe INR {conn.CreditUsed:N2} to this seller. Enter that amount or less.");
        if (req.Amount > 500000 && conn.PayMode != AccountPayMode.Credit && req.Amount > conn.CreditUsed) throw new AppException("Please top up 5,00,000 or less at a time.");

        var cur = AgencyAccountService.CurrencyOf(conn.Seller);
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.CreditSettlement, Amount = Math.Round(req.Amount, 2), ConnectionId = conn.Id, Currency = cur,
            AllocateTo = AgencyAccountService.Picks(req.BookingIds) };
        var own = await sellerGateways.ActiveForAsync(conn.SellerId);
        if (own != null && (own.Provider != "Paytm" || cur == "INR"))
            return await StartCheckout(payment, me, $"Payment to {conn.Seller.AgencyName}", own);
        EnsureEnabled();
        if (cur != "INR") throw new AppException("Online payment is available for INR accounts only. Please pay the seller directly and send the proof.");
        return await StartCheckout(payment, me, $"Payment to {conn.Seller.AgencyName}");
    }

    public record AdCheckoutRequest(int CampaignId);

    /// <summary>Advertiser pays for a campaign through MP4's gateway; it then waits for admin approval.</summary>
    [HttpPost("ad-checkout")]
    public async Task<ActionResult<CheckoutDto>> AdCheckout(AdCheckoutRequest req)
    {
        EnsureEnabled();
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var c = await db.AdCampaigns.FirstOrDefaultAsync(x => x.Id == req.CampaignId && x.AdvertiserId == me.Id) ?? throw new AppException("Not found", 404);
        if (c.Status is not (AdStatus.Draft or AdStatus.PendingPayment or AdStatus.Rejected)) throw new AppException("This campaign is already paid.");
        var due = Math.Round(c.Budget - c.Paid, 2);
        if (due <= 0) throw new AppException("Nothing to pay on this campaign.");
        c.Status = AdStatus.PendingPayment;
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.AdCampaign, Amount = due, AdCampaignId = c.Id };
        return await StartCheckout(payment, me, $"Advertising: {c.Name}");
    }

    /// <summary>Buyer pays a booking request on the platform (after the seller asked for payment, or proactively).</summary>
    [HttpPost("booking-checkout")]
    public async Task<ActionResult<CheckoutDto>> BookingCheckout(BookingCheckoutRequest req)
    {
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var b = await db.Bookings.Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == req.BookingId && x.BuyerId == me.Id)
                ?? throw new AppException("Not found", 404);
        if (b.PaymentMethod != BookingPaymentMethod.Direct || b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("Nothing to pay on this booking.");
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
        if (b.CounterUnitPrice != null) throw new AppException("The seller sent a new price. Accept or decline it first.");
        if (MarketService.AwaitingSellerAnswer(b, await db.Inventories.Where(i => i.Id == b.InventoryId).Select(i => i.BookingMode).FirstAsync()))
            throw new AppException(MarketService.AwaitingSellerMessage);

        // Part payment (the instalment due) or everything still outstanding; instant online bookings are paid in full.
        var left = PaymentFollowUpService.Outstanding(b);
        var amount = req.Amount is > 0 && !b.PayOnline ? Math.Round(req.Amount.Value, 2) : left;
        if (amount > left + 0.5m) throw new AppException($"Only {b.Currency} {left:N2} is still to pay on this booking.");
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.BookingPayment, Amount = amount, Currency = b.Currency, BookingId = b.Id };
        // The seller's own Razorpay / Paytm first: the money goes straight to them.
        var own = await sellerGateways.ActiveForAsync(b.SellerId);
        if (own != null && (own.Provider != "Paytm" || b.Currency == "INR"))
            return await StartCheckout(payment, me, $"Booking {b.Reference} · {b.Seller.AgencyName}", own);
        EnsureEnabled();
        if (b.Currency != "INR") throw new AppException("Online payment is available for INR bookings only. Please pay the seller directly.");
        payment.Currency = "INR";
        return await StartCheckout(payment, me, $"Booking {b.Reference} · {b.Seller.AgencyName}");
    }

    /// <summary>Seller adds money to their price-service wallet.</summary>
    [HttpPost("wallet-checkout")]
    public async Task<ActionResult<CheckoutDto>> WalletCheckout(AmountRequest req, [FromServices] ServiceBilling billing)
    {
        EnsureEnabled();
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var s = await billing.GetSettingsAsync();
        if (!s.PrepaidEnabled) throw new AppException("Wallet top-ups are not available.");
        if (req.Amount < s.MinTopUp) throw new AppException($"The minimum top-up is ₹{s.MinTopUp:N0}.");
        if (req.Amount > 500000) throw new AppException("Please top up ₹5,00,000 or less at a time.");
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.WalletTopUp, Amount = Math.Round(req.Amount, 2) };
        return await StartCheckout(payment, me, "Price service wallet top-up");
    }

    /// <summary>Seller pays their pay-later price-service bill (all of it or part).</summary>
    [HttpPost("bill-checkout")]
    public async Task<ActionResult<CheckoutDto>> BillCheckout(AmountRequest req, [FromServices] ServiceBilling billing)
    {
        EnsureEnabled();
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var owed = await billing.OutstandingAsync(me.Id);
        if (owed <= 0) throw new AppException("You have no bill to pay.");
        var amount = req.Amount <= 0 ? owed : Math.Min(req.Amount, owed);
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.ServiceBill, Amount = Math.Round(amount, 2) };
        return await StartCheckout(payment, me, "Price service bill");
    }

    /// <summary>Called by the browser after Checkout succeeds. The signature is checked before anything is granted.</summary>
    [HttpPost("verify")]
    public async Task<ActionResult<PaymentDto>> Verify(VerifyPaymentRequest req)
    {
        var me = User.UserId();
        var p = await db.Payments.FirstOrDefaultAsync(x => x.Id == req.PaymentId && x.UserId == me) ?? throw new AppException("Not found", 404);
        if (p.GatewayOrderId != req.OrderId) throw new AppException("Payment details don't match.");
        if (p.Status != PaymentStatus.Paid)
        {
            var paidId = await VerifyWithAsync(p, req);
            if (paidId == null)
            {
                p.Status = PaymentStatus.Failed;
                p.FailureReason = "Signature verification failed";
                await db.SaveChangesAsync();
                throw new AppException("We couldn't verify this payment. If money was deducted, contact support with the payment ID.");
            }
            await fulfilment.MarkPaidAsync(p, paidId);
            await db.SaveChangesAsync();
        }
        return await One(p.Id);
    }

    /// <summary>Browser reports a cancelled or failed Checkout.</summary>
    [HttpPost("{id:int}/failed")]
    public async Task<IActionResult> Failed(int id, [FromBody] BookingActionRequest req)
    {
        var me = User.UserId();
        var p = await db.Payments.FirstOrDefaultAsync(x => x.Id == id && x.UserId == me) ?? throw new AppException("Not found", 404);
        if (p.Status == PaymentStatus.Created)
        {
            p.Status = PaymentStatus.Failed;
            p.FailureReason = string.IsNullOrWhiteSpace(req.Note) ? "Cancelled" : req.Note.Trim()[..Math.Min(req.Note.Trim().Length, 200)];
            await db.SaveChangesAsync();
        }
        return NoContent();
    }

    /// <summary>
    /// Razorpay webhook: a backup in case the browser closes before /verify. Configure it in the Razorpay dashboard
    /// for "payment.captured" and "order.paid" with the same secret as Payments:Razorpay:WebhookSecret.
    /// </summary>
    [AllowAnonymous]
    [HttpPost("webhook/razorpay")]
    public async Task<IActionResult> RazorpayWebhook()
    {
        using var reader = new StreamReader(Request.Body);
        var body = await reader.ReadToEndAsync();
        var signature = Request.Headers["X-Razorpay-Signature"].ToString();
        if (!gateway.VerifyWebhook(body, signature)) return Unauthorized();

        try
        {
            using var doc = JsonDocument.Parse(body);
            var evt = doc.RootElement.GetProperty("event").GetString();
            if (await HttpContext.RequestServices.GetRequiredService<AutoRenewService>().HandleWebhookAsync(doc.RootElement)) return Ok();
            if (evt is "payment.captured" or "order.paid")
            {
                var entity = doc.RootElement.GetProperty("payload").GetProperty("payment").GetProperty("entity");
                var orderId = entity.GetProperty("order_id").GetString();
                var paymentId = entity.GetProperty("id").GetString();
                var p = await db.Payments.FirstOrDefaultAsync(x => x.GatewayOrderId == orderId);
                if (p != null && paymentId != null)
                {
                    await fulfilment.MarkPaidAsync(p, paymentId);
                    await db.SaveChangesAsync();
                }
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Razorpay webhook could not be processed");
        }
        return Ok();
    }

    private void EnsureEnabled()
    {
        if (!gateway.Enabled) throw new AppException("Online payment is not enabled yet. Use offline payment.", 503);
    }

    private async Task<CheckoutDto> StartCheckout(Payment payment, User me, string description, SellerGateway? own = null)
    {
        var creds = own != null ? sellerGateways.Credentials(own) : gateway.Credentials;
        payment.Provider = creds.Provider;
        payment.SellerGatewayId = own?.Id;
        var minor = (long)Math.Round(payment.Amount * 100m);
        var order = await client.CreateAsync(creds, minor, payment.Currency, $"m4t_{me.Id}_{DateTime.UtcNow:yyMMddHHmmss}", $"u{me.Id}");
        payment.GatewayOrderId = order.OrderId;
        db.Payments.Add(payment);
        await db.SaveChangesAsync();
        return new CheckoutDto(payment.Id, payment.Provider, payment.GatewayOrderId, creds.Provider == "Razorpay" ? creds.KeyId : null, minor, payment.Currency,
            description, me.FullName, me.Email, me.Phone, order.Token, order.Mid, order.Host,
            own != null ? await db.Users.Where(u => u.Id == own.UserId).Select(u => u.AgencyName).FirstAsync() : null);
    }

    /// <summary>Checks the payment with the gateway it was made on (the platform's or the seller's own).</summary>
    private async Task<string?> VerifyWithAsync(Payment p, VerifyPaymentRequest req)
    {
        var minor = (long)Math.Round(p.Amount * 100m);
        if (p.SellerGatewayId == null) return await gateway.VerifyAsync(req.OrderId, req.GatewayPaymentId, req.Signature, minor);
        var g = await db.SellerGateways.FirstOrDefaultAsync(x => x.Id == p.SellerGatewayId);
        return g == null ? null : await client.VerifyAsync(sellerGateways.Credentials(g), req.OrderId, req.GatewayPaymentId, req.Signature, minor);
    }

    /// <summary>Razorpay webhook for a seller's own account (set in the seller's Razorpay dashboard with their webhook secret).</summary>
    [AllowAnonymous]
    [HttpPost("webhook/razorpay/seller/{gatewayId:int}")]
    public async Task<IActionResult> SellerRazorpayWebhook(int gatewayId)
    {
        using var reader = new StreamReader(Request.Body);
        var body = await reader.ReadToEndAsync();
        var g = await db.SellerGateways.FirstOrDefaultAsync(x => x.Id == gatewayId);
        if (g == null || !GatewayClient.VerifyRazorpayWebhook(sellerGateways.Credentials(g).WebhookSecret, body, Request.Headers["X-Razorpay-Signature"].ToString())) return Unauthorized();
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.GetProperty("event").GetString() is "payment.captured" or "order.paid")
            {
                var entity = doc.RootElement.GetProperty("payload").GetProperty("payment").GetProperty("entity");
                var orderId = entity.GetProperty("order_id").GetString();
                var paymentId = entity.GetProperty("id").GetString();
                var p = await db.Payments.FirstOrDefaultAsync(x => x.GatewayOrderId == orderId && x.SellerGatewayId == gatewayId);
                if (p != null && paymentId != null) { await fulfilment.MarkPaidAsync(p, paymentId); await db.SaveChangesAsync(); }
            }
        }
        catch (Exception ex) { logger.LogError(ex, "Seller Razorpay webhook could not be processed"); }
        return Ok();
    }

    private async Task<PaymentDto> One(int id)
    {
        var p = await db.Payments.Include(x => x.User).Include(x => x.Connection).ThenInclude(c => c!.Seller)
            .Include(x => x.Booking).ThenInclude(b => b!.Seller).FirstAsync(x => x.Id == id);
        return PaymentDto.From(p);
    }
}

/// <summary>Admin: how MP4 collects its own money (online only), and plans on auto-renew.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/payments")]
public class AdminCollectionController(AutoRenewService renew) : ControllerBase
{
    [HttpGet("collection")]
    public Task<CollectionSettingsDto> Settings() => renew.GetSettingsAsync();

    [HttpPut("collection")]
    public Task<CollectionSettingsDto> Save(CollectionSettingsDto s) => renew.SaveSettingsAsync(s);

    [HttpGet("autorenewals")]
    public Task<List<AutoRenewDto>> AutoRenewals() => renew.AdminListAsync();

    /// <summary>Simulated gateway (testing): charge a renewal now.</summary>
    [HttpPost("autorenewals/{id:int}/simulate-charge")]
    public async Task<IActionResult> Simulate(int id) { await renew.SimulateChargeAsync(id); return Ok(new { message = "Renewal charged (simulated)." }); }
}
