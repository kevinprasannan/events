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
[Route("api/bookings")]
public class BookingsController(AppDbContext db, MarketService market, NotificationService notify, ManualPayService manual) : ControllerBase
{
    private IQueryable<Booking> Full => db.Bookings.Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller).Include(b => b.UpstreamBooking);

    [HttpPost]
    public async Task<ActionResult<BookingDto>> Create(CreateBookingRequest req)
    {
        var me = User.UserId();
        // The customer's mobile is compulsory on agents' bookings, with the country code (24 Nov 2026).
        if (Phones.RequiredOnBookings)
            req = req with { CustomerPhone = Phones.Require(req.CustomerPhone, await db.Users.Where(u => u.Id == me).Select(u => u.MarketCode).FirstAsync()) };
        var booking = await market.CreateBookingAsync(me, req);
        return await One(booking.Id, me);
    }

    /// <summary>
    /// scope: trips (my purchases, including in-house), upcoming, cancellations, sales (bookings received as seller).
    /// </summary>
    /// Paging (27 Nov 2026, phone design): with <c>page</c> (1-based) the answer is <see cref="BookingPage"/> = one page of
    /// <c>pageSize</c> (default 25, max 100) plus the counts per status tab; <c>tab</c> = action / pending / confirmed / closed / all
    /// narrows the list (filtered in SQL). Without <c>page</c> the answer is the old full list (up to 500), unchanged for other callers.
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string scope = "trips", [FromQuery] BookingStatus? status = null, [FromQuery] string? q = null,
        [FromQuery] int? page = null, [FromQuery] int? pageSize = null, [FromQuery] string? tab = null)
    {
        var me = User.UserId();
        var today = DateTime.UtcNow.Date;
        var query = scope switch
        {
            // Sales = bookings sold to other agencies + the agency's own website / API orders of its own stock (in-house bookings behind an order).
            "sales" => Full.Where(b => b.SellerId == me && (b.Source == BookingSource.Network ||
                                       (b.Source == BookingSource.InHouse && db.ChannelOrders.Any(o => o.BookingId == b.Id)))),
            "upcoming" => Full.Where(b => b.BuyerId == me && b.Status == BookingStatus.Confirmed && b.TravelDate >= today),
            "cancellations" => Full.Where(b => (b.BuyerId == me || b.SellerId == me) &&
                                               (b.Status == BookingStatus.Cancelled || b.Status == BookingStatus.Rejected || b.CancellationRequested)),
            // My Trips: those website / API orders are in Sales, so they are not listed here twice.
            _ => Full.Where(b => b.BuyerId == me && !(b.Source == BookingSource.InHouse && db.ChannelOrders.Any(o => o.BookingId == b.Id)))
        };
        if (status.HasValue) query = query.Where(b => b.Status == status);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var t = q.Trim();
            query = query.Where(b => b.Reference.ToLower().Contains(t.ToLower()) || b.Inventory.Title.ToLower().Contains(t.ToLower()) ||
                                     (b.CustomerName != null && b.CustomerName.ToLower().Contains(t.ToLower())) ||
                                     (b.SupplierReference != null && b.SupplierReference.ToLower().Contains(t.ToLower())));
        }
        if (page is null && tab is null)
        {
            var all = await Order(query, scope).Take(500).ToListAsync();
            return Ok(await Dtos(all, me));
        }
        var counts = new Dictionary<string, int>();
        foreach (var t in BookingTabs) counts[t] = await ForTab(query, t, scope, me, today).CountAsync();
        var filtered = ForTab(query, tab ?? "all", scope, me, today);
        var size = Math.Clamp(pageSize ?? 25, 1, 100);
        var pg = Math.Max(1, page ?? 1);
        var total = await filtered.CountAsync();
        var rows = await Order(filtered, scope).Skip((pg - 1) * size).Take(size).ToListAsync();
        return Ok(new BookingPage(await Dtos(rows, me), total, pg, size, counts));
    }

    /// <summary>Status tabs of My Trips / Sales / Cancellations on phones and desktop.</summary>
    public static readonly string[] BookingTabs = ["action", "pending", "confirmed", "closed", "all"];

    private static IQueryable<Booking> Order(IQueryable<Booking> query, string scope) =>
        scope == "upcoming" ? query.OrderBy(b => b.TravelDate).ThenByDescending(b => b.Id) : query.OrderByDescending(b => b.Id);

    /// <summary>
    /// "Needs action" follows the to-do: a seller's open requests (not countered), cancellation requests and confirmed sales without a ticket
    /// (original listings, travel not more than 7 days ago); a buyer's counter offers and payments the seller asked for.
    /// </summary>
    private static IQueryable<Booking> ForTab(IQueryable<Booking> query, string tab, string scope, int me, DateTime today)
    {
        var since = today.AddDays(-7);
        return tab switch
        {
            "pending" => query.Where(b => b.Status == BookingStatus.Pending),
            "confirmed" => query.Where(b => b.Status == BookingStatus.Confirmed),
            "closed" => query.Where(b => b.Status == BookingStatus.Cancelled || b.Status == BookingStatus.Rejected),
            "action" => query.Where(b =>
                (b.SellerId == me && b.Source == BookingSource.Network && (
                    (b.Status == BookingStatus.Pending && b.CounterUnitPrice == null) ||
                    (b.CancellationRequested && (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed)) ||
                    (b.Status == BookingStatus.Confirmed && b.FulfilledAt == null && b.ConfirmedAt != null && b.UpstreamBookingId == null && (b.TravelDate == null || b.TravelDate >= since)))) ||
                (b.BuyerId == me && b.Status == BookingStatus.Pending && b.CounterUnitPrice != null) ||
                (b.BuyerId == me && b.PaymentMethod == BookingPaymentMethod.Direct && b.PaymentStatus == BookingPaymentStatus.Requested &&
                    (b.Status == BookingStatus.Pending || b.Status == BookingStatus.Confirmed))),
            _ => query,
        };
    }

    private async Task<List<BookingDto>> Dtos(List<Booking> list, int me)
    {
        var gateways = await SellerGatewaysFor(list.Where(b => b.PaymentMethod == BookingPaymentMethod.Direct).Select(b => b.SellerId));
        var orders = await WebOrdersFor(list.Where(b => b.Source == BookingSource.InHouse && b.SellerId == me).Select(b => b.Id), me);
        return list.Select(b => BookingDto.From(b, me) with { SellerGateway = gateways.GetValueOrDefault(b.SellerId), WebOrder = orders.GetValueOrDefault(b.Id) }).ToList();
    }

    /// <summary>The owner's website / API orders behind these in-house bookings, with the site each came from.</summary>
    private async Task<Dictionary<int, WebOrderRefDto>> WebOrdersFor(IEnumerable<int> bookingIds, int me)
    {
        var ids = bookingIds.Distinct().ToList();
        if (ids.Count == 0) return [];
        var rows = await db.ChannelOrders.AsNoTracking().Where(o => o.OwnerId == me && o.BookingId != null && ids.Contains(o.BookingId.Value))
            .Select(o => new { o.Id, BookingId = o.BookingId!.Value, o.Reference, o.Channel, o.MiniSiteId, o.TotalAmount, o.Currency }).ToListAsync();
        var miniIds = rows.Where(r => r.MiniSiteId != null).Select(r => r.MiniSiteId!.Value).Distinct().ToList();
        var minis = miniIds.Count == 0 ? new Dictionary<int, string>() : await db.MiniSites.AsNoTracking().Where(m => miniIds.Contains(m.Id)).ToDictionaryAsync(m => m.Id, m => m.Title);
        return rows.GroupBy(r => r.BookingId).ToDictionary(g => g.Key, g =>
        {
            var r = g.First();
            var site = r.MiniSiteId is { } mid ? minis.GetValueOrDefault(mid) ?? "Mini-site" : r.Channel == ChannelKind.Api ? "API" : "Main website";
            return new WebOrderRefDto(r.Id, r.Reference, site, r.TotalAmount, r.Currency);
        });
    }

    /// <summary>Sellers whose own Razorpay / Paytm is live (buyers pay them there).</summary>
    private async Task<Dictionary<int, string>> SellerGatewaysFor(IEnumerable<int> sellerIds)
    {
        var ids = sellerIds.Distinct().ToList();
        if (ids.Count == 0 || await db.SiteSettings.Where(s => s.Key == "payments.sellerGateways").Select(s => s.Value).FirstOrDefaultAsync() == "false") return [];
        return (await db.SellerGateways.AsNoTracking().Where(g => ids.Contains(g.UserId) && g.Status == SellerGatewayStatus.Active)
            .Select(g => new { g.UserId, g.Provider, g.IsDefault }).ToListAsync())
            .GroupBy(g => g.UserId).ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.IsDefault).First().Provider);
    }

    [HttpGet("{id:int}")]
    public async Task<ActionResult<BookingDto>> Get(int id) => await One(id, User.UserId());

    /// <summary>Everything needed to print the voucher and invoice.</summary>
    [HttpGet("{id:int}/document")]
    public async Task<ActionResult<BookingDocumentDto>> Document(int id)
    {
        var me = User.UserId();
        var isAdmin = User.IsInRole(nameof(UserRole.Admin));
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && (isAdmin || x.BuyerId == me || x.SellerId == me))
                ?? throw new AppException("Booking not found.", 404);
        var dto = BookingDto.From(b, isAdmin ? b.SellerId : me);
        var attrs = Json.ParseObject(b.Inventory.AttributesJson);
        if (b.SellerId != me && !isAdmin && attrs is System.Text.Json.Nodes.JsonObject o) foreach (var k in MarketService.PrivateAttributes) o.Remove(k);
        return new BookingDocumentDto(dto, PartyDto.From(b.Buyer), PartyDto.From(b.Seller), attrs,
            b.Inventory.Inclusions, b.Inventory.CancellationPolicy, b.Inventory.Unit, b.Inventory.IsPerNight);
    }

    /// <summary>Seller confirms an offline booking request. The PNR or confirmation number can be added at the same time.</summary>
    [HttpPost("{id:int}/confirm")]
    public async Task<ActionResult<BookingDto>> Confirm(int id, ConfirmRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (b.Status != BookingStatus.Pending) throw new AppException("Only pending bookings can be confirmed.");
        if (b.UpstreamBookingId != null &&
            await db.Bookings.Where(x => x.Id == b.UpstreamBookingId).Select(x => x.Status).FirstAsync() != BookingStatus.Confirmed)
            throw new AppException("Waiting for your supplier to confirm this stock. You'll be notified as soon as they do.");
        // Airport services: a live Airssist package is sent to Airssist first; if Airssist refuses, the request stays pending.
        await HttpContext.RequestServices.GetRequiredService<AirportService>().BeforeConfirmAsync(b.Id);
        await HttpContext.RequestServices.GetRequiredService<AirportzoService>().BeforeConfirmAsync(b.Id); // Airportzo: same, booked there first
        // Sports Events 365: live sports tickets are ordered from the broker first; if it refuses, the request stays pending.
        await HttpContext.RequestServices.GetRequiredService<Sports365Service>().BeforeConfirmAsync(b.Id);
        b.Status = BookingStatus.Confirmed;
        b.ConfirmedAt = DateTime.UtcNow;
        b.RespondedAt ??= DateTime.UtcNow;
        b.SellerNotes = Clean(req.Note) ?? b.SellerNotes;
        b.SupplierReference = Clean(req.SupplierReference) ?? b.SupplierReference;
        b.TicketDetails = Clean(req.TicketDetails) ?? b.TicketDetails;
        b.AttachmentUrl = Link(req.AttachmentUrl) ?? b.AttachmentUrl;
        if (b.SupplierReference != null || b.TicketDetails != null || b.AttachmentUrl != null) b.FulfilledAt ??= DateTime.UtcNow;
        await market.AssignInvoiceAsync(b);
        await notify.NotifyAsync(b.BuyerId, "booking.confirmed", "Booking confirmed",
            $"{b.Reference}: {b.Inventory.Title} has been confirmed by {b.Seller.AgencyName}." +
            (b.SupplierReference != null ? $" Reference: {b.SupplierReference}." : ""), "/app/trips", sms: true);
        await market.PropagateConfirmedAsync(b);
        await db.SaveChangesAsync();
        // The traveller hears it too (channels as admin set them), with a sponsored line when an ad matches the trip.
        try { await HttpContext.RequestServices.GetRequiredService<AdService>().TravellerConfirmationAsync(b.Id); } catch (Exception) { /* never block a confirmation */ }
        return await One(id, me);
    }

    /// <summary>Seller adds or updates the PNR, ticket details or e-ticket file, before or after confirming.</summary>
    [HttpPut("{id:int}/fulfilment")]
    public async Task<ActionResult<BookingDto>> Fulfilment(int id, FulfilmentRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
        b.SupplierReference = Clean(req.SupplierReference);
        b.TicketDetails = Clean(req.TicketDetails);
        b.AttachmentUrl = Link(req.AttachmentUrl);
        if (b.SupplierReference != null || b.TicketDetails != null || b.AttachmentUrl != null) b.FulfilledAt ??= DateTime.UtcNow;
        if (b.Source == BookingSource.Network)
            await notify.NotifyAsync(b.BuyerId, "booking.ticket", "Ticket / voucher details updated",
                $"{b.Reference}: {b.Seller.AgencyName} updated the ticket details for {b.Inventory.Title}.", "/app/trips");
        await market.PropagateTicketAsync(b);
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller rejects an offline booking request. Stock and credit are released.</summary>
    [HttpPost("{id:int}/reject")]
    public async Task<ActionResult<BookingDto>> Reject(int id, BookingActionRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (b.Status != BookingStatus.Pending) throw new AppException("Only pending bookings can be rejected.");
        b.RespondedAt ??= DateTime.UtcNow;
        b.Status = BookingStatus.Rejected;
        b.CancelReason = Clean(req.Note);
        b.CancelledAt = DateTime.UtcNow;
        await market.ReleaseAsync(b, $"Booking {b.Reference} rejected");
        await market.PropagateCancelUpAsync(b, b.CancelReason ?? "Rejected by reseller");
        await market.PropagateCancelDownAsync(b, b.CancelReason ?? "Supplier could not confirm");
        await notify.NotifyAsync(b.BuyerId, "booking.rejected", "Booking request declined",
            $"{b.Reference}: {b.Seller.AgencyName} could not confirm {b.Inventory.Title}." + (b.CancelReason != null ? $" Reason: {b.CancelReason}" : "") +
            " Your credit has been released.", "/app/cancellations");
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>
    /// Buyer: cancels a pending booking immediately, or asks for a confirmed booking to be cancelled.
    /// Seller (or in-house owner): cancels the booking, and stock and credit are released.
    /// </summary>
    [HttpPost("{id:int}/cancel")]
    public async Task<ActionResult<BookingDto>> Cancel(int id, BookingActionRequest req, [FromServices] BookingChangeService changes)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && (x.SellerId == me || x.BuyerId == me))
                ?? throw new AppException("Not found", 404);
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is already closed.");

        var isSeller = b.SellerId == me;
        var network = b.Source == BookingSource.Network;
        if (isSeller || b.Status == BookingStatus.Pending)
        {
            // Airportzo: a booking already booked there is cancelled with Airportzo first (their fee); if Airportzo refuses, nothing changes.
            await HttpContext.RequestServices.GetRequiredService<AirportzoService>().BeforeCancelAsync(b.Id);
            var wasRequested = b.CancellationRequested;
            var wasConfirmed = b.Status == BookingStatus.Confirmed;
            b.Status = BookingStatus.Cancelled;
            b.CancelledAt = DateTime.UtcNow;
            b.CancellationRequested = false;
            b.CancelReason = Clean(req.Note) ?? b.CancelReason;
            await market.ReleaseAsync(b, $"Booking {b.Reference} cancelled");
            // Chain: the cancellation travels up (the reseller's own purchase) and, when the seller cancels, down to resold sales.
            await market.PropagateCancelUpAsync(b, b.CancelReason ?? "Customer cancelled");
            if (isSeller) await market.PropagateCancelDownAsync(b, b.CancelReason ?? "Cancelled by supplier");
            if (isSeller && wasConfirmed && network && !wasRequested) await changes.CustomerCancelAlertAsync(b, b.CancelReason);
            if (network && b.PaymentMethod == BookingPaymentMethod.Direct && b.PaymentStatus == BookingPaymentStatus.Paid)
            {
                if (b.PaidVia == PaymentMode.Online)
                    await notify.NotifyAdminsAsync("refund.due", "Refund due on cancelled booking",
                        $"{b.Reference} was paid on the platform ({b.Currency} {b.TotalAmount:N0}) and has been cancelled. Refund the buyer or adjust the seller payout.", "/admin/payments");
                await notify.NotifyAsync(b.BuyerId, "booking.refund", "Refund for cancelled booking",
                    $"{b.Reference} was cancelled after payment. {(b.PaidVia == PaymentMode.Online ? "Marketplace4Travel" : b.Seller.AgencyName)} will process your refund as per the cancellation policy.", "/app/cancellations");
            }
            if (network)
            {
                if (isSeller)
                    await notify.NotifyAsync(b.BuyerId, "booking.cancelled", wasRequested ? "Cancellation approved" : "Booking cancelled by seller",
                        $"{b.Reference}: {b.Inventory.Title} has been cancelled. {b.Currency} {b.TotalAmount:N0} has been credited back.", "/app/cancellations");
                else
                    await notify.NotifyAsync(b.SellerId, "booking.cancelled", "Booking request withdrawn",
                        $"{b.Buyer.AgencyName} withdrew booking request {b.Reference} for {b.Inventory.Title}.", "/app/cancellations");
            }
        }
        else
        {
            if (b.CancellationRequested) throw new AppException("Cancellation already requested.");
            b.CancellationRequested = true;
            b.CancelReason = Clean(req.Note);
            await notify.NotifyAsync(b.SellerId, "booking.cancel-request", "Cancellation requested",
                $"{b.Buyer.AgencyName} asked to cancel {b.Reference} ({b.Inventory.Title})." + (b.CancelReason != null ? $" Reason: {b.CancelReason}" : ""),
                "/app/cancellations", sms: true);
        }
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller: a change after booking (schedule, terminal, flight no., date, cancellation by the airline...). Goes down the resale chain and to the customers.</summary>
    [HttpPost("{id:int}/changes")]
    public async Task<IActionResult> PostChange(int id, BookingChangeRequest req, [FromServices] BookingChangeService changes)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        var n = await changes.PostAsync(b, me, req);
        return Ok(new { bookings = n, message = $"Sent to {n} booking(s) and their customers." });
    }

    /// <summary>Every step of the booking with its time and who did it, and what it waits for now (2 Dec 2026).</summary>
    [HttpGet("{id:int}/timeline")]
    public Task<BookingTimelineDto> Timeline(int id, [FromServices] BookingTimelineService timeline) =>
        timeline.ForAsync(id, User.UserId(), User.IsInRole(nameof(UserRole.Admin)));

    [HttpGet("{id:int}/changes")]
    public Task<List<BookingChangeDto>> Changes(int id, [FromServices] BookingChangeService changes) =>
        changes.ForBookingAsync(id, User.UserId(), User.IsInRole(nameof(UserRole.Admin)));

    /// <summary>Buyer: the request is stuck, so they booked elsewhere. Withdraws it and records the outside booking.</summary>
    [HttpPost("{id:int}/booked-elsewhere")]
    public async Task<ManualBookingDto> BookedElsewhere(int id, ManualBookingRequest req, [FromServices] OfflineDealService offline)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == me) ?? throw new AppException("Not found", 404);
        var m = await offline.BookedElsewhereAsync(b, me, req);
        return OfflineDealService.ToDto(m, b.Reference);
    }

    /// <summary>Buyer or supplier: the deal was finished outside the platform. Confirms the request with the reference and amount.</summary>
    [HttpPost("{id:int}/offline-complete")]
    public async Task<ActionResult<BookingDto>> OfflineComplete(int id, OfflineCompleteRequest req, [FromServices] OfflineDealService offline)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && (x.SellerId == me || x.BuyerId == me)) ?? throw new AppException("Not found", 404);
        await offline.CompleteOfflineAsync(b, me, req);
        return await One(id, me);
    }

    /// <summary>Supplier: "seen, working on it" — stops the escalation of this request.</summary>
    [HttpPost("{id:int}/acknowledge")]
    public async Task<ActionResult<BookingDto>> Acknowledge(int id, [FromServices] EscalationService esc)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        await esc.AcknowledgeAsync(b);
        return await One(id, me);
    }

    public record RefundRequest(string? Reference);
    public record DisputeRequest(string? Note);
    public record RateRequest(int Stars, string? Comment);

    /// <summary>Seller: the buyer's money for a cancelled, directly paid booking has been refunded (time-bound refund policy).</summary>
    [HttpPost("{id:int}/refunded")]
    public async Task<ActionResult<BookingDto>> Refunded(int id, RefundRequest req, [FromServices] TrustService trust)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        await trust.MarkRefundedAsync(b, req.Reference);
        return await One(id, me);
    }

    /// <summary>Buyer: the refund for a cancelled booking hasn't arrived.</summary>
    [HttpPost("{id:int}/refund-dispute")]
    public async Task<ActionResult<BookingDto>> RefundDispute(int id, DisputeRequest req, [FromServices] TrustService trust)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == me) ?? throw new AppException("Not found", 404);
        await trust.DisputeAsync(b, req.Note);
        return await One(id, me);
    }

    /// <summary>Buyer rates the supplier after travel (1-5 stars, once per booking).</summary>
    [HttpPost("{id:int}/rate")]
    public async Task<ActionResult<BookingDto>> Rate(int id, RateRequest req, [FromServices] TrustService trust)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == me) ?? throw new AppException("Not found", 404);
        await trust.RateAsync(b, me, req.Stars, req.Comment);
        return await One(id, me);
    }

    /// <summary>Seller declines a buyer's cancellation request. The booking stays confirmed.</summary>
    [HttpPost("{id:int}/decline-cancellation")]
    public async Task<ActionResult<BookingDto>> DeclineCancellation(int id, BookingActionRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (!b.CancellationRequested) throw new AppException("No cancellation request on this booking.");
        b.CancellationRequested = false;
        b.SellerNotes = Clean(req.Note) ?? b.SellerNotes;
        await notify.NotifyAsync(b.BuyerId, "booking.cancel-declined", "Cancellation request declined",
            $"{b.Reference}: the seller kept the booking for {b.Inventory.Title}." + (req.Note != null ? $" Note: {req.Note}" : ""), "/app/trips");
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    // ---------------- Payment for booking requests ----------------

    /// <summary>Seller records that the buyer has paid: offline (bank, UPI, cash) or online through the seller's own link.</summary>
    [HttpPost("{id:int}/payment/mark-paid")]
    public async Task<ActionResult<BookingDto>> MarkPaid(int id, MarkPaidRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (b.PaymentMethod != BookingPaymentMethod.Direct) throw new AppException("This booking is not paid separately.");
        if (b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("Payment is already recorded.");
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
        var left = PaymentFollowUpService.Outstanding(b);
        var amount = req.Amount is > 0 ? Math.Round(req.Amount.Value, 2) : left;
        if (amount > left + 0.5m) throw new AppException($"Only {b.Currency} {left:N2} is outstanding on this booking.");
        if (Clean(req.Note) is { } note) b.SellerNotes = note;
        // Manual payments (owner, 21 Nov 2026): level 1 = the supplier records it; the buyer agency confirms (level 2) before it counts, when admin has that on.
        var claim = await manual.RecordBySellerAsync(me, b, null, amount, req.Via, Clean(req.Reference), null, req.Reason);
        if (claim.Status == PaymentClaimStatus.Approved)
        {
            var full = b.PaymentStatus == BookingPaymentStatus.Paid;
            await notify.NotifyAsync(b.BuyerId, "booking.paid", full ? "Payment received by seller" : "Part payment received",
                full ? $"{b.Seller.AgencyName} confirmed receiving {b.Currency} {amount:N0} for {b.Reference}." + (b.Status == BookingStatus.Confirmed ? "" : " Your ticket will be issued shortly.")
                     : $"{b.Seller.AgencyName} received {b.Currency} {amount:N0} for {b.Reference}; {b.Currency} {PaymentFollowUpService.Outstanding(b):N0} still to pay.", "/app/trips");
        }
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller answers a request with a different price per unit. The buyer accepts (booking confirmed at that price) or declines.</summary>
    [HttpPost("{id:int}/counter")]
    public async Task<ActionResult<BookingDto>> Counter(int id, CounterRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (b.Status != BookingStatus.Pending || b.Source != BookingSource.Network) throw new AppException("You can counter pending booking requests only.");
        if (b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("This booking is already paid.");
        if (req.UnitPrice <= 0) throw new AppException("Enter your price per unit.");
        b.RespondedAt ??= DateTime.UtcNow;
        b.CounterUnitPrice = Math.Round(req.UnitPrice, 2);
        b.CounterNote = Clean(req.Note);
        b.CounterAt = DateTime.UtcNow;
        b.PayBy = null; // the buyer can't pay the old price meanwhile
        await notify.NotifyAsync(b.BuyerId, "booking.counter", "New price from the seller",
            $"{b.Reference}: {b.Seller.AgencyName} can do {b.Inventory.Title} at {b.Currency} {b.CounterUnitPrice:N2} per {b.Inventory.Unit} " +
            $"(total {b.Currency} {b.CounterUnitPrice * b.Quantity * Math.Max(1, b.Nights):N0}).{(b.CounterNote != null ? $" {b.CounterNote}" : "")} Open the booking to accept or decline.", "/app/trips", sms: true);
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    [HttpPost("{id:int}/counter/accept")]
    public async Task<ActionResult<BookingDto>> AcceptCounter(int id)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == me) ?? throw new AppException("Not found", 404);
        if (b.CounterUnitPrice == null || b.Status != BookingStatus.Pending) throw new AppException("There is no new price to accept.");
        var unit = b.CounterUnitPrice.Value;
        var newTotal = Math.Round(unit * b.Quantity * Math.Max(1, b.Nights), 2) + b.BuyerFee; // the platform fee line stays as booked
        var diff = newTotal - b.TotalAmount;
        if (b.ConnectionId.HasValue && diff != 0)
        {
            var conn = await db.Connections.FirstAsync(c => c.Id == b.ConnectionId);
            if (diff > 0 && conn.CreditLeft < diff) throw new AppException($"The new price is more than your available credit ({b.Currency} {conn.CreditLeft:N2}). Ask the seller to raise your limit.");
            market.AddLedger(conn, b, LedgerEntryType.Adjustment, diff, $"New price accepted for {b.Reference}");
        }
        if (b.AdvanceUsed > 0 && diff != 0)
        {
            // Paid from the top-up balance (3 Dec 2026): a lower price gives the difference back, a higher one takes it from the balance when it
            // covers it, else the difference is paid separately.
            var conn = await db.Connections.FirstAsync(c => c.BuyerId == b.BuyerId && c.SellerId == b.SellerId);
            var acc = HttpContext.RequestServices.GetRequiredService<AgencyAccountService>();
            if (diff < 0) { var back = Math.Min(-diff, b.AdvanceUsed); acc.AddAdvance(conn, b, LedgerEntryType.AdvanceBack, back, $"New price for {b.Reference}: difference back"); b.AdvanceUsed -= back; b.PaidAmount -= back; }
            else if (conn.AdvanceBalance >= diff) { acc.AddAdvance(conn, b, LedgerEntryType.AdvanceUse, -diff, $"New price for {b.Reference}"); b.AdvanceUsed += diff; b.PaidAmount += diff; }
            else b.PaymentStatus = BookingPaymentStatus.Awaiting;
        }
        b.UnitMarkup = Math.Round((newTotal - b.BuyerFee) / b.Quantity - b.UnitNet, 2);
        b.TotalAmount = newTotal;
        b.CounterUnitPrice = null; b.CounterAt = null;
        var upstreamOk = b.UpstreamBookingId == null || await db.Bookings.Where(x => x.Id == b.UpstreamBookingId).Select(x => x.Status).FirstAsync() == BookingStatus.Confirmed;
        if (upstreamOk)
        {
            b.Status = BookingStatus.Confirmed;
            b.ConfirmedAt = DateTime.UtcNow;
            await market.AssignInvoiceAsync(b);
            await market.PropagateConfirmedAsync(b);
        }
        await notify.NotifyAsync(b.SellerId, "booking.counter-accepted", "New price accepted",
            $"{b.Reference}: {b.Buyer.AgencyName} accepted {b.Currency} {newTotal:N0} for {b.Inventory.Title}. " +
            (b.PaymentMethod == BookingPaymentMethod.Direct ? "Send your payment link or ask for payment, then issue the ticket." : "Charged to their credit. Please issue the ticket."), "/app/sales", sms: true);
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    [HttpPost("{id:int}/counter/decline")]
    public async Task<ActionResult<BookingDto>> DeclineCounter(int id, BookingActionRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == me) ?? throw new AppException("Not found", 404);
        if (b.CounterUnitPrice == null || b.Status != BookingStatus.Pending) throw new AppException("There is no new price to decline.");
        b.Status = BookingStatus.Cancelled;
        b.CancelReason = Clean(req.Note) ?? "Buyer declined the new price";
        b.CancelledAt = DateTime.UtcNow;
        b.CounterUnitPrice = null;
        await market.ReleaseAsync(b, $"Booking {b.Reference}: new price declined");
        await market.PropagateCancelUpAsync(b, b.CancelReason);
        await notify.NotifyAsync(b.SellerId, "booking.counter-declined", "New price declined",
            $"{b.Reference}: {b.Buyer.AgencyName} declined your price for {b.Inventory.Title}. The request is closed.", "/app/sales");
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller attaches their own payment link (any gateway) to a booking for the buyer to pay.</summary>
    [HttpPut("{id:int}/payment-link")]
    public async Task<ActionResult<BookingDto>> PaymentLink(int id, PaymentLinkRequest req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (b.PaymentMethod != BookingPaymentMethod.Direct || b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("Nothing to pay on this booking.");
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
        var link = Clean(req.Link);
        if (link != null && (!Uri.TryCreate(link, UriKind.Absolute, out var u) || u.Scheme is not ("https" or "http" or "upi")))
            throw new AppException("Enter a full payment link (https://… or upi://…).");
        b.PaymentLink = link;
        if (link != null)
            await notify.NotifyAsync(b.BuyerId, "booking.pay-link", "Payment link from the seller",
                $"{b.Seller.AgencyName} sent a payment link for {b.Reference} ({b.Currency} {b.TotalAmount:N0}). Open the booking to pay.", "/app/trips", sms: true);
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Seller asks the buyer to pay this booking online through the platform.</summary>
    [HttpPost("{id:int}/payment/request")]
    public async Task<ActionResult<BookingDto>> RequestPayment(int id, [FromServices] PaymentGateway gateway)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me) ?? throw new AppException("Not found", 404);
        if (!gateway.Enabled) throw new AppException("Online payment on the platform is not enabled yet. Collect the payment directly and mark it as received.");
        if (b.PaymentMethod != BookingPaymentMethod.Direct || b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("Nothing to pay on this booking.");
        if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
        b.PaymentStatus = BookingPaymentStatus.Requested;
        await notify.NotifyAsync(b.BuyerId, "booking.pay-request", "Payment requested",
            $"{b.Seller.AgencyName} asked you to pay {b.Currency} {b.TotalAmount:N0} online for {b.Reference} ({b.Inventory.Title}). Open the booking and tap Pay now.",
            "/app/trips", sms: true);
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    /// <summary>Buyer tells the seller they have paid offline, with a reference for the seller to check.</summary>
    [HttpPost("{id:int}/payment/report")]
    public async Task<ActionResult<BookingDto>> ReportPayment(int id, BuyerPaymentReport req)
    {
        var me = User.UserId();
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == me) ?? throw new AppException("Not found", 404);
        if (b.PaymentMethod != BookingPaymentMethod.Direct || b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("Nothing to pay on this booking.");
        if (string.IsNullOrWhiteSpace(req.Note)) throw new AppException("Enter how and when you paid, with the reference.");
        b.BuyerPaymentNote = req.Note.Trim();
        await notify.NotifyAsync(b.SellerId, "booking.payment-reported", "Buyer reported a payment",
            $"{b.Buyer.AgencyName} says they paid for {b.Reference}: \"{b.BuyerPaymentNote}\". Check and mark it as received.", "/app/sales");
        await db.SaveChangesAsync();
        return await One(id, me);
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>An e-ticket link: an uploaded file (/uploads/…) or an http(s) address, nothing else.</summary>
    private static string? Link(string? s)
    {
        s = Clean(s);
        if (s == null) return null;
        if (s.Length > 500 || !(s.StartsWith("/uploads/") || Uri.TryCreate(s, UriKind.Absolute, out var u) && u.Scheme is "https" or "http"))
            throw new AppException("The e-ticket must be an uploaded file or a web link (https://…).");
        return s;
    }

    private async Task<BookingDto> One(int id, int me)
    {
        var b = await Full.FirstOrDefaultAsync(x => x.Id == id && (x.BuyerId == me || x.SellerId == me))
                ?? throw new AppException("Booking not found.", 404);
        var gateways = await SellerGatewaysFor([b.SellerId]);
        var rating = await db.SupplierRatings.Where(r => r.BookingId == b.Id).Select(r => (int?)r.Stars).FirstOrDefaultAsync();
        var orders = b.Source == BookingSource.InHouse && b.SellerId == me ? await WebOrdersFor([b.Id], me) : [];
        return BookingDto.From(b, me) with { SellerGateway = gateways.GetValueOrDefault(b.SellerId), MyRating = rating, WebOrder = orders.GetValueOrDefault(b.Id) };
    }
}

public record ConfirmRequest(string? Note, string? SupplierReference, string? TicketDetails, string? AttachmentUrl);
