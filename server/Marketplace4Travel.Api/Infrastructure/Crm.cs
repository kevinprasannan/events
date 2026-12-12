using System.Text;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public enum CrmKind { Incoming = 1, Outgoing = 2, Website = 3, Manual = 4, Email = 5 }
public enum CrmStage { New = 1, Contacted = 2, Quoted = 3, Negotiating = 4, Won = 5, Lost = 6 }

/// <summary>
/// A small CRM for requests that need a person (owner, 20 Nov 2026: "small CRM for offline requests"): incoming offline / request bookings
/// (supplier), the agency's own outgoing requests (buyer), website orders and enquiries, and manual leads (walk-in, phone, WhatsApp).
/// Linked leads follow their booking / order (confirmed = Won, cancelled / rejected = Lost, counter offer = Quoted).
/// </summary>
public class CrmLead
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    public CrmKind Kind { get; set; }
    public int? BookingId { get; set; }
    public int? ChannelOrderId { get; set; }
    public string Title { get; set; } = "";
    public string? ContactName { get; set; }
    public string? ContactPhone { get; set; }
    public string? ContactEmail { get; set; }
    /// <summary>The customer's time zone (null = from the phone's country code, else the agency's).</summary>
    public string? CustomerTimeZone { get; set; }
    public string? Company { get; set; }
    public string? Destination { get; set; }
    public DateTime? TravelDate { get; set; }
    public int? Pax { get; set; }
    public decimal? Value { get; set; }
    public string Currency { get; set; } = "INR";
    public CrmStage Stage { get; set; } = CrmStage.New;
    public string? LostReason { get; set; }
    public int Priority { get; set; } = 2; // 1 low, 2 normal, 3 high, 4 critical (28 Nov 2026: email sorting)
    public string? Tags { get; set; }
    public string? AssignedTo { get; set; }
    /// <summary>The staff login the lead is assigned to (24 Nov 2026: drop-down from Staff logins); null = the owner or a typed name.</summary>
    public int? AssignedStaffId { get; set; }
    public string Source { get; set; } = "Marketplace";
    public string? Notes { get; set; }
    public DateTime? NextFollowUpAt { get; set; }
    public DateTime? FollowUpNotifiedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime LastActivityAt { get; set; } = DateTime.UtcNow;
    public DateTime? FirstResponseAt { get; set; }
    public DateTime? ClosedAt { get; set; }
    /// <summary>Archive (owner, 25 Nov 2026): a closed lead hidden from the board / list, still searchable on the Archive tab, can be restored.</summary>
    public DateTime? ArchivedAt { get; set; }
    /// <summary>Inbox (owner, 27 Nov 2026: "like inboxes or labels"): set when something new arrives (email, enquiry, new request), cleared when someone opens the lead.</summary>
    public DateTime? UnreadAt { get; set; }
    public DateTime? StarredAt { get; set; }
    /// <summary>Spam (owner, 27 Nov 2026: "delete spam mail"): out of the board, list, counts, reports, SLA and alerts; deleted for good after the agency's spam days.</summary>
    public DateTime? SpamAt { get; set; }
    public string? SpamReason { get; set; }
    /// <summary>Email sorting (owner, 28 Nov 2026): what the latest email is about (Enquiry, Booking, Cancellation, Reschedule, Escalation, Payment,
    /// Documents), the client's mood (Happy / Neutral / Upset), why it got its priority, and the booking the email talks about (reference / PNR found).</summary>
    public string? Intent { get; set; }
    public string? Mood { get; set; }
    public string? TriageReason { get; set; }
    public int? RelatedBookingId { get; set; }
}

public class CrmActivity
{
    public int Id { get; set; }
    public int LeadId { get; set; }
    public string Type { get; set; } = "Note"; // Note, Call, WhatsApp, Email, Meeting, Stage, System
    public string Text { get; set; } = "";
    public string ByName { get; set; } = "";
    public DateTime At { get; set; } = DateTime.UtcNow;
}

public record CrmLeadDto(int Id, string Kind, string Stage, int? BookingId, int? ChannelOrderId, string? Reference, string Title, string? ContactName, string? ContactPhone, string? ContactEmail,
    string? Company, string? Destination, DateTime? TravelDate, int? Pax, decimal? Value, string Currency, string? LostReason, int Priority, List<string> Tags, string? AssignedTo, string Source,
    string? Notes, DateTime? NextFollowUpAt, bool Overdue, DateTime CreatedAt, DateTime LastActivityAt, DateTime? FirstResponseAt, DateTime? ClosedAt, string? BookingStatus,
    /// <summary>Chosen customer zone (null = automatic) and the zone used: chosen, else from the phone's country code, else null (= the agency's).</summary>
    string? CustomerTimeZone = null, string? CustomerZone = null, int? AssignedStaffId = null, DateTime? ArchivedAt = null,
    bool Unread = false, bool Starred = false, DateTime? SpamAt = null, string? SpamReason = null, string? LastText = null,
    /// <summary>Email sorting (28 Nov 2026): latest topic, client mood, why the priority, and the booking the emails talk about.</summary>
    string? Intent = null, string? Mood = null, string? TriageReason = null, int? RelatedBookingId = null);
public record CrmTriageRequest(string? Intent, int? Priority, bool Remember = false);
/// <summary>Who a lead can be assigned to: the owner ("Me") and the agency's active staff logins.</summary>
public record CrmPersonDto(int? StaffId, string Name, string Kind, string? Phone);
public record CrmPeopleDto(List<CrmPersonDto> People, int? MyStaffId, string MyName);
public record CrmActivityDto(int Id, string Type, string Text, string ByName, DateTime At);
public record CrmLeadDetailDto(CrmLeadDto Lead, List<CrmActivityDto> Activities);
public record CrmLeadRequest(string? Title, string? ContactName, string? ContactPhone, string? ContactEmail, string? Company, string? Destination, DateTime? TravelDate, int? Pax,
    decimal? Value, string? Currency, int? Priority, List<string>? Tags, string? AssignedTo, string? Source, string? Notes, DateTime? NextFollowUpAt, string? CustomerTimeZone = null,
    int? AssignedStaffId = null, string? HandoverReason = null);
public record CrmStageRequest(string Stage, string? LostReason);
public record CrmActivityRequest(string Type, string Text, DateTime? NextFollowUpAt);
public record CrmEnquiryRequest(string Name, string? Phone, string? Email, string? Destination, DateTime? TravelDate, int? Pax, string? Message, int? InventoryId);
public record CrmCountDto(string Key, int Leads, int Won, int Lost, decimal WonValue);
public record CrmReportDto(int Days, int Total, int Open, int Won, int Lost, double Conversion, double? AvgResponseHours, Dictionary<string, decimal> WonValue,
    Dictionary<string, int> ByStage, List<CrmCountDto> BySource, List<CrmCountDto> ByKind, List<CrmCountDto> ByAssignee, Dictionary<string, int> LostReasons, int Overdue, int DueToday);
public record CrmSummaryDto(int Open, int Overdue, int DueToday);
/// <summary>An agency's clean-up of closed (won / lost) leads: archive after N months, delete after N months (0 = never). MaxKeepMonths = admin's limit (0 = none).</summary>
public record CrmCleanupDto(int ArchiveAfterMonths, int DeleteAfterMonths, int MaxKeepMonths = 0, int Archived = 0, int Closed = 0);
public record CrmArchiveRequest(bool Archive);
public record CrmPlatformCleanupDto(int MaxKeepMonths);

public class CrmService(AppDbContext db, NotificationService notify, MessageQueue queue)
{
    public static readonly string[] Types = ["Note", "Call", "WhatsApp", "Email", "Meeting"];
    public static readonly string[] Sources = ["Marketplace", "Website", "Website enquiry", "Walk-in", "Phone", "WhatsApp", "Email", "Referral", "Social media", "Other"];
    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();
    private static bool Open(CrmStage s) => s is not (CrmStage.Won or CrmStage.Lost);
    /// <summary>Times come in with a zone (browser) or without (treated as UTC); stored as UTC.</summary>
    private static DateTime? Utc(DateTime? d) => d == null ? null : d.Value.Kind == DateTimeKind.Local ? d.Value.ToUniversalTime() : DateTime.SpecifyKind(d.Value, DateTimeKind.Utc);

    private async Task<string> NameAsync(int userId) => await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.FirstName + " (" + u.AgencyName + ")").FirstAsync();

    private void Log(CrmLead l, string type, string text, string by)
    {
        db.CrmActivities.Add(new CrmActivity { LeadId = l.Id, Type = type, Text = text.Length > 2000 ? text[..2000] : text, ByName = by });
        l.LastActivityAt = DateTime.UtcNow;
    }

    private void SetStage(CrmLead l, CrmStage stage, string? reason, string by, string? why = null)
    {
        if (l.Stage == stage && (stage != CrmStage.Lost || l.LostReason == reason)) return;
        var from = l.Stage;
        l.Stage = stage; l.LostReason = stage == CrmStage.Lost ? C(reason, 200) ?? l.LostReason ?? "Not given" : null;
        l.ClosedAt = Open(stage) ? null : DateTime.UtcNow;
        if (Open(stage)) l.ArchivedAt = null; // back in play: off the archive
        if (stage != CrmStage.New && l.FirstResponseAt == null) l.FirstResponseAt = DateTime.UtcNow;
        if (l.Id > 0) Log(l, "Stage", $"{from} → {stage}{(stage == CrmStage.Lost ? $" ({l.LostReason})" : "")}{(why != null ? $": {why}" : "")}", by);
    }

    /// <summary>Creates leads for new requests / website orders and moves linked leads with their booking or order. Cheap enough to run on each visit.</summary>
    public async Task SyncAsync(int ownerId)
    {
        var since = DateTime.UtcNow.AddDays(-180);
        var known = await db.CrmLeads.Where(l => l.OwnerId == ownerId && (l.BookingId != null || l.ChannelOrderId != null)).ToListAsync();
        var byBooking = known.Where(l => l.BookingId != null).GroupBy(l => (l.BookingId!.Value, l.Kind)).ToDictionary(g => g.Key, g => g.First());
        var byOrder = known.Where(l => l.ChannelOrderId != null).ToDictionary(l => l.ChannelOrderId!.Value);
        var me = await db.Users.AsNoTracking().FirstAsync(u => u.Id == ownerId);

        // Requests that need a person: not instant (offline / request-only listings, or paid separately).
        var bookings = await db.Bookings.AsNoTracking().Include(b => b.Inventory).Include(b => b.Buyer).Include(b => b.Seller)
            .Where(b => b.CreatedAt >= since && b.Source == BookingSource.Network && (b.SellerId == ownerId || b.BuyerId == ownerId)
                        && (b.Inventory.BookingMode != BookingMode.Online || b.PaymentMethod == BookingPaymentMethod.Direct))
            .ToListAsync();
        var behindOrders = await db.ChannelOrders.AsNoTracking().Where(o => o.BookingId != null && o.OwnerId == ownerId).Select(o => o.BookingId!.Value).ToListAsync();
        var resaleLegs = await db.Bookings.AsNoTracking().Where(x => x.UpstreamBookingId != null && x.SellerId == ownerId).Select(x => x.UpstreamBookingId!.Value).ToListAsync();
        foreach (var b in bookings)
        {
            var kind = b.SellerId == ownerId ? CrmKind.Incoming : CrmKind.Outgoing;
            if (kind == CrmKind.Outgoing && (behindOrders.Contains(b.Id) || resaleLegs.Contains(b.Id))) continue; // automatic purchases behind a website order / resale
            if (!byBooking.TryGetValue((b.Id, kind), out var l))
            {
                var other = kind == CrmKind.Incoming ? b.Buyer : b.Seller;
                l = new CrmLead
                {
                    OwnerId = ownerId, Kind = kind, BookingId = b.Id, Title = $"{b.Quantity} × {b.Inventory.Title}", Company = other.AgencyName,
                    ContactName = kind == CrmKind.Incoming ? (b.CustomerName ?? $"{other.FirstName} {other.LastName}") : $"{other.FirstName} {other.LastName}",
                    ContactPhone = kind == CrmKind.Incoming ? (b.CustomerPhone ?? other.Phone) : other.Phone, ContactEmail = other.Email,
                    Destination = b.Inventory.Destination ?? b.Inventory.Origin, TravelDate = b.TravelDate, Pax = b.Quantity, Value = b.TotalAmount, Currency = b.Currency,
                    Source = "Marketplace", CreatedAt = b.CreatedAt, LastActivityAt = b.CreatedAt, Notes = C(b.Notes, 2000),
                    NextFollowUpAt = kind == CrmKind.Incoming && b.Status == BookingStatus.Pending ? b.CreatedAt.AddHours(4) : null,
                    UnreadAt = kind == CrmKind.Incoming && b.CreatedAt > DateTime.UtcNow.AddDays(-2) ? b.CreatedAt : null,
                };
                db.CrmLeads.Add(l); await db.SaveChangesAsync();
                Log(l, "System", kind == CrmKind.Incoming ? $"Booking request {b.Reference} from {other.AgencyName}." : $"You sent booking request {b.Reference} to {other.AgencyName}.", "Marketplace4Travel");
                byBooking[(b.Id, kind)] = l;
            }
            if (kind == CrmKind.Incoming && b.AcknowledgedAt != null && l.FirstResponseAt == null) l.FirstResponseAt = b.AcknowledgedAt;
            if (b.Status == BookingStatus.Confirmed && l.Stage != CrmStage.Won) SetStage(l, CrmStage.Won, null, "Marketplace4Travel", $"booking {b.Reference} confirmed");
            else if (b.Status is BookingStatus.Cancelled or BookingStatus.Rejected && l.Stage != CrmStage.Lost) SetStage(l, CrmStage.Lost, b.Status == BookingStatus.Rejected ? "Rejected by the supplier" : "Booking cancelled", "Marketplace4Travel", b.CancelReason);
            else if (b.CounterUnitPrice != null && b.Status == BookingStatus.Pending && l.Stage is CrmStage.New or CrmStage.Contacted) SetStage(l, CrmStage.Quoted, null, "Marketplace4Travel", "counter offer sent");
        }

        var orders = await db.ChannelOrders.AsNoTracking().Include(o => o.Inventory).Include(o => o.Booking).Where(o => o.OwnerId == ownerId && o.CreatedAt >= since).ToListAsync();
        foreach (var o in orders)
        {
            if (!byOrder.TryGetValue(o.Id, out var l))
            {
                l = new CrmLead
                {
                    OwnerId = ownerId, Kind = CrmKind.Website, ChannelOrderId = o.Id, Title = $"{o.Quantity} × {o.Inventory.Title}", ContactName = o.CustomerName, ContactPhone = o.CustomerPhone,
                    ContactEmail = o.CustomerEmail, Destination = o.Inventory.Destination ?? o.Inventory.Origin, TravelDate = o.TravelDate, Pax = o.Quantity, Value = o.TotalAmount, Currency = o.Currency,
                    Source = o.Channel == ChannelKind.Api ? "Partner API" : "Website", CreatedAt = o.CreatedAt, LastActivityAt = o.CreatedAt, Notes = C(o.Notes, 2000),
                    UnreadAt = o.CreatedAt > DateTime.UtcNow.AddDays(-2) ? o.CreatedAt : null,
                };
                db.CrmLeads.Add(l); await db.SaveChangesAsync();
                Log(l, "System", $"{ChannelService.Label(o.Channel)} order {o.Reference}.", "Marketplace4Travel");
                byOrder[o.Id] = l;
            }
            var st = ChannelService.StatusOf(o);
            if (st == "Confirmed" && l.Stage != CrmStage.Won) SetStage(l, CrmStage.Won, null, "Marketplace4Travel", $"order {o.Reference} confirmed");
            else if (st is "Cancelled" or "Rejected" or "Failed" && l.Stage != CrmStage.Lost) SetStage(l, CrmStage.Lost, $"Order {st.ToLowerInvariant()}", "Marketplace4Travel", o.CancelReason);
        }
        await db.SaveChangesAsync();
        _ = me;
    }

    private static CrmLeadDto Dto(CrmLead l, string? reference, string? bookingStatus, string? lastText = null) => new(l.Id, l.Kind.ToString(), l.Stage.ToString(), l.BookingId, l.ChannelOrderId, reference, l.Title,
        l.ContactName, l.ContactPhone, l.ContactEmail, l.Company, l.Destination, l.TravelDate, l.Pax, l.Value, l.Currency, l.LostReason, l.Priority,
        (l.Tags ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList(), l.AssignedTo, l.Source, l.Notes, l.NextFollowUpAt,
        l.NextFollowUpAt != null && l.NextFollowUpAt < DateTime.UtcNow && Open(l.Stage), l.CreatedAt, l.LastActivityAt, l.FirstResponseAt, l.ClosedAt, bookingStatus,
        l.CustomerTimeZone, AgencyTime.Valid(l.CustomerTimeZone) ? l.CustomerTimeZone : AgencyTime.FromPhone(l.ContactPhone), l.AssignedStaffId, l.ArchivedAt,
        l.UnreadAt != null, l.StarredAt != null, l.SpamAt, l.SpamReason, lastText, l.Intent, l.Mood, l.TriageReason, l.RelatedBookingId);

    // ---------------- Staff assignment (24 Nov 2026) ----------------

    public async Task<CrmPeopleDto> PeopleAsync(int ownerId, int? staffId)
    {
        var owner = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => new { u.FirstName, u.LastName, u.Phone }).FirstAsync();
        var ownerName = $"{owner.FirstName} {owner.LastName}".Trim();
        var staff = await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == ownerId && s.Active).OrderBy(s => s.Name).Select(s => new CrmPersonDto(s.Id, s.Name, s.Role.ToString(), s.Phone)).ToListAsync();
        var me = staffId is { } id ? staff.FirstOrDefault(s => s.StaffId == id)?.Name ?? "Staff" : ownerName;
        return new CrmPeopleDto([new CrmPersonDto(null, ownerName, "Owner", owner.Phone), .. staff], staffId, me);
    }

    /// <summary>Leads typed with a staff member's name before the drop-down existed are linked to that staff login.</summary>
    private async Task LinkTypedNamesAsync(int ownerId)
    {
        var staff = await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == ownerId).Select(s => new { s.Id, s.Name }).ToListAsync();
        foreach (var s in staff)
        {
            var name = s.Name.Trim().ToLower();
            await db.CrmLeads.Where(l => l.OwnerId == ownerId && l.AssignedStaffId == null && l.AssignedTo != null && l.AssignedTo.Trim().ToLower() == name)
                .ExecuteUpdateAsync(x => x.SetProperty(l => l.AssignedStaffId, s.Id));
        }
    }

    /// <summary>A staff login from the drop-down (must be this agency's and active), else the typed name (the owner or someone without a login).</summary>
    private async Task AssignAsync(CrmLead l, CrmLeadRequest r)
    {
        if (r.AssignedStaffId is { } sid)
        {
            var s = await db.StaffMembers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == sid && x.AgencyId == l.OwnerId) ?? throw new AppException("Choose a staff member from your staff logins.");
            if (!s.Active) throw new AppException($"{s.Name}'s login is switched off. Choose another staff member.");
            l.AssignedStaffId = s.Id; l.AssignedTo = s.Name;
            return;
        }
        l.AssignedStaffId = null;
        if (l.AssignedTo is { } typed)
        {
            var match = await db.StaffMembers.AsNoTracking().Where(x => x.AgencyId == l.OwnerId && x.Active).Select(x => new { x.Id, x.Name }).ToListAsync();
            if (match.FirstOrDefault(x => x.Name.Trim().Equals(typed.Trim(), StringComparison.OrdinalIgnoreCase)) is { } m) { l.AssignedStaffId = m.Id; l.AssignedTo = m.Name; }
        }
    }

    /// <summary>Tells the assigned staff member (SMS / WhatsApp to the staff login's phone + email); they work in the agency's login, so the bell stays the agency's.</summary>
    private async Task TellStaffAsync(CrmLead l, string title, string text)
    {
        if (l.AssignedStaffId is not { } sid) return;
        var s = await db.StaffMembers.AsNoTracking().Where(x => x.Id == sid && x.Active).Select(x => new { x.Name, x.Phone, x.Email }).FirstOrDefaultAsync();
        if (s == null) return;
        var agency = await db.Users.AsNoTracking().Where(u => u.Id == l.OwnerId).Select(u => u.AgencyName).FirstAsync();
        var body = $"{agency}: {text}";
        if (!string.IsNullOrWhiteSpace(s.Phone)) { queue.Enqueue(new OutgoingMessage("sms", s.Phone, "", body)); queue.Enqueue(new OutgoingMessage("whatsapp", s.Phone, title, body)); }
        if (!string.IsNullOrWhiteSpace(s.Email)) queue.Enqueue(new OutgoingMessage("email", s.Email, $"{title} | {agency}", $"Hello {s.Name},\n\n{body}\n\nOpen the CRM: log in to Marketplace4Travel → CRM → My leads.", null, false, l.OwnerId));
    }
    private static string LeadLine(CrmLead l) => $"{l.Title} · {l.ContactName ?? l.Company} {l.ContactPhone}".Trim();

    public async Task<List<CrmLeadDto>> ListAsync(int ownerId, string? kind, string? stage, string? q, string? assigned, string? tag, bool mine = false, int? staffId = null, bool archived = false, string? folder = null, string? intent = null)
    {
        await SyncAsync(ownerId);
        await LinkTypedNamesAsync(ownerId);
        var spam = folder == "spam";
        var arch = archived || folder == "archive";
        var query = db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == ownerId && (spam ? l.SpamAt != null : l.SpamAt == null) && (spam || (arch ? l.ArchivedAt != null : l.ArchivedAt == null)));
        var now = DateTime.UtcNow;
        query = folder switch
        {
            "unread" => query.Where(l => l.UnreadAt != null),
            "starred" => query.Where(l => l.StarredAt != null),
            "due" => query.Where(l => l.NextFollowUpAt != null && l.NextFollowUpAt < now.AddDays(1) && l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost),
            "email" => query.Where(l => l.Kind == CrmKind.Email),
            "website" => query.Where(l => l.Kind == CrmKind.Website),
            "open" => query.Where(l => l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost),
            // Email sorting (28 Nov 2026): Critical and High, still open.
            "urgent" => query.Where(l => l.Priority >= 3 && l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost),
            _ => query,
        };
        if (mine)
        {
            if (staffId != null) query = query.Where(l => l.AssignedStaffId == staffId);
            else
            {
                var me = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => new { u.FirstName, u.LastName }).FirstAsync();
                var name = $"{me.FirstName} {me.LastName}".Trim();
                query = query.Where(l => l.AssignedStaffId == null && l.AssignedTo == name);
            }
        }
        if (Enum.TryParse<CrmKind>(kind, true, out var k)) query = query.Where(l => l.Kind == k);
        if (Enum.TryParse<CrmStage>(stage, true, out var s)) query = query.Where(l => l.Stage == s);
        if (!string.IsNullOrWhiteSpace(assigned)) query = query.Where(l => l.AssignedTo == assigned);
        if (!string.IsNullOrWhiteSpace(intent)) query = query.Where(l => l.Intent == intent);
        // Urgent: Critical first, then High; newest first within each.
        var rows = folder == "urgent" ? await query.OrderByDescending(l => l.Priority).ThenByDescending(l => l.LastActivityAt).Take(1000).ToListAsync()
            : await query.OrderByDescending(l => l.LastActivityAt).Take(1000).ToListAsync();
        if (!string.IsNullOrWhiteSpace(tag)) rows = rows.Where(l => (l.Tags ?? "").Split(',').Any(t => t.Trim().Equals(tag.Trim(), StringComparison.OrdinalIgnoreCase))).ToList();
        if (!string.IsNullOrWhiteSpace(q))
        {
            var t = q.Trim();
            rows = rows.Where(l => $"{l.Title} {l.ContactName} {l.ContactPhone} {l.ContactEmail} {l.Company} {l.Destination} {l.Tags}".Contains(t, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        var bIds = rows.Where(l => l.BookingId != null).Select(l => l.BookingId!.Value).ToList();
        var oIds = rows.Where(l => l.ChannelOrderId != null).Select(l => l.ChannelOrderId!.Value).ToList();
        var bRef = await db.Bookings.AsNoTracking().Where(b => bIds.Contains(b.Id)).Select(b => new { b.Id, b.Reference, b.Status }).ToDictionaryAsync(b => b.Id);
        var oRef = await db.ChannelOrders.AsNoTracking().Where(o => oIds.Contains(o.Id)).Select(o => new { o.Id, o.Reference }).ToDictionaryAsync(o => o.Id);
        // The latest message / note, for the inbox preview line.
        var lIds = rows.Select(l => l.Id).ToList();
        var lastIds = lIds.Count == 0 ? [] : await db.CrmActivities.AsNoTracking().Where(a => lIds.Contains(a.LeadId) && a.Type != "System" && a.Type != "Stage").GroupBy(a => a.LeadId).Select(g => g.Max(a => a.Id)).ToListAsync();
        var last = lastIds.Count == 0 ? new Dictionary<int, string>() : await db.CrmActivities.AsNoTracking().Where(a => lastIds.Contains(a.Id)).ToDictionaryAsync(a => a.LeadId, a => a.Text.Length > 160 ? a.Text.Substring(0, 160) : a.Text);
        return rows.Select(l => Dto(l, l.BookingId != null ? bRef.GetValueOrDefault(l.BookingId.Value)?.Reference : l.ChannelOrderId != null ? oRef.GetValueOrDefault(l.ChannelOrderId.Value)?.Reference : null,
            l.BookingId != null ? bRef.GetValueOrDefault(l.BookingId.Value)?.Status.ToString() : null, last.GetValueOrDefault(l.Id) ?? l.Notes)).ToList();
    }

    private async Task<CrmLead> FindAsync(int ownerId, int id) => await db.CrmLeads.FirstOrDefaultAsync(l => l.Id == id && l.OwnerId == ownerId) ?? throw new AppException("Not found", 404);

    public async Task<CrmLeadDetailDto> GetAsync(int ownerId, int id)
    {
        var l = await FindAsync(ownerId, id);
        var acts = await db.CrmActivities.AsNoTracking().Where(a => a.LeadId == id).OrderByDescending(a => a.Id).Take(200).Select(a => new CrmActivityDto(a.Id, a.Type, a.Text, a.ByName, a.At)).ToListAsync();
        string? reference = null, status = null;
        if (l.BookingId != null) { var b = await db.Bookings.AsNoTracking().Where(x => x.Id == l.BookingId).Select(x => new { x.Reference, x.Status }).FirstOrDefaultAsync(); reference = b?.Reference; status = b?.Status.ToString(); }
        if (l.ChannelOrderId != null) reference = await db.ChannelOrders.AsNoTracking().Where(x => x.Id == l.ChannelOrderId).Select(x => x.Reference).FirstOrDefaultAsync();
        return new CrmLeadDetailDto(Dto(l, reference, status), acts);
    }

    private static void Apply(CrmLead l, CrmLeadRequest r)
    {
        if (r.Title != null) l.Title = C(r.Title, 200) ?? throw new AppException("Give the lead a title, e.g. \"Kerala honeymoon for 2\".");
        l.ContactName = C(r.ContactName, 120); l.ContactPhone = C(r.ContactPhone, 40); l.ContactEmail = C(r.ContactEmail, 200); l.Company = C(r.Company, 150);
        l.CustomerTimeZone = AgencyTime.Valid(r.CustomerTimeZone) ? r.CustomerTimeZone : null;
        l.Destination = C(r.Destination, 120); l.TravelDate = r.TravelDate?.Date; l.Pax = r.Pax is > 0 and < 1000 ? r.Pax : null;
        if (r.Value is < 0) throw new AppException("The value can't be negative.");
        l.Value = r.Value is { } v ? Math.Round(v, 2) : null; l.Currency = C(r.Currency, 3)?.ToUpperInvariant() ?? l.Currency;
        l.Priority = Math.Clamp(r.Priority ?? l.Priority, 1, 3);
        l.Tags = r.Tags == null ? l.Tags : string.Join(",", r.Tags.Select(t => C(t, 30)).OfType<string>().Distinct(StringComparer.OrdinalIgnoreCase).Take(10));
        l.AssignedTo = C(r.AssignedTo, 80); l.Source = Sources.Contains(r.Source) ? r.Source! : l.Source; l.Notes = C(r.Notes, 2000);
        var next = Utc(r.NextFollowUpAt);
        if (next != l.NextFollowUpAt) { l.NextFollowUpAt = next; l.FollowUpNotifiedAt = null; }
    }

    public async Task<CrmLeadDetailDto> CreateAsync(int ownerId, CrmLeadRequest r)
    {
        // The customer's mobile is compulsory, with the country code (24 Nov 2026).
        var market = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => u.MarketCode).FirstAsync();
        r = r with { ContactPhone = Phones.Require(r.ContactPhone, market) };
        var l = new CrmLead { OwnerId = ownerId, Kind = CrmKind.Manual, Source = "Phone", Title = "" };
        Apply(l, r with { Title = r.Title ?? $"{r.Destination ?? "Travel"} enquiry: {r.ContactName ?? r.ContactPhone}" });
        await AssignAsync(l, r);
        db.CrmLeads.Add(l); await db.SaveChangesAsync();
        Log(l, "System", $"Lead added ({l.Source}).{(l.AssignedTo != null ? $" Assigned to {l.AssignedTo}." : "")}", await NameAsync(ownerId));
        await CrmCustomerData.FillAndLogAsync(db, l);
        await db.SaveChangesAsync();
        await TellStaffAsync(l, "New CRM lead for you", $"you have a new lead: {LeadLine(l)}.");
        return await GetAsync(ownerId, l.Id);
    }

    public async Task<CrmLeadDetailDto> UpdateAsync(int ownerId, int id, CrmLeadRequest r)
    {
        var l = await FindAsync(ownerId, id);
        var before = (l.AssignedTo, l.NextFollowUpAt, l.AssignedStaffId);
        // Mobile compulsory with the country code; an older lead that never had one (e.g. an email-only website enquiry) may stay without.
        var market = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => u.MarketCode).FirstAsync();
        if (!string.IsNullOrWhiteSpace(r.ContactPhone) || !string.IsNullOrWhiteSpace(l.ContactPhone) || l.Kind == CrmKind.Manual)
            r = r with { ContactPhone = Phones.Require(r.ContactPhone, market) };
        Apply(l, r);
        await AssignAsync(l, r);
        var by = await NameAsync(ownerId);
        if (before.AssignedTo != l.AssignedTo) Log(l, "System", l.AssignedTo == null ? "Unassigned." : $"Assigned to {l.AssignedTo}.", by);
        if (l.AssignedStaffId != null && before.AssignedStaffId != l.AssignedStaffId) await TellStaffAsync(l, "CRM lead assigned to you", $"a lead was assigned to you: {LeadLine(l)}.");
        if (before.NextFollowUpAt != l.NextFollowUpAt && l.NextFollowUpAt != null) Log(l, "System", $"Follow-up set for {await AgencyTime.FormatForAsync(db, l.OwnerId, l.NextFollowUpAt.Value, "dd MMM yyyy, HH:mm")}.", by);
        l.LastActivityAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await GetAsync(ownerId, id);
    }

    public async Task<CrmLeadDetailDto> StageAsync(int ownerId, int id, CrmStageRequest r)
    {
        var l = await FindAsync(ownerId, id);
        if (!Enum.TryParse<CrmStage>(r.Stage, true, out var s)) throw new AppException("Unknown stage.");
        if (s == CrmStage.Lost && string.IsNullOrWhiteSpace(r.LostReason)) throw new AppException("Why was it lost? (price, dates, booked elsewhere, no answer…)");
        SetStage(l, s, r.LostReason, await NameAsync(ownerId));
        if (!Open(s)) { l.NextFollowUpAt = null; }
        await db.SaveChangesAsync();
        // A won customer goes into My customers for the next booking (27 Nov 2026).
        if (s == CrmStage.Won && await CrmCustomerData.SaveCustomerAsync(db, l) != null) { Log(l, "System", "Saved to My customers.", "Marketplace4Travel"); await db.SaveChangesAsync(); }
        return await GetAsync(ownerId, id);
    }

    public async Task<CrmLeadDetailDto> ActivityAsync(int ownerId, int id, CrmActivityRequest r)
    {
        var l = await FindAsync(ownerId, id);
        if (!Types.Contains(r.Type)) throw new AppException("Choose note, call, WhatsApp, email or meeting.");
        var text = C(r.Text, 2000) ?? throw new AppException("Write what happened.");
        Log(l, r.Type, text, await NameAsync(ownerId));
        if (l.FirstResponseAt == null && r.Type != "Note") l.FirstResponseAt = DateTime.UtcNow;
        if (l.Stage == CrmStage.New && r.Type != "Note") SetStage(l, CrmStage.Contacted, null, "Marketplace4Travel", $"{r.Type.ToLowerInvariant()} logged");
        if (r.NextFollowUpAt != null) { l.NextFollowUpAt = Utc(r.NextFollowUpAt); l.FollowUpNotifiedAt = null; }
        await db.SaveChangesAsync();
        return await GetAsync(ownerId, id);
    }

    public async Task DeleteAsync(int ownerId, int id)
    {
        var l = await FindAsync(ownerId, id);
        if (l.Kind is not (CrmKind.Manual or CrmKind.Email) && !(l.SpamAt != null && l.BookingId == null && l.ChannelOrderId == null))
            throw new AppException("Only your own and email leads (or spam) can be deleted. Mark this one as lost instead.");
        db.CrmActivities.RemoveRange(db.CrmActivities.Where(a => a.LeadId == id));
        db.CrmEmails.RemoveRange(db.CrmEmails.Where(e => e.LeadId == id));
        db.CrmLeads.Remove(l);
        await db.SaveChangesAsync();
    }

    // ---------------- Archive and clean-up of closed leads (owner, 25 Nov 2026: "when close, is there a purge option?"; chose archive,
    // an automatic clean-up per agency (off by default) and an admin limit for the whole platform) ----------------
    private static string CleanupKey(int ownerId) => $"crm.cleanup.{ownerId}";
    private const string PlatformKey = "crm.cleanup.platform";
    /// <summary>Deleting needs at least 6 months, so a deleted booking-linked lead is never made again (the booking sync looks back 180 days).</summary>
    public const int MinDeleteMonths = 6;

    public async Task<CrmLeadDetailDto> ArchiveAsync(int ownerId, int id, bool archive, string by)
    {
        var l = await FindAsync(ownerId, id);
        if (archive && Open(l.Stage)) throw new AppException("Only closed leads (won or lost) go to the archive. Close it first.");
        if (archive == (l.ArchivedAt != null)) return await GetAsync(ownerId, id);
        l.ArchivedAt = archive ? DateTime.UtcNow : null;
        Log(l, "System", archive ? "Moved to the archive." : "Restored from the archive.", by);
        await db.SaveChangesAsync();
        return await GetAsync(ownerId, id);
    }

    public async Task<CrmPlatformCleanupDto> PlatformCleanupAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == PlatformKey).Select(x => x.Value).FirstOrDefaultAsync();
        return (v != null ? Json.Deserialize<CrmPlatformCleanupDto>(v) : null) ?? new CrmPlatformCleanupDto(0);
    }

    public async Task<CrmPlatformCleanupDto> SavePlatformCleanupAsync(CrmPlatformCleanupDto s)
    {
        if (s.MaxKeepMonths != 0 && (s.MaxKeepMonths < MinDeleteMonths || s.MaxKeepMonths > 120)) throw new AppException($"Keep closed leads {MinDeleteMonths} to 120 months, or 0 = no limit.");
        await PutAsync(PlatformKey, s);
        return s;
    }

    public async Task<CrmCleanupDto> CleanupAsync(int ownerId)
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == CleanupKey(ownerId)).Select(x => x.Value).FirstOrDefaultAsync();
        var s = (v != null ? Json.Deserialize<CrmCleanupDto>(v) : null) ?? new CrmCleanupDto(0, 0);
        var max = (await PlatformCleanupAsync()).MaxKeepMonths;
        var closed = db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == ownerId && l.ClosedAt != null);
        return new CrmCleanupDto(s.ArchiveAfterMonths, s.DeleteAfterMonths, max, await closed.CountAsync(l => l.ArchivedAt != null), await closed.CountAsync());
    }

    public async Task<CrmCleanupDto> SaveCleanupAsync(int ownerId, CrmCleanupDto s)
    {
        if (s.ArchiveAfterMonths is < 0 or > 120) throw new AppException("Archive after 1 to 120 months, or 0 = never.");
        if (s.DeleteAfterMonths != 0 && (s.DeleteAfterMonths < MinDeleteMonths || s.DeleteAfterMonths > 120)) throw new AppException($"Delete after {MinDeleteMonths} to 120 months, or 0 = never.");
        if (s.DeleteAfterMonths > 0 && s.ArchiveAfterMonths > 0 && s.ArchiveAfterMonths >= s.DeleteAfterMonths) throw new AppException("Archive must come before delete.");
        var max = (await PlatformCleanupAsync()).MaxKeepMonths;
        if (max > 0 && s.DeleteAfterMonths > max) throw new AppException($"MP4 keeps closed leads at most {max} months: choose {max} or less.");
        await PutAsync(CleanupKey(ownerId), new CrmCleanupDto(s.ArchiveAfterMonths, s.DeleteAfterMonths));
        await RunCleanupAsync(ownerId);
        return await CleanupAsync(ownerId);
    }

    private async Task PutAsync(string key, object value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        row.Value = Json.Serialize(value);
        await db.SaveChangesAsync();
    }

    /// <summary>Archives / deletes closed leads per the agencies' settings and the admin's limit. Runs from CrmReminderJob (hourly) and on save.</summary>
    public async Task<(int Archived, int Deleted)> RunCleanupAsync(int? onlyOwner = null, DateTime? now = null)
    {
        var t = now ?? DateTime.UtcNow;
        var archived = 0; var deleted = 0;
        var rows = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("crm.cleanup.") && x.Key != PlatformKey).ToListAsync();
        foreach (var r in rows)
        {
            if (!int.TryParse(r.Key["crm.cleanup.".Length..], out var owner) || (onlyOwner != null && owner != onlyOwner)) continue;
            var s = Json.Deserialize<CrmCleanupDto>(r.Value);
            if (s == null) continue;
            if (s.ArchiveAfterMonths > 0)
            {
                var before = t.AddMonths(-s.ArchiveAfterMonths);
                var list = await db.CrmLeads.Where(l => l.OwnerId == owner && l.ClosedAt != null && l.ClosedAt < before && l.ArchivedAt == null).Take(5000).ToListAsync();
                foreach (var l in list) l.ArchivedAt = t;
                archived += list.Count;
            }
            if (s.DeleteAfterMonths >= MinDeleteMonths) deleted += await DeleteClosedAsync(owner, t.AddMonths(-s.DeleteAfterMonths));
        }
        var max = (await PlatformCleanupAsync()).MaxKeepMonths;
        if (max >= MinDeleteMonths) deleted += await DeleteClosedAsync(onlyOwner, t.AddMonths(-max));
        deleted += await CrmInbox.EmptyOldSpamAsync(db, onlyOwner, t);
        await db.SaveChangesAsync();
        return (archived, deleted);
    }

    private async Task<int> DeleteClosedAsync(int? owner, DateTime before)
    {
        var ids = await db.CrmLeads.Where(l => (owner == null || l.OwnerId == owner) && l.ClosedAt != null && l.ClosedAt < before).OrderBy(l => l.Id).Select(l => l.Id).Take(5000).ToListAsync();
        if (ids.Count == 0) return 0;
        db.CrmActivities.RemoveRange(db.CrmActivities.Where(a => ids.Contains(a.LeadId)));
        db.CrmEmails.RemoveRange(db.CrmEmails.Where(e => e.LeadId != null && ids.Contains(e.LeadId.Value)));
        db.CrmLeads.RemoveRange(db.CrmLeads.Where(l => ids.Contains(l.Id)));
        await db.SaveChangesAsync();
        return ids.Count;
    }

    public async Task<CrmSummaryDto> SummaryAsync(int ownerId, int? staffId = null)
    {
        var now = DateTime.UtcNow; var end = AgencyTime.EndOfTodayUtc(await AgencyTime.WorkZoneAsync(db, ownerId, staffId), now);
        var open = db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == ownerId && l.SpamAt == null && l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost);
        return new CrmSummaryDto(await open.CountAsync(), await open.CountAsync(l => l.NextFollowUpAt != null && l.NextFollowUpAt < now), await open.CountAsync(l => l.NextFollowUpAt != null && l.NextFollowUpAt >= now && l.NextFollowUpAt < end));
    }

    public async Task<CrmReportDto> ReportAsync(int ownerId, int days)
    {
        await SyncAsync(ownerId);
        days = Math.Clamp(days, 7, 730);
        var since = DateTime.UtcNow.AddDays(-days);
        var rows = await db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == ownerId && l.SpamAt == null && l.CreatedAt >= since).ToListAsync();
        List<CrmCountDto> Group(Func<CrmLead, string> key) => rows.GroupBy(key).Select(g => new CrmCountDto(g.Key, g.Count(), g.Count(l => l.Stage == CrmStage.Won), g.Count(l => l.Stage == CrmStage.Lost),
            g.Where(l => l.Stage == CrmStage.Won).Sum(l => l.Value ?? 0))).OrderByDescending(x => x.Leads).ToList();
        var won = rows.Count(l => l.Stage == CrmStage.Won); var lost = rows.Count(l => l.Stage == CrmStage.Lost);
        var resp = rows.Where(l => l.FirstResponseAt != null && l.Kind is CrmKind.Incoming or CrmKind.Website).Select(l => (l.FirstResponseAt!.Value - l.CreatedAt).TotalHours).Where(h => h >= 0).ToList();
        var sum = await SummaryAsync(ownerId);
        return new CrmReportDto(days, rows.Count, rows.Count(l => Open(l.Stage)), won, lost, won + lost == 0 ? 0 : Math.Round(100.0 * won / (won + lost), 1), resp.Count == 0 ? null : Math.Round(resp.Average(), 1),
            rows.Where(l => l.Stage == CrmStage.Won).GroupBy(l => l.Currency).ToDictionary(g => g.Key, g => g.Sum(l => l.Value ?? 0)),
            Enum.GetValues<CrmStage>().ToDictionary(s => s.ToString(), s => rows.Count(l => l.Stage == s)),
            Group(l => l.Source), Group(l => l.Kind.ToString()), Group(l => l.AssignedTo ?? "Unassigned"),
            rows.Where(l => l.Stage == CrmStage.Lost).GroupBy(l => l.LostReason ?? "Not given").OrderByDescending(g => g.Count()).ToDictionary(g => g.Key, g => g.Count()), sum.Overdue, sum.DueToday);
    }

    public async Task<string> CsvAsync(int ownerId)
    {
        var rows = await ListAsync(ownerId, null, null, null, null, null);
        static string E(object? v) => CsvText.Cell(v);
        var sb = new StringBuilder("Id,Kind,Stage,Title,Contact,Phone,Email,Company,Destination,Travel date,Pax,Value,Currency,Priority,Tags,Assigned to,Source,Next follow-up,Lost reason,Created,Last activity,Reference\n");
        foreach (var l in rows)
            sb.AppendLine(string.Join(",", new object?[] { l.Id, l.Kind, l.Stage, l.Title, l.ContactName, l.ContactPhone, l.ContactEmail, l.Company, l.Destination, l.TravelDate?.ToString("yyyy-MM-dd"), l.Pax, l.Value, l.Currency,
                l.Priority switch { 3 => "High", 1 => "Low", _ => "Normal" }, string.Join(" ", l.Tags), l.AssignedTo, l.Source, l.NextFollowUpAt?.ToString("yyyy-MM-dd HH:mm"), l.LostReason,
                l.CreatedAt.ToString("yyyy-MM-dd HH:mm"), l.LastActivityAt.ToString("yyyy-MM-dd HH:mm"), l.Reference }.Select(E)));
        return sb.ToString();
    }

    /// <summary>A traveller's / sub-agent's enquiry on an agency website: a new Website lead for the owner, who is alerted.</summary>
    public async Task<CrmLead> EnquiryAsync(Portal p, CrmEnquiryRequest r)
    {
        var name = C(r.Name, 120) ?? throw new AppException("Enter your name.");
        if (string.IsNullOrWhiteSpace(r.Phone) && string.IsNullOrWhiteSpace(r.Email)) throw new AppException("Enter your phone or email so the agency can reach you.");
        if (r.Email is { Length: > 0 } e && !e.Contains('@')) throw new AppException("Check the email address.");
        string? product = null;
        if (r.InventoryId != null) product = await db.Inventories.AsNoTracking().Where(i => i.Id == r.InventoryId).Select(i => i.Title).FirstOrDefaultAsync();
        var l = new CrmLead
        {
            OwnerId = p.OwnerId, Kind = CrmKind.Website, Source = "Website enquiry", ContactName = name, ContactPhone = C(r.Phone, 40), ContactEmail = C(r.Email, 200),
            Destination = C(r.Destination, 120), TravelDate = r.TravelDate?.Date, Pax = r.Pax is > 0 and < 1000 ? r.Pax : null, Notes = C(r.Message, 2000),
            Title = product != null ? $"Enquiry: {product}" : $"{C(r.Destination, 80) ?? "Travel"} enquiry from {name}", NextFollowUpAt = DateTime.UtcNow.AddHours(2),
            UnreadAt = DateTime.UtcNow,
        };
        if (CrmInbox.Blocked(await CrmInbox.SettingsAsync(db, p.OwnerId), l.ContactEmail) is { } why) { l.SpamAt = DateTime.UtcNow; l.SpamReason = why; l.NextFollowUpAt = null; }
        db.CrmLeads.Add(l); await db.SaveChangesAsync();
        if (l.SpamAt != null) { Log(l, "System", $"Enquiry from the website {p.BrandName} went to Spam ({l.SpamReason}).", "Website"); await db.SaveChangesAsync(); return l; }
        Log(l, "System", $"Enquiry from the website {p.BrandName}.{(l.Notes != null ? $" \"{l.Notes}\"" : "")}", "Website");
        await CrmCustomerData.FillAndLogAsync(db, l);
        await notify.NotifyAsync(p.OwnerId, "crm.enquiry", "New website enquiry", $"{name} asked about {(product ?? l.Destination ?? "a trip")} on {p.BrandName}. Call back: {l.ContactPhone ?? l.ContactEmail}.", "/app/crm", sms: true);
        await db.SaveChangesAsync();
        return l;
    }

    /// <summary>Follow-ups that are due: one alert each (bell + SMS / WhatsApp when set up).</summary>
    public async Task<int> RemindAsync()
    {
        var now = DateTime.UtcNow;
        var due = await db.CrmLeads.Where(l => l.NextFollowUpAt != null && l.NextFollowUpAt <= now && l.FollowUpNotifiedAt == null && l.SpamAt == null && l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost).Take(100).ToListAsync();
        foreach (var l in due)
        {
            l.FollowUpNotifiedAt = now;
            await notify.NotifyAsync(l.OwnerId, "crm.followup", "Follow-up due", $"{l.Title}: call {l.ContactName ?? l.Company} {l.ContactPhone}{(l.AssignedTo != null ? $" ({l.AssignedTo})" : "")}.", "/app/crm", sms: true);
            await TellStaffAsync(l, "Follow-up due", $"follow-up due now: {LeadLine(l)}.");
        }
        if (due.Count > 0) await db.SaveChangesAsync();
        return due.Count;
    }
}

public class CrmReminderJob(IServiceScopeFactory scopes, ILogger<CrmReminderJob> log) : BackgroundService
{
    private DateTime lastCleanup = DateTime.MinValue;
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(45), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); var n = await scope.ServiceProvider.GetRequiredService<CrmService>().RemindAsync(); if (n > 0) log.LogInformation("Sent {Count} CRM follow-up alert(s)", n); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "CRM reminders failed"); }
            // Clean-up of closed leads (archive / delete per agency settings and the admin limit), once an hour.
            try
            {
                if (DateTime.UtcNow - lastCleanup > TimeSpan.FromHours(1))
                {
                    lastCleanup = DateTime.UtcNow;
                    using var scope = scopes.CreateScope();
                    var (a, d) = await scope.ServiceProvider.GetRequiredService<CrmService>().RunCleanupAsync();
                    if (a + d > 0) log.LogInformation("CRM clean-up: {Archived} archived, {Deleted} deleted", a, d);
                }
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "CRM clean-up failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Authorize]
[Route("api/crm")]
public class CrmController(CrmService crm) : ControllerBase
{
    [HttpGet("leads")]
    public Task<List<CrmLeadDto>> List([FromQuery] string? kind, [FromQuery] string? stage, [FromQuery] string? q, [FromQuery] string? assigned, [FromQuery] string? tag, [FromQuery] bool mine = false, [FromQuery] bool archived = false, [FromQuery] string? folder = null, [FromQuery] string? intent = null) =>
        crm.ListAsync(User.UserId(), kind, stage, q, assigned, tag, mine, User.StaffId(), archived, folder, intent);

    /// <summary>Email sorting by hand (28 Nov 2026): type and / or priority; remember = this sender's emails get at least this priority from now on.</summary>
    [HttpPost("leads/{id:int}/triage")]
    public async Task<IActionResult> Triage(int id, CrmTriageRequest r, [FromServices] CrmTriageService triage)
    {
        var by = User.StaffId() != null ? User.FindFirst("staff_name")?.Value ?? "Staff" : "Owner";
        await triage.SetAsync(User.UserId(), id, r.Intent, r.Priority, r.Remember, by);
        return Ok(new { message = "Sorting saved" });
    }

    [HttpPost("leads/{id:int}/archive")]
    public Task<CrmLeadDetailDto> Archive(int id, CrmArchiveRequest r) => crm.ArchiveAsync(User.UserId(), id, r.Archive, User.StaffName() ?? "You");

    [HttpGet("cleanup")] public Task<CrmCleanupDto> Cleanup() => crm.CleanupAsync(User.UserId());

    /// <summary>Owner or a Manager only: deleting old leads is the agency's decision.</summary>
    [HttpPut("cleanup")]
    public Task<CrmCleanupDto> SaveCleanup(CrmCleanupDto s)
    {
        if (User.StaffId() != null && User.StaffRoleOf() != StaffRole.Manager) throw new AppException("Only the agency owner or a Manager can change the clean-up.", 403);
        return crm.SaveCleanupAsync(User.UserId(), s);
    }

    [HttpGet("/api/admin/crm-cleanup"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<CrmPlatformCleanupDto> PlatformCleanup() => crm.PlatformCleanupAsync();

    /// <summary>Runs the clean-up now (admin); `at` = as if it were that date (tests, like /api/admin/manual-payments/run).</summary>
    [HttpPost("/api/admin/crm-cleanup/run"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<object> RunCleanup([FromQuery] DateTime? at) { var (a, d) = await crm.RunCleanupAsync(null, at); return new { archived = a, deleted = d }; }

    [HttpPut("/api/admin/crm-cleanup"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<CrmPlatformCleanupDto> SavePlatformCleanup(CrmPlatformCleanupDto s)
    {
        var r = await crm.SavePlatformCleanupAsync(s);
        await crm.RunCleanupAsync();
        return r;
    }

    /// <summary>The "Assigned to" drop-down: the owner and the agency's active staff logins (and who is asking).</summary>
    [HttpGet("people")] public Task<CrmPeopleDto> People() => crm.PeopleAsync(User.UserId(), User.StaffId());

    /// <summary>Opening a lead marks it read.</summary>
    [HttpGet("leads/{id:int}")]
    public async Task<CrmLeadDetailDto> Get(int id, [FromServices] AppDbContext db)
    {
        var me = User.UserId();
        await db.CrmLeads.Where(l => l.Id == id && l.OwnerId == me && l.UnreadAt != null).ExecuteUpdateAsync(x => x.SetProperty(l => l.UnreadAt, (DateTime?)null));
        return await crm.GetAsync(me, id);
    }
    [HttpPost("leads")] public Task<CrmLeadDetailDto> Create(CrmLeadRequest r) => crm.CreateAsync(User.UserId(), r);
    [HttpPut("leads/{id:int}")]
    public async Task<CrmLeadDetailDto> Update(int id, CrmLeadRequest r, [FromServices] AppDbContext db, [FromServices] StaffSlaService sla)
    {
        // Staff SLA (26 Nov 2026): a Staff login giving its own lead to someone else is a hand-over and needs a reason; every change is kept as history.
        var me = User.UserId();
        var before = await db.CrmLeads.AsNoTracking().Where(l => l.Id == id && l.OwnerId == me).Select(l => new { l.AssignedStaffId }).FirstOrDefaultAsync();
        var myStaff = User.IsSwitched() ? null : User.StaffId();
        if (before != null && myStaff != null && User.StaffRoleOf() == StaffRole.Staff && before.AssignedStaffId == myStaff && r.AssignedStaffId != myStaff
            && (r.HandoverReason ?? "").Trim().Length < 3)
            throw new AppException("You're handing your lead to someone else: give a reason for the hand-over.");
        var res = await crm.UpdateAsync(me, id, r);
        if (before != null && before.AssignedStaffId != res.Lead.AssignedStaffId)
            await sla.RecordAsync(me, StaffSlaService.KCrm, id, before.AssignedStaffId ?? 0, res.Lead.AssignedStaffId ?? 0, myStaff, r.HandoverReason);
        return res;
    }
    [HttpPost("leads/{id:int}/stage")] public Task<CrmLeadDetailDto> Stage(int id, CrmStageRequest r) => crm.StageAsync(User.UserId(), id, r);
    [HttpPost("leads/{id:int}/activities")] public Task<CrmLeadDetailDto> Activity(int id, CrmActivityRequest r) => crm.ActivityAsync(User.UserId(), id, r);
    [HttpDelete("leads/{id:int}")] public async Task<IActionResult> Delete(int id) { await crm.DeleteAsync(User.UserId(), id); return NoContent(); }
    [HttpGet("summary")] public Task<CrmSummaryDto> Summary() => crm.SummaryAsync(User.UserId(), User.StaffId());
    [HttpGet("report")] public Task<CrmReportDto> Report([FromQuery] int days = 90) => crm.ReportAsync(User.UserId(), days);

    [HttpGet("leads.csv")]
    public async Task<IActionResult> Csv() => File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(await crm.CsvAsync(User.UserId()))).ToArray(), "text/csv", $"crm-leads-{DateTime.UtcNow:yyyyMMdd}.csv");
}
