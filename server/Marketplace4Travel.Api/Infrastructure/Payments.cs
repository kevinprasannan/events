using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

public class PaymentOptions
{
    /// <summary>"Razorpay", "Paytm", "Simulated" (testing only) or empty to turn online payments off.</summary>
    public string Provider { get; set; } = "";
    /// <summary>Simulated payments are refused outside Development unless this is true.</summary>
    public bool AllowSimulatedOutsideDevelopment { get; set; }
    public RazorpayOptions Razorpay { get; set; } = new();
    public PaytmOptions Paytm { get; set; } = new();
}

public class RazorpayOptions
{
    public string KeyId { get; set; } = "";
    public string KeySecret { get; set; } = "";
    public string WebhookSecret { get; set; } = "";
}

public class PaytmOptions
{
    public string Mid { get; set; } = "";
    public string MerchantKey { get; set; } = "";
    /// <summary>WEBSTAGING for test keys, DEFAULT (or your own) for live.</summary>
    public string Website { get; set; } = "DEFAULT";
    /// <summary>true = securegw.paytm.in (live), false = securegw-stage.paytm.in (test).</summary>
    public bool Live { get; set; } = true;
}

/// <summary>The platform's own gateway (plans, wallet, bills, portal orders, ticket resale, and bookings of sellers without their own gateway).</summary>
public class PaymentGateway(Microsoft.Extensions.Options.IOptions<PaymentOptions> options, GatewayClient client, IHostEnvironment env, PlatformKeyStore keys)
{
    public const string SimulatedSignature = GatewayClient.SimulatedSignature;
    private readonly PaymentOptions _o = keys.Payments(options.Value); // keys saved on screen win over the server settings

    public string Provider
    {
        get
        {
            if (_o.Provider.Equals("Razorpay", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(_o.Razorpay.KeyId) && !string.IsNullOrWhiteSpace(_o.Razorpay.KeySecret))
                return "Razorpay";
            if (_o.Provider.Equals("Paytm", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(_o.Paytm.Mid) && !string.IsNullOrWhiteSpace(_o.Paytm.MerchantKey))
                return "Paytm";
            if (_o.Provider.Equals("Simulated", StringComparison.OrdinalIgnoreCase) && (env.IsDevelopment() || _o.AllowSimulatedOutsideDevelopment))
                return "Simulated";
            return "";
        }
    }

    public bool Enabled => Provider.Length > 0;
    public string? PublicKey => Provider == "Razorpay" ? _o.Razorpay.KeyId : null;

    public GatewayCredentials Credentials => Provider switch
    {
        "Razorpay" => new GatewayCredentials("Razorpay", _o.Razorpay.KeyId, _o.Razorpay.KeySecret, _o.Razorpay.WebhookSecret),
        "Paytm" => new GatewayCredentials("Paytm", _o.Paytm.Mid, _o.Paytm.MerchantKey, null, _o.Paytm.Website, _o.Paytm.Live),
        "Simulated" => new GatewayCredentials("Simulated", "", ""),
        _ => throw new AppException("Online payment is not enabled.", 503),
    };

    public Task<GatewayOrder> CreateCheckoutAsync(long amountMinor, string currency, string receipt, string customerId) =>
        client.CreateAsync(Credentials, amountMinor, currency, receipt, customerId);

    public Task<string?> VerifyAsync(string orderId, string paymentId, string? signature, long amountMinor) =>
        Enabled ? client.VerifyAsync(Credentials, orderId, paymentId, signature, amountMinor) : Task.FromResult<string?>(null);

    public bool VerifyWebhook(string body, string signature) => GatewayClient.VerifyRazorpayWebhook(_o.Razorpay.WebhookSecret, body, signature);
}

/// <summary>What happens once a payment is confirmed. Safe to call more than once for the same payment.</summary>
public class PaymentFulfilment(AppDbContext db, MarketService market, NotificationService notify, ServiceBilling billing, TicketResale tickets, Subscriptions subscriptions, PlatformFees platformFees, AdService ads, RoeService roe, IServiceProvider services)
{
    public async Task MarkPaidAsync(Payment p, string gatewayPaymentId)
    {
        if (p.Status == PaymentStatus.Paid) return;
        p.Status = PaymentStatus.Paid;
        p.GatewayPaymentId = gatewayPaymentId;
        p.PaidAt = DateTime.UtcNow;

        var payer = await db.Users.FirstAsync(u => u.Id == p.UserId);
        if (p.Purpose == PaymentPurpose.PlanUpgrade && p.PlanTier.HasValue)
        {
            var tier = p.PlanTier.Value;
            var from = payer.Plan;
            var cycle = p.PlanCycle ?? BillingCycle.Yearly;
            await subscriptions.ApplyPlanAsync(payer, tier, p.Amount, p.Id, "Paid online", cycle);
            db.PlanRequests.Add(new PlanRequest
            {
                UserId = payer.Id, CurrentPlan = from, RequestedPlan = tier, Cycle = cycle, PaymentMode = PaymentMode.Online,
                PaymentReference = gatewayPaymentId, Status = RequestStatus.Approved, AdminNote = "Paid online", ProcessedAt = DateTime.UtcNow
            });
            await notify.NotifyAsync(payer.Id, "plan.approved", $"You're now on {PlanRules.Name(tier)}",
                $"Payment of INR {p.Amount:N0} received. Your {PlanRules.Name(tier)} plan is active until {payer.PlanExpiresAt:dd MMM yyyy}.", "/app/plans");
            await notify.NotifyAdminsAsync("payment.plan", "Plan purchased online",
                $"{payer.AgencyName} paid INR {p.Amount:N0} for {PlanRules.Name(tier)} ({gatewayPaymentId}).", "/admin/payments");
        }
        else if (p.Purpose == PaymentPurpose.PlatformBill && p.PlatformBillId.HasValue)
        {
            var bill = await db.PlatformBills.FirstAsync(b => b.Id == p.PlatformBillId);
            await platformFees.MarkPaidAsync(bill, "Online", gatewayPaymentId);
            await notify.NotifyAdminsAsync("payment.fees", "Platform fee bill paid", $"{payer.AgencyName} paid INR {p.Amount:N2} for bill {bill.Number} ({gatewayPaymentId}).", "/admin/platform-fees");
        }
        else if (p.Purpose == PaymentPurpose.BookingPayment && p.BookingId.HasValue)
        {
            var b = await db.Bookings.Include(x => x.Seller).Include(x => x.Inventory).FirstAsync(x => x.Id == p.BookingId);
            PaymentFollowUpService.ApplyPayment(b, p.Amount, PaymentMode.Online, gatewayPaymentId);
            db.PaymentNotes.Add(new PaymentNote { SellerId = b.SellerId, BuyerId = b.BuyerId, BookingId = b.Id, Kind = PaymentNoteKind.Received, Amount = p.Amount,
                Text = $"Paid online: {b.Currency} {p.Amount:N2} ({gatewayPaymentId}).{(await roe.InfoAsync(b.BuyerId, p.Amount, b.Currency) is { } fx ? $" {fx}" : "")}" });
            var ownGateway = p.SellerGatewayId != null;
            var mp4Sale = PlatformSellers.Is(b.Seller); // MP4's own Airssist / Sports Events 365 account: MP4 keeps the money, no payout
            p.PayoutStatus = ownGateway || mp4Sale ? PayoutStatus.NotApplicable : PayoutStatus.Pending;
            if (b.PayOnline && b.Status == BookingStatus.Pending)
            {
                b.PayBy = null;
                var upstreamOk = b.UpstreamBookingId == null || await db.Bookings.Where(x => x.Id == b.UpstreamBookingId).Select(x => x.Status).FirstAsync() == BookingStatus.Confirmed;
                if (upstreamOk)
                {
                    b.Status = BookingStatus.Confirmed;
                    b.ConfirmedAt = DateTime.UtcNow;
                    await market.AssignInvoiceAsync(b);
                    await market.PropagateConfirmedAsync(b);
                }
            }
            if (mp4Sale && b.Status == BookingStatus.Confirmed)
            {
                // Paid: book it with Airssist now (a refusal cancels it and makes the refund due for MP4 Finance).
                await db.SaveChangesAsync();
                await services.GetRequiredService<AirportService>().AfterPaidAsync(b.Id);
                await services.GetRequiredService<AirportzoService>().AfterPaidAsync(b.Id);
                await services.GetRequiredService<Sports365Service>().AfterPaidAsync(b.Id); // each does nothing for the other's bookings
            }
            if (!mp4Sale) await notify.NotifyAsync(b.SellerId, "booking.paid", "Booking paid online",
                $"{payer.AgencyName} paid {b.Currency} {p.Amount:N0} for {b.Reference} ({b.Inventory.Title})." +
                (b.Status == BookingStatus.Confirmed ? "" : " Please issue the ticket."), "/app/sales", sms: true);
            await notify.NotifyAsync(payer.Id, "booking.paid", "Payment successful",
                mp4Sale ? $"{b.Currency} {p.Amount:N0} paid for {b.Reference}." : $"{b.Currency} {p.Amount:N0} paid for {b.Reference}. {b.Seller.AgencyName} will issue your ticket.", "/app/trips");
            if (!ownGateway && !mp4Sale)
                await notify.NotifyAdminsAsync("payment.booking", "Payout due to seller",
                    $"{payer.AgencyName} paid INR {p.Amount:N0} for booking {b.Reference} with {b.Seller.AgencyName}. Transfer it and mark the payout as settled.", "/admin/payments");
        }
        else if (p.Purpose == PaymentPurpose.PortalOrder && p.ChannelOrderId.HasValue)
        {
            var o = await db.ChannelOrders.Include(x => x.Inventory).FirstAsync(x => x.Id == p.ChannelOrderId);
            o.Paid = true; o.PaidAt = DateTime.UtcNow; o.PaymentReference = gatewayPaymentId;
            p.PayoutStatus = PayoutStatus.Pending;
            await notify.NotifyAsync(o.OwnerId, "channel.paid", "Portal order paid online",
                $"{o.CustomerName} paid {o.Currency} {o.TotalAmount:N0} for {o.Reference} ({o.Inventory.Title}). Marketplace4Travel will transfer it to you.", "/app/my-portal?tab=orders", sms: true);
            await notify.NotifyAdminsAsync("payment.portal", "Payout due to portal owner",
                $"Traveller paid INR {p.Amount:N0} for portal order {o.Reference} ({payer.AgencyName}). Transfer it and mark the payout as settled.", "/admin/payments");
        }
        else if (p.Purpose == PaymentPurpose.TicketResale && p.TicketSaleId.HasValue)
        {
            await tickets.MarkPaidAsync(p.TicketSaleId.Value, gatewayPaymentId);
        }
        else if (p.Purpose == PaymentPurpose.AdCampaign && p.AdCampaignId.HasValue)
            await ads.PaidAsync(p.AdCampaignId.Value, p.Amount);
        else if (p.Purpose == PaymentPurpose.WalletTopUp)
        {
            await billing.CreditWalletAsync(payer.Id, p.Amount, p.Id, gatewayPaymentId);
            await notify.NotifyAdminsAsync("payment.wallet", "Price-service top-up", $"{payer.AgencyName} added ₹{p.Amount:N0} to their wallet ({gatewayPaymentId}).", "/admin/billing");
        }
        else if (p.Purpose == PaymentPurpose.ServiceBill)
        {
            await billing.SettleBillAsync(payer.Id, p.Amount, p.Id, gatewayPaymentId);
            await notify.NotifyAdminsAsync("payment.servicebill", "Price-service bill paid", $"{payer.AgencyName} paid ₹{p.Amount:N0} ({gatewayPaymentId}).", "/admin/billing");
        }
        else if (p.Purpose == PaymentPurpose.CreditSettlement && p.ConnectionId.HasValue)
        {
            var conn = await db.Connections.Include(c => c.Seller).FirstAsync(c => c.Id == p.ConnectionId);
            // Spread over the bookings the buyer picked (else oldest due first); anything more = top-up balance (3 Dec 2026).
            var (toCredit, toAdvance, paidRefs) = await services.GetRequiredService<AgencyAccountService>().ApplyPaymentAsync(conn, p.Amount, p.AllocateTo, $"Paid online ({gatewayPaymentId})");
            var ownGw = p.SellerGatewayId != null;
            p.PayoutStatus = ownGw ? PayoutStatus.NotApplicable : PayoutStatus.Pending;
            var split = (paidRefs.Count > 0 ? $" For {string.Join(", ", paidRefs.Take(8))}." : "") + (toAdvance > 0 ? $" {p.Currency} {toAdvance:N0} added to the top-up balance ({conn.AdvanceBalance:N0} now)." : "");
            await notify.NotifyAsync(conn.SellerId, "credit.payment", "Buyer paid online",
                $"{payer.AgencyName} paid {p.Currency} {p.Amount:N0} online.{split}" + (ownGw ? " It went to your own gateway." : " Marketplace4Travel will transfer it to you; the buyer's account is already updated."), "/app/network?tab=buyers");
            await notify.NotifyAsync(payer.Id, "credit.payment", "Payment successful",
                $"{p.Currency} {p.Amount:N0} paid to {conn.Seller.AgencyName}.{split} Available credit: {conn.CreditLeft:N0}.", "/app/network?tab=suppliers");
            if (!ownGw)
                await notify.NotifyAdminsAsync("payment.settlement", "Payout due to seller",
                    $"{payer.AgencyName} paid INR {p.Amount:N0} for {conn.Seller.AgencyName}. Transfer it and mark the payout as settled.", "/admin/payments");
        }
    }
}

/// <summary>Cancels Online bookings that weren't paid to the seller's gateway in time, and releases the stock.</summary>
public class BookingPayJobs(IServiceScopeFactory scopes, ILogger<BookingPayJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(30), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var market = scope.ServiceProvider.GetRequiredService<MarketService>();
                var notify = scope.ServiceProvider.GetRequiredService<NotificationService>();
                var now = DateTime.UtcNow;
                var due = await db.Bookings.Include(b => b.Inventory).Include(b => b.Seller)
                    .Where(b => b.PayOnline && b.Status == BookingStatus.Pending && b.PaymentStatus != BookingPaymentStatus.Paid && b.PayBy != null && b.PayBy < now).Take(50).ToListAsync(ct);
                foreach (var b in due)
                {
                    b.Status = BookingStatus.Cancelled; b.CancelledAt = now; b.CancelReason = "Not paid in time"; b.PayBy = null;
                    await market.ReleaseAsync(b, $"Booking {b.Reference} not paid in time");
                    await market.PropagateCancelUpAsync(b, "Not paid in time");
                    await notify.NotifyAsync(b.BuyerId, "booking.expired", "Booking cancelled: not paid",
                        $"{b.Reference} ({b.Inventory.Title}) was cancelled because payment wasn't completed within {MarketService.PayOnlineMinutes} minutes. Book again if you still need it.", "/app/cancellations");
                }
                if (due.Count > 0) { await db.SaveChangesAsync(ct); log.LogInformation("Cancelled {Count} unpaid online booking(s)", due.Count); }
                // Event seats held for an unpaid online portal order are released after the event's hold time.
                var expired = await scope.ServiceProvider.GetRequiredService<EventTicketService>().ExpireUnpaidPortalOrdersAsync(scope.ServiceProvider.GetRequiredService<ChannelService>());
                if (expired > 0) log.LogInformation("Released {Count} unpaid event order(s)", expired);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Unpaid booking cleanup failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { return; }
        }
    }
}
