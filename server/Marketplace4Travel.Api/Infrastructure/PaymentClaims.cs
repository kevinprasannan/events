using Marketplace4Travel.Api.Controllers;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Pending = waiting for level 1 (the supplier checks the money arrived). Old flow: PendingBuyer = supplier confirmed, waiting for the buyer agency (level 2).
/// New flow (owner, 27 Nov 2026, "seller checks twice"): PendingApproval = a person at the seller marked "Money arrived", waiting for a different person
/// (owner or Manager) to approve (level 2). Disputed = the buyer says it doesn't match (settled between the agencies).
/// </summary>
public enum PaymentClaimStatus { Pending = 1, Approved = 2, Rejected = 3, Withdrawn = 4, PendingBuyer = 5, Disputed = 6, PendingApproval = 7 }

/// <summary>
/// A payment the buyer made outside the platform's gateway (owner, 20 Nov 2026: "upload transaction, it goes to the supplier, they need to approve"):
/// against the credit account with a supplier (ConnectionId) or for one booking paid separately (BookingId). The proof is a private file.
/// Nothing changes until the supplier approves: then the credit is freed (ledger) or the booking is marked paid. Gateway payments don't need this.
/// </summary>
public class PaymentClaim
{
    public int Id { get; set; }
    public int BuyerId { get; set; }
    public User Buyer { get; set; } = null!;
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;
    public int? ConnectionId { get; set; }
    public int? BookingId { get; set; }
    public Booking? Booking { get; set; }
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    public string Method { get; set; } = "Bank transfer";
    public string? Reference { get; set; }
    public DateTime PaidOn { get; set; }
    public string? Note { get; set; }
    public string? FilePath { get; set; }
    public string? FileName { get; set; }
    public PaymentClaimStatus Status { get; set; } = PaymentClaimStatus.Pending;
    public string? ReviewNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ReviewedAt { get; set; }

    // ---- Two-level verification (owner, 21 Nov 2026: "manual payment need to verify two level"; chose supplier, then buyer agency) ----
    /// <summary>"Buyer" = the buyer sent the proof; "Seller" = the supplier recorded money received (level 1 already done).</summary>
    public string Origin { get; set; } = "Buyer";
    /// <summary>What the supplier confirmed receiving (level 1); can be less than the buyer claimed.</summary>
    public decimal? ReceivedAmount { get; set; }
    public DateTime? SupplierConfirmedAt { get; set; }
    public DateTime? BuyerConfirmedAt { get; set; }
    /// <summary>Level 2 done by the system after the buyer stayed silent past the time limit (admin switch).</summary>
    public bool AutoConfirmed { get; set; }
    /// <summary>Why not online, when online payment was available (online first).</summary>
    public string? ManualReason { get; set; }
    /// <summary>Transaction reference in upper-case letters and digits only, to block the same reference twice.</summary>
    public string? RefKey { get; set; }
    public PaymentMode Via { get; set; } = PaymentMode.Offline;
    public DateTime? EscalatedAt { get; set; }
    public string? DisputeReason { get; set; }
    public string? AdminNote { get; set; }
    public int? AdminId { get; set; }

    // ---- Seller checks twice (owner, 27 Nov 2026: "it needs to be reverse ... two-level confirmation on the receiving side") ----
    /// <summary>"New" = level 1 and level 2 both at the seller (two different people); "Old" = supplier, then buyer agency. Kept from when the claim started.</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(10)] public string Flow { get; set; } = "Old";
    /// <summary>Who did level 1 at the seller: staff login id, 0 = the agency owner; and the name (for the audit and the seller's screens).</summary>
    public int? Level1StaffId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? Level1By { get; set; }
    /// <summary>Who approved (level 2, new flow): staff login id, 0 = the owner.</summary>
    public int? Level2StaffId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(120)] public string? Level2By { get; set; }
    public DateTime? Level2At { get; set; }
    /// <summary>Approved by one person only (a solo seller, by the admin's single-approval rule or after the wait + re-typed amount).</summary>
    public bool SingleApproval { get; set; }
    /// <summary>The amount that counts: what the supplier confirmed, else what was claimed.</summary>
    public decimal Final => ReceivedAmount ?? Amount;
    /// <summary>Account payments: the bookings the buyer picked ("12,15"); none = oldest due first; anything left over = top-up balance (3 Dec 2026).</summary>
    public string? AllocateTo { get; set; }
}

public record PaymentClaimDto(int Id, string Status, int? ConnectionId, int? BookingId, string? BookingReference, decimal Amount, string Currency, string Method, string? Reference,
    DateTime PaidOn, string? Note, bool HasFile, string? FileName, string? ReviewNote, DateTime CreatedAt, DateTime? ReviewedAt, string Buyer, string Seller, bool IsSeller,
    string Origin = "Buyer", decimal? ReceivedAmount = null, DateTime? SupplierConfirmedAt = null, DateTime? BuyerConfirmedAt = null, bool AutoConfirmed = false,
    string? ManualReason = null, string? DisputeReason = null, string? AdminNote = null, DateTime? EscalatedAt = null, string Stage = "", int Level = 0,
    string Flow = "Old", string? Level1By = null, string? Level2By = null, DateTime? Level2At = null, bool SingleApproval = false,
    /// <summary>What this viewer (seller side, new flow) may do next: "level1", "level2", "level2-retype" (solo owner after the wait), or null; with why not / how long to wait.</summary>
    string? MyStep = null, string? MyStepNote = null);

public class PaymentClaimService(AppDbContext db, MarketService market, NotificationService notify, AuditService audit, IConfiguration config, IWebHostEnvironment env, ManualPayService manual, UploadGuard guard)
{
    public static readonly string[] Methods = ["Bank transfer", "UPI", "Cash", "Cheque", "Card", "Other"];
    private string Dir => Path.Combine(Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files")), "payments");
    private IQueryable<PaymentClaim> Full => db.PaymentClaims.Include(c => c.Buyer).Include(c => c.Seller).Include(c => c.Booking);
    private static string? Clean(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    /// <summary>The seller's people (who did level 1 / 2) are shown only to the seller; the buyer sees the status.</summary>
    public static PaymentClaimDto Dto(PaymentClaim c, int viewerId) => new(c.Id, c.Status.ToString(), c.ConnectionId, c.BookingId, c.Booking?.Reference, c.Amount, c.Currency, c.Method,
        c.Reference, c.PaidOn, c.Note, c.FilePath != null, c.FileName, c.ReviewNote, c.CreatedAt, c.ReviewedAt, c.Buyer.AgencyName, c.Seller.AgencyName, c.SellerId == viewerId,
        c.Origin, c.ReceivedAmount, c.SupplierConfirmedAt, c.BuyerConfirmedAt, c.AutoConfirmed, c.ManualReason, c.DisputeReason, c.AdminNote, c.EscalatedAt, Stage(c), Level(c),
        c.Flow, c.SellerId == viewerId ? c.Level1By : null, c.SellerId == viewerId ? c.Level2By : null, c.Level2At, c.SingleApproval);

    /// <summary>Where a manual payment stands, in words for both sides.</summary>
    public static string Stage(PaymentClaim c) => c.Flow == "New" ? c.Status switch
    {
        PaymentClaimStatus.Pending => "Sent: waiting for the seller to check the money arrived (level 1 of 2)",
        PaymentClaimStatus.PendingApproval => "Received by the seller: waiting for their approval by a second person (level 2 of 2)",
        PaymentClaimStatus.Disputed => "Disputed: the received amount doesn't match what was sent; settle it between the agencies",
        PaymentClaimStatus.Approved => c.SingleApproval ? "Approved and paid (single approval at the seller)"
            : c.AutoConfirmed ? "Approved and paid (level 2 confirmed automatically after the time limit)" : "Approved and paid (checked by two people at the seller)",
        PaymentClaimStatus.Rejected => "Not approved",
        _ => "Withdrawn",
    } : c.Status switch
    {
        PaymentClaimStatus.Pending => "Level 1 of 2: waiting for the supplier to confirm receipt",
        PaymentClaimStatus.PendingBuyer => "Level 2 of 2: waiting for the buyer agency to confirm the amount and reference",
        PaymentClaimStatus.Disputed => $"Disputed: {Brand.Name} support is checking",
        PaymentClaimStatus.Approved => c.AutoConfirmed ? "Verified (level 2 confirmed automatically after the time limit)" : c.BuyerConfirmedAt != null ? "Verified at both levels" : "Approved",
        PaymentClaimStatus.Rejected => "Not approved",
        _ => "Withdrawn",
    };
    public static int Level(PaymentClaim c) => c.Status switch { PaymentClaimStatus.Pending => 1, PaymentClaimStatus.PendingBuyer or PaymentClaimStatus.PendingApproval => 2, PaymentClaimStatus.Approved => 3, _ => 0 };

    private async Task LogAsync(int userId, string action, string title, PaymentClaim c, AuditSeverity sev = AuditSeverity.Info)
    {
        var name = await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync();
        await audit.LogAsync(AuditCategory.Money, action, title, userId, sev, actorName: name, actorRole: "Agent", actorUserId: userId, entityType: "PaymentClaim", entityId: c.Id.ToString());
    }

    /// <summary>Buyer sends a payment with its proof. Nothing is paid until the supplier approves.</summary>
    public async Task<PaymentClaim> SubmitAsync(int buyerId, int? connectionId, int? bookingId, decimal amount, string? method, string? reference, DateTime paidOn, string? note, IFormFile? file, string? reason = null, string? allocateTo = null)
    {
        if ((connectionId == null) == (bookingId == null)) throw new AppException("Send the payment for a supplier account or for one booking.");
        if (!Methods.Contains(method)) throw new AppException("Choose how you paid: bank transfer, UPI, cash, cheque, card or other.");
        reference = Clean(reference, 100);
        if (method != "Cash" && reference == null) throw new AppException("Enter the transaction reference (UTR / UPI / cheque number).");
        if (paidOn.Date > DateTime.UtcNow.Date.AddDays(1) || paidOn.Date < DateTime.UtcNow.Date.AddDays(-365)) throw new AppException("Enter the date you paid (not in the future).");
        if (file == null || file.Length == 0) throw new AppException("Attach the payment proof: a screenshot, receipt or bank advice (PDF, JPG or PNG).");
        amount = Math.Round(amount, 2);
        if (amount <= 0) throw new AppException("Enter the amount you paid.");
        var claim = new PaymentClaim { BuyerId = buyerId, Amount = amount, Method = method!, Reference = reference, RefKey = ManualPayService.RefKeyOf(reference), PaidOn = paidOn.Date,
            Note = Clean(note, 500), ManualReason = Clean(reason, 300), Flow = ManualPayService.FlowFor(await manual.GetAsync()) };
        if (connectionId != null)
        {
            var c = await db.Connections.Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == connectionId && x.BuyerId == buyerId) ?? throw new AppException("Not found", 404);
            if (c.Status != ConnectionStatus.Accepted && c.Status != ConnectionStatus.Blocked) throw new AppException("This handshake is not active.");
            await manual.CheckAsync(buyerId, c.SellerId, "INR", amount, manual.OnlineForCredit, reason, reference);
            var pending = await db.PaymentClaims.Where(x => x.ConnectionId == c.Id && ManualPayService.Open.Contains(x.Status)).SumAsync(x => (decimal?)(x.ReceivedAmount ?? x.Amount)) ?? 0;
            // A Top-up / Both account takes more than what is owed: the rest becomes top-up balance (3 Dec 2026).
            if (amount + pending > AgencyAccountService.MaxPayment(c)) throw new AppException(pending > 0
                ? $"You owe INR {c.CreditUsed:N2} and INR {pending:N2} is already waiting for approval. Enter INR {Math.Max(0, c.CreditUsed - pending):N2} or less."
                : $"You owe INR {c.CreditUsed:N2} to this supplier. Enter that amount or less.");
            claim.ConnectionId = c.Id; claim.SellerId = c.SellerId; claim.Currency = "INR"; claim.AllocateTo = allocateTo;
        }
        else
        {
            var b = await db.Bookings.FirstOrDefaultAsync(x => x.Id == bookingId && x.BuyerId == buyerId) ?? throw new AppException("Not found", 404);
            if (b.PaymentMethod != BookingPaymentMethod.Direct || b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("Nothing to pay on this booking.");
            if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed.");
            if (MarketService.AwaitingSellerAnswer(b, await db.Inventories.Where(i => i.Id == b.InventoryId).Select(i => i.BookingMode).FirstAsync()))
                throw new AppException(MarketService.AwaitingSellerMessage);
            if (await db.PaymentClaims.AnyAsync(x => x.BookingId == b.Id && ManualPayService.Open.Contains(x.Status))) throw new AppException("A payment for this booking is already waiting for confirmation.");
            await manual.CheckAsync(buyerId, b.SellerId, b.Currency, amount, await manual.OnlineForBookingAsync(b), reason, reference);
            var left = PaymentFollowUpService.Outstanding(b);
            if (amount > left + 0.5m) throw new AppException($"Only {b.Currency} {left:N2} is still to pay on this booking. Enter that amount or less.");
            claim.BookingId = b.Id; claim.SellerId = b.SellerId; claim.Currency = b.Currency;
            b.BuyerPaymentNote = $"{method}{(reference != null ? $", ref {reference}" : "")}, paid {paidOn:dd MMM yyyy}: proof sent for approval";
        }
        // The proof: a private file (PDF / image, checked by content).
        // Size (admin), limits, type + content, risky PDFs, clean photos: UploadGuard.
        var up = await guard.CheckAsync(file, UploadAreas.Payments, UploadGuard.PdfJpgPng, "Upload a PDF, JPG or PNG.");
        Directory.CreateDirectory(Dir);
        claim.FilePath = Guid.NewGuid().ToString("N") + up.Ext;
        await File.WriteAllBytesAsync(Path.Combine(Dir, claim.FilePath), up.Bytes);
        await guard.AcceptedAsync(up, claim.FilePath);
        claim.FileName = Clean(Path.GetFileName(file.FileName ?? "proof"), 120);
        db.PaymentClaims.Add(claim);
        await db.SaveChangesAsync();
        var buyer = await db.Users.AsNoTracking().FirstAsync(u => u.Id == buyerId);
        var what = claim.BookingId != null ? $"booking {(await db.Bookings.Where(x => x.Id == claim.BookingId).Select(x => x.Reference).FirstAsync())}" : "your credit account";
        await notify.NotifyAsync(claim.SellerId, "payment.claim", "Payment proof to approve",
            $"{buyer.AgencyName} sent a payment of {claim.Currency} {claim.Amount:N0} for {what} ({claim.Method}{(claim.Reference != null ? $", ref {claim.Reference}" : "")}). " +
            (claim.Flow == "New" ? "Check your bank and mark \"Money arrived\" (level 1); then the owner or a Manager approves it (level 2)." : "Check your bank and approve or reject it."),
            claim.BookingId != null ? "/app/sales" : "/app/network?tab=buyers", sms: true);
        await LogAsync(buyerId, "payment.claim.submitted", $"Payment proof sent: {claim.Currency} {claim.Amount:N2} ({claim.Method})", claim);
        await db.SaveChangesAsync();
        return claim;
    }

    public async Task<List<PaymentClaimDto>> ListAsync(int userId, int? connectionId, int? bookingId, string? role, string? status)
    {
        var q = Full.AsNoTracking().Where(c => c.BuyerId == userId || c.SellerId == userId);
        if (connectionId != null) q = q.Where(c => c.ConnectionId == connectionId);
        if (bookingId != null) q = q.Where(c => c.BookingId == bookingId);
        if (role == "seller") q = q.Where(c => c.SellerId == userId);
        if (role == "buyer") q = q.Where(c => c.BuyerId == userId);
        if (Enum.TryParse<PaymentClaimStatus>(status, true, out var st)) q = q.Where(c => c.Status == st);
        var list = await q.OrderByDescending(c => c.Id).Take(200).ToListAsync();
        var mineAsSeller = list.Where(c => c.SellerId == userId && c.Flow == "New" && c.Status is PaymentClaimStatus.Pending or PaymentClaimStatus.PendingApproval).ToList();
        if (mineAsSeller.Count == 0) return list.Select(c => Dto(c, userId)).ToList();
        // The seller's next step for this person (level 1 / level 2 / not you / wait), new flow only.
        var actor = await manual.ActorAsync(userId);
        var steps = new Dictionary<int, (string? Step, string? Note)>();
        foreach (var c in mineAsSeller) steps[c.Id] = await manual.NextStepAsync(c, actor);
        return list.Select(c => steps.TryGetValue(c.Id, out var x) ? Dto(c, userId) with { MyStep = x.Step, MyStepNote = x.Note } : Dto(c, userId)).ToList();
    }

    public async Task<(string Path, string Name, string Type)> FileAsync(int id, int userId, bool isAdmin)
    {
        var c = await Full.FirstOrDefaultAsync(x => x.Id == id && (isAdmin || x.BuyerId == userId || x.SellerId == userId)) ?? throw new AppException("Not found", 404);
        if (c.FilePath == null) throw new AppException("No file.", 404);
        var path = Path.Combine(Dir, c.FilePath);
        if (!File.Exists(path)) throw new AppException("The file is no longer available.", 404);
        if (!isAdmin) await LogAsync(userId, "payment.claim.viewed", "Payment proof opened", c);
        await db.SaveChangesAsync();
        var type = c.FilePath.EndsWith(".pdf") ? "application/pdf" : c.FilePath.EndsWith(".png") ? "image/png" : "image/jpeg";
        return (path, c.FileName ?? Path.GetFileName(path), type);
    }

    /// <summary>
    /// Supplier confirms receipt (level 1). With two-level verification the buyer agency then confirms the amount and reference (level 2) before
    /// anything is paid; without it the credit is freed / the booking marked paid at once. <paramref name="received"/> = what actually arrived (≤ claimed).
    /// </summary>
    public async Task<PaymentClaim> ApproveAsync(int sellerId, int id, string? note, decimal? received = null)
    {
        var c = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == sellerId) ?? throw new AppException("Not found", 404);
        // New flow: level 1 ("Money arrived") and level 2 (approval by a different person) are both done here at the seller.
        if (c.Flow == "New")
        {
            if (c.Status == PaymentClaimStatus.PendingApproval) return await manual.Level2Async(c, received, note);
            if (c.Status != PaymentClaimStatus.Pending) throw new AppException("This payment was already handled.");
            if (received is { } r1 && (r1 <= 0 || r1 > c.Amount)) throw new AppException($"Enter what you received: more than 0 and up to {c.Currency} {c.Amount:N2}.");
            return await manual.Level1Async(c, received is { } got1 ? Math.Round(got1, 2) : c.Amount, note);
        }
        if (c.Status != PaymentClaimStatus.Pending) throw new AppException("This payment was already handled.");
        if (received is { } r && (r <= 0 || r > c.Amount)) throw new AppException($"Enter what you received: more than 0 and up to {c.Currency} {c.Amount:N2}.");
        var s = await manual.GetAsync();
        if (s.TwoLevel)
        {
            var who = await manual.ActorAsync(sellerId);
            c.Level1StaffId = who.StaffId; c.Level1By = who.Name;
            c.ReceivedAmount = received is { } got ? Math.Round(got, 2) : c.Amount;
            c.SupplierConfirmedAt = DateTime.UtcNow; c.ReviewNote = Clean(note, 300); c.Status = PaymentClaimStatus.PendingBuyer;
            var diff = c.ReceivedAmount < c.Amount ? $" (you said {c.Currency} {c.Amount:N0})" : "";
            await notify.NotifyAsync(c.BuyerId, "payment.confirm", "Confirm your payment",
                $"{c.Seller.AgencyName} confirmed receiving {c.Currency} {c.ReceivedAmount:N0}{diff} for {(c.Booking != null ? $"booking {c.Booking.Reference}" : "your credit account")}. " +
                $"Confirm the amount and reference match (level 2 of 2), or say it doesn't, within {s.BuyerHours} hours.", "/app/payments?tab=pay", sms: true, whatsapp: true);
            await LogAsync(sellerId, "payment.claim.supplier_confirmed", $"Supplier confirmed receipt (level 1): {c.Currency} {c.ReceivedAmount:N2} from {c.Buyer.AgencyName}", c);
            await db.SaveChangesAsync();
            return c;
        }
        await manual.ApplyAsync(c);
        c.Status = PaymentClaimStatus.Approved; c.ReviewNote = Clean(note, 300); c.ReviewedAt = DateTime.UtcNow;
        await notify.NotifyAsync(c.BuyerId, "payment.claim.approved", "Payment approved",
            $"{c.Seller.AgencyName} approved your payment of {c.Currency} {c.Amount:N0}{(c.Booking != null ? $" for {c.Booking.Reference}" : "")}.", c.BookingId != null ? "/app/trips" : "/app/network?tab=suppliers");
        await LogAsync(sellerId, "payment.claim.approved", $"Payment approved: {c.Currency} {c.Amount:N2} from {c.Buyer.AgencyName}", c);
        await db.SaveChangesAsync();
        return c;
    }

    public async Task<PaymentClaim> RejectAsync(int sellerId, int id, string? reason)
    {
        var c = await Full.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == sellerId) ?? throw new AppException("Not found", 404);
        var stage = c.Status;
        if (c.Flow == "New" && c.Status is PaymentClaimStatus.PendingApproval or PaymentClaimStatus.Disputed)
        {
            // Level 2 (or a disputed one): the owner or a Manager may reject it.
            var who = await manual.ActorAsync(sellerId);
            if (!ManualPayService.CanLevel2(who)) throw new AppException("Only the agency owner or a Manager can reject a payment at level 2.", 403);
        }
        else if (c.Status != PaymentClaimStatus.Pending) throw new AppException("This payment was already handled.");
        else if (c.Flow == "New" && !ManualPayService.CanLevel1(await manual.ActorAsync(sellerId))) throw new AppException("Your staff login is read-only.", 403);
        c.Status = PaymentClaimStatus.Rejected; c.ReviewNote = Clean(reason, 300) ?? throw new AppException("Tell the buyer why (e.g. not received, wrong amount)."); c.ReviewedAt = DateTime.UtcNow;
        if (c.Booking != null && c.Booking.PaymentStatus != BookingPaymentStatus.Paid) c.Booking.BuyerPaymentNote = $"Payment proof rejected: {c.ReviewNote}";
        await notify.NotifyAsync(c.BuyerId, "payment.claim.rejected", "Payment not approved",
            $"{c.Seller.AgencyName} did not approve your payment of {c.Currency} {c.Amount:N0}: {c.ReviewNote}", c.BookingId != null ? "/app/trips" : "/app/network?tab=suppliers", sms: true);
        await LogAsync(sellerId, "payment.claim.rejected", $"Payment rejected{(c.Flow == "New" ? stage == PaymentClaimStatus.Pending ? " at level 1" : " at level 2" : "")} by {(await manual.ActorAsync(sellerId)).Name}: {c.Currency} {c.Amount:N2} from {c.Buyer.AgencyName}: {c.ReviewNote}", c, AuditSeverity.Warning);
        await db.SaveChangesAsync();
        return c;
    }

    public async Task<PaymentClaim> WithdrawAsync(int buyerId, int id)
    {
        var c = await Full.FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == buyerId) ?? throw new AppException("Not found", 404);
        if (c.Status != PaymentClaimStatus.Pending) throw new AppException("Only a payment waiting for approval can be withdrawn.");
        c.Status = PaymentClaimStatus.Withdrawn; c.ReviewedAt = DateTime.UtcNow;
        if (c.Booking != null && c.Booking.PaymentStatus != BookingPaymentStatus.Paid) c.Booking.BuyerPaymentNote = null;
        await LogAsync(buyerId, "payment.claim.withdrawn", "Payment proof withdrawn", c);
        await db.SaveChangesAsync();
        return c;
    }
}

public record ClaimReviewRequest(string? Note, decimal? Amount = null);

[ApiController]
[Authorize]
[Route("api/payment-claims")]
public class PaymentClaimsController(PaymentClaimService claims) : ControllerBase
{
    /// <summary>Buyer: send a payment with its proof (multipart: connectionId or bookingId, amount, method, reference, paidOn, note, reason, file).</summary>
    [HttpPost]
    [RequestSizeLimit(UploadGuard.RequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<PaymentClaimDto> Submit([FromForm] int? connectionId, [FromForm] int? bookingId, [FromForm] decimal amount, [FromForm] string? method,
        [FromForm] string? reference, [FromForm] DateTime paidOn, [FromForm] string? note, IFormFile? file, [FromForm] string? reason, [FromForm] string? bookingIds)
    {
        var me = User.UserId();
        var c = await claims.SubmitAsync(me, connectionId, bookingId, amount, method, reference, paidOn, note, file, reason, AgencyAccountService.Picks(AgencyAccountService.ParsePicks(bookingIds)));
        return (await claims.ListAsync(me, null, null, null, null)).First(x => x.Id == c.Id);
    }

    [HttpGet]
    public Task<List<PaymentClaimDto>> List([FromQuery] int? connectionId, [FromQuery] int? bookingId, [FromQuery] string? role, [FromQuery] string? status) =>
        claims.ListAsync(User.UserId(), connectionId, bookingId, role, status);

    [HttpGet("{id:int}/file")]
    public async Task<IActionResult> File(int id)
    {
        var (path, name, type) = await claims.FileAsync(id, User.UserId(), User.IsInRole(nameof(UserRole.Admin)));
        return PhysicalFile(path, type, name);
    }

    [HttpPost("{id:int}/approve")]
    public async Task<PaymentClaimDto> Approve(int id, ClaimReviewRequest r) => PaymentClaimService.Dto(await claims.ApproveAsync(User.UserId(), id, r.Note, r.Amount), User.UserId());

    [HttpPost("{id:int}/reject")]
    public async Task<PaymentClaimDto> Reject(int id, ClaimReviewRequest r) => PaymentClaimService.Dto(await claims.RejectAsync(User.UserId(), id, r.Note), User.UserId());

    [HttpPost("{id:int}/withdraw")]
    public async Task<PaymentClaimDto> Withdraw(int id) => PaymentClaimService.Dto(await claims.WithdrawAsync(User.UserId(), id), User.UserId());
}
