using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Admin rules for payments made outside the gateway (owner, 21 Nov 2026: "every payment should be online; if manual, two-tier confirmation
/// with some restriction"). TwoLevel: the supplier confirms receipt (level 1), then the buyer agency confirms the amount and reference (level 2);
/// only then is the booking / credit paid. OnlineFirst: when online payment is available, a manual payment needs a reason.
/// Limits per currency (0 = none) per payment and per calendar month per paying agency. TrustedOnly: plans allowed, blocked agencies,
/// a minimum supplier trust score. ProofRequired: reference for every method (cash = receipt number) + proof file from the buyer.
/// Time limits: level 1 not done in SupplierHours → buyer + MP4 alerted; level 2 not done in BuyerHours → confirmed automatically or sent to MP4.
/// </summary>
public record ManualPaySettingsDto(bool TwoLevel, bool OnlineFirst, Dictionary<string, decimal> MaxPerPayment, Dictionary<string, decimal> MaxPerMonth,
    bool TrustedOnly, List<string> AllowedPlans, List<int> BlockedAgencies, int MinSupplierTrust, bool ProofRequired, bool BlockDuplicateRefs,
    int SupplierHours, int BuyerHours, bool AutoConfirmSilentBuyer, bool Assistant, bool AssistantAi,
    // Owner, 27 Nov 2026: "Confirmation flow": "New" = the seller checks twice (level 1 "Money arrived" + level 2 approval by a different person, owner or Manager);
    // "Old" = supplier, then buyer agency. Solo sellers (no second person): "Require" = a second person is needed; "Alone" = the owner's level 1 counts as both;
    // "Wait" = the owner may approve level 2 alone after SoloWaitMinutes, re-typing the amount. SoloAllowed = agency IDs allowed single approval ("Alone").
    string Flow = "New", string Solo = "Wait", int SoloWaitMinutes = 10, List<int>? SoloAllowed = null,
    // Owner, 27 Nov 2026: in the new flow a second person must approve; level 2 is approved automatically only when this is switched on (off by default).
    bool AutoApproveNewFlow = false);

/// <summary>What the person paying (or recording) may do for one item; shown before the form.</summary>
public record ManualPayRulesDto(bool TwoLevel, bool OnlineAvailable, bool ReasonRequired, bool ReferenceRequired, bool Allowed, string? NotAllowedWhy,
    decimal? MaxPerPayment, decimal? LeftThisMonth, string Currency, int SupplierHours, int BuyerHours, string Flow = "Old");

public record ManualPayAdminRow(int Id, string Status, string Stage, string Buyer, string Seller, string? BookingReference, int? ConnectionId, decimal Amount, decimal? ReceivedAmount,
    string Currency, string Method, string? Reference, string Origin, string? ManualReason, string? DisputeReason, string? AdminNote, DateTime CreatedAt, DateTime? SupplierConfirmedAt,
    DateTime? EscalatedAt, bool HasFile, bool AutoConfirmed, string Flow = "Old", string? Level1By = null, string? Level2By = null, DateTime? Level2At = null, bool SingleApproval = false);

/// <summary>Who acts at the seller: staff login id (0 = the agency owner), the staff role (null = owner) and a name for the audit / screens.</summary>
public record SellerActor(int StaffId, StaffRole? Role, string Name);

public class ManualPayService(AppDbContext db, MarketService market, NotificationService notify, AuditService audit, IConfiguration config, PaymentGateway gateway, SellerGateways sellerGateways, RoeService roe,
    IHttpContextAccessor http, MessageQueue queue, IServiceProvider services)
{
    private const string Key = "manualpay.settings";
    private bool TwoLevelDefault => config.GetValue("ManualPay:TwoLevel", true);
    private bool RestrictDefault => config.GetValue("ManualPay:Restrictions", true);

    public ManualPaySettingsDto Defaults => new(TwoLevelDefault, RestrictDefault,
        RestrictDefault ? new() { ["INR"] = 200000, ["AED"] = 10000, ["USD"] = 3000 } : new() { ["INR"] = 0, ["AED"] = 0, ["USD"] = 0 },
        RestrictDefault ? new() { ["INR"] = 1000000, ["AED"] = 50000, ["USD"] = 15000 } : new() { ["INR"] = 0, ["AED"] = 0, ["USD"] = 0 },
        RestrictDefault, Enum.GetNames<PlanTier>().ToList(), [], 0, RestrictDefault, RestrictDefault, 24, 48, true, true, false, "New", "Wait", 10, []);

    public async Task<ManualPaySettingsDto> GetAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
        if (v == null) return Defaults;
        try { return Norm(System.Text.Json.JsonSerializer.Deserialize<ManualPaySettingsDto>(v, Json.Options) ?? Defaults); } catch { return Defaults; }
    }
    /// <summary>Settings saved before 27 Nov 2026 have no flow: the new flow is the default from now on.</summary>
    private static ManualPaySettingsDto Norm(ManualPaySettingsDto s) => s with
    {
        Flow = s.Flow is "Old" ? "Old" : "New", Solo = s.Solo is "Require" or "Alone" ? s.Solo : "Wait",
        SoloWaitMinutes = s.SoloWaitMinutes is >= 1 and <= 1440 ? s.SoloWaitMinutes : 10, SoloAllowed = s.SoloAllowed ?? [],
    };
    /// <summary>The flow a new manual payment starts with (kept on the claim until it is finished).</summary>
    public static string FlowFor(ManualPaySettingsDto s) => s.TwoLevel && s.Flow != "Old" ? "New" : "Old";

    public async Task<ManualPaySettingsDto> SaveAsync(ManualPaySettingsDto s)
    {
        if (s.SupplierHours is < 1 or > 720 || s.BuyerHours is < 1 or > 720) throw new AppException("Time limits: 1 to 720 hours.");
        if (s.MaxPerPayment.Values.Concat(s.MaxPerMonth.Values).Any(x => x < 0)) throw new AppException("Limits can't be negative (0 = no limit).");
        if (s.MinSupplierTrust is < 0 or > 100) throw new AppException("Minimum trust score: 0 to 100.");
        if (s.Flow is not ("New" or "Old")) throw new AppException("Confirmation flow: New (seller checks twice) or Old (supplier, then buyer agency).");
        if (s.Solo is not ("Require" or "Alone" or "Wait")) throw new AppException("Solo sellers: require a second person, owner alone, or owner twice with a wait.");
        if (s.SoloWaitMinutes is < 1 or > 1440) throw new AppException("Wait before the owner approves alone: 1 to 1440 minutes.");
        var plans = s.AllowedPlans.Where(p => Enum.TryParse<PlanTier>(p, out _)).Distinct().ToList();
        s = s with { AllowedPlans = plans, BlockedAgencies = s.BlockedAgencies.Distinct().ToList(), SoloAllowed = (s.SoloAllowed ?? []).Where(x => x > 0).Distinct().ToList() };
        var json = Json.Serialize(s);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        return s;
    }

    public static string? RefKeyOf(string? reference) => string.IsNullOrWhiteSpace(reference) ? null : Regex.Replace(reference.ToUpperInvariant(), "[^A-Z0-9]", "") is { Length: > 0 } k ? k : null;
    public static readonly PaymentClaimStatus[] Open = [PaymentClaimStatus.Pending, PaymentClaimStatus.PendingBuyer, PaymentClaimStatus.PendingApproval, PaymentClaimStatus.Disputed];

    // ---------------- Is online payment possible for this item? ----------------
    public async Task<bool> OnlineForBookingAsync(Booking b)
    {
        var own = await sellerGateways.ActiveForAsync(b.SellerId);
        if (own != null && (own.Provider != "Paytm" || b.Currency == "INR")) return true;
        return gateway.Enabled && b.Currency == "INR";
    }
    public bool OnlineForCredit => gateway.Enabled;

    // ---------------- Restrictions ----------------
    /// <summary>Checks the admin rules for a manual payment of <paramref name="amount"/> paid by <paramref name="buyerId"/> to <paramref name="sellerId"/>. Throws with the reason.</summary>
    public async Task CheckAsync(int buyerId, int sellerId, string currency, decimal amount, bool online, string? reason, string? reference, int? ignoreClaimId = null)
    {
        var r = await RulesAsync(buyerId, sellerId, currency, online);
        if (!r.Allowed) throw new AppException(r.NotAllowedWhy!);
        if (r.ReasonRequired && (reason == null || reason.Trim().Length < 5))
            throw new AppException("Online payment is available for this. Pay online, or tell us why you need to pay manually (e.g. the payment page failed, bank transfer agreed).");
        if (r.ReferenceRequired && RefKeyOf(reference) == null) throw new AppException("Enter the transaction reference (UTR / UPI / cheque or receipt number).");
        if (r.MaxPerPayment is > 0 && amount > r.MaxPerPayment) throw new AppException($"Manual payments are limited to {currency} {r.MaxPerPayment:N0} each. Pay online, or split it with the supplier's agreement.");
        if (r.LeftThisMonth != null && amount > r.LeftThisMonth) throw new AppException($"This agency can pay {currency} {r.LeftThisMonth:N0} more manually this month. Pay the rest online.");
        var s = await GetAsync();
        if (s.BlockDuplicateRefs && RefKeyOf(reference) is { } key && await db.PaymentClaims.AnyAsync(c => c.RefKey == key && c.Id != ignoreClaimId
                && c.Status != PaymentClaimStatus.Rejected && c.Status != PaymentClaimStatus.Withdrawn))
            throw new AppException("This transaction reference was already used for another payment. Check the reference.");
    }

    public async Task<ManualPayRulesDto> RulesAsync(int buyerId, int sellerId, string currency, bool online)
    {
        var s = await GetAsync();
        string? why = null;
        if (s.TrustedOnly)
        {
            var buyer = await db.Users.AsNoTracking().FirstAsync(u => u.Id == buyerId);
            if (s.BlockedAgencies.Contains(buyerId) || s.BlockedAgencies.Contains(sellerId)) why = "Manual payments are switched off for this agency. Please pay online.";
            else if (s.AllowedPlans.Count > 0 && !s.AllowedPlans.Contains(buyer.Plan.ToString())) why = $"Manual payments are not available on the {PlanRules.Name(buyer.Plan)} plan. Please pay online.";
            else if (s.MinSupplierTrust > 0)
            {
                var score = await db.SupplierTrusts.AsNoTracking().Where(t => t.UserId == sellerId).Select(t => (int?)t.TrustScore).FirstOrDefaultAsync() ?? 0;
                if (score < s.MinSupplierTrust) why = "This supplier can take online payments only (trust score below the platform's minimum for manual payments).";
            }
        }
        decimal? left = null;
        if (s.MaxPerMonth.TryGetValue(currency, out var month) && month > 0)
        {
            var start = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1);
            var used = await db.PaymentClaims.Where(c => c.BuyerId == buyerId && c.Currency == currency && c.CreatedAt >= start
                && c.Status != PaymentClaimStatus.Rejected && c.Status != PaymentClaimStatus.Withdrawn).SumAsync(c => (decimal?)(c.ReceivedAmount ?? c.Amount)) ?? 0;
            left = Math.Max(0, month - used);
            if (left <= 0 && why == null) why = $"The monthly limit for manual payments ({currency} {month:N0}) is used up. Please pay online.";
        }
        var per = s.MaxPerPayment.TryGetValue(currency, out var p) && p > 0 ? p : (decimal?)null;
        return new ManualPayRulesDto(s.TwoLevel, online, s.OnlineFirst && online, s.ProofRequired, why == null, why, per, left, currency, s.SupplierHours, s.BuyerHours, FlowFor(s));
    }

    // ---------------- Applying a verified payment ----------------
    /// <summary>Frees the credit (ledger) or pays the booking with the confirmed amount, and logs it on the follow-up.</summary>
    public async Task ApplyAsync(PaymentClaim c)
    {
        var amount = c.Final;
        var fx = await roe.InfoAsync(c.BuyerId, amount, c.Currency);
        var label = $"{c.Method}{(c.Reference != null ? $" ref {c.Reference}" : "")}, paid {c.PaidOn:dd MMM yyyy}{(fx != null ? $"; {fx}" : "")}";
        if (c.ConnectionId != null)
        {
            var conn = await db.Connections.FirstAsync(x => x.Id == c.ConnectionId);
            if (amount > AgencyAccountService.MaxPayment(conn) + 0.5m) throw new AppException($"The buyer now owes only INR {conn.CreditUsed:N2}. Reject this one and record the right amount.");
            // Spread over the bookings the buyer picked, else oldest due first; the rest = top-up balance on a Top-up / Both account (3 Dec 2026).
            var (_, toAdvance, paidRefs) = await new AgencyAccountService(db, market, notify, services).ApplyPaymentAsync(conn, Math.Min(amount, AgencyAccountService.MaxPayment(conn)), c.AllocateTo, $"Payment verified: {label}");
            db.PaymentNotes.Add(new PaymentNote { SellerId = c.SellerId, BuyerId = c.BuyerId, ConnectionId = conn.Id, Kind = PaymentNoteKind.Received, Amount = amount,
                Text = $"Payment verified: INR {amount:N2} ({label}).{(paidRefs.Count > 0 ? $" For {string.Join(", ", paidRefs.Take(8))}." : "")}{(toAdvance > 0 ? $" INR {toAdvance:N2} added to the top-up balance." : "")}" });
        }
        else
        {
            var b = c.Booking ?? await db.Bookings.FirstAsync(x => x.Id == c.BookingId);
            if (b.PaymentStatus == BookingPaymentStatus.Paid) throw new AppException("This booking is already paid.");
            if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected) throw new AppException("This booking is closed. Reject the payment and refund the buyer.");
            var left = PaymentFollowUpService.Outstanding(b);
            if (amount > left + 0.5m) throw new AppException($"Only {b.Currency} {left:N2} is still to pay. Reject this one and record the right amount.");
            var full = PaymentFollowUpService.ApplyPayment(b, amount, c.Via, c.Reference ?? c.Method);
            db.PaymentNotes.Add(new PaymentNote { SellerId = c.SellerId, BuyerId = c.BuyerId, BookingId = b.Id, Kind = PaymentNoteKind.Received, Amount = amount,
                Text = full ? $"Payment verified: {c.Currency} {amount:N2} ({label}); fully paid." : $"Payment verified: {c.Currency} {amount:N2} ({label}); {c.Currency} {PaymentFollowUpService.Outstanding(b):N2} still to pay." });
            b.BuyerPaymentNote = null;
        }
        c.Status = PaymentClaimStatus.Approved; c.ReviewedAt = DateTime.UtcNow;
    }

    private async Task LogAsync(int? userId, string action, string title, PaymentClaim c, AuditSeverity sev = AuditSeverity.Info, string role = "Agent")
    {
        var name = userId == null ? "System" : await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync();
        await audit.LogAsync(AuditCategory.Money, action, title, c.BuyerId, sev, actorName: name, actorRole: userId == null ? "System" : role, actorUserId: userId, entityType: "PaymentClaim", entityId: c.Id.ToString());
    }

    private static string What(PaymentClaim c) => c.Booking != null ? $"booking {c.Booking.Reference}" : "the credit account";

    // ---------------- New flow: the seller checks twice (owner, 27 Nov 2026) ----------------
    /// <summary>The person acting for <paramref name="agencyId"/> now: a staff login (staff_id claim) or the owner (0). No request (jobs) = the owner.</summary>
    public async Task<SellerActor> ActorAsync(int agencyId)
    {
        var u = http.HttpContext?.User;
        if (u?.StaffId() is { } sid) return new SellerActor(sid, u.StaffRoleOf(), $"{u.StaffName() ?? $"Staff #{sid}"} ({u.StaffRoleOf() ?? StaffRole.Staff})");
        var owner = await db.Users.AsNoTracking().Where(x => x.Id == agencyId).Select(x => new { x.FirstName, x.LastName, x.AgencyName }).FirstOrDefaultAsync();
        var full = owner == null ? "" : $"{owner.FirstName} {owner.LastName}".Trim();
        var name = owner == null ? "Owner" : $"{(full.Length > 0 ? full : owner.AgencyName)} (owner)";
        return new SellerActor(0, null, u?.IsSwitched() == true ? $"{name}, by {Brand.Name} admin switched in" : name);
    }
    /// <summary>Level 1 ("Money arrived"): the owner, a Manager or Staff; not Read-only.</summary>
    public static bool CanLevel1(SellerActor a) => a.Role != StaffRole.ReadOnly;
    /// <summary>Level 2 (approve): the owner or a Manager.</summary>
    public static bool CanLevel2(SellerActor a) => a.StaffId == 0 || a.Role == StaffRole.Manager;
    /// <summary>Is there someone other than the level-1 person who may approve? (Level 1 by a staff login = the owner can; by the owner = an active Manager is needed.)</summary>
    public async Task<bool> SecondPersonAsync(int sellerId, int level1StaffId) =>
        level1StaffId != 0 || await db.StaffMembers.AnyAsync(m => m.AgencyId == sellerId && m.Active && m.Role == StaffRole.Manager);
    /// <summary>The rule for a solo seller: the admin's choice, or "Alone" for agencies on the allow list.</summary>
    public static string SoloMode(ManualPaySettingsDto s, int sellerId) => (s.SoloAllowed ?? []).Contains(sellerId) ? "Alone" : s.Solo;
    public static string SoloRefused => $"Add a staff login (Manager) to approve manual payments, or ask {Brand.Name} to allow single-person approval. Level 2 needs a second person.";

    /// <summary>The next step for this person on a new-flow claim at their seller: ("level1" | "level2" | "level2-retype" | null, why not / how long).</summary>
    public async Task<(string? Step, string? Note)> NextStepAsync(PaymentClaim c, SellerActor a)
    {
        if (c.Status == PaymentClaimStatus.Pending) return CanLevel1(a) ? ("level1", null) : (null, "Read-only login: the owner, a Manager or Staff marks it received.");
        if (c.Status != PaymentClaimStatus.PendingApproval) return (null, null);
        if (!CanLevel2(a)) return (null, "Waiting for the owner or a Manager to approve (level 2).");
        if (a.StaffId != c.Level1StaffId) return ("level2", null);
        if (a.StaffId != 0 || await SecondPersonAsync(c.SellerId, 0)) return (null, "You did level 1; a different person (the owner or a Manager) approves it.");
        var s = await GetAsync();
        switch (SoloMode(s, c.SellerId))
        {
            case "Require": return (null, SoloRefused);
            case "Alone": return ("level2", "Single approval allowed for your agency.");
            default:
                var ready = (c.SupplierConfirmedAt ?? c.CreatedAt).AddMinutes(s.SoloWaitMinutes);
                var left = (int)Math.Ceiling((ready - DateTime.UtcNow).TotalMinutes);
                return left > 0 ? (null, $"No second person: you can approve it yourself in {left} minute{(left == 1 ? "" : "s")}, typing the amount again.")
                    : ("level2-retype", "No second person: approve it yourself by typing the amount received again.");
        }
    }

    /// <summary>Tells the seller's approvers (agency bell + email to its active Managers except <paramref name="except"/>) that a payment waits for level 2.</summary>
    private async Task TellApproversAsync(PaymentClaim c, string title, string text, int? except)
    {
        await notify.NotifyAsync(c.SellerId, "payment.approve", title, text, "/app/payments?tab=collect");
        var agency = await db.Users.AsNoTracking().Where(u => u.Id == c.SellerId).Select(u => u.AgencyName).FirstAsync();
        var managers = await db.StaffMembers.AsNoTracking().Where(m => m.AgencyId == c.SellerId && m.Active && m.Role == StaffRole.Manager && m.Id != except && m.Email != "")
            .Select(m => new { m.Name, m.Email }).ToListAsync();
        foreach (var m in managers)
            queue.Enqueue(new OutgoingMessage("email", m.Email, $"{title} | {agency}", $"Hello {m.Name},\n\n{agency}: {text}\n\nOpen Payments follow-up, To collect, to approve or reject it.", null, false, c.SellerId));
    }

    private async Task<(string Buyer, string Seller)> NamesAsync(PaymentClaim c)
    {
        var n = await db.Users.AsNoTracking().Where(u => u.Id == c.BuyerId || u.Id == c.SellerId).Select(u => new { u.Id, u.AgencyName }).ToListAsync();
        return (n.First(x => x.Id == c.BuyerId).AgencyName, n.First(x => x.Id == c.SellerId).AgencyName);
    }

    /// <summary>Level 1, new flow: a person at the seller checked the bank and marks "Money arrived" with the amount received.</summary>
    public async Task<PaymentClaim> Level1Async(PaymentClaim c, decimal received, string? note)
    {
        var a = await ActorAsync(c.SellerId);
        if (!CanLevel1(a)) throw new AppException("Your staff login is read-only.", 403);
        c.ReceivedAmount = received; c.SupplierConfirmedAt = DateTime.UtcNow; c.Level1StaffId = a.StaffId; c.Level1By = a.Name; c.EscalatedAt = null;
        if (!string.IsNullOrWhiteSpace(note)) c.ReviewNote = note.Trim()[..Math.Min(300, note.Trim().Length)];
        c.Status = PaymentClaimStatus.PendingApproval;
        await LogAsync(c.SellerId, "payment.manual.level1", $"Money arrived (level 1) marked by {a.Name}: {c.Currency} {received:N2} for {What(c)}{(received < c.Amount ? $" (buyer said {c.Currency} {c.Amount:N2})" : "")}", c);
        if (await SoloAloneAsync(c, a)) return c;
        var (buyer, seller) = await NamesAsync(c);
        var diff = received < c.Amount ? $" (you said {c.Currency} {c.Amount:N0}; if that's wrong, say it doesn't match)" : "";
        await notify.NotifyAsync(c.BuyerId, "payment.received", "Payment received by the seller",
            $"{seller} marked {c.Currency} {received:N0}{diff} as received for {What(c)}. It counts once they approve it (level 2 of 2).", "/app/payments?tab=pay");
        await TellApproversAsync(c, "Manual payment to approve (level 2)",
            $"{a.Name} marked {c.Currency} {received:N0} from {buyer} for {What(c)} as received. The owner or a Manager (not the same person) approves it.", a.StaffId);
        await db.SaveChangesAsync();
        return c;
    }

    /// <summary>Owner did level 1, nobody else can approve, and the admin lets the owner's level 1 count as both ("owner alone"): approved and paid now.</summary>
    private async Task<bool> SoloAloneAsync(PaymentClaim c, SellerActor a)
    {
        if (a.StaffId != 0 || await SecondPersonAsync(c.SellerId, 0) || SoloMode(await GetAsync(), c.SellerId) != "Alone") return false;
        await FinishLevel2Async(c, a, single: true, note: null);
        return true;
    }

    private async Task FinishLevel2Async(PaymentClaim c, SellerActor a, bool single, string? note)
    {
        c.Level2StaffId = a.StaffId; c.Level2By = a.Name; c.Level2At = DateTime.UtcNow; c.SingleApproval = single;
        if (!string.IsNullOrWhiteSpace(note)) c.ReviewNote = note.Trim()[..Math.Min(300, note.Trim().Length)];
        await ApplyAsync(c);
        var (_, seller) = await NamesAsync(c);
        await notify.NotifyAsync(c.BuyerId, "payment.claim.approved", "Payment approved",
            $"{seller} approved your payment of {c.Currency} {c.Final:N0} for {What(c)}. It is now marked paid.", c.BookingId != null ? "/app/payments?tab=pay" : "/app/network?tab=suppliers");
        await LogAsync(c.SellerId, "payment.manual.level2", single
                ? $"Approved by {a.Name} alone (single approval): {c.Currency} {c.Final:N2} for {What(c)}"
                : $"Approved (level 2) by {a.Name}; level 1 by {c.Level1By}: {c.Currency} {c.Final:N2} for {What(c)}", c, single ? AuditSeverity.Warning : AuditSeverity.Info);
        await db.SaveChangesAsync();
    }

    /// <summary>Level 2, new flow: the owner or a Manager, never the level-1 person (unless the solo-seller rule allows it), approves; only then is it paid.</summary>
    public async Task<PaymentClaim> Level2Async(PaymentClaim c, decimal? retyped, string? note)
    {
        if (c.Status != PaymentClaimStatus.PendingApproval) throw new AppException(c.Status == PaymentClaimStatus.Pending ? "Mark the money as received first (level 1)." : "This payment was already handled.");
        var a = await ActorAsync(c.SellerId);
        if (!CanLevel2(a)) throw new AppException("Only the agency owner or a Manager can approve a manual payment (level 2).", 403);
        var single = false;
        if (a.StaffId == c.Level1StaffId)
        {
            if (a.StaffId != 0 || await SecondPersonAsync(c.SellerId, 0))
                throw new AppException("You marked this payment as received (level 1). A different person, the owner or a Manager, must approve it (level 2).", 403);
            var s = await GetAsync();
            switch (SoloMode(s, c.SellerId))
            {
                case "Require": throw new AppException(SoloRefused, 403);
                case "Wait":
                    var ready = (c.SupplierConfirmedAt ?? c.CreatedAt).AddMinutes(s.SoloWaitMinutes);
                    if (DateTime.UtcNow < ready)
                        throw new AppException($"No second person at your agency: you can approve this yourself {s.SoloWaitMinutes} minutes after level 1 (in {(int)Math.Ceiling((ready - DateTime.UtcNow).TotalMinutes)} min), typing the amount again.");
                    if (retyped is not { } t || Math.Abs(t - c.Final) > 0.005m)
                        throw new AppException("Type the amount received again to approve it yourself (it must match what you marked at level 1).");
                    break;
            }
            single = true;
        }
        await FinishLevel2Async(c, a, single, note);
        return c;
    }

    // ---------------- Level 1 done by the supplier recording money received ----------------
    /// <summary>
    /// The supplier records a payment received outside the gateway (booking or credit account). With two-level verification on, it waits for
    /// the buyer agency to confirm; returns null then. With it off, the payment is applied at once (old behaviour) and the claim returned applied.
    /// </summary>
    public async Task<PaymentClaim> RecordBySellerAsync(int sellerId, Booking? b, Connection? conn, decimal amount, PaymentMode via, string? reference, string? note, string? reason, string? allocateTo = null)
    {
        var s = await GetAsync();
        var buyerId = b?.BuyerId ?? conn!.BuyerId;
        var currency = b?.Currency ?? "INR";
        reference = string.IsNullOrWhiteSpace(reference) ? null : reference.Trim()[..Math.Min(100, reference.Trim().Length)];
        var online = b != null ? await OnlineForBookingAsync(b) : OnlineForCredit;
        await CheckAsync(buyerId, sellerId, currency, amount, online, reason, reference);
        var inFlight = await db.PaymentClaims.Where(c => (b != null ? c.BookingId == b.Id : c.ConnectionId == conn!.Id) && Open.Contains(c.Status)).SumAsync(c => (decimal?)(c.ReceivedAmount ?? c.Amount)) ?? 0;
        var owed = b != null ? PaymentFollowUpService.Outstanding(b) : AgencyAccountService.MaxPayment(conn!);
        if (inFlight > 0 && amount + inFlight > owed + 0.5m)
            throw new AppException($"{currency} {inFlight:N2} is already waiting for confirmation. Only {currency} {Math.Max(0, owed - inFlight):N2} more can be recorded.");
        var claim = new PaymentClaim
        {
            BuyerId = buyerId, SellerId = sellerId, BookingId = b?.Id, ConnectionId = conn?.Id, Booking = b, Amount = amount, ReceivedAmount = amount, Currency = currency,
            Method = via == PaymentMode.Online ? "Online (seller's link)" : "Bank transfer", Reference = reference, RefKey = RefKeyOf(reference), PaidOn = DateTime.UtcNow.Date,
            Note = string.IsNullOrWhiteSpace(note) ? null : note.Trim()[..Math.Min(500, note.Trim().Length)], Origin = "Seller", Via = via,
            ManualReason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim()[..Math.Min(300, reason.Trim().Length)], SupplierConfirmedAt = DateTime.UtcNow, AllocateTo = allocateTo,
            Status = s.TwoLevel ? PaymentClaimStatus.PendingBuyer : PaymentClaimStatus.Pending, Flow = FlowFor(s),
        };
        var who = await ActorAsync(sellerId);
        claim.Level1StaffId = who.StaffId; claim.Level1By = who.Name;
        if (claim.Flow == "New")
        {
            // New flow (owner, 27 Nov 2026): recording the money counts as level 1 by this person; a different person at the seller approves it (level 2).
            if (!CanLevel1(who)) throw new AppException("Your staff login is read-only.", 403);
            claim.Status = PaymentClaimStatus.PendingApproval;
        }
        db.PaymentClaims.Add(claim);
        if (!s.TwoLevel) { await ApplyAsync(claim); await db.SaveChangesAsync(); return claim; }
        await db.SaveChangesAsync();
        if (claim.Flow == "New")
        {
            await LogAsync(sellerId, "payment.manual.recorded", $"Manual payment recorded by {who.Name} (level 1): {currency} {amount:N2} for {What(claim)}", claim);
            if (await SoloAloneAsync(claim, who)) return claim;
            var buyerName = await db.Users.AsNoTracking().Where(u => u.Id == buyerId).Select(u => u.AgencyName).FirstAsync();
            await TellApproversAsync(claim, "Manual payment to approve (level 2)",
                $"{who.Name} recorded {currency} {amount:N0} received from {buyerName} for {What(claim)}{(reference != null ? $" (ref {reference})" : "")}. The owner or a Manager (not the same person) approves it.", who.StaffId);
            await db.SaveChangesAsync();
            return claim;
        }
        var seller = await db.Users.AsNoTracking().FirstAsync(u => u.Id == sellerId);
        await notify.NotifyAsync(buyerId, "payment.confirm", "Confirm your payment",
            $"{seller.AgencyName} recorded receiving {currency} {amount:N0} from you for {What(claim)}{(reference != null ? $" (ref {reference})" : "")}. " +
            $"Check the amount and reference and confirm, or say it doesn't match, within {s.BuyerHours} hours.", "/app/payments?tab=pay", sms: true, whatsapp: true);
        await LogAsync(sellerId, "payment.manual.recorded", $"Manual payment recorded (level 1): {currency} {amount:N2} from buyer", claim);
        await db.SaveChangesAsync();
        return claim;
    }

    // ---------------- Level 2: the buyer agency ----------------
    public async Task<PaymentClaim> ConfirmAsync(int buyerId, int id)
    {
        var c = await db.PaymentClaims.Include(x => x.Booking).Include(x => x.Seller).Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == buyerId) ?? throw new AppException("Not found", 404);
        // New flow: the buyer only takes back a dispute (accepts the amount the seller received); the seller then approves it (level 2).
        if (c.Flow == "New")
        {
            if (c.Status != PaymentClaimStatus.Disputed) throw new AppException("Nothing to confirm: the seller checks and approves this payment.");
            c.Status = PaymentClaimStatus.PendingApproval; c.EscalatedAt = null;
            await TellApproversAsync(c, "Dispute withdrawn: payment to approve",
                $"{c.Buyer.AgencyName} accepts {c.Currency} {c.Final:N0} as received for {What(c)}. The owner or a Manager approves it (level 2).", null);
            await LogAsync(buyerId, "payment.manual.dispute_withdrawn", $"Buyer accepted the received amount {c.Currency} {c.Final:N2}", c);
            await db.SaveChangesAsync();
            return c;
        }
        // A disputed payment can be confirmed once the two agencies have sorted it out.
        if (c.Status is not (PaymentClaimStatus.PendingBuyer or PaymentClaimStatus.Disputed)) throw new AppException(c.Status == PaymentClaimStatus.Pending ? "The supplier hasn't confirmed receiving it yet (level 1)." : "This payment was already handled.");
        c.BuyerConfirmedAt = DateTime.UtcNow;
        await ApplyAsync(c);
        await notify.NotifyAsync(c.SellerId, "payment.verified", "Payment verified",
            $"{c.Buyer.AgencyName} confirmed the payment of {c.Currency} {c.Final:N0} for {What(c)}. It is now marked paid.", c.BookingId != null ? "/app/payments" : "/app/network?tab=buyers");
        await LogAsync(buyerId, "payment.manual.confirmed", $"Manual payment confirmed by the buyer (level 2): {c.Currency} {c.Final:N2}", c);
        await db.SaveChangesAsync();
        return c;
    }

    public async Task<PaymentClaim> DisputeAsync(int buyerId, int id, string? reason)
    {
        var c = await db.PaymentClaims.Include(x => x.Booking).Include(x => x.Seller).Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == id && x.BuyerId == buyerId) ?? throw new AppException("Not found", 404);
        if (c.Flow == "New")
        {
            if (c.Status != PaymentClaimStatus.PendingApproval || c.ReceivedAmount == null || c.ReceivedAmount == c.Amount)
                throw new AppException("You can say it doesn't match when the seller marked a different amount as received.");
        }
        else if (c.Status != PaymentClaimStatus.PendingBuyer) throw new AppException("Only a payment waiting for your confirmation can be disputed.");
        c.DisputeReason = string.IsNullOrWhiteSpace(reason) ? throw new AppException("Tell us what doesn't match (amount, reference or date).") : reason.Trim()[..Math.Min(300, reason.Trim().Length)];
        c.Status = PaymentClaimStatus.Disputed;
        await notify.NotifyAsync(c.SellerId, "payment.disputed", "Payment disputed by the buyer",
            $"{c.Buyer.AgencyName} says the payment of {c.Currency} {c.Final:N0} for {What(c)} doesn't match: {c.DisputeReason}. {(PlatformRole.HandlesServiceIssues ? $"{Brand.Name} support will check with both of you." : "Check with them, then correct the amount or cancel it.")}", "/app/payments", sms: true);
        if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("payment.disputed", "Manual payment disputed",
            $"{c.Buyer.AgencyName} disputes {c.Currency} {c.Final:N0} recorded by {c.Seller.AgencyName} for {What(c)}: {c.DisputeReason}", "/admin/payments");
        await LogAsync(buyerId, "payment.manual.disputed", $"Manual payment disputed: {c.Currency} {c.Final:N2}: {c.DisputeReason}", c, AuditSeverity.Warning);
        await db.SaveChangesAsync();
        return c;
    }

    /// <summary>Supplier corrects a disputed payment after talking to the buyer: the amount that really arrived goes back to the buyer to confirm.</summary>
    public async Task<PaymentClaim> CorrectAsync(int sellerId, int id, decimal amount, string? note)
    {
        var c = await db.PaymentClaims.Include(x => x.Booking).Include(x => x.Seller).Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == id && x.SellerId == sellerId) ?? throw new AppException("Not found", 404);
        if (c.Status != PaymentClaimStatus.Disputed) throw new AppException("Only a disputed payment can be corrected.");
        if (amount <= 0) throw new AppException("Enter the amount that arrived.");
        if (c.Flow == "New" && amount > c.Amount) throw new AppException($"Enter what arrived: up to {c.Currency} {c.Amount:N2}.");
        var who = await ActorAsync(sellerId);
        if (!CanLevel1(who)) throw new AppException("Your staff login is read-only.", 403);
        c.ReceivedAmount = Math.Round(amount, 2); c.SupplierConfirmedAt = DateTime.UtcNow; c.EscalatedAt = null;
        c.Status = c.Flow == "New" ? PaymentClaimStatus.PendingApproval : PaymentClaimStatus.PendingBuyer;
        // New flow: the correction is a new level 1 by this person; level 2 is approved by a different person as usual.
        c.Level1StaffId = who.StaffId; c.Level1By = who.Name;
        if (!string.IsNullOrWhiteSpace(note)) c.ReviewNote = note.Trim()[..Math.Min(300, note.Trim().Length)];
        if (c.Flow == "New")
        {
            await notify.NotifyAsync(c.BuyerId, "payment.received", "Payment corrected by the seller",
                $"{c.Seller.AgencyName} corrected the amount received for {What(c)} to {c.Currency} {c.ReceivedAmount:N0}{(c.ReviewNote != null ? $" ({c.ReviewNote})" : "")}. It counts once they approve it.", "/app/payments?tab=pay");
            await TellApproversAsync(c, "Corrected payment to approve (level 2)", $"{who.Name} corrected {What(c)} to {c.Currency} {c.ReceivedAmount:N0} received from {c.Buyer.AgencyName}.", who.StaffId);
            await LogAsync(sellerId, "payment.manual.corrected", $"Disputed payment corrected by {who.Name} to {c.Currency} {c.ReceivedAmount:N2} (level 1 again)", c, AuditSeverity.Warning);
            await db.SaveChangesAsync();
            return c;
        }
        await notify.NotifyAsync(c.BuyerId, "payment.confirm", "Payment corrected: please confirm",
            $"{c.Seller.AgencyName} corrected the payment for {What(c)} to {c.Currency} {c.ReceivedAmount:N0}{(c.ReviewNote != null ? $" ({c.ReviewNote})" : "")}. Confirm it if it's right.", "/app/payments?tab=pay", sms: true);
        await LogAsync(sellerId, "payment.manual.corrected", $"Disputed payment corrected by the supplier to {c.Currency} {c.ReceivedAmount:N2}", c, AuditSeverity.Warning);
        await db.SaveChangesAsync();
        return c;
    }

    /// <summary>Supplier takes back a payment they recorded while it waits for the buyer.</summary>
    public async Task<PaymentClaim> CancelBySellerAsync(int sellerId, int id)
    {
        var c = await db.PaymentClaims.Include(x => x.Booking).FirstOrDefaultAsync(x => x.Id == id && x.SellerId == sellerId) ?? throw new AppException("Not found", 404);
        if (!CanLevel1(await ActorAsync(sellerId))) throw new AppException("Your staff login is read-only.", 403);
        if (c.Origin != "Seller" || c.Status is not (PaymentClaimStatus.PendingBuyer or PaymentClaimStatus.Disputed or PaymentClaimStatus.PendingApproval)) throw new AppException("Only a payment you recorded and that is not verified yet can be cancelled.");
        c.Status = PaymentClaimStatus.Withdrawn; c.ReviewedAt = DateTime.UtcNow;
        await LogAsync(sellerId, "payment.manual.cancelled", $"Recorded payment cancelled by the supplier: {c.Currency} {c.Final:N2}", c);
        await db.SaveChangesAsync();
        return c;
    }

    // ---------------- MP4 admin ----------------
    public async Task<List<ManualPayAdminRow>> AdminListAsync(string? status)
    {
        var q = db.PaymentClaims.AsNoTracking().Include(c => c.Buyer).Include(c => c.Seller).Include(c => c.Booking).AsQueryable();
        q = status switch
        {
            "open" or null or "" => q.Where(c => Open.Contains(c.Status)),
            "attention" => q.Where(c => c.Status == PaymentClaimStatus.Disputed || (c.EscalatedAt != null && Open.Contains(c.Status))),
            "all" => q,
            _ => Enum.TryParse<PaymentClaimStatus>(status, true, out var st) ? q.Where(c => c.Status == st) : q,
        };
        return (await q.OrderByDescending(c => c.Status == PaymentClaimStatus.Disputed).ThenByDescending(c => c.EscalatedAt != null).ThenByDescending(c => c.Id).Take(300).ToListAsync())
            .Select(c => new ManualPayAdminRow(c.Id, c.Status.ToString(), PaymentClaimService.Stage(c), c.Buyer.AgencyName, c.Seller.AgencyName, c.Booking?.Reference, c.ConnectionId,
                c.Amount, c.ReceivedAmount, c.Currency, c.Method, c.Reference, c.Origin, c.ManualReason, c.DisputeReason, c.AdminNote, c.CreatedAt, c.SupplierConfirmedAt, c.EscalatedAt,
                c.FilePath != null, c.AutoConfirmed, c.Flow, c.Level1By, c.Level2By, c.Level2At, c.SingleApproval)).ToList();
    }

    /// <summary>MP4 decides a disputed or stuck payment: verify (applied) or reject.</summary>
    public async Task<PaymentClaim> AdminResolveAsync(int adminId, int id, bool verify, string? note)
    {
        if (!PlatformRole.HandlesServiceIssues) throw new AppException($"Manual payments are settled between the buyer agency and the supplier. {Brand.Name} can follow them but doesn't decide them.");
        var c = await db.PaymentClaims.Include(x => x.Booking).Include(x => x.Seller).Include(x => x.Buyer).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (!Open.Contains(c.Status)) throw new AppException("This payment was already handled.");
        c.AdminNote = string.IsNullOrWhiteSpace(note) ? throw new AppException("Write what you checked (e.g. bank statement matches).") : note.Trim()[..Math.Min(300, note.Trim().Length)];
        c.AdminId = adminId;
        if (verify) { c.SupplierConfirmedAt ??= DateTime.UtcNow; c.BuyerConfirmedAt ??= DateTime.UtcNow; await ApplyAsync(c); }
        else { c.Status = PaymentClaimStatus.Rejected; c.ReviewNote = $"{Brand.Name}: {c.AdminNote}"; c.ReviewedAt = DateTime.UtcNow; }
        var msg = $"{Brand.Name} support {(verify ? "verified" : "did not approve")} the payment of {c.Currency} {c.Final:N0} for {What(c)}: {c.AdminNote}";
        await notify.NotifyAsync(c.BuyerId, "payment.resolved", verify ? $"Payment verified by {Brand.Name}" : "Payment not approved", msg, "/app/payments?tab=pay");
        await notify.NotifyAsync(c.SellerId, "payment.resolved", verify ? $"Payment verified by {Brand.Name}" : "Payment not approved", msg, "/app/payments");
        var name = await db.Users.AsNoTracking().Where(u => u.Id == adminId).Select(u => u.FullName).FirstAsync();
        await audit.LogAsync(AuditCategory.Money, verify ? "payment.manual.admin_verified" : "payment.manual.admin_rejected", msg, c.BuyerId, AuditSeverity.Warning,
            actorName: name, actorRole: "Admin", actorUserId: adminId, entityType: "PaymentClaim", entityId: c.Id.ToString());
        await db.SaveChangesAsync();
        return c;
    }

    // ---------------- Time limits ----------------
    public async Task<(int Escalated, int AutoConfirmed)> RunAsync(DateTime? now = null)
    {
        var s = await GetAsync();
        if (!s.TwoLevel) return (0, 0);
        var t = now ?? DateTime.UtcNow;
        int esc = 0, auto = 0;
        var l1 = t.AddHours(-s.SupplierHours);
        var stuck = await db.PaymentClaims.Include(c => c.Booking).Include(c => c.Seller).Include(c => c.Buyer)
            .Where(c => c.Status == PaymentClaimStatus.Pending && c.EscalatedAt == null && c.CreatedAt <= l1).Take(200).ToListAsync();
        foreach (var c in stuck)
        {
            c.EscalatedAt = t; esc++;
            await notify.NotifyAsync(c.SellerId, "payment.overdue", "Confirm the payment now",
                $"{c.Buyer.AgencyName} sent {c.Currency} {c.Amount:N0} for {What(c)} {s.SupplierHours} hours ago. Confirm receipt or reject it{(PlatformRole.HandlesServiceIssues ? $"; {Brand.Name} support has been told" : "")}.", "/app/payments", sms: true, whatsapp: true);
            await notify.NotifyAsync(c.BuyerId, "payment.overdue", "Supplier hasn't confirmed your payment",
                $"{c.Seller.AgencyName} hasn't confirmed your payment of {c.Currency} {c.Amount:N0} for {What(c)} within {s.SupplierHours} hours. {(PlatformRole.HandlesServiceIssues ? $"{Brand.Name} support is following up." : "We've reminded them; you can contact them directly.")}", "/app/payments?tab=pay");
            if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("payment.overdue", "Manual payment not confirmed by supplier",
                $"{c.Seller.AgencyName} hasn't confirmed {c.Currency} {c.Amount:N0} from {c.Buyer.AgencyName} ({What(c)}) within {s.SupplierHours} hours.", "/admin/payments");
            await LogAsync(null, "payment.manual.escalated", $"Level 1 not done in {s.SupplierHours} h: escalated", c, AuditSeverity.Warning);
        }
        var l2 = t.AddHours(-s.BuyerHours);
        var waiting = await db.PaymentClaims.Include(c => c.Booking).Include(c => c.Seller).Include(c => c.Buyer)
            .Where(c => c.Status == PaymentClaimStatus.PendingBuyer && c.SupplierConfirmedAt <= l2 && (s.AutoConfirmSilentBuyer || c.EscalatedAt == null)).Take(200).ToListAsync();
        foreach (var c in waiting)
        {
            if (s.AutoConfirmSilentBuyer)
            {
                try { c.AutoConfirmed = true; c.BuyerConfirmedAt = t; await ApplyAsync(c); auto++; }
                catch (AppException e) { c.AutoConfirmed = false; c.BuyerConfirmedAt = null; c.EscalatedAt = t;
                    if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("payment.overdue", $"Manual payment needs {Brand.Name}", $"Could not confirm automatically: {e.Message}", "/admin/payments");
                    else await notify.NotifyAsync(c.SellerId, "payment.overdue", "Payment could not be confirmed automatically", $"{What(c)}: {e.Message} Settle it with {c.Buyer.AgencyName}.", "/app/payments");
                    continue; }
                var msg = $"The payment of {c.Currency} {c.Final:N0} for {What(c)} was confirmed automatically: no answer from the buyer agency within {s.BuyerHours} hours.";
                await notify.NotifyAsync(c.BuyerId, "payment.verified", "Payment confirmed automatically", msg, "/app/payments?tab=pay");
                await notify.NotifyAsync(c.SellerId, "payment.verified", "Payment verified", msg, "/app/payments");
                await LogAsync(null, "payment.manual.auto_confirmed", $"Level 2 confirmed automatically after {s.BuyerHours} h", c, AuditSeverity.Warning);
            }
            else
            {
                c.EscalatedAt = t; esc++;
                await notify.NotifyAsync(c.BuyerId, "payment.confirm", "Please confirm the payment", $"{c.Seller.AgencyName} is waiting for you to confirm {c.Currency} {c.Final:N0} for {What(c)}.", "/app/payments?tab=pay", sms: true);
                if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("payment.overdue", "Manual payment not confirmed by buyer", $"{c.Buyer.AgencyName} hasn't confirmed {c.Currency} {c.Final:N0} recorded by {c.Seller.AgencyName} ({What(c)}).", "/admin/payments");
                await LogAsync(null, "payment.manual.escalated", $"Level 2 not done in {s.BuyerHours} h: escalated", c, AuditSeverity.Warning);
            }
        }
        // New flow: level 2 (approval at the seller) not done in time → the owner / Managers are told; or confirmed automatically with the same admin switch.
        var approvals = await db.PaymentClaims.Include(c => c.Booking).Include(c => c.Seller).Include(c => c.Buyer)
            .Where(c => c.Status == PaymentClaimStatus.PendingApproval && c.SupplierConfirmedAt <= l2 && (s.AutoApproveNewFlow || c.EscalatedAt == null)).Take(200).ToListAsync();
        foreach (var c in approvals)
        {
            if (s.AutoApproveNewFlow)
            {
                try { c.AutoConfirmed = true; c.Level2By = "System (time limit)"; c.Level2At = t; await ApplyAsync(c); auto++; }
                catch (AppException e) { c.AutoConfirmed = false; c.Level2By = null; c.Level2At = null; c.EscalatedAt = t;
                    await notify.NotifyAsync(c.SellerId, "payment.overdue", "Payment could not be approved automatically", $"{What(c)}: {e.Message} Settle it with {c.Buyer.AgencyName}.", "/app/payments");
                    continue; }
                var msg = $"The payment of {c.Currency} {c.Final:N0} for {What(c)} was approved automatically: level 2 was not done at the seller within {s.BuyerHours} hours.";
                await notify.NotifyAsync(c.BuyerId, "payment.verified", "Payment approved", msg, "/app/payments?tab=pay");
                await notify.NotifyAsync(c.SellerId, "payment.verified", "Payment approved automatically", msg, "/app/payments");
                await LogAsync(null, "payment.manual.auto_confirmed", $"Level 2 (seller approval) confirmed automatically after {s.BuyerHours} h", c, AuditSeverity.Warning);
            }
            else
            {
                c.EscalatedAt = t; esc++;
                await TellApproversAsync(c, "Approve the manual payment now",
                    $"{c.Currency} {c.Final:N0} from {c.Buyer.AgencyName} for {What(c)} was marked received by {c.Level1By} {s.BuyerHours} hours ago and still waits for approval (level 2).", c.Level1StaffId);
                await notify.NotifyAsync(c.BuyerId, "payment.overdue", "Seller hasn't approved your payment yet",
                    $"{c.Seller.AgencyName} marked your payment of {c.Currency} {c.Final:N0} for {What(c)} as received but hasn't approved it within {s.BuyerHours} hours. We've reminded them.", "/app/payments?tab=pay");
                await LogAsync(null, "payment.manual.escalated", $"Level 2 (seller approval) not done in {s.BuyerHours} h: escalated", c, AuditSeverity.Warning);
            }
        }
        await db.SaveChangesAsync();
        return (esc, auto);
    }
}

public record ManualPayRecordRequest(string Key, decimal Amount, PaymentMode Via, string? Reference, string? Note, string? Reason);
public record ManualPayDisputeRequest(string? Reason);
public record ManualPayCorrectRequest(decimal Amount, string? Note);
public record ManualPayResolveRequest(bool Verify, string? Note);

[ApiController]
[Authorize]
[Route("api/manual-payments")]
public class ManualPaymentsController(ManualPayService svc, AppDbContext db, PaymentClaimService claims) : ControllerBase
{
    /// <summary>The rules for a manual payment on one item ("b:12" booking / "c:3" credit account), for the payer or the supplier.</summary>
    [HttpGet("rules")]
    public async Task<ManualPayRulesDto> Rules([FromQuery] string key)
    {
        var me = User.UserId();
        if (key.StartsWith("b:") && int.TryParse(key[2..], out var bid))
        {
            var b = await db.Bookings.AsNoTracking().FirstOrDefaultAsync(x => x.Id == bid && (x.BuyerId == me || x.SellerId == me)) ?? throw new AppException("Not found", 404);
            return await svc.RulesAsync(b.BuyerId, b.SellerId, b.Currency, await svc.OnlineForBookingAsync(b));
        }
        if (key.StartsWith("c:") && int.TryParse(key[2..], out var cid))
        {
            var c = await db.Connections.AsNoTracking().FirstOrDefaultAsync(x => x.Id == cid && (x.BuyerId == me || x.SellerId == me)) ?? throw new AppException("Not found", 404);
            return await svc.RulesAsync(c.BuyerId, c.SellerId, "INR", svc.OnlineForCredit);
        }
        throw new AppException("Not found", 404);
    }

    [HttpPost("{id:int}/confirm")]
    public async Task<PaymentClaimDto> Confirm(int id) { var c = await svc.ConfirmAsync(User.UserId(), id); return PaymentClaimService.Dto(c, User.UserId()); }

    [HttpPost("{id:int}/dispute")]
    public async Task<PaymentClaimDto> Dispute(int id, ManualPayDisputeRequest r) { var c = await svc.DisputeAsync(User.UserId(), id, r.Reason); return PaymentClaimService.Dto(c, User.UserId()); }

    [HttpPost("{id:int}/cancel")]
    public async Task<IActionResult> Cancel(int id) { await svc.CancelBySellerAsync(User.UserId(), id); return Ok(new { message = "Cancelled." }); }

    /// <summary>Supplier: correct a disputed payment (the amount that arrived) after talking to the buyer.</summary>
    [HttpPost("{id:int}/correct")]
    public async Task<PaymentClaimDto> Correct(int id, ManualPayCorrectRequest r) { var c = await svc.CorrectAsync(User.UserId(), id, r.Amount, r.Note); return PaymentClaimService.Dto(c, User.UserId()); }

    /// <summary>Everything manual on my side waiting for a step (both roles), newest first.</summary>
    [HttpGet("mine")]
    public Task<List<PaymentClaimDto>> Mine([FromQuery] string? role) => claims.ListAsync(User.UserId(), null, null, role, null);

    [HttpGet("/api/admin/manual-payments"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<List<ManualPayAdminRow>> AdminList([FromQuery] string? status) => svc.AdminListAsync(status);

    [HttpPost("/api/admin/manual-payments/{id:int}/resolve"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Resolve(int id, ManualPayResolveRequest r) { await svc.AdminResolveAsync(User.UserId(), id, r.Verify, r.Note); return Ok(new { message = r.Verify ? "Verified." : "Rejected." }); }

    [HttpGet("/api/admin/manual-payments/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<ManualPaySettingsDto> Settings() => svc.GetAsync();

    [HttpPut("/api/admin/manual-payments/settings"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<ManualPaySettingsDto> SaveSettings(ManualPaySettingsDto s) => svc.SaveAsync(s);

    /// <summary>Runs the time limits now (admin; the tests pass a later time).</summary>
    [HttpPost("/api/admin/manual-payments/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Run([FromQuery] DateTime? at) { var (e, a) = await svc.RunAsync(at); return Ok(new { escalated = e, autoConfirmed = a }); }
}
