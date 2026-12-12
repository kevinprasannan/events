using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One automatic penalty rule: when a supplier has Count breaches within WithinDays, apply the penalty (once per window).</summary>
public record PenaltyRule(string Key, string Name, int Count, int WithinDays, PenaltyKind Kind, int? Points, decimal? Amount, int? Days);

public record EscalationSettingsDto(
    bool Enabled,
    /// <summary>Minutes the supplier has to acknowledge (or answer) a request before it is escalated.</summary>
    int AckMinutes,
    bool WhatsAppOnRequest, bool CallOnEscalation, bool WhatsAppAdmins,
    bool PenaltiesEnabled, List<PenaltyRule> Rules,
    bool ChatEmail, bool ChatWhatsApp, List<string> ComplaintCategories,
    /// <summary>Complaint categories (23 Nov 2026: complaints are only for technical problems; "new complaint drop down all are technical issue"). ComplaintCategories = requests to suppliers.</summary>
    List<string>? TechnicalCategories = null);

public record BreachDto(int Id, int SellerId, string Seller, string Kind, string Detail, int? MinutesLate, string? BookingReference, bool Excused, string? ExcuseNote, DateTime CreatedAt);
public record PenaltyDto(int Id, int SellerId, string Seller, string Kind, string Status, string Reason, string? RuleKey, int BreachCount, int? Points, decimal? Amount, DateTime? EndsAt,
    string CreatedBy, DateTime CreatedAt, string? CancelledBy, string? CancelNote);
public record ManualPenaltyRequest(int SellerId, PenaltyKind Kind, string Reason, int? Points, decimal? Amount, int? Days);
public record NoteRequest(string? Note);
public record ComplaintRequest(int? BookingId, string Category, string Subject, string Description);
public record ComplaintUpdate(ComplaintStatus Status, string? Priority, string? AssignedTo, string? Resolution, bool Upheld);
/// <summary>Agencies settle a booking complaint: Action "progress" / "resolved" (supplier), "close" (Solved yes / no) / "reopen" (the agency that raised it).</summary>
public record ComplaintAgentUpdate(string Action, string? Resolution, bool? Solved);
public record ComplaintDto(int Id, string Reference, string RaisedBy, int RaisedById, int? BookingId, string? BookingReference, int? AgainstSellerId, string? AgainstSeller,
    string Category, string Subject, string Description, string Status, string Priority, string? AssignedTo, string? Resolution, bool Upheld, DateTime CreatedAt, DateTime UpdatedAt, DateTime? ResolvedAt, int Messages);
public record ChatMessageDto(int Id, string SenderName, string SenderRole, bool Mine, string Body, string? AttachmentUrl, DateTime CreatedAt);
public record ChatThreadDto(string Kind, int Id, string Title, List<ChatMessageDto> Messages, bool CanPost);
public record ChatPost(string Body, string? AttachmentUrl);
public record InboxRow(string Kind, int Id, string Title, string LastFrom, string LastText, DateTime LastAt, int Unread, bool WaitingForSupport);

/// <summary>
/// Supplier escalation and support (owner decision):
/// - every request alerts the supplier (in-app, email, SMS, WhatsApp); the supplier acknowledges it;
/// - not acknowledged or answered within the window → escalated: alert call to the supplier, alerts to the buyer agency (the
///   customer's owner) and MP4 admin, and the booking is marked SLA delayed;
/// - breaches (not acknowledged, expired, ticket late, refund overdue, upheld complaint) are recorded; admin can excuse them;
/// - a daily program applies penalty rules (warning, trust-score deduction, fine on the platform-fee bill, Marketplace suspension); admin can cancel any;
/// - complaints are recorded and worked to a resolution; every booking (PNR), complaint and agent has a chat thread with MP4 support.
/// Channels go through MSG91 (SMS, WhatsApp, alert call) and email when configured.
/// </summary>
public class EscalationService(AppDbContext db, NotificationService notify, TrustService trust, IMemoryCache cache, IServiceProvider services)
{
    private const string Key = "escalation.settings";

    public static EscalationSettingsDto Defaults => new(true, 30, true, true, false, false,
        [
            new("warn3", "3 breaches in 30 days: warning", 3, 30, PenaltyKind.Warning, null, null, null),
            new("deduct5", "5 breaches in 30 days: 10 points off for 30 days", 5, 30, PenaltyKind.ScoreDeduction, 10, null, 30),
            new("fine8", "8 breaches in 30 days: fine", 8, 30, PenaltyKind.Fine, null, 500, null),
            new("suspend12", "12 breaches in 30 days: 7 days off the network", 12, 30, PenaltyKind.Suspension, null, null, 7),
        ],
        true, false, ["Service not as described", "Ticket / voucher not received", "Refund", "No response from supplier", "Overcharged", "Other"],
        ["Login / password", "Page or screen not working", "Error message", "Search or results", "Booking form", "Payment on the platform", "Alerts, emails or SMS", "Mobile app", "Reports or downloads", "Account or plan", "Other technical issue"]);

    public async Task<EscalationSettingsDto> GetSettingsAsync() =>
        (await cache.GetOrCreateAsync(Key, async e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            var v = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Key).Select(s => s.Value).FirstOrDefaultAsync();
            var s = v == null ? null : Json.Deserialize<EscalationSettingsDto>(v);
            return s == null ? Defaults : s with { Rules = s.Rules ?? Defaults.Rules, ComplaintCategories = s.ComplaintCategories?.Count > 0 ? s.ComplaintCategories : Defaults.ComplaintCategories,
                TechnicalCategories = s.TechnicalCategories?.Count > 0 ? s.TechnicalCategories : Defaults.TechnicalCategories };
        }))!;

    public async Task<EscalationSettingsDto> SaveSettingsAsync(EscalationSettingsDto s)
    {
        if (s.AckMinutes is < 5 or > 1440) throw new AppException("Acknowledge window must be 5 minutes to 24 hours.");
        foreach (var r in s.Rules)
        {
            if (r.Count < 1 || r.WithinDays is < 1 or > 365) throw new AppException("Each rule needs a count of 1+ breaches within 1 to 365 days.");
            if (r.Kind == PenaltyKind.ScoreDeduction && r.Points is not (>= 1 and <= 100)) throw new AppException("A score deduction needs 1 to 100 points.");
            if (r.Kind == PenaltyKind.Fine && r.Amount is not > 0) throw new AppException("A fine needs an amount.");
            if (r.Kind is PenaltyKind.Suspension or PenaltyKind.ScoreDeduction && r.Days is not (>= 1 and <= 365)) throw new AppException("Suspensions and deductions need 1 to 365 days.");
        }
        var rules = s.Rules.Select((r, i) => r with { Key = string.IsNullOrWhiteSpace(r.Key) ? $"rule{i + 1}" : r.Key.Trim() }).ToList();
        if (rules.Select(r => r.Key).Distinct().Count() != rules.Count) throw new AppException("Two rules have the same key.");
        var saved = s with { Rules = rules, ComplaintCategories = s.ComplaintCategories.Where(c => !string.IsNullOrWhiteSpace(c)).Select(c => c.Trim()).Distinct().Take(20).ToList(),
            TechnicalCategories = (s.TechnicalCategories ?? []).Where(c => !string.IsNullOrWhiteSpace(c)).Select(c => c.Trim()).Distinct().Take(20).ToList() };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key, Value = Json.Serialize(saved) }); else row.Value = Json.Serialize(saved);
        await db.SaveChangesAsync();
        cache.Remove(Key);
        return await GetSettingsAsync();
    }

    // ---------------- Breaches ----------------

    public static void AddBreach(AppDbContext db, int sellerId, BreachKind kind, string detail, int? bookingId = null, int? minutesLate = null, int? complaintId = null) =>
        db.SlaBreaches.Add(new SlaBreach { SellerId = sellerId, Kind = kind, Detail = detail.Length > 1000 ? detail[..1000] : detail, BookingId = bookingId, MinutesLate = minutesLate, ComplaintId = complaintId });

    /// <summary>Escalates requests not acknowledged in time, and records late tickets and overdue refunds (each once).</summary>
    public async Task<int> RunAsync(CancellationToken ct = default)
    {
        var s = await GetSettingsAsync();
        if (!s.Enabled) return 0;
        var ts = await trust.GetSettingsAsync();
        var now = DateTime.UtcNow;
        var done = 0;
        // 1. Not acknowledged / answered within the window.
        var cutoff = now.AddMinutes(-s.AckMinutes);
        var late = await db.Bookings.Include(b => b.Inventory).Include(b => b.Seller).Include(b => b.Buyer)
            .Where(b => b.Status == BookingStatus.Pending && b.Source == BookingSource.Network && !b.PayOnline && b.RespondedAt == null && b.AcknowledgedAt == null
                        && b.EscalatedAt == null && b.CounterAt == null && b.CreatedAt < cutoff)
            .Take(300).ToListAsync(ct);
        foreach (var b in late)
        {
            var mins = (int)(now - b.CreatedAt).TotalMinutes;
            b.EscalatedAt = now; b.SlaDelayed = true;
            AddBreach(db, b.SellerId, BreachKind.NotAcknowledged, $"{b.Reference}: request not acknowledged within {s.AckMinutes} min.", b.Id, mins - s.AckMinutes);
            await notify.NotifyAsync(b.SellerId, "escalation.supplier", "Urgent: booking request waiting",
                $"{b.Reference} from {b.Buyer.AgencyName} ({b.Inventory.Title}) has waited {mins} min. Acknowledge or answer it now. This is recorded as an SLA delay.", "/app/sales",
                sms: true, whatsapp: true, call: s.CallOnEscalation);
            await notify.NotifyAsync(b.BuyerId, "escalation.buyer", "Supplier hasn't answered yet",
                $"{b.Seller.AgencyName} hasn't acknowledged your request {b.Reference} ({b.Inventory.Title}) after {mins} min. We've alerted them{(PlatformRole.HandlesServiceIssues ? " and MP4 support" : "")}. You can chat with them on the booking.", "/app/trips", whatsapp: true);
            if (PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("escalation.admin", "SLA delay: request not acknowledged",
                $"{b.Reference}: {b.Seller.AgencyName} hasn't acknowledged {b.Buyer.AgencyName}'s request for {b.Inventory.Title} after {mins} min.", "/admin/escalation", s.WhatsAppAdmins);
            done++;
        }
        // 2. Confirmed but no ticket within the promised hours.
        var trusts = await db.SupplierTrusts.AsNoTracking().ToDictionaryAsync(t => t.UserId, ct);
        var noTicket = await db.Bookings.Include(b => b.Inventory).Include(b => b.Seller).Include(b => b.Buyer)
            .Where(b => b.Status == BookingStatus.Confirmed && b.Source == BookingSource.Network && b.FulfilledAt == null && b.ConfirmedAt != null && b.ConfirmedAt < now.AddMinutes(-50)
                        && !db.SlaBreaches.Any(x => x.BookingId == b.Id && x.Kind == BreachKind.TicketLate))
            .Take(300).ToListAsync(ct);
        foreach (var b in noTicket)
        {
            var hours = trusts.GetValueOrDefault(b.SellerId)?.TicketHours ?? ts.DefaultTicketHours;
            var instant = b.RespondedAt == null && b.AcknowledgedAt == null; // confirmed online with no supplier action
            if (instant) hours = Math.Min(hours, ts.InstantTicketHours);
            if (b.ConfirmedAt!.Value.AddHours(hours) > now) continue;
            b.SlaDelayed = true;
            AddBreach(db, b.SellerId, BreachKind.TicketLate, $"{b.Reference}: no ticket / PNR {hours} h after {(instant ? "an instant booking" : "confirming")}.", b.Id, (int)(now - b.ConfirmedAt.Value.AddHours(hours)).TotalMinutes);
            await notify.NotifyAsync(b.SellerId, "escalation.ticket", "Ticket overdue", $"{b.Reference} ({b.Inventory.Title}) was confirmed {hours}+ hours ago but has no ticket / PNR yet. Add it now.", "/app/sales", sms: true, whatsapp: true);
            await notify.NotifyAsync(b.BuyerId, "escalation.ticket", "Ticket delayed", $"{b.Seller.AgencyName} hasn't issued the ticket for {b.Reference} yet. We've reminded them.", "/app/trips");
            done++;
        }
        // 3. Refunds past the promised days (+ grace).
        var refunds = await db.Bookings.Include(b => b.Seller).Include(b => b.Buyer)
            .Where(b => b.Status == BookingStatus.Cancelled && b.PaymentStatus == BookingPaymentStatus.Paid && b.PaidVia != PaymentMode.Online && b.RefundedAt == null && b.CancelledAt != null
                        && !db.SlaBreaches.Any(x => x.BookingId == b.Id && x.Kind == BreachKind.RefundOverdue))
            .Take(300).ToListAsync(ct);
        foreach (var b in refunds)
        {
            var days = (trusts.GetValueOrDefault(b.SellerId)?.RefundDays ?? ts.DefaultRefundDays) + ts.RefundGraceDays;
            if (b.CancelledAt!.Value.AddDays(days) > now) continue;
            AddBreach(db, b.SellerId, BreachKind.RefundOverdue, $"{b.Reference}: refund not marked {days} day(s) after cancellation.", b.Id);
            await notify.NotifyAsync(b.SellerId, "escalation.refund", "Refund overdue", $"The refund for {b.Reference} ({b.Currency} {b.TotalAmount:N0}) to {b.Buyer.AgencyName} is overdue. Refund and mark it now.", "/app/trust", sms: true, whatsapp: true);
            if (!PlatformRole.HandlesServiceIssues) await notify.NotifyAsync(b.BuyerId, "escalation.refund", "Refund overdue", $"{b.Seller.AgencyName}'s refund for {b.Reference} ({b.Currency} {b.TotalAmount:N0}) is overdue. We've reminded them; you can chat with them on the booking.", "/app/trips");
            else await notify.NotifyAdminsAsync("escalation.refund", "Refund overdue", $"{b.Reference}: {b.Seller.AgencyName} hasn't refunded {b.Buyer.AgencyName} ({b.Currency} {b.TotalAmount:N0}).", "/admin/escalation");
            done++;
        }
        if (done > 0)
        {
            await db.SaveChangesAsync(ct);
            foreach (var seller in late.Select(b => b.SellerId).Concat(noTicket.Select(b => b.SellerId)).Distinct()) await trust.RecomputeSellerAsync(seller);
        }
        return done;
    }

    /// <summary>Supplier acknowledges a request ("seen, working on it") — stops the escalation.</summary>
    public async Task AcknowledgeAsync(Booking b)
    {
        if (b.Status != BookingStatus.Pending) throw new AppException("Only pending requests can be acknowledged.");
        if (b.AcknowledgedAt != null) return;
        b.AcknowledgedAt = DateTime.UtcNow;
        await notify.NotifyAsync(b.BuyerId, "booking.acknowledged", "Supplier is on it", $"{b.Seller.AgencyName} has seen your request {b.Reference} ({b.Inventory.Title}) and is working on it.", "/app/trips", email: false);
        await db.SaveChangesAsync();
    }

    // ---------------- Penalty program ----------------

    /// <summary>Applies the penalty rules (once per rule per window), and ends suspensions / deductions whose time is up.</summary>
    public async Task<int> RunPenaltiesAsync(CancellationToken ct = default)
    {
        var s = await GetSettingsAsync();
        var now = DateTime.UtcNow;
        var ended = await db.Penalties.Where(p => p.Status == PenaltyStatus.Active && p.EndsAt != null && p.EndsAt < now).ToListAsync(ct);
        foreach (var p in ended) p.Status = PenaltyStatus.Ended;
        var applied = 0;
        if (s.PenaltiesEnabled && s.Rules.Count > 0)
        {
            var maxWindow = s.Rules.Max(r => r.WithinDays);
            var counts = await db.SlaBreaches.AsNoTracking().Where(b => !b.Excused && b.CreatedAt >= now.AddDays(-maxWindow)).Select(b => new { b.SellerId, b.CreatedAt }).ToListAsync(ct);
            foreach (var seller in counts.Select(c => c.SellerId).Distinct())
            {
                foreach (var r in s.Rules.OrderBy(r => r.Count))
                {
                    var n = counts.Count(c => c.SellerId == seller && c.CreatedAt >= now.AddDays(-r.WithinDays));
                    if (n < r.Count) continue;
                    if (await db.Penalties.AnyAsync(p => p.SellerId == seller && p.RuleKey == r.Key && p.CreatedAt >= now.AddDays(-r.WithinDays), ct)) continue;
                    await ApplyAsync(seller, r.Kind, $"{r.Name} ({n} breaches in {r.WithinDays} days)", r.Points, r.Amount, r.Days, r.Key, n, "System");
                    applied++;
                }
            }
        }
        await db.SaveChangesAsync(ct);
        foreach (var seller in ended.Select(p => p.SellerId).Distinct()) await trust.RecomputeSellerAsync(seller);
        return applied;
    }

    private async Task<Penalty> ApplyAsync(int sellerId, PenaltyKind kind, string reason, int? points, decimal? amount, int? days, string? ruleKey, int breaches, string by)
    {
        var p = new Penalty
        {
            SellerId = sellerId, Kind = kind, Reason = reason.Length > 1000 ? reason[..1000] : reason, RuleKey = ruleKey, BreachCount = breaches, CreatedBy = by,
            Points = kind == PenaltyKind.ScoreDeduction ? points : null, Amount = kind == PenaltyKind.Fine ? amount : null,
            EndsAt = kind is PenaltyKind.Suspension or PenaltyKind.ScoreDeduction && days != null ? DateTime.UtcNow.AddDays(days.Value) : null,
        };
        db.Penalties.Add(p);
        var what = kind switch
        {
            PenaltyKind.Warning => "a warning",
            PenaltyKind.ScoreDeduction => $"{points} points off your trust score until {p.EndsAt:dd MMM yyyy}",
            PenaltyKind.Fine => $"a fine of INR {amount:N0}, added to your next platform-fee bill",
            _ => $"suspension from the open network until {p.EndsAt:dd MMM yyyy}",
        };
        await notify.NotifyAsync(sellerId, "penalty." + kind.ToString().ToLowerInvariant(), "Service-level penalty",
            $"Because of {reason}: {what}. Answer requests, issue tickets and refund on time to avoid more. Contact MP4 support if this is wrong.", "/app/trust", sms: true, whatsapp: true);
        await notify.NotifyAdminsAsync("penalty.applied", "Penalty applied", $"Seller #{sellerId}: {what} ({reason}).", "/admin/escalation");
        await db.SaveChangesAsync();
        await trust.RecomputeSellerAsync(sellerId);
        return p;
    }

    public async Task<Penalty> ManualAsync(ManualPenaltyRequest r, string admin)
    {
        if (string.IsNullOrWhiteSpace(r.Reason)) throw new AppException("Give the reason.");
        if (!await db.Users.AnyAsync(u => u.Id == r.SellerId && u.Role == UserRole.Agent)) throw new AppException("Supplier not found.", 404);
        if (r.Kind == PenaltyKind.Fine && r.Amount is not > 0) throw new AppException("Enter the fine amount.");
        if (r.Kind == PenaltyKind.ScoreDeduction && r.Points is not (>= 1 and <= 100)) throw new AppException("Enter 1 to 100 points.");
        if (r.Kind is PenaltyKind.Suspension or PenaltyKind.ScoreDeduction && r.Days is not (>= 1 and <= 365)) throw new AppException("Enter 1 to 365 days.");
        return await ApplyAsync(r.SellerId, r.Kind, r.Reason.Trim(), r.Points, r.Amount, r.Days, null, 0, admin);
    }

    public async Task CancelPenaltyAsync(int id, string? note, string admin)
    {
        var p = await db.Penalties.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (p.Status != PenaltyStatus.Active) throw new AppException("This penalty is not active.");
        if (string.IsNullOrWhiteSpace(note)) throw new AppException("Give the reason for cancelling.");
        if (p.Kind == PenaltyKind.Fine && p.BillId != null) throw new AppException("This fine is already on a bill. Waive or adjust that bill instead.");
        p.Status = PenaltyStatus.Cancelled; p.CancelledAt = DateTime.UtcNow; p.CancelledBy = admin; p.CancelNote = note.Trim();
        await notify.NotifyAsync(p.SellerId, "penalty.cancelled", "Penalty cancelled", $"MP4 cancelled the {p.Kind} penalty ({p.Reason}). {p.CancelNote}", "/app/trust");
        await db.SaveChangesAsync();
        await trust.RecomputeSellerAsync(p.SellerId);
    }

    public async Task ExcuseBreachAsync(int id, string? note, string admin)
    {
        var b = await db.SlaBreaches.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (string.IsNullOrWhiteSpace(note)) throw new AppException("Give the reason for excusing it.");
        b.Excused = true; b.ExcusedBy = admin; b.ExcuseNote = note.Trim();
        await db.SaveChangesAsync();
    }

    public async Task<List<BreachDto>> BreachesAsync(int? sellerId, int days)
    {
        var since = DateTime.UtcNow.AddDays(-Math.Clamp(days, 1, 365));
        var q = db.SlaBreaches.AsNoTracking().Where(b => b.CreatedAt >= since);
        if (sellerId != null) q = q.Where(b => b.SellerId == sellerId);
        var rows = await q.OrderByDescending(b => b.Id).Take(500).ToListAsync();
        var names = await db.Users.AsNoTracking().Where(u => rows.Select(r => r.SellerId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        var refs = await db.Bookings.AsNoTracking().Where(b => rows.Select(r => r.BookingId).Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.Reference);
        return rows.Select(b => new BreachDto(b.Id, b.SellerId, names.GetValueOrDefault(b.SellerId) ?? "", b.Kind.ToString(), b.Detail, b.MinutesLate,
            b.BookingId != null ? refs.GetValueOrDefault(b.BookingId.Value) : null, b.Excused, b.ExcuseNote, b.CreatedAt)).ToList();
    }

    public async Task<List<PenaltyDto>> PenaltiesAsync(int? sellerId)
    {
        var q = db.Penalties.AsNoTracking().AsQueryable();
        if (sellerId != null) q = q.Where(p => p.SellerId == sellerId);
        var rows = await q.OrderByDescending(p => p.Id).Take(300).ToListAsync();
        var names = await db.Users.AsNoTracking().Where(u => rows.Select(r => r.SellerId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return rows.Select(p => new PenaltyDto(p.Id, p.SellerId, names.GetValueOrDefault(p.SellerId) ?? "", p.Kind.ToString(), p.Status.ToString(), p.Reason, p.RuleKey, p.BreachCount,
            p.Points, p.Amount, p.EndsAt, p.CreatedBy, p.CreatedAt, p.CancelledBy, p.CancelNote)).ToList();
    }

    // ---------------- Complaints ----------------

    public static ComplaintDto ToDto(Complaint c, string? bookingRef, string? against, int messages) =>
        new(c.Id, c.Reference, c.RaisedBy?.AgencyName ?? "", c.RaisedById, c.BookingId, bookingRef, c.AgainstSellerId, against, c.Category, c.Subject, c.Description,
            c.Status.ToString(), c.Priority, c.AssignedTo, c.Resolution, c.Upheld, c.CreatedAt, c.UpdatedAt, c.ResolvedAt, messages);

    public async Task<Complaint> RaiseAsync(int userId, ComplaintRequest r)
    {
        var s = await GetSettingsAsync();
        if (string.IsNullOrWhiteSpace(r.Subject) || string.IsNullOrWhiteSpace(r.Description)) throw new AppException("Enter a subject and what happened.");
        // Not about a booking = a technical complaint to MP4 (technical categories); about a booking = a request to the supplier.
        var cats = r.BookingId == null ? s.TechnicalCategories ?? Defaults.TechnicalCategories! : s.ComplaintCategories;
        var category = cats.Contains(r.Category) ? r.Category : r.BookingId == null ? "Other technical issue" : "Other";
        Booking? b = null;
        if (r.BookingId != null)
        {
            b = await db.Bookings.Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == r.BookingId && (x.BuyerId == userId || x.SellerId == userId))
                ?? throw new AppException("Booking not found.", 404);
        }
        var c = new Complaint
        {
            Reference = $"{(b != null ? "REQ" : "CMP")}{DateTime.UtcNow:yyMMdd}{Crypto.RandomCode(5)}", RaisedById = userId, BookingId = b?.Id,
            AgainstSellerId = b != null && b.BuyerId == userId ? b.SellerId : null, Category = category,
            Subject = r.Subject.Trim().Length > 200 ? r.Subject.Trim()[..200] : r.Subject.Trim(),
            Description = r.Description.Trim().Length > 4000 ? r.Description.Trim()[..4000] : r.Description.Trim(),
        };
        db.Complaints.Add(c);
        await db.SaveChangesAsync();
        var raiser = await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.AgencyName).FirstAsync();
        if (b == null || PlatformRole.HandlesServiceIssues) await notify.NotifyAdminsAsync("complaint.new", b == null ? "New technical issue" : "New complaint", $"{c.Reference} from {raiser}: {c.Subject}{(b != null ? $" (booking {b.Reference})" : "")}.", "/admin/escalation", s.WhatsAppAdmins);
        if (b == null) await services.GetRequiredService<CustomerBadgeService>().AlertManagerAsync(notify, userId, $"technical complaint {c.Reference}", c.Subject, "/admin/escalation");
        if (c.AgainstSellerId != null)
            await notify.NotifyAsync(c.AgainstSellerId.Value, "complaint.against", "Request about a booking", $"{raiser} sent request {c.Reference} about {b!.Reference}: {c.Subject}. Reply in the request chat and mark it resolved.", $"/app/supplier-requests?open={c.Id}", sms: true, whatsapp: true);
        await db.SaveChangesAsync();
        return c;
    }

    public async Task UpdateComplaintAsync(int id, ComplaintUpdate r, string admin)
    {
        var c = await db.Complaints.FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        if (c.BookingId != null && !PlatformRole.HandlesServiceIssues) throw new AppException("Complaints about a booking are handled between the buyer agency and the supplier. MP4 can follow them but doesn't decide them.");
        var wasUpheld = c.Upheld;
        if (r.Status is ComplaintStatus.Resolved or ComplaintStatus.Closed && string.IsNullOrWhiteSpace(r.Resolution ?? c.Resolution)) throw new AppException("Write the resolution before resolving.");
        var changed = c.Status != r.Status;
        c.Status = r.Status; c.Priority = string.IsNullOrWhiteSpace(r.Priority) ? c.Priority : r.Priority.Trim();
        c.AssignedTo = string.IsNullOrWhiteSpace(r.AssignedTo) ? c.AssignedTo : r.AssignedTo.Trim();
        c.Resolution = string.IsNullOrWhiteSpace(r.Resolution) ? c.Resolution : r.Resolution.Trim();
        c.Upheld = r.Upheld && c.AgainstSellerId != null;
        c.UpdatedAt = DateTime.UtcNow;
        if (r.Status is ComplaintStatus.Resolved or ComplaintStatus.Closed) c.ResolvedAt ??= DateTime.UtcNow;
        // An upheld complaint counts as a breach against the supplier.
        if (c.Upheld && !wasUpheld) AddBreach(db, c.AgainstSellerId!.Value, BreachKind.Complaint, $"{c.Reference} upheld: {c.Subject}", c.BookingId, complaintId: c.Id);
        if (changed)
            await notify.NotifyAsync(c.RaisedById, "complaint.status", $"Complaint {c.Reference}: {c.Status}", $"{c.Subject}: now {c.Status}.{(c.Resolution != null && r.Status is ComplaintStatus.Resolved ? $" Resolution: {c.Resolution}" : "")}", "/app/complaints");
        await db.SaveChangesAsync();
        if (c.Upheld && !wasUpheld) await trust.RecomputeSellerAsync(c.AgainstSellerId!.Value);
    }

    /// <summary>
    /// The agencies settle a booking complaint themselves (MP4 is only the technical provider): the supplier marks it in progress or
    /// resolved (with what was done); the agency that raised it closes it (solved or not) or reopens it. Closed as not solved counts
    /// against the supplier's SLA score, like any other breach.
    /// </summary>
    public async Task AgentUpdateComplaintAsync(int userId, int id, ComplaintAgentUpdate r)
    {
        var c = await db.Complaints.Include(x => x.RaisedBy).FirstOrDefaultAsync(x => x.Id == id && (x.RaisedById == userId || x.AgainstSellerId == userId)) ?? throw new AppException("Not found", 404);
        var supplier = c.AgainstSellerId == userId;
        var note = (r.Resolution ?? "").Trim();
        var wasUpheld = c.Upheld;
        switch (r.Action)
        {
            case "progress" when supplier && c.Status == ComplaintStatus.Open:
                c.Status = ComplaintStatus.InProgress; break;
            case "resolved" when supplier && c.Status is ComplaintStatus.Open or ComplaintStatus.InProgress:
                if (note.Length < 3) throw new AppException("Write what you did to solve it.");
                c.Status = ComplaintStatus.Resolved; c.Resolution = note.Length > 2000 ? note[..2000] : note; c.ResolvedAt = DateTime.UtcNow; break;
            case "close" when !supplier && c.Status != ComplaintStatus.Closed:
                c.Status = ComplaintStatus.Closed; c.ResolvedAt ??= DateTime.UtcNow;
                c.Upheld = r.Solved == false && c.AgainstSellerId != null;
                if (note.Length > 0) c.Resolution = (c.Resolution == null ? "" : c.Resolution + "\n") + $"Closed by {c.RaisedBy.AgencyName}: {(note.Length > 1000 ? note[..1000] : note)}";
                break;
            case "reopen" when !supplier && c.Status is ComplaintStatus.Resolved or ComplaintStatus.Closed:
                c.Status = ComplaintStatus.Open; c.ResolvedAt = null; break;
            default: throw new AppException("You can't do that on this complaint.");
        }
        c.UpdatedAt = DateTime.UtcNow;
        if (c.Upheld && !wasUpheld) AddBreach(db, c.AgainstSellerId!.Value, BreachKind.Complaint, $"{c.Reference} closed as not solved: {c.Subject}", c.BookingId, complaintId: c.Id);
        var other = supplier ? c.RaisedById : c.AgainstSellerId;
        if (other != null)
            await notify.NotifyAsync(other.Value, "complaint.status", $"Request {c.Reference}: {c.Status}",
                $"{c.Subject}: now {c.Status}{(c.Status == ComplaintStatus.Resolved ? $". What was done: {c.Resolution}" : c.Upheld && !wasUpheld ? " (not solved)" : "")}.", $"/app/supplier-requests?open={c.Id}");
        await db.SaveChangesAsync();
        if (c.Upheld && !wasUpheld) await trust.RecomputeSellerAsync(c.AgainstSellerId!.Value);
    }

    public async Task<List<ComplaintDto>> ComplaintsAsync(int? userId, string? status)
    {
        var q = db.Complaints.AsNoTracking().Include(c => c.RaisedBy).AsQueryable();
        if (userId != null) q = q.Where(c => c.RaisedById == userId || c.AgainstSellerId == userId);
        if (Enum.TryParse<ComplaintStatus>(status, out var st)) q = q.Where(c => c.Status == st);
        else if (status == "open") q = q.Where(c => c.Status == ComplaintStatus.Open || c.Status == ComplaintStatus.InProgress);
        var rows = await q.OrderByDescending(c => c.Id).Take(300).ToListAsync();
        if (userId == null)
        {
            // Admin view: open items from premium / VIP agencies first (badge setting "support first").
            var (bs, bm) = await services.GetRequiredService<CustomerBadgeService>().MapAsync();
            if (bs.SupportFirst) rows = [.. rows.OrderByDescending(c => (c.Status == ComplaintStatus.Open || c.Status == ComplaintStatus.InProgress) && bm.ContainsKey(c.RaisedById)).ThenByDescending(c => c.Id)];
        }
        var refs = await db.Bookings.AsNoTracking().Where(b => rows.Select(r => r.BookingId).Contains(b.Id)).ToDictionaryAsync(b => b.Id, b => b.Reference);
        var names = await db.Users.AsNoTracking().Where(u => rows.Select(r => r.AgainstSellerId).Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        var counts = await db.ChatMessages.AsNoTracking().Where(m => m.ThreadKind == ChatThreadKind.Complaint && rows.Select(r => r.Id).Contains(m.ThreadId))
            .GroupBy(m => m.ThreadId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        return rows.Select(c => ToDto(c, c.BookingId != null ? refs.GetValueOrDefault(c.BookingId.Value) : null,
            c.AgainstSellerId != null ? names.GetValueOrDefault(c.AgainstSellerId.Value) : null, counts.GetValueOrDefault(c.Id))).ToList();
    }

    // ---------------- Chat ----------------

    /// <summary>Who may read / post in a thread, its title, and the other people to alert.</summary>
    private async Task<(string Title, string MyRole, List<int> Others)> AccessAsync(ChatThreadKind kind, int id, int userId, bool isAdmin)
    {
        switch (kind)
        {
            case ChatThreadKind.Booking:
            {
                var b = await db.Bookings.AsNoTracking().Include(x => x.Inventory).FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
                if (!isAdmin && b.BuyerId != userId && b.SellerId != userId) throw new AppException("Not found", 404);
                if (b.Source != BookingSource.Network) throw new AppException("Chat is for bookings between two agencies.");
                var role = isAdmin ? "Support" : b.BuyerId == userId ? "Buyer" : "Seller";
                return ($"Booking {b.Reference} · {b.Inventory.Title}", role, new[] { b.BuyerId, b.SellerId }.Where(x => x != userId).ToList());
            }
            case ChatThreadKind.Visa:
            {
                // The visa chat of a visa booking (id = the original booking): every agency in the resale chain, the supplier and MP4 support.
                var root = await db.Bookings.AsNoTracking().Include(x => x.Inventory).FirstOrDefaultAsync(x => x.Id == id && x.UpstreamBookingId == null) ?? throw new AppException("Not found", 404);
                var people = new List<int> { root.SellerId, root.BuyerId }; var level = new List<int> { root.Id };
                for (var k = 0; k < MarketService.MaxChainDepth && level.Count > 0; k++)
                {
                    var next = await db.Bookings.AsNoTracking().Where(x => x.UpstreamBookingId != null && level.Contains(x.UpstreamBookingId.Value)).Select(x => new { x.Id, x.BuyerId }).ToListAsync();
                    people.AddRange(next.Select(x => x.BuyerId)); level = next.Select(x => x.Id).ToList();
                }
                if (!isAdmin && !people.Contains(userId)) throw new AppException("Not found", 404);
                var role = isAdmin ? "Support" : root.SellerId == userId ? "Supplier" : "Agent";
                return ($"Visa {root.Reference} · {root.Inventory.Title}", role, people.Distinct().Where(x => x != userId).ToList());
            }
            case ChatThreadKind.Complaint:
            {
                var c = await db.Complaints.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
                if (!isAdmin && c.RaisedById != userId && c.AgainstSellerId != userId) throw new AppException("Not found", 404);
                var role = isAdmin ? "Support" : c.RaisedById == userId ? "Complainant" : "Supplier";
                return ($"Complaint {c.Reference} · {c.Subject}", role, new[] { c.RaisedById, c.AgainstSellerId ?? 0 }.Where(x => x != 0 && x != userId).ToList());
            }
            default:
            {
                if (!isAdmin && id != userId) throw new AppException("Not found", 404);
                var name = await db.Users.AsNoTracking().Where(u => u.Id == id).Select(u => u.AgencyName).FirstOrDefaultAsync() ?? "Agent";
                return ($"Support chat · {name}", isAdmin ? "Support" : "Agent", isAdmin ? [id] : []);
            }
        }
    }

    public async Task<ChatThreadDto> ThreadAsync(ChatThreadKind kind, int id, int userId, bool isAdmin)
    {
        var (title, _, _) = await AccessAsync(kind, id, userId, isAdmin);
        var msgs = await db.ChatMessages.AsNoTracking().Where(m => m.ThreadKind == kind && m.ThreadId == id).OrderBy(m => m.Id).Take(500).ToListAsync();
        if (msgs.Count > 0)
        {
            var read = await db.ChatReads.FirstOrDefaultAsync(r => r.UserId == userId && r.ThreadKind == kind && r.ThreadId == id);
            if (read == null) db.ChatReads.Add(new ChatRead { UserId = userId, ThreadKind = kind, ThreadId = id, LastReadId = msgs[^1].Id });
            else read.LastReadId = msgs[^1].Id;
            await db.SaveChangesAsync();
        }
        return new ChatThreadDto(kind.ToString(), id, title, msgs.Select(m => new ChatMessageDto(m.Id, m.SenderName, m.SenderRole, m.SenderUserId == userId, m.Body, m.AttachmentUrl, m.CreatedAt)).ToList(), true);
    }

    public async Task<ChatThreadDto> PostAsync(ChatThreadKind kind, int id, int userId, bool isAdmin, ChatPost p)
    {
        if (string.IsNullOrWhiteSpace(p.Body) && string.IsNullOrWhiteSpace(p.AttachmentUrl)) throw new AppException("Write a message.");
        var link = string.IsNullOrWhiteSpace(p.AttachmentUrl) ? null : p.AttachmentUrl.Trim();
        if (link != null && (link.Length > 500 || !(link.StartsWith("/uploads/") || link.StartsWith("https://")))) throw new AppException("Attach an uploaded file or a web link.");
        var (title, role, others) = await AccessAsync(kind, id, userId, isAdmin);
        if (isAdmin && !PlatformRole.HandlesServiceIssues && (kind is ChatThreadKind.Booking or ChatThreadKind.Visa
            || kind == ChatThreadKind.Complaint && await db.Complaints.AnyAsync(c => c.Id == id && c.BookingId != null)))
            throw new AppException("This conversation is between the buyer agency and the supplier. MP4 can read it but doesn't take part.");
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == userId);
        var body = (p.Body ?? "").Trim();
        db.ChatMessages.Add(new ChatMessage { ThreadKind = kind, ThreadId = id, SenderUserId = userId, SenderName = isAdmin ? "MP4 Support" : me.AgencyName, SenderRole = role, Body = body.Length > 4000 ? body[..4000] : body, AttachmentUrl = link });
        await db.SaveChangesAsync();
        var s = await GetSettingsAsync();
        var bookingSeller = kind == ChatThreadKind.Booking ? await db.Bookings.AsNoTracking().Where(x => x.Id == id).Select(x => x.SellerId).FirstAsync() : 0;
        var preview = body.Length > 160 ? body[..160] + "…" : body;
        // New-message alerts open the conversation itself (owner, 23 Nov 2026: "notification new message difficult to connect ... redirect").
        var adminIds = await db.Users.AsNoTracking().Where(u => others.Contains(u.Id) && u.Role == UserRole.Admin).Select(u => u.Id).ToListAsync();
        foreach (var other in others)
        {
            // Email / WhatsApp at most once per thread every 10 minutes per person; in-app always.
            var key = $"chat:{kind}:{id}:{other}";
            var send = !cache.TryGetValue(key, out _);
            if (send) cache.Set(key, true, TimeSpan.FromMinutes(10));
            var path = adminIds.Contains(other) ? ChatLink.Admin(kind, id) : ChatLink.Agent(kind, id, other == bookingSeller);
            await notify.NotifyAsync(other, "chat.message", $"New message: {title}", $"{(isAdmin ? "MP4 Support" : me.AgencyName)}: {preview}", path, email: send && s.ChatEmail, whatsapp: send && s.ChatWhatsApp);
        }
        // Agents' messages reach MP4 support (in-app for admins) when support isn't already in the thread.
        if (!isAdmin && (PlatformRole.HandlesServiceIssues
                ? kind is not (ChatThreadKind.Booking or ChatThreadKind.Visa) || await db.ChatMessages.AnyAsync(m => m.ThreadKind == kind && m.ThreadId == id && m.SenderRole == "Support")
                : kind == ChatThreadKind.Support || kind == ChatThreadKind.Complaint && await db.Complaints.AnyAsync(c => c.Id == id && c.BookingId == null)))
        {
            var key = $"chat:{kind}:{id}:admins";
            if (!cache.TryGetValue(key, out _))
            {
                cache.Set(key, true, TimeSpan.FromMinutes(10));
                await notify.NotifyAdminsAsync("chat.support", $"Support message: {title}", $"{me.AgencyName}: {preview}", ChatLink.Admin(kind, id));
            }
        }
        // Visa chat: the visa assistant answers status / documents / refund questions at once from the tracker.
        if (kind == ChatThreadKind.Visa && !isAdmin && role != "Supplier" && body.Length > 0
            && await services.GetRequiredService<VisaService>().AssistantReplyAsync(id, body) is { } reply)
            db.ChatMessages.Add(new ChatMessage { ThreadKind = kind, ThreadId = id, SenderUserId = 0, SenderName = "Visa assistant", SenderRole = "Bot", Body = reply });
        // Support answers from MP4's help (RAG, 30 Nov 2026): the agency's support chat and technical complaints get an answer at once; when the
        // help doesn't cover it, it says a person from MP4 support follows up (the admins were told above).
        if (!isAdmin && body.Length > 3 && (kind == ChatThreadKind.Support || kind == ChatThreadKind.Complaint && await db.Complaints.AnyAsync(c => c.Id == id && c.BookingId == null)))
        {
            var kb = services.GetRequiredService<KnowledgeService>();
            if ((await kb.SettingsAsync()).Chat)
            {
                try
                {
                    // Product questions: matching listings at the agency's own level and price, each with an Open link.
                    var found = await services.GetRequiredService<ChatProductService>().FindAsync(new CatalogViewer.Agent(userId, true), body, i => $"/app/marketplace/{i}", showSeller: true);
                    var a = await kb.AnswerAsync(body, "agency", kind == ChatThreadKind.Support ? "chat" : "complaint", userId, null, found);
                    var list = found.Count > 0 ? "\n\n" + string.Join("\n", found.Select(p => $"• {p.Title} ({p.Category}{(p.Place != null ? ", " + p.Place : "")}{(p.Seller != null ? ", " + p.Seller : "")}{(p.Price is { } pr && pr > 0 ? $", {p.Currency} {pr:N0} per {p.Unit}" : "")}) {p.Link}")) : "";
                    var from = list + (a.Sources.Count > 0 ? "\n\nFrom our help: " + string.Join(" · ", a.Sources.Select(x => x.Title)) : "");
                    var more = a.Confident ? "\n\nNot what you needed? Write again and a person from MP4 support will reply." : "\n\nA person from MP4 support will also look at this and reply here.";
                    var text = a.Answer + from + more;
                    db.ChatMessages.Add(new ChatMessage { ThreadKind = kind, ThreadId = id, SenderUserId = 0, SenderName = (await AssistantProfiles.GetAsync(db)).Name, SenderRole = "Bot", Body = text.Length > 4000 ? text[..4000] : text });
                }
                catch { /* the person still gets MP4 support; the assistant is a bonus */ }
            }
        }
        await db.SaveChangesAsync();
        return await ThreadAsync(kind, id, userId, isAdmin);
    }

    /// <summary>The user's threads with messages: bookings, complaints and their support chat (newest first, with unread counts).</summary>
    public async Task<List<InboxRow>> InboxAsync(int userId, bool isAdmin)
    {
        var q = db.ChatMessages.AsNoTracking().AsQueryable();
        if (!isAdmin)
        {
            var bookingIds = db.Bookings.Where(b => b.BuyerId == userId || b.SellerId == userId).Select(b => b.Id);
            var complaintIds = db.Complaints.Where(c => c.RaisedById == userId || c.AgainstSellerId == userId).Select(c => c.Id);
            q = q.Where(m => (m.ThreadKind == ChatThreadKind.Booking && bookingIds.Contains(m.ThreadId)) || (m.ThreadKind == ChatThreadKind.Complaint && complaintIds.Contains(m.ThreadId))
                             || (m.ThreadKind == ChatThreadKind.Support && m.ThreadId == userId));
        }
        var last = await q.GroupBy(m => new { m.ThreadKind, m.ThreadId }).Select(g => g.Max(m => m.Id)).OrderByDescending(x => x).Take(100).ToListAsync();
        var msgs = await db.ChatMessages.AsNoTracking().Where(m => last.Contains(m.Id)).ToListAsync();
        var reads = await db.ChatReads.AsNoTracking().Where(r => r.UserId == userId).ToListAsync();
        var rows = new List<InboxRow>();
        foreach (var m in msgs.OrderByDescending(m => m.Id))
        {
            var lastRead = reads.FirstOrDefault(r => r.ThreadKind == m.ThreadKind && r.ThreadId == m.ThreadId)?.LastReadId ?? 0;
            var unread = await db.ChatMessages.CountAsync(x => x.ThreadKind == m.ThreadKind && x.ThreadId == m.ThreadId && x.Id > lastRead && x.SenderUserId != userId);
            string title;
            try { title = (await AccessAsync(m.ThreadKind, m.ThreadId, userId, isAdmin)).Title; } catch (AppException) { continue; }
            rows.Add(new InboxRow(m.ThreadKind.ToString(), m.ThreadId, title, m.SenderName, m.Body.Length > 120 ? m.Body[..120] + "…" : m.Body, m.CreatedAt, unread, m.SenderRole != "Support"));
        }
        return rows;
    }
}

/// <summary>Escalations every 5 minutes; the penalty program once an hour (rules apply once per window).</summary>
public class EscalationJobs(IServiceScopeFactory scopes, ILogger<EscalationJobs> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(90), ct); } catch (OperationCanceledException) { return; }
        var tick = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var esc = scope.ServiceProvider.GetRequiredService<EscalationService>();
                var n = await esc.RunAsync(ct);
                n += await scope.ServiceProvider.GetRequiredService<BookingChangeService>().RunAsync(ct);
                n += await scope.ServiceProvider.GetRequiredService<VisaService>().RunAsync(ct);
                if (tick++ % 12 == 0) n += await esc.RunPenaltiesAsync(ct);
                if (n > 0) log.LogInformation("Escalation: {N} alert(s) / penalties", n);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Escalation job failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

/// <summary>Where a new-message alert takes each side: straight to the conversation (booking detail with its chat, the complaint, the visa tracker, the admin inbox thread).</summary>
public static class ChatLink
{
    public static string Agent(ChatThreadKind kind, int id, bool seller) => kind switch
    {
        ChatThreadKind.Booking => $"/app/{(seller ? "sales" : "trips")}?booking={id}&chat=1",
        ChatThreadKind.Complaint => $"/app/complaints?open={id}",
        ChatThreadKind.Visa => $"/app/visas?booking={id}",
        _ => "/app/support",
    };
    public static string Admin(ChatThreadKind kind, int id) => kind == ChatThreadKind.Visa ? $"/admin/escalation?tab=visas&booking={id}" : $"/admin/escalation?tab=chats&chat={kind}-{id}";
}
