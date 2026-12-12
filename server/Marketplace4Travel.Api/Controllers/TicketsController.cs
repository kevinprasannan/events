using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

public record TicketListingRequest(TicketKind Kind, string Title, string Venue, string City, DateTime ShowAt, string? SeatInfo, int Quantity,
    string? Currency, decimal FacePrice, decimal Price, string BookingRef, string FileId, string? Notes, bool DeclaredTransferable = false, string? SellerIdNumber = null);
public record TicketReportDto(int Id, string Reference, int? ListingId, string EventName, string? ListingStatus, string? SellerName, string Reason, string? Details,
    string ReporterName, string ReporterEmail, string? Organisation, string Status, string? AdminNote, string? DecidedBy, DateTime? DecidedAt, DateTime CreatedAt);
public record TicketReportDecision(string Action, string? Note, string? BlockWord);
public record TicketSaleBrief(string Reference, TicketSaleStatus Status, decimal SellerPayout, PayoutStatus PayoutStatus, string? DisputeReason);
public record TicketListingDto(int Id, TicketKind Kind, string Title, string Venue, string City, DateTime ShowAt, string? SeatInfo, int Quantity,
    string Currency, decimal FacePrice, decimal Price, decimal BuyerTotal, decimal BuyerFee, int SavingsPercent, string? Notes,
    string SellerMarket, string? SellerName, TicketListingStatus Status, string? ReviewNote, DateTime CreatedAt, bool IsOwn, TicketSaleBrief? Sale,
    bool DeclaredTransferable = false, string? SellerId = null, bool FileDeleted = false);
public record TicketSaleDto(int Id, string Reference, TicketSaleStatus Status, int ListingId, TicketKind Kind, string Title, string Venue, string City,
    DateTime ShowAt, string? SeatInfo, int Quantity, string Currency, decimal FacePrice, decimal Price, decimal BuyerFee, decimal SellerFee,
    decimal Total, decimal SellerPayout, string BuyerName, string? BuyerEmail, string? BuyerPhone, string SellerName, string? SellerGst, string? SellerAddress,
    DateTime CreatedAt, DateTime? PaidAt, DateTime? CompletedAt, string? DisputeReason, string? ResolutionNote, bool CanDownload, bool IsSeller,
    PayoutStatus PayoutStatus, string? PayoutReference, DateTime ReleaseBy);
public record TicketBuyRequest(string? Name, string? Email, string? Phone);
public record TicketDisputeRequest(string? Reason, string? Email);
public record TicketResolveRequest(bool Refund, string? Note);
public record TicketReviewRequest(bool Approve, string? Note);
public record TicketPayoutRequest(string? Reference);

public static class TicketMap
{
    public static TicketListingDto Listing(TicketListing l, TicketSettingsDto s, int? viewerId, bool showSeller, TicketSale? sale = null, bool showId = false)
    {
        var f = TicketResale.Fees(l.Price, s);
        return new TicketListingDto(l.Id, l.Kind, l.Title, l.Venue, l.City, l.ShowAt, l.SeatInfo, l.Quantity, l.Currency, l.FacePrice, l.Price, f.Total, f.BuyerFee,
            l.FacePrice > 0 ? (int)Math.Round((l.FacePrice - f.Total) / l.FacePrice * 100) : 0, l.Notes, l.MarketCode, showSeller ? l.Seller?.AgencyName : null,
            l.Status, l.ReviewNote, l.CreatedAt, viewerId == l.SellerId,
            sale == null ? null : new TicketSaleBrief(sale.Reference, sale.Status, sale.SellerPayout, sale.PayoutStatus, sale.DisputeReason),
            l.DeclaredTransferable, showId && l.SellerIdNumber != null ? $"{l.SellerIdType}: {l.SellerIdNumber}" : null, l.FileDeletedAt != null);
    }

    public static TicketSaleDto Sale(TicketSale x, TicketSettingsDto s, bool isSeller)
    {
        var l = x.Listing;
        return new TicketSaleDto(x.Id, x.Reference, x.Status, l.Id, l.Kind, l.Title, l.Venue, l.City, l.ShowAt, l.SeatInfo, l.Quantity, x.Currency, l.FacePrice,
            x.Price, x.BuyerFee, x.SellerFee, x.Total, x.SellerPayout, x.BuyerName, x.BuyerEmail, x.BuyerPhone, l.Seller.AgencyName, l.Seller.GstNumber, l.Seller.Address,
            x.CreatedAt, x.PaidAt, x.CompletedAt, x.DisputeReason, x.ResolutionNote,
            !isSeller && x.Status is TicketSaleStatus.Paid or TicketSaleStatus.Completed or TicketSaleStatus.Disputed, isSeller,
            x.PayoutStatus, isSeller ? x.PayoutReference : null, l.ShowAt.AddHours(s.HoldHoursAfterShow));
    }
}

/// <summary>Movie/event ticket resale for agents: sell unused tickets, buy others' (never above the printed price).</summary>
[ApiController]
[Authorize]
[Route("api/tickets")]
public class TicketsController(AppDbContext db, TicketResale tickets, PaymentGateway gateway) : ControllerBase
{
    private IQueryable<TicketSale> Sales => db.TicketSales.Include(x => x.Listing).ThenInclude(l => l.Seller);

    [HttpGet("settings")]
    public async Task<IActionResult> Settings()
    {
        var s = await tickets.GetSettingsAsync();
        var me = await db.Users.Where(u => u.Id == User.UserId()).Select(u => new { u.Id, u.MarketCode }).FirstAsync();
        var lastId = await db.TicketListings.Where(l => l.SellerId == me.Id && l.SellerIdNumber != null).OrderByDescending(l => l.Id).Select(l => l.SellerIdNumber).FirstOrDefaultAsync();
        var verified = await db.SupplierTrusts.AnyAsync(t => t.UserId == me.Id && t.Status == VerificationStatus.Verified);
        return Ok(new { s.Enabled, s.FeePercent, s.FeePayer, s.MaxPerShow, s.MaxListingsPerMonth, s.HoldHoursAfterShow, s.StopSalesMinutesBeforeShow, s.AutoPublish, paymentsEnabled = gateway.Enabled,
            marketOpen = TicketResale.MarketList(s).Contains(me.MarketCode), s.RequireDeclaration, s.SellerCheck, sellerVerified = verified, lastIdNumber = lastId,
            idLabel = me.MarketCode == "IN" ? "PAN" : me.MarketCode == "AE" ? "Emirates ID / trade licence no." : "ID / EIN", s.MaxValuePerMonth,
            blockedEvents = TicketResale.Words(s.BlockedEvents), s.DeleteFilesAfterDays });
    }

    [HttpPost("upload")]
    [RequestSizeLimit(UploadGuard.RequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<IActionResult> Upload(IFormFile file)
    {
        var (id, _) = await tickets.SaveFileAsync(file);
        return Ok(new { fileId = id, name = file.FileName });
    }

    [HttpGet]
    public async Task<List<TicketListingDto>> Browse([FromQuery] string? city, [FromQuery] TicketKind? kind, [FromQuery] string? q)
    {
        var me = User.UserId();
        var market = await db.Users.Where(u => u.Id == me).Select(u => u.MarketCode).FirstAsync();
        var s = await tickets.GetSettingsAsync();
        var query = await tickets.BuyableAsync(market);
        if (kind.HasValue) query = query.Where(l => l.Kind == kind);
        if (!string.IsNullOrWhiteSpace(city)) query = query.Where(l => l.City.Contains(city.Trim()));
        if (!string.IsNullOrWhiteSpace(q)) query = query.Where(l => l.Title.ToLower().Contains(q.Trim().ToLower()) || l.Venue.ToLower().Contains(q.Trim().ToLower()));
        return (await query.OrderBy(l => l.ShowAt).Take(200).ToListAsync()).Select(l => TicketMap.Listing(l, s, me, true)).ToList();
    }

    [HttpGet("mine")]
    public async Task<List<TicketListingDto>> Mine()
    {
        var me = User.UserId();
        var s = await tickets.GetSettingsAsync();
        var list = await db.TicketListings.Include(l => l.Seller).Where(l => l.SellerId == me).OrderByDescending(l => l.Id).Take(200).ToListAsync();
        var ids = list.Select(l => l.Id).ToList();
        var sales = await db.TicketSales.Where(x => ids.Contains(x.ListingId) && x.Status != TicketSaleStatus.AwaitingPayment && x.Status != TicketSaleStatus.Cancelled)
            .ToDictionaryAsync(x => x.ListingId);
        return list.Select(l => TicketMap.Listing(l, s, me, false, sales.GetValueOrDefault(l.Id))).ToList();
    }

    [HttpPost]
    public async Task<TicketListingDto> Create(TicketListingRequest r)
    {
        var me = User.UserId();
        if (!string.IsNullOrWhiteSpace(r.Currency) && r.Currency.Trim().ToUpperInvariant() != "INR")
            throw new AppException("Online payment supports INR tickets for now.");
        var l = await tickets.CreateAsync(me, r with { Currency = "INR" });
        return TicketMap.Listing(l, await tickets.GetSettingsAsync(), me, false);
    }

    [HttpPost("{id:int}/withdraw")]
    public async Task<IActionResult> Withdraw(int id)
    {
        var l = await db.TicketListings.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == User.UserId()) ?? throw new AppException("Not found", 404);
        if (l.Status is not (TicketListingStatus.Live or TicketListingStatus.PendingReview)) throw new AppException("Only unsold listings can be withdrawn.");
        if (l.ReservedUntil > DateTime.UtcNow) throw new AppException("A buyer is paying for this ticket right now. Try again in a few minutes.");
        l.Status = TicketListingStatus.Withdrawn;
        await db.SaveChangesAsync();
        return Ok(new { message = "Listing withdrawn." });
    }

    [HttpGet("{id:int}/file")]
    public async Task<IActionResult> ListingFile(int id)
    {
        var l = await db.TicketListings.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == User.UserId()) ?? throw new AppException("Not found", 404);
        if (l.FileDeletedAt != null) throw new AppException("The ticket file was deleted after the show (privacy).", 404);
        var (path, type) = tickets.FilePath(l.TicketFile);
        return PhysicalFile(path, type);
    }

    /// <summary>Start buying: the ticket is held for 15 minutes while the buyer pays online.</summary>
    [HttpPost("{id:int}/buy")]
    public async Task<CheckoutDto> Buy(int id)
    {
        if (!gateway.Enabled) throw new AppException("Online payments are not available right now.");
        var me = await db.Users.FirstAsync(u => u.Id == User.UserId());
        var sale = await tickets.StartPurchaseAsync(id, me.Id, null, me.FullName, me.Email, me.Phone, me.MarketCode);
        var payment = new Payment { UserId = me.Id, Purpose = PaymentPurpose.TicketResale, Amount = sale.Total, Currency = "INR", TicketSaleId = sale.Id, Provider = gateway.Provider };
        var minor = (long)Math.Round(payment.Amount * 100m);
        var go = await gateway.CreateCheckoutAsync(minor, "INR", $"m4t_tkt_{sale.Id}", $"c{payment.UserId}");
        payment.GatewayOrderId = go.OrderId;
        db.Payments.Add(payment);
        await db.SaveChangesAsync();
        return new CheckoutDto(payment.Id, payment.Provider, payment.GatewayOrderId, gateway.PublicKey, minor, "INR", $"Resale ticket {sale.Reference}", me.FullName, me.Email, me.Phone, go.Token, go.Mid, go.Host);
    }

    [HttpGet("purchases")]
    public async Task<List<TicketSaleDto>> Purchases()
    {
        var me = User.UserId();
        var s = await tickets.GetSettingsAsync();
        var list = await Sales.Where(x => x.BuyerUserId == me && x.Status != TicketSaleStatus.AwaitingPayment && x.Status != TicketSaleStatus.Cancelled).OrderByDescending(x => x.Id).ToListAsync();
        return list.Select(x => TicketMap.Sale(x, s, false)).ToList();
    }

    private async Task<(TicketSale Sale, bool IsSeller)> MySale(string reference)
    {
        var me = User.UserId();
        var x = await Sales.FirstOrDefaultAsync(s => s.Reference == reference && (s.BuyerUserId == me || s.Listing.SellerId == me)) ?? throw new AppException("Not found", 404);
        return (x, x.Listing.SellerId == me);
    }

    [HttpGet("sales/{reference}")]
    public async Task<TicketSaleDto> Sale(string reference)
    {
        var (x, seller) = await MySale(reference);
        return TicketMap.Sale(x, await tickets.GetSettingsAsync(), seller);
    }

    [HttpGet("sales/{reference}/file")]
    public async Task<IActionResult> SaleFile(string reference)
    {
        var (x, seller) = await MySale(reference);
        if (!seller && x.Status is not (TicketSaleStatus.Paid or TicketSaleStatus.Completed or TicketSaleStatus.Disputed)) throw new AppException("The ticket is available after payment.", 403);
        if (x.Listing.FileDeletedAt != null) throw new AppException("The ticket file was deleted after the show (privacy).", 404);
        var (path, type) = tickets.FilePath(x.Listing.TicketFile);
        return PhysicalFile(path, type, $"{x.Reference}{Path.GetExtension(path)}");
    }

    [HttpPost("sales/{reference}/confirm")]
    public async Task<IActionResult> Confirm(string reference)
    {
        var (x, seller) = await MySale(reference);
        if (seller) throw new AppException("Only the buyer can confirm.");
        await tickets.ConfirmAsync(x);
        return Ok(new { message = "Thanks! The seller will be paid." });
    }

    [HttpPost("sales/{reference}/dispute")]
    public async Task<IActionResult> Dispute(string reference, TicketDisputeRequest r)
    {
        var (x, seller) = await MySale(reference);
        if (seller) throw new AppException("Only the buyer can report a problem.");
        await tickets.DisputeAsync(x, r.Reason);
        return Ok(new { message = "Problem reported. Payment to the seller is on hold while we review it." });
    }
}

/// <summary>Resale tickets on an agent's portal, for travellers (guest checkout, online payment).</summary>
[ApiController]
[AllowAnonymous]
[Route("api/sites/{slug}/tickets")]
public class SiteTicketsController(AppDbContext db, TicketResale tickets, ChannelService channels, PaymentGateway gateway, PaymentFulfilment fulfilment) : ControllerBase
{
    private async Task<Portal> PortalAsync(string slug)
    {
        var p = await db.Portals.Include(x => x.Owner).FirstOrDefaultAsync(x => x.Slug == slug.ToLower()) ?? throw new AppException("Not found", 404);
        var s = await tickets.GetSettingsAsync();
        var live = p.IsActive && !p.SuspendedByAdmin && p.B2CEnabled && s.Enabled && s.AllowTravellers && (await channels.EntitlementAsync(p.OwnerId)).Portal;
        if (!live) throw new AppException("Tickets are not offered on this site.", 404);
        return p;
    }

    [HttpGet]
    public async Task<List<TicketListingDto>> List(string slug, [FromQuery] string? city)
    {
        var p = await PortalAsync(slug);
        var s = await tickets.GetSettingsAsync();
        var q = await tickets.BuyableAsync(p.Owner.MarketCode);
        if (!string.IsNullOrWhiteSpace(city)) q = q.Where(l => l.City.Contains(city.Trim()));
        return (await q.OrderBy(l => l.ShowAt).Take(200).ToListAsync()).Select(l => TicketMap.Listing(l, s, null, false)).ToList();
    }

    [HttpPost("{id:int}/buy")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Buy(string slug, int id, TicketBuyRequest r)
    {
        var p = await PortalAsync(slug);
        if (!gateway.Enabled) throw new AppException("Online payments are not available right now.");
        var sale = await tickets.StartPurchaseAsync(id, null, p.Id, r.Name ?? "", r.Email, r.Phone, p.Owner.MarketCode);
        var payment = new Payment { UserId = p.OwnerId, Purpose = PaymentPurpose.TicketResale, Amount = sale.Total, Currency = "INR", TicketSaleId = sale.Id, Provider = gateway.Provider };
        var minor = (long)Math.Round(payment.Amount * 100m);
        var go = await gateway.CreateCheckoutAsync(minor, "INR", $"m4t_tkt_{sale.Id}", $"c{payment.UserId}");
        payment.GatewayOrderId = go.OrderId;
        db.Payments.Add(payment);
        await db.SaveChangesAsync();
        return Ok(new
        {
            reference = sale.Reference,
            checkout = new CheckoutDto(payment.Id, payment.Provider, payment.GatewayOrderId, gateway.PublicKey, minor, "INR", $"{p.BrandName} · ticket {sale.Reference}", sale.BuyerName, sale.BuyerEmail ?? "", sale.BuyerPhone ?? "", go.Token, go.Mid, go.Host),
        });
    }

    private async Task<TicketSale> GuestSale(string slug, string reference, string? email)
    {
        var p = await db.Portals.FirstOrDefaultAsync(x => x.Slug == slug.ToLower()) ?? throw new AppException("Not found", 404);
        var x = await db.TicketSales.Include(s => s.Listing).ThenInclude(l => l.Seller).FirstOrDefaultAsync(s => s.Reference == reference && s.PortalId == p.Id);
        if (x == null || string.IsNullOrWhiteSpace(email) || !string.Equals(x.BuyerEmail, email.Trim(), StringComparison.OrdinalIgnoreCase))
            throw new AppException("Ticket purchase not found. Check the reference and email.", 404);
        return x;
    }

    [HttpPost("sales/{reference}/verify")]
    public async Task<TicketSaleDto> Verify(string slug, string reference, VerifyPaymentRequest req, [FromQuery] string? email)
    {
        var x = await GuestSale(slug, reference, email);
        var pay = await db.Payments.FirstOrDefaultAsync(p => p.Id == req.PaymentId && p.TicketSaleId == x.Id) ?? throw new AppException("Payment not found.", 404);
        if (pay.GatewayOrderId != req.OrderId) throw new AppException("Payment details don't match.");
        if (pay.Status != PaymentStatus.Paid)
        {
            var paidId = await gateway.VerifyAsync(req.OrderId, req.GatewayPaymentId, req.Signature, (long)Math.Round(pay.Amount * 100m));
            if (paidId == null)
            {
                pay.Status = PaymentStatus.Failed; pay.FailureReason = "Signature verification failed";
                await db.SaveChangesAsync();
                throw new AppException("We couldn't verify this payment.");
            }
            await fulfilment.MarkPaidAsync(pay, paidId);
            await db.SaveChangesAsync();
        }
        return TicketMap.Sale(await GuestSale(slug, reference, email), await tickets.GetSettingsAsync(), false);
    }

    [HttpGet("sales/{reference}")]
    [EnableRateLimiting("auth")]
    public async Task<TicketSaleDto> Get(string slug, string reference, [FromQuery] string? email) =>
        TicketMap.Sale(await GuestSale(slug, reference, email), await tickets.GetSettingsAsync(), false);

    [HttpGet("sales/{reference}/file")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> File(string slug, string reference, [FromQuery] string? email)
    {
        var x = await GuestSale(slug, reference, email);
        if (x.Status is not (TicketSaleStatus.Paid or TicketSaleStatus.Completed or TicketSaleStatus.Disputed)) throw new AppException("The ticket is available after payment.", 403);
        var (path, type) = tickets.FilePath(x.Listing.TicketFile);
        return PhysicalFile(path, type, $"{x.Reference}{Path.GetExtension(path)}");
    }

    [HttpPost("sales/{reference}/confirm")]
    public async Task<IActionResult> Confirm(string slug, string reference, TicketDisputeRequest r)
    {
        await tickets.ConfirmAsync(await GuestSale(slug, reference, r.Email));
        return Ok(new { message = "Thanks for confirming!" });
    }

    [HttpPost("sales/{reference}/dispute")]
    public async Task<IActionResult> Dispute(string slug, string reference, TicketDisputeRequest r)
    {
        await tickets.DisputeAsync(await GuestSale(slug, reference, r.Email), r.Reason);
        return Ok(new { message = "Problem reported. We'll look into it and get back to you." });
    }
}

/// <summary>Admin: resale rules, review queue, held/disputed sales and seller payouts.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/tickets")]
public class AdminTicketsController(AppDbContext db, TicketResale tickets, NotificationService notify) : ControllerBase
{
    [HttpGet("settings")]
    public Task<TicketSettingsDto> Get() => tickets.GetSettingsAsync();

    [HttpPut("settings")]
    public async Task<IActionResult> Save(TicketSettingsDto s) { await tickets.SaveSettingsAsync(s); return Ok(new { message = "Settings saved." }); }

    [HttpGet("listings")]
    public async Task<List<TicketListingDto>> Listings([FromQuery] TicketListingStatus? status)
    {
        var s = await tickets.GetSettingsAsync();
        var q = db.TicketListings.Include(l => l.Seller).AsQueryable();
        if (status.HasValue) q = q.Where(l => l.Status == status);
        return (await q.OrderByDescending(l => l.Id).Take(300).ToListAsync()).Select(l => TicketMap.Listing(l, s, null, true, showId: true)).ToList();
    }

    [HttpGet("listings/{id:int}/file")]
    public async Task<IActionResult> File(int id)
    {
        var l = await db.TicketListings.FindAsync(id) ?? throw new AppException("Not found", 404);
        if (l.FileDeletedAt != null) throw new AppException("The ticket file was deleted after the show (privacy).", 404);
        var (path, type) = tickets.FilePath(l.TicketFile);
        return PhysicalFile(path, type);
    }

    [HttpGet("reports")]
    public async Task<List<TicketReportDto>> Reports([FromQuery] string? status)
    {
        var q = db.TicketReports.Include(r => r.Listing).ThenInclude(l => l!.Seller).AsQueryable();
        if (!string.IsNullOrWhiteSpace(status) && status != "all") q = q.Where(r => r.Status == status);
        return (await q.OrderByDescending(r => r.Id).Take(300).ToListAsync()).Select(TicketReportMap.Dto).ToList();
    }

    [HttpPost("reports/{id:int}/decide")]
    public async Task<TicketReportDto> Decide(int id, TicketReportDecision d)
    {
        var admin = await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.FullName).FirstAsync();
        var r = await tickets.DecideReportAsync(id, d.Action, d.Note, d.BlockWord, admin);
        await db.Entry(r).Reference(x => x.Listing).LoadAsync();
        if (r.Listing != null) await db.Entry(r.Listing).Reference(x => x.Seller).LoadAsync();
        return TicketReportMap.Dto(r);
    }

    [HttpPost("listings/{id:int}/review")]
    public async Task<IActionResult> Review(int id, TicketReviewRequest r)
    {
        var l = await db.TicketListings.FindAsync(id) ?? throw new AppException("Not found", 404);
        if (r.Approve)
        {
            if (l.Status != TicketListingStatus.PendingReview) throw new AppException("Only listings waiting for review can be approved.");
            l.Status = TicketListingStatus.Live;
        }
        else
        {
            if (l.Status is TicketListingStatus.Sold) throw new AppException("This ticket is already sold. Use the sale to refund instead.");
            l.Status = l.Status == TicketListingStatus.PendingReview ? TicketListingStatus.Rejected : TicketListingStatus.Removed;
        }
        l.ReviewNote = string.IsNullOrWhiteSpace(r.Note) ? null : r.Note.Trim();
        await notify.NotifyAsync(l.SellerId, "ticket.review", r.Approve ? "Ticket listed" : "Ticket listing removed",
            r.Approve ? $"{l.Title} ({l.ShowAt:dd MMM yyyy}) is now live for resale." : $"{l.Title}: your resale listing was {(l.Status == TicketListingStatus.Rejected ? "not approved" : "removed")}.{(l.ReviewNote != null ? $" Reason: {l.ReviewNote}" : "")}",
            "/app/tickets?tab=selling");
        await db.SaveChangesAsync();
        return Ok(new { message = r.Approve ? "Approved." : "Removed." });
    }

    [HttpGet("sales")]
    public async Task<List<TicketSaleDto>> Sales([FromQuery] TicketSaleStatus? status)
    {
        var s = await tickets.GetSettingsAsync();
        var q = db.TicketSales.Include(x => x.Listing).ThenInclude(l => l.Seller).Where(x => x.Status != TicketSaleStatus.AwaitingPayment && x.Status != TicketSaleStatus.Cancelled);
        if (status.HasValue) q = q.Where(x => x.Status == status);
        return (await q.OrderByDescending(x => x.Id).Take(300).ToListAsync()).Select(x => TicketMap.Sale(x, s, true)).ToList();
    }

    [HttpPost("sales/{id:int}/resolve")]
    public async Task<IActionResult> Resolve(int id, TicketResolveRequest r)
    {
        var x = await db.TicketSales.Include(s => s.Listing).ThenInclude(l => l.Seller).FirstOrDefaultAsync(s => s.Id == id) ?? throw new AppException("Not found", 404);
        await tickets.ResolveAsync(x, r.Refund, r.Note);
        return Ok(new { message = r.Refund ? "Marked for refund. Refund the buyer through the payment gateway." : "Released to the seller." });
    }

    [HttpPost("sales/{id:int}/payout")]
    public async Task<IActionResult> Payout(int id, TicketPayoutRequest r)
    {
        var x = await db.TicketSales.Include(s => s.Listing).FirstOrDefaultAsync(s => s.Id == id) ?? throw new AppException("Not found", 404);
        if (x.PayoutStatus != PayoutStatus.Pending) throw new AppException("No payout is due on this sale.");
        x.PayoutStatus = PayoutStatus.Settled; x.PayoutReference = string.IsNullOrWhiteSpace(r.Reference) ? null : r.Reference.Trim(); x.PayoutAt = DateTime.UtcNow;
        await notify.NotifyAsync(x.Listing.SellerId, "ticket.payout", "Ticket payout sent", $"{x.Reference}: {x.Currency} {x.SellerPayout:N0} transferred{(x.PayoutReference != null ? $" (ref {x.PayoutReference})" : "")}.", "/app/tickets?tab=selling", email: false);
        await db.SaveChangesAsync();
        return Ok(new { message = "Payout recorded." });
    }
}

public static class TicketReportMap
{
    public static TicketReportDto Dto(TicketReport r) => new(r.Id, r.Reference, r.ListingId, r.EventName, r.Listing?.Status.ToString(), r.Listing?.Seller?.AgencyName, r.Reason, r.Details,
        r.ReporterName, r.ReporterEmail, r.Organisation, r.Status, r.AdminNote, r.DecidedBy, r.DecidedAt, r.CreatedAt);
}

/// <summary>"Report this listing": organisers, rights holders or anyone (no login), rate limited.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/ticket-reports")]
public class TicketReportsController(TicketResale tickets) : ControllerBase
{
    [HttpGet("reasons")] public string[] Reasons() => TicketResale.ReportReasons;

    [HttpPost, EnableRateLimiting("auth")]
    public async Task<IActionResult> Report(TicketReportRequest r)
    {
        var rep = await tickets.ReportAsync(r, HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(new { reference = rep.Reference, message = $"Thank you. Your report {rep.Reference} was sent to the Marketplace4Travel team; we reply by email." });
    }
}
