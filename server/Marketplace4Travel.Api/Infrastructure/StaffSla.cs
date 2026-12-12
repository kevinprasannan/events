using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// Staff SLA (owner, 26 Nov 2026: "Some of the user operation only for that we need SLA" → SLA for staff work inside an agency).
// The owner / a Manager sets time limits for four operations; each staff login is shown on time / late:
//  1. CRM leads: first contact of a new enquiry (manual, website, email lead) within N of creation; each follow-up done by its time + grace.
//  2. To-do tasks: done by the due time + grace, or within N when there is no due time.
//  3. Booking requests (the agency sells): answered (acknowledged / accepted / countered / rejected) within N; ticket / PNR within N of confirming.
//  4. Supplier requests & visas: requests to supplier "Sent to me" answered within N; a visa step within N while it is the agency's turn
//     (documents received, visa approved); product requests for the agency offered on / declined within N.
// Nothing is stored about the state: every item is worked out live from the existing tables (like the to-do list). Who did it comes from the
// audit log (ActorStaffId); who is responsible from the lead's / task's staff field, or from StaffAssignments (bookings, supplier requests,
// visas, product requests have no staff field). Hand-over (owner: "If any of the staff can convert the to do other staff at some rare case"):
// to another staff login or the owner with a reason; the deadline does not reset. Alerts (StaffSlaJob, once-only): a reminder before the
// limit and a late alert to the staff member, a late alert to the owner and Managers, a daily summary; each once (StaffSlaAlerts).

/// <summary>Who an item is assigned to (the latest row per agency + kind + item). StaffId 0 = the owner. Handover = a person handed it on with a reason.</summary>
public class StaffAssignment
{
    public int Id { get; set; }
    public int AgencyId { get; set; }
    /// <summary>crm, todo, booking, complaint, visa, preq.</summary>
    public string Kind { get; set; } = "";
    public int ItemId { get; set; }
    public int StaffId { get; set; }
    /// <summary>Who had it before (0 = the owner, null = nobody: the team).</summary>
    public int? PreviousStaffId { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    /// <summary>The staff login that did it (null = the owner or a Super admin switched in).</summary>
    public int? ByStaffId { get; set; }
    public string? Reason { get; set; }
    public bool Handover { get; set; }
}

/// <summary>An alert already sent (reminder / late / daily summary): unique per agency + key, so each goes once.</summary>
public class StaffSlaAlert
{
    public int Id { get; set; }
    public int AgencyId { get; set; }
    public string Key { get; set; } = "";
    public DateTime SentAt { get; set; } = DateTime.UtcNow;
}

/// <summary>An agency's Staff SLA settings (SiteSettings "staffsla.{agencyId}"). All limits in minutes. Off by default.</summary>
public class StaffSlaSettings
{
    public bool Enabled { get; set; }
    /// <summary>When it was switched on: alerts only for items due after it (no flood of old late work).</summary>
    public DateTime? EnabledAt { get; set; }
    public bool CrmOn { get; set; } = true;
    public int CrmFirstMins { get; set; } = 120;
    public int CrmFollowGraceMins { get; set; } = 60;
    public bool TodoOn { get; set; } = true;
    public int TodoGraceMins { get; set; }
    public int TodoNoDueMins { get; set; } = 1440;
    public bool BookingOn { get; set; } = true;
    public int BookingAnswerMins { get; set; } = 60;
    public int TicketMins { get; set; } = 240;
    public bool SupplierOn { get; set; } = true;
    public int SupplierAnswerMins { get; set; } = 1440;
    public int VisaStepMins { get; set; } = 1440;
    public int PreqOfferMins { get; set; } = 720;
    /// <summary>Before-travel checklist items (3 Dec 2026): each item by its own D-N due time + this grace.</summary>
    public bool TripOn { get; set; } = true;
    public int TripGraceMins { get; set; }
    public int RemindBeforeMins { get; set; } = 30;
    public bool AlertStaff { get; set; } = true;
    public bool AlertOwner { get; set; } = true;
    public bool DailySummary { get; set; } = true;
    public int DailyHour { get; set; } = 9;
}

/// <summary>One piece of work with a time limit. Person: who it counts for (-1 = the team / unassigned, 0 = the owner, else a staff login).</summary>
public record SlaItemDto(string Key, string Op, string Measure, string Label, string ItemKind, int ItemId, string Title, string? Reference, string Link,
    DateTime Start, DateTime Due, DateTime? DoneAt, string State, int Person, string PersonName, int? Assignee, string AssigneeName, int? Doer, int MinsLeft,
    string? HandedFrom, string? HandReason, DateTime? HandedAt);
public record SlaOpCount(int OnTime, int Late, int Open, int Overdue);
public record SlaPersonRow(int Id, string Name, string Role, int Total, int OnTime, int Late, int Open, int Overdue, double? OnTimePct, int HandoversGiven, int HandoversReceived,
    Dictionary<string, SlaOpCount> ByOp);
public record SlaPersonOpt(int Id, string Name, string Role);
public record StaffSlaReportDto(bool Enabled, DateTime From, DateTime To, List<SlaPersonRow> People, SlaPersonRow Totals, Dictionary<string, string> Ops, Dictionary<string, string> Measures,
    bool CanEdit, bool CanHandover, int? MyStaffId, string Zone, string Agency);
public record SlaOpenDto(bool Enabled, List<SlaItemDto> Items, List<SlaPersonOpt> People, bool CanHandoverAll, int? MyStaffId);
public record SlaSettingsView(StaffSlaSettings Settings, bool CanEdit, string Zone);
public record SlaHandoverRequest(string Kind, int ItemId, int ToStaffId, string? Reason);
public record SlaRunResult(int Agencies, int Reminders, int Late, int Summaries);
public record SlaAgencyRow(int Id, string Agency, bool Enabled, int Staff);

/// <summary>Who is asking: the agency, a staff login (with its role), or a Super admin switched in (= the owner).</summary>
public record SlaViewer(int AgencyId, int? StaffId, StaffRole? Role)
{
    public bool OwnerOrManager => StaffId == null || Role == StaffRole.Manager;
}

public class StaffSlaService(AppDbContext db, NotificationService notify, MessageQueue queue, TripCheckService tripChecks)
{
    public const string KCrm = "crm", KTodo = "todo", KBooking = "booking", KComplaint = "complaint", KVisa = "visa", KPreq = "preq";
    public static readonly string[] ItemKinds = [KCrm, KTodo, KBooking, KComplaint, KVisa, KPreq];
    public static readonly Dictionary<string, string> Ops = new()
    {
        ["crm"] = "CRM leads", ["todo"] = "To-do tasks", ["booking"] = "Booking requests", ["supplier"] = "Supplier requests & visas", ["trip"] = "Before-travel checklist",
    };
    public static readonly Dictionary<string, string> Measures = new()
    {
        ["crm-first"] = "First contact with a new lead", ["crm-follow"] = "CRM follow-up", ["todo"] = "To-do task", ["bk-answer"] = "Answer a booking request",
        ["bk-ticket"] = "Ticket / PNR after confirming", ["sup-request"] = "Answer a request to supplier", ["visa-step"] = "Next visa step", ["preq-offer"] = "Offer on a product request", ["trip-check"] = "Before-travel checklist item",
    };
    public const int Team = -1, Owner = 0;
    private static readonly VisaStatus[] VisaFinal = [VisaStatus.Rejected, VisaStatus.Delivered, VisaStatus.Cancelled];
    private static readonly VisaStatus[] VisaAgencyTurn = [VisaStatus.DocumentsReceived, VisaStatus.Approved];
    private static readonly string[] CrmActTypes = CrmService.Types;

    public static string Key(int agencyId) => $"staffsla.{agencyId}";

    // ---------------- Settings ----------------
    public async Task<StaffSlaSettings> SettingsAsync(int agencyId)
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key(agencyId)).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new() : Contracts.Json.Deserialize<StaffSlaSettings>(raw) ?? new(); } catch { return new(); }
    }

    public async Task<StaffSlaSettings> SaveSettingsAsync(int agencyId, StaffSlaSettings s)
    {
        var old = await SettingsAsync(agencyId);
        int M(int v, int min, int max) => Math.Clamp(v, min, max);
        var n = new StaffSlaSettings
        {
            Enabled = s.Enabled, EnabledAt = s.Enabled ? (old.Enabled ? old.EnabledAt ?? DateTime.UtcNow : DateTime.UtcNow) : null,
            CrmOn = s.CrmOn, CrmFirstMins = M(s.CrmFirstMins, 1, 43200), CrmFollowGraceMins = M(s.CrmFollowGraceMins, 0, 10080),
            TodoOn = s.TodoOn, TodoGraceMins = M(s.TodoGraceMins, 0, 10080), TodoNoDueMins = M(s.TodoNoDueMins, 1, 43200),
            BookingOn = s.BookingOn, BookingAnswerMins = M(s.BookingAnswerMins, 1, 43200), TicketMins = M(s.TicketMins, 1, 43200),
            SupplierOn = s.SupplierOn, SupplierAnswerMins = M(s.SupplierAnswerMins, 1, 43200), VisaStepMins = M(s.VisaStepMins, 1, 43200), PreqOfferMins = M(s.PreqOfferMins, 1, 43200),
            TripOn = s.TripOn, TripGraceMins = M(s.TripGraceMins, 0, 10080),
            RemindBeforeMins = M(s.RemindBeforeMins, 0, 1440), AlertStaff = s.AlertStaff, AlertOwner = s.AlertOwner, DailySummary = s.DailySummary, DailyHour = M(s.DailyHour, 0, 23),
        };
        var json = Contracts.Json.Serialize(n);
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key(agencyId));
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Key(agencyId), Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        return n;
    }

    // ---------------- CRM analytics (27 Nov 2026) ----------------
    public sealed record CrmSlaItem(string Measure, int Person, int LeadId, string State, DateTime Start);
    public sealed record CrmSlaPerson(int Id, string Name, string Role, bool Active);

    /// <summary>The CRM part of the staff SLA (first contact, follow-ups), worked out with the agency's targets even while Staff SLA is off, for the CRM dashboard.</summary>
    public async Task<(List<CrmSlaItem> Items, List<CrmSlaPerson> People, int FirstMins, int GraceMins)> CrmItemsAsync(int agencyId, DateTime from, DateTime to, DateTime now)
    {
        var s = await SettingsAsync(agencyId);
        s.CrmOn = true; s.TodoOn = false; s.BookingOn = false; s.SupplierOn = false; s.TripOn = false;
        var items = (await ItemsAsync(agencyId, s, from, to, now)).Where(i => i.Start >= from && i.Start < to).Select(i => new CrmSlaItem(i.Measure, i.Person, i.ItemId, i.State(now), i.Start)).ToList();
        var people = (await PeopleAsync(agencyId)).Values.Select(p => new CrmSlaPerson(p.Id, p.Name, p.Role, p.Active)).ToList();
        return (items, people, s.CrmFirstMins, s.CrmFollowGraceMins);
    }

    // ---------------- People ----------------
    private sealed record PersonInfo(int Id, string Name, string Role, string? Email, string? Phone, bool Active, string? Zone);

    private async Task<Dictionary<int, PersonInfo>> PeopleAsync(int agencyId)
    {
        var owner = await db.Users.AsNoTracking().Where(u => u.Id == agencyId).Select(u => new { u.FirstName, u.LastName, u.AgencyName }).FirstAsync();
        var ownerName = $"{owner.FirstName} {owner.LastName}".Trim();
        var map = new Dictionary<int, PersonInfo>
        {
            [Team] = new(Team, "Team (unassigned)", "Team", null, null, true, null),
            [Owner] = new(Owner, ownerName.Length > 0 ? $"{ownerName} (owner)" : $"{owner.AgencyName} (owner)", "Owner", null, null, true, null),
        };
        foreach (var s in await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == agencyId).ToListAsync())
            map[s.Id] = new(s.Id, s.Name + (s.Active ? "" : " (off)"), s.Role.ToString(), s.Email, s.Phone, s.Active, s.TimeZone);
        return map;
    }

    // ---------------- The items (worked out live) ----------------
    private sealed class Item
    {
        public string Key = "", Op = "", Measure = "", ItemKind = "", Title = "", Link = "";
        public string? Reference;
        public int ItemId;
        public DateTime Start, Due;
        public DateTime? DoneAt;
        public bool ForceLate;
        public int? Assignee; // null = team
        public int? Doer;     // null = unknown
        public bool CreditAssignee; // CRM / to-do: the person responsible keeps the credit
        public int Person => DoneAt != null || ForceLate ? (CreditAssignee ? Assignee ?? Owner : Doer ?? Assignee ?? Owner) : Assignee ?? Team;
        public string State(DateTime now) => DoneAt is { } d ? (ForceLate || d > Due ? "late" : "ontime") : ForceLate ? "late" : now > Due ? "overdue" : "open";
    }

    private sealed record Change(string? Old, string? New);
    private static Dictionary<string, Change> Changes(string? json)
    {
        var d = new Dictionary<string, Change>();
        if (string.IsNullOrEmpty(json) || json == "[]") return d;
        try
        {
            if (JsonNode.Parse(json) is JsonArray arr)
                foreach (var n in arr)
                    if (n?["field"]?.GetValue<string>() is { } f) d[f] = new Change(n["old"]?.GetValue<string>(), n["new"]?.GetValue<string>());
        }
        catch { /* not a change list */ }
        return d;
    }
    private static DateTime? ParseUtc(string? v) =>
        DateTime.TryParseExact(v, ["yyyy-MM-dd HH:mm", "yyyy-MM-dd"], CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var d)
            ? DateTime.SpecifyKind(d, DateTimeKind.Utc) : null;
    private static DateTime? Min(params DateTime?[] v) => v.Where(x => x != null).OrderBy(x => x).FirstOrDefault();

    /// <summary>Every item of the agency starting from <paramref name="since"/> (all operations switched on).</summary>
    private async Task<List<Item>> ItemsAsync(int a, StaffSlaSettings s, DateTime since, DateTime until, DateTime now)
    {
        var list = new List<Item>();
        var assigned = (await db.StaffAssignments.AsNoTracking().Where(x => x.AgencyId == a).OrderBy(x => x.At).ThenBy(x => x.Id).ToListAsync())
            .GroupBy(x => (x.Kind, x.ItemId)).ToDictionary(g => g.Key, g => g.Last());
        int? AssigneeOf(string kind, int id) => assigned.TryGetValue((kind, id), out var r) ? r.StaffId : null;

        // ---- 1. CRM ----
        if (s.CrmOn)
        {
            var kinds = new[] { CrmKind.Manual, CrmKind.Website, CrmKind.Email };
            var leads = await db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == a && l.SpamAt == null && l.CreatedAt >= since && l.CreatedAt < until && kinds.Contains(l.Kind))
                .Select(l => new { l.Id, l.Title, l.CreatedAt, l.FirstResponseAt, l.ClosedAt, l.AssignedStaffId }).ToListAsync();
            var ids = leads.Select(l => l.Id).ToList();
            var firstAct = ids.Count == 0 ? [] : await db.CrmActivities.AsNoTracking().Where(x => ids.Contains(x.LeadId) && CrmActTypes.Contains(x.Type))
                .GroupBy(x => x.LeadId).Select(g => new { g.Key, At = g.Min(x => x.At) }).ToDictionaryAsync(x => x.Key, x => x.At);
            foreach (var l in leads)
                list.Add(new Item
                {
                    Key = $"crm-first:{l.Id}", Op = "crm", Measure = "crm-first", ItemKind = KCrm, ItemId = l.Id, Title = l.Title, Link = $"/app/crm?lead={l.Id}",
                    Start = l.CreatedAt, Due = l.CreatedAt.AddMinutes(s.CrmFirstMins), DoneAt = Min(l.FirstResponseAt, firstAct.TryGetValue(l.Id, out var fa) ? fa : null, l.ClosedAt),
                    Assignee = l.AssignedStaffId ?? Owner, CreditAssignee = true,
                });

            // Follow-ups: every time a follow-up time was set (from the audit log), done by the next call / message / note or the lead closing.
            var sets = (await db.AuditLogs.AsNoTracking().Where(x => x.EntityType == "CrmLead" && x.OwnerUserId == a && x.At >= since && x.At < until && x.ChangesJson.Contains("NextFollowUpAt"))
                .OrderBy(x => x.At).Select(x => new { x.At, x.EntityId, x.ChangesJson }).ToListAsync())
                .Select(x => (x.At, Id: int.TryParse(x.EntityId, out var i) ? i : 0, Ch: Changes(x.ChangesJson)))
                .Where(x => x.Id > 0 && x.Ch.ContainsKey("NextFollowUpAt")).ToList();
            var fIds = sets.Select(x => x.Id).Distinct().ToList();
            if (fIds.Count > 0)
            {
                var fLeads = await db.CrmLeads.AsNoTracking().Where(l => fIds.Contains(l.Id) && l.OwnerId == a && l.SpamAt == null).Select(l => new { l.Id, l.Title, l.ClosedAt, l.AssignedStaffId }).ToDictionaryAsync(l => l.Id);
                var acts = (await db.CrmActivities.AsNoTracking().Where(x => fIds.Contains(x.LeadId) && CrmActTypes.Contains(x.Type) && x.At >= since).Select(x => new { x.LeadId, x.At }).ToListAsync())
                    .GroupBy(x => x.LeadId).ToDictionary(g => g.Key, g => g.Select(x => x.At).OrderBy(x => x).ToList());
                foreach (var g in sets.GroupBy(x => x.Id))
                {
                    if (!fLeads.TryGetValue(g.Key, out var l)) continue;
                    var rows = g.ToList();
                    for (var i = 0; i < rows.Count; i++)
                    {
                        if (ParseUtc(rows[i].Ch["NextFollowUpAt"].New) is not { } when) continue;
                        var t = rows[i].At;
                        DateTime? next = i + 1 < rows.Count ? rows[i + 1].At : null;
                        var due = (when > t ? when : t).AddMinutes(s.CrmFollowGraceMins);
                        var act = acts.TryGetValue(l.Id, out var al) ? al.FirstOrDefault(x => x > t && (next == null || x <= next)) : default;
                        DateTime? done = act != default ? act : l.ClosedAt is { } c && c > t && (next == null || c <= next.Value.AddSeconds(1)) ? c : null;
                        var late = false;
                        if (done == null && next != null)
                        {
                            if (next <= due) continue; // moved or cleared in time: not counted
                            done = next; late = true;  // moved only after it was already late
                        }
                        list.Add(new Item
                        {
                            Key = $"crm-follow:{l.Id}:{t.Ticks / TimeSpan.TicksPerSecond}", Op = "crm", Measure = "crm-follow", ItemKind = KCrm, ItemId = l.Id, Title = l.Title, Link = $"/app/crm?lead={l.Id}",
                            Start = t, Due = due, DoneAt = done, ForceLate = late, Assignee = l.AssignedStaffId ?? Owner, CreditAssignee = true,
                        });
                    }
                }
            }
        }

        // ---- 2. To-do tasks (the agency's own, not admin tasks) ----
        if (s.TodoOn)
        {
            var tasks = await db.TodoTasks.AsNoTracking().Where(t => t.UserId == a && t.CreatedById == null && t.CreatedAt >= since && t.CreatedAt < until)
                .Select(t => new { t.Id, t.Title, t.Reference, t.CreatedAt, t.DueAt, t.DoneAt, t.AssignedStaffId }).ToListAsync();
            foreach (var t in tasks)
                list.Add(new Item
                {
                    Key = $"todo:{t.Id}", Op = "todo", Measure = "todo", ItemKind = KTodo, ItemId = t.Id, Title = t.Title, Reference = t.Reference, Link = "/app/todo",
                    Start = t.CreatedAt, Due = t.DueAt is { } d ? d.AddMinutes(s.TodoGraceMins) : t.CreatedAt.AddMinutes(s.TodoNoDueMins), DoneAt = t.DoneAt,
                    Assignee = t.AssignedStaffId ?? Owner, CreditAssignee = true,
                });
        }

        // ---- 3. Booking requests the agency sells: answer, then ticket ----
        if (s.BookingOn)
        {
            var bk = await db.Bookings.AsNoTracking()
                .Where(b => b.SellerId == a && b.BuyerId != a && b.Source == BookingSource.Network && ((b.CreatedAt >= since && b.CreatedAt < until) || (b.ConfirmedAt >= since && b.ConfirmedAt < until)))
                .Select(b => new
                {
                    b.Id, b.Reference, b.Status, b.CreatedAt, b.ConfirmedAt, b.AcknowledgedAt, b.RespondedAt, b.CounterAt, b.AutoExpiredAt, b.CancelledAt, b.FulfilledAt, b.PayOnline,
                    b.UpstreamBookingId, Mode = b.Inventory.BookingMode, Title = b.Inventory.Title, Buyer = b.Buyer.AgencyName,
                }).ToListAsync();
            var ids = bk.Select(b => b.Id.ToString()).ToList();
            var audits = ids.Count == 0 ? [] : (await db.AuditLogs.AsNoTracking()
                    .Where(x => x.EntityType == "Booking" && x.OwnerUserId == a && x.ActorUserId == a && x.At >= since && ids.Contains(x.EntityId!))
                    .OrderBy(x => x.At).Select(x => new { x.EntityId, x.ActorStaffId, x.ChangesJson, x.Action }).ToListAsync())
                .Select(x => (Id: int.Parse(x.EntityId!), x.ActorStaffId, Ch: Changes(x.ChangesJson))).ToList();
            int? DoerOf(int id, params string[] fields) =>
                audits.FirstOrDefault(x => x.Id == id && fields.Any(f => x.Ch.ContainsKey(f))) is { Id: > 0 } r ? r.ActorStaffId ?? Owner : null;
            foreach (var b in bk)
            {
                var title = $"{b.Title} · {b.Buyer}";
                var link = $"/app/sales?q={b.Reference}";
                var answered = Min(b.AcknowledgedAt, b.RespondedAt, b.CounterAt);
                var instant = b.ConfirmedAt != null && answered == null && b.ConfirmedAt <= b.CreatedAt.AddMinutes(2);
                var waitingPayment = b.Mode == BookingMode.Online && b.PayOnline && answered == null;
                if (!instant && !waitingPayment && b.CreatedAt >= since && b.CreatedAt < until)
                {
                    var due = b.CreatedAt.AddMinutes(s.BookingAnswerMins);
                    DateTime? done = answered ?? b.ConfirmedAt;
                    var late = false;
                    if (done == null && b.AutoExpiredAt != null) { done = b.AutoExpiredAt; late = true; } // expired unanswered
                    else if (done == null && b.Status is BookingStatus.Cancelled or BookingStatus.Rejected)
                    {
                        if (b.CancelledAt == null || b.CancelledAt <= due) goto ticket; // the buyer withdrew in time
                        done = b.CancelledAt; late = true;
                    }
                    list.Add(new Item
                    {
                        Key = $"bk-answer:{b.Id}", Op = "booking", Measure = "bk-answer", ItemKind = KBooking, ItemId = b.Id, Title = title, Reference = b.Reference, Link = link,
                        Start = b.CreatedAt, Due = due, DoneAt = done, ForceLate = late, Assignee = AssigneeOf(KBooking, b.Id),
                        Doer = done != null && !late ? DoerOf(b.Id, "AcknowledgedAt", "RespondedAt", "CounterAt", "Status") : null,
                    });
                }
                ticket:
                if (b.ConfirmedAt is { } conf && conf >= since && conf < until && b.UpstreamBookingId == null && (b.Status == BookingStatus.Confirmed || b.FulfilledAt != null))
                    list.Add(new Item
                    {
                        Key = $"bk-ticket:{b.Id}", Op = "booking", Measure = "bk-ticket", ItemKind = KBooking, ItemId = b.Id, Title = title, Reference = b.Reference, Link = link,
                        Start = conf, Due = conf.AddMinutes(s.TicketMins), DoneAt = b.FulfilledAt, Assignee = AssigneeOf(KBooking, b.Id),
                        Doer = b.FulfilledAt != null ? DoerOf(b.Id, "FulfilledAt", "SupplierReference", "TicketDetails", "SupplierPnr") : null,
                    });
            }
        }

        // ---- 4. Supplier requests, visa steps, product requests ----
        if (s.SupplierOn)
        {
            // Requests to supplier sent to this agency (complaints with a booking).
            var reqs = await db.Complaints.AsNoTracking().Where(c => c.AgainstSellerId == a && c.BookingId != null && c.CreatedAt >= since && c.CreatedAt < until)
                .Select(c => new { c.Id, c.Reference, c.Subject, c.Status, c.CreatedAt, c.ResolvedAt, By = c.RaisedBy.AgencyName }).ToListAsync();
            if (reqs.Count > 0)
            {
                var rIds = reqs.Select(c => c.Id).ToList();
                var rIdS = rIds.Select(i => i.ToString()).ToList();
                var rAudit = (await db.AuditLogs.AsNoTracking().Where(x => x.EntityType == "Complaint" && x.ActorUserId == a && x.Action == "complaint.updated" && rIdS.Contains(x.EntityId!))
                    .OrderBy(x => x.At).Select(x => new { x.EntityId, x.At, x.ActorStaffId }).ToListAsync()).GroupBy(x => x.EntityId!).ToDictionary(g => int.Parse(g.Key), g => g.First());
                var rChat = await db.ChatMessages.AsNoTracking().Where(m => m.ThreadKind == ChatThreadKind.Complaint && rIds.Contains(m.ThreadId) && m.SenderUserId == a)
                    .GroupBy(m => m.ThreadId).Select(g => new { g.Key, At = g.Min(m => m.CreatedAt) }).ToDictionaryAsync(x => x.Key, x => x.At);
                foreach (var c in reqs)
                {
                    var au = rAudit.GetValueOrDefault(c.Id);
                    var chat = rChat.TryGetValue(c.Id, out var ca) ? ca : (DateTime?)null;
                    var done = Min(au?.At, chat);
                    if (done == null && c.Status == ComplaintStatus.Closed) continue; // closed by the buyer before any answer
                    list.Add(new Item
                    {
                        Key = $"sup-request:{c.Id}", Op = "supplier", Measure = "sup-request", ItemKind = KComplaint, ItemId = c.Id, Title = $"{c.Subject} · {c.By}", Reference = c.Reference,
                        Link = $"/app/supplier-requests?tab=to-me&open={c.Id}", Start = c.CreatedAt, Due = c.CreatedAt.AddMinutes(s.SupplierAnswerMins), DoneAt = done,
                        Assignee = AssigneeOf(KComplaint, c.Id), Doer = done == null ? null : au != null && (chat == null || au.At <= chat) ? au.ActorStaffId ?? Owner : null,
                    });
                }
            }

            // Visa steps on the agency's sales, while it is the agency's turn (documents received, visa approved).
            var apps = await db.VisaApplications.AsNoTracking().Where(v => v.Booking.SellerId == a && (v.CreatedAt >= since || !VisaFinal.Contains(v.Status)) && v.CreatedAt < until)
                .Select(v => new { v.Id, v.BookingId, v.TravellerName, v.Status, v.CreatedAt, Ref = v.Booking.Reference }).ToListAsync();
            if (apps.Count > 0)
            {
                var aIds = apps.Select(v => v.Id).ToList();
                var events = (await db.VisaEvents.AsNoTracking().Where(e => aIds.Contains(e.ApplicationId)).OrderBy(e => e.CreatedAt).ThenBy(e => e.Id)
                    .Select(e => new { e.Id, e.ApplicationId, e.Status, e.Stage, e.ById, e.CreatedAt }).ToListAsync()).GroupBy(e => e.ApplicationId).ToDictionary(g => g.Key, g => g.ToList());
                var evIds = events.Values.SelectMany(x => x).Where(e => e.ById == a).Select(e => e.Id.ToString()).ToList();
                var evStaff = evIds.Count == 0 ? [] : (await db.AuditLogs.AsNoTracking().Where(x => x.EntityType == "VisaEvent" && x.Action == "visaevent.created" && evIds.Contains(x.EntityId!))
                    .Select(x => new { x.EntityId, x.ActorStaffId }).ToListAsync()).GroupBy(x => x.EntityId!).ToDictionary(g => int.Parse(g.Key), g => g.First().ActorStaffId);
                foreach (var v in apps)
                {
                    var evs = events.GetValueOrDefault(v.Id) ?? [];
                    var status = evs.Count > 0 ? VisaStatus.DocumentsPending : v.Status;
                    var stage = VisaStage.Documents;
                    (DateTime At, int EvId)? waiting = evs.Count == 0 && VisaAgencyTurn.Contains(status) ? (v.CreatedAt, 0) : null;
                    void Add(DateTime start, int evId, DateTime? done, int? doer)
                    {
                        if (start < since) return;
                        list.Add(new Item
                        {
                            Key = $"visa-step:{v.Id}:{evId}", Op = "supplier", Measure = "visa-step", ItemKind = KVisa, ItemId = v.Id, Title = $"Visa: {v.TravellerName}", Reference = v.Ref,
                            Link = $"/app/visas?booking={v.BookingId}", Start = start, Due = start.AddMinutes(s.VisaStepMins), DoneAt = done, Assignee = AssigneeOf(KVisa, v.Id), Doer = doer,
                        });
                    }
                    foreach (var e in evs)
                    {
                        if (waiting is { } w && e.ById == a) { Add(w.At, w.EvId, e.CreatedAt, evStaff.TryGetValue(e.Id, out var st) ? st ?? Owner : Owner); waiting = null; }
                        status = e.Status; if (e.Stage is { } sg) stage = sg;
                        if (VisaFinal.Contains(status) || stage == VisaStage.Completed) { waiting = null; continue; }
                        if (waiting == null && VisaAgencyTurn.Contains(status)) waiting = (e.CreatedAt, e.Id);
                        else if (waiting != null && !VisaAgencyTurn.Contains(status)) waiting = null; // the step moved it out of the agency's hands
                    }
                    if (waiting is { } open) Add(open.At, open.EvId, null, null);
                }
            }

            // Product requests for this agency as a supplier: an offer or a decline.
            var pref = await db.ProductRequestPrefs.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == a);
            var offers = await db.ProductRequestOffers.AsNoTracking().Where(o => o.SupplierId == a && o.Request.CreatedAt >= since)
                .Select(o => new { o.Id, o.RequestId, o.CreatedAt }).ToListAsync();
            var offerBy = offers.GroupBy(o => o.RequestId).ToDictionary(g => g.Key, g => g.OrderBy(o => o.CreatedAt).First());
            var oIds = offers.Select(o => o.Id.ToString()).ToList();
            var oStaff = oIds.Count == 0 ? [] : (await db.AuditLogs.AsNoTracking().Where(x => x.EntityType == "ProductRequestOffer" && x.Action == "productrequestoffer.created" && x.ActorUserId == a && oIds.Contains(x.EntityId!))
                .Select(x => new { x.EntityId, x.ActorStaffId }).ToListAsync()).GroupBy(x => x.EntityId!).ToDictionary(g => int.Parse(g.Key), g => g.First().ActorStaffId);
            var offered = offerBy.Keys.ToList();
            var prs = await db.ProductRequests.AsNoTracking().Where(r => r.BuyerId != a && r.CreatedAt >= since && r.CreatedAt < until
                    && (offered.Contains(r.Id) || (pref != null && pref.Enabled && r.Status == ProductRequestStatus.Open)))
                .OrderByDescending(r => r.Id).Take(500).ToListAsync();
            foreach (var r in prs)
            {
                var o = offerBy.GetValueOrDefault(r.Id);
                if (o == null && (pref == null || !ProductRequestService.IsFor(pref, r))) continue;
                list.Add(new Item
                {
                    Key = $"preq-offer:{r.Id}", Op = "supplier", Measure = "preq-offer", ItemKind = KPreq, ItemId = r.Id, Title = r.Title, Reference = $"PR{r.Id:00000}",
                    Link = $"/app/product-requests?id={r.Id}", Start = r.CreatedAt, Due = r.CreatedAt.AddMinutes(s.PreqOfferMins), DoneAt = o?.CreatedAt,
                    Assignee = AssigneeOf(KPreq, r.Id), Doer = o == null ? null : oStaff.TryGetValue(o.Id, out var st) ? st ?? Owner : Owner,
                });
            }
        }

        // ---- 5. Before-travel checklist (3 Dec 2026): this agency's items, each due at its D-N time ----
        if (s.TripOn)
            foreach (var r in await tripChecks.SlaRowsAsync(a, since, until))
                list.Add(new Item
                {
                    Key = $"trip-check:{r.Booking.Id}:{r.Item.Side}:{r.Item.Key}", Op = "trip", Measure = "trip-check", ItemKind = KBooking, ItemId = r.Booking.Id,
                    Title = $"{r.Item.Label} · {r.Booking.Inventory.Title}", Reference = r.Booking.Reference,
                    Link = r.Item.Side == "seller" && r.Booking.BuyerId != a ? $"/app/sales?booking={r.Booking.Id}" : $"/app/trips?booking={r.Booking.Id}",
                    Start = r.Due.AddDays(-1) < (r.Booking.ConfirmedAt ?? r.Booking.CreatedAt) ? (r.Booking.ConfirmedAt ?? r.Booking.CreatedAt) : r.Due.AddDays(-1),
                    Due = r.Due.AddMinutes(s.TripGraceMins), DoneAt = r.DoneAt, Assignee = AssigneeOf(KBooking, r.Booking.Id),
                    Doer = r.Check is { } c ? c.ByStaffId ?? Owner : null,
                });
        return list;
    }

    private async Task<Dictionary<(string, int), StaffAssignment>> LastHandoversAsync(int a) =>
        (await db.StaffAssignments.AsNoTracking().Where(x => x.AgencyId == a && x.Handover).OrderBy(x => x.At).ThenBy(x => x.Id).ToListAsync())
            .GroupBy(x => (x.Kind, x.ItemId)).ToDictionary(g => g.Key, g => g.Last());

    private SlaItemDto Dto(Item i, DateTime now, Dictionary<int, PersonInfo> people, Dictionary<(string, int), StaffAssignment> hand)
    {
        string N(int? id) => id is { } x && people.TryGetValue(x, out var p) ? p.Name : id == null ? people[Team].Name : $"Staff #{id}";
        var h = hand.GetValueOrDefault((i.ItemKind, i.ItemId));
        return new SlaItemDto(i.Key, i.Op, i.Measure, Measures[i.Measure], i.ItemKind, i.ItemId, i.Title, i.Reference, i.Link, i.Start, i.Due, i.DoneAt, i.State(now),
            i.Person, N(i.Person), i.Assignee, N(i.Assignee), i.Doer, (int)Math.Round((i.Due - now).TotalMinutes),
            h == null ? null : N(h.PreviousStaffId), h?.Reason, h?.At);
    }

    // ---------------- Report ----------------
    public async Task<StaffSlaReportDto> ReportAsync(SlaViewer v, DateTime from, DateTime to, DateTime? at = null)
    {
        var now = at ?? DateTime.UtcNow;
        var s = await SettingsAsync(v.AgencyId);
        var people = await PeopleAsync(v.AgencyId);
        var zone = await AgencyTime.WorkZoneAsync(db, v.AgencyId, v.StaffId);
        var agency = await db.Users.AsNoTracking().Where(u => u.Id == v.AgencyId).Select(u => u.AgencyName).FirstAsync();
        var items = s.Enabled ? (await ItemsAsync(v.AgencyId, s, from, to, now)).Where(i => i.Start >= from && i.Start < to).ToList() : [];
        var hand = s.Enabled ? await db.StaffAssignments.AsNoTracking().Where(x => x.AgencyId == v.AgencyId && x.Handover && x.At >= from && x.At < to).ToListAsync() : [];
        SlaOpCount Count(IEnumerable<Item> xs) { var l = xs.Select(x => x.State(now)).ToList(); return new(l.Count(x => x == "ontime"), l.Count(x => x == "late"), l.Count(x => x == "open"), l.Count(x => x == "overdue")); }
        SlaPersonRow Row(int id, string name, string role, List<Item> xs, int given, int received)
        {
            var c = Count(xs);
            var done = c.OnTime + c.Late + c.Overdue;
            return new SlaPersonRow(id, name, role, xs.Count, c.OnTime, c.Late, c.Open, c.Overdue, done == 0 ? null : Math.Round(100.0 * c.OnTime / done, 1), given, received,
                Ops.Keys.ToDictionary(k => k, k => Count(xs.Where(x => x.Op == k))));
        }
        var ids = !s.Enabled ? [] : people.Keys.Where(id => id != Team || items.Any(i => i.Person == Team)).ToList();
        var rows = ids.Select(id => Row(id, people[id].Name, people[id].Role, items.Where(i => i.Person == id).ToList(),
            hand.Count(h => (h.PreviousStaffId ?? Team) == id), hand.Count(h => h.StaffId == id)))
            .Where(r => r.Id <= Owner || r.Total > 0 || people[r.Id].Active || r.HandoversGiven + r.HandoversReceived > 0).ToList();
        var mine = !v.OwnerOrManager;
        if (mine) { rows = rows.Where(r => r.Id == v.StaffId).ToList(); items = items.Where(i => i.Person == v.StaffId).ToList(); }
        var totals = Row(-99, mine ? "My work" : "All", "", items, mine ? rows.Sum(r => r.HandoversGiven) : hand.Count, mine ? rows.Sum(r => r.HandoversReceived) : hand.Count);
        return new StaffSlaReportDto(s.Enabled, from, to, rows.OrderBy(r => r.Id == Team).ThenBy(r => r.OnTimePct ?? 101).ThenBy(r => r.Name).ToList(), totals, Ops, Measures,
            v.OwnerOrManager, v.Role != StaffRole.ReadOnly, v.StaffId, zone, agency);
    }

    /// <summary>Open work: not done yet (open or overdue), started in the last 60 days, soonest due first. Staff see their own and the team's.</summary>
    public async Task<SlaOpenDto> OpenAsync(SlaViewer v, DateTime? at = null)
    {
        var now = at ?? DateTime.UtcNow;
        var s = await SettingsAsync(v.AgencyId);
        var people = await PeopleAsync(v.AgencyId);
        var opts = people.Values.Where(p => p.Id != Team && p.Active && p.Role != nameof(StaffRole.ReadOnly)).OrderBy(p => p.Id).Select(p => new SlaPersonOpt(p.Id, p.Name, p.Role)).ToList();
        if (!s.Enabled) return new SlaOpenDto(false, [], opts, v.OwnerOrManager, v.StaffId);
        var items = (await ItemsAsync(v.AgencyId, s, now.AddDays(-60), now.AddMinutes(1), now)).Where(i => i.DoneAt == null && !i.ForceLate).ToList();
        if (!v.OwnerOrManager) items = items.Where(i => i.Person == v.StaffId || i.Person == Team).ToList();
        var hand = await LastHandoversAsync(v.AgencyId);
        return new SlaOpenDto(true, items.OrderBy(i => i.Due).Take(500).Select(i => Dto(i, now, people, hand)).ToList(), opts, v.OwnerOrManager, v.StaffId);
    }

    public async Task<List<SlaItemDto>> ItemListAsync(SlaViewer v, DateTime from, DateTime to, DateTime? at = null)
    {
        var now = at ?? DateTime.UtcNow;
        var s = await SettingsAsync(v.AgencyId);
        if (!s.Enabled) return [];
        var people = await PeopleAsync(v.AgencyId);
        var items = (await ItemsAsync(v.AgencyId, s, from, to, now)).Where(i => i.Start >= from && i.Start < to).ToList();
        if (!v.OwnerOrManager) items = items.Where(i => i.Person == v.StaffId).ToList();
        var hand = await LastHandoversAsync(v.AgencyId);
        return items.OrderBy(i => i.Start).Select(i => Dto(i, now, people, hand)).ToList();
    }

    public async Task<string> CsvAsync(SlaViewer v, DateTime from, DateTime to)
    {
        var zone = await AgencyTime.WorkZoneAsync(db, v.AgencyId, v.StaffId);
        var rows = await ItemListAsync(v, from, to);
        string Q(object? x) => CsvText.Quoted(x); // formula-safe (CSV injection)
        string T(DateTime? d) => d == null ? "" : AgencyTime.Format(d.Value, zone, "yyyy-MM-dd HH:mm");
        var sb = new StringBuilder();
        sb.AppendLine(string.Join(",", new[] { "Person", "Operation", "Work", "Item", "Reference", $"Started ({AgencyTime.Short(zone)})", "Due", "Done", "State", "Late by (min)", "Handed over from", "Hand-over reason" }.Select(Q)));
        foreach (var r in rows)
        {
            var lateBy = r.State is "late" or "overdue" ? (int)Math.Round(((r.DoneAt ?? DateTime.UtcNow) - r.Due).TotalMinutes) : 0;
            sb.AppendLine(string.Join(",", new object?[] { r.PersonName, Ops[r.Op], r.Label, r.Title, r.Reference, T(r.Start), T(r.Due), T(r.DoneAt),
                r.State switch { "ontime" => "On time", "late" => "Late", "overdue" => "Overdue", _ => "Open" }, lateBy > 0 ? lateBy : "", r.HandedFrom, r.HandReason }.Select(Q)));
        }
        return sb.ToString();
    }

    // ---------------- Hand-over ----------------
    public async Task<SlaItemDto?> HandoverAsync(SlaViewer v, SlaHandoverRequest r)
    {
        if (v.Role == StaffRole.ReadOnly) throw new AppException("Your staff login is read-only.", 403);
        var a = v.AgencyId;
        var reason = (r.Reason ?? "").Trim();
        if (reason.Length < 3) throw new AppException("Give a reason for the hand-over (e.g. on leave, customer asked for someone else).");
        if (reason.Length > 500) reason = reason[..500];
        var kind = (r.Kind ?? "").Trim().ToLowerInvariant();
        if (!ItemKinds.Contains(kind)) throw new AppException("Unknown kind of work.");
        var people = await PeopleAsync(a);

        // The item and who has it now.
        int? current; string title;
        CrmLead? lead = null; TodoTask? task = null;
        switch (kind)
        {
            case KCrm:
                lead = await db.CrmLeads.FirstOrDefaultAsync(l => l.Id == r.ItemId && l.OwnerId == a) ?? throw new AppException("Lead not found.", 404);
                current = lead.AssignedStaffId ?? Owner; title = lead.Title; break;
            case KTodo:
                task = await db.TodoTasks.FirstOrDefaultAsync(t => t.Id == r.ItemId && t.UserId == a && t.CreatedById == null) ?? throw new AppException("Task not found.", 404);
                current = task.AssignedStaffId ?? Owner; title = task.Title; break;
            case KBooking:
                title = await db.Bookings.AsNoTracking().Where(b => b.Id == r.ItemId && b.SellerId == a).Select(b => b.Reference + " · " + b.Inventory.Title).FirstOrDefaultAsync() ?? throw new AppException("Booking not found.", 404);
                current = await CurrentAsync(a, kind, r.ItemId); break;
            case KComplaint:
                title = await db.Complaints.AsNoTracking().Where(c => c.Id == r.ItemId && c.AgainstSellerId == a && c.BookingId != null).Select(c => c.Reference + " · " + c.Subject).FirstOrDefaultAsync() ?? throw new AppException("Request not found.", 404);
                current = await CurrentAsync(a, kind, r.ItemId); break;
            case KVisa:
                title = await db.VisaApplications.AsNoTracking().Where(x => x.Id == r.ItemId && x.Booking.SellerId == a).Select(x => "Visa: " + x.TravellerName + " · " + x.Booking.Reference).FirstOrDefaultAsync() ?? throw new AppException("Visa application not found.", 404);
                current = await CurrentAsync(a, kind, r.ItemId); break;
            default:
            {
                // Only requests that reached this agency: it sent an offer, or it is an opted-in supplier the request matches (27 Nov 2026).
                var pr = await db.ProductRequests.AsNoTracking().FirstOrDefaultAsync(x => x.Id == r.ItemId && x.BuyerId != a) ?? throw new AppException("Product request not found.", 404);
                var offered = await db.ProductRequestOffers.AsNoTracking().AnyAsync(o => o.RequestId == pr.Id && o.SupplierId == a);
                if (!offered)
                {
                    var pref = await db.ProductRequestPrefs.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == a);
                    if (pref == null || !ProductRequestService.IsFor(pref, pr)) throw new AppException("Product request not found.", 404);
                }
                title = pr.Title;
            }
                current = await CurrentAsync(a, kind, r.ItemId); break;
        }
        if (!v.OwnerOrManager && current != v.StaffId) throw new AppException("You can hand over only work that is yours. Ask the owner or a Manager.", 403);
        var to = r.ToStaffId;
        if (to != Owner)
        {
            var st = await db.StaffMembers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == to && x.AgencyId == a) ?? throw new AppException("Pick one of your staff logins or the owner.");
            if (!st.Active) throw new AppException($"{st.Name}'s login is switched off. Pick someone else.");
            if (st.Role == StaffRole.ReadOnly) throw new AppException($"{st.Name} has a read-only login and can't take work.");
        }
        if (to == current) throw new AppException($"It is already with {people.GetValueOrDefault(to)?.Name ?? "them"}.");

        var fromName = current is { } c ? people.GetValueOrDefault(c)?.Name ?? "someone" : people[Team].Name;
        var toName = people[to].Name;
        var byName = v.StaffId is { } sid ? people.GetValueOrDefault(sid)?.Name ?? "Staff" : people[Owner].Name;
        if (lead != null)
        {
            lead.AssignedStaffId = to == Owner ? null : to;
            lead.AssignedTo = to == Owner ? people[Owner].Name.Replace(" (owner)", "") : people[to].Name;
            db.CrmActivities.Add(new CrmActivity { LeadId = lead.Id, Type = "System", Text = $"Handed over from {fromName} to {toName}: {reason}", ByName = byName });
            lead.LastActivityAt = DateTime.UtcNow;
        }
        if (task != null)
        {
            task.AssignedStaffId = to == Owner ? null : to;
            task.AssignedTo = to == Owner ? null : people[to].Name;
            task.UpdatedAt = DateTime.UtcNow;
        }
        db.StaffAssignments.Add(new StaffAssignment { AgencyId = a, Kind = kind, ItemId = r.ItemId, StaffId = to, PreviousStaffId = current, ByStaffId = v.StaffId, Reason = reason, Handover = true });
        await db.SaveChangesAsync();

        // The deadline doesn't reset: tell the new person how much time is left.
        var now = DateTime.UtcNow;
        var s = await SettingsAsync(a);
        var open = s.Enabled ? (await ItemsAsync(a, s, now.AddDays(-60), now.AddMinutes(1), now)).Where(i => i.ItemKind == kind && i.ItemId == r.ItemId && i.DoneAt == null && !i.ForceLate).OrderBy(i => i.Due).FirstOrDefault() : null;
        var left = open == null ? "" : open.Due > now ? $" Time left: {Span(open.Due - now)} (the deadline stays as it was)." : $" It is already late by {Span(now - open.Due)}.";
        var text = $"{byName} handed over \"{title}\" from {fromName} to {toName}. Reason: {reason}.{left}";
        if (to == Owner) await notify.NotifyAsync(a, "staffsla.handover", "Work handed over to you", text, "/app/staff-sla?tab=open");
        else await TellStaffAsync(a, to, "Work handed over to you", text);
        if (current is { } prev && prev > 0 && prev != v.StaffId) await TellStaffAsync(a, prev, "Your work was handed over", text);
        if (to != Owner) await notify.NotifyAsync(a, "staffsla.handover", "Work handed over", text, "/app/staff-sla?tab=open", email: false);
        foreach (var m in people.Values.Where(p => p.Id > 0 && p.Active && p.Role == nameof(StaffRole.Manager) && p.Id != to && p.Id != current && p.Id != v.StaffId))
            await TellStaffAsync(a, m.Id, "Work handed over", text);
        await db.SaveChangesAsync();
        var hand = await LastHandoversAsync(a);
        return open == null ? null : Dto(open, now, await PeopleAsync(a), hand);
    }

    /// <summary>A CRM lead's assignment changed on the CRM screen (with a reason when a Staff login gives its own lead away): history row.</summary>
    public async Task RecordAsync(int agencyId, string kind, int itemId, int? previous, int now, int? byStaff, string? reason)
    {
        db.StaffAssignments.Add(new StaffAssignment { AgencyId = agencyId, Kind = kind, ItemId = itemId, StaffId = now, PreviousStaffId = previous, ByStaffId = byStaff,
            Reason = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim()[..Math.Min(reason.Trim().Length, 500)], Handover = !string.IsNullOrWhiteSpace(reason) });
        await db.SaveChangesAsync();
    }

    private async Task<int?> CurrentAsync(int a, string kind, int id) =>
        await db.StaffAssignments.AsNoTracking().Where(x => x.AgencyId == a && x.Kind == kind && x.ItemId == id).OrderByDescending(x => x.At).ThenByDescending(x => x.Id)
            .Select(x => (int?)x.StaffId).FirstOrDefaultAsync();

    public static string Span(TimeSpan t) => t.TotalMinutes < 1 ? "under a minute" : t.TotalMinutes < 90 ? $"{(int)Math.Round(t.TotalMinutes)} min" : t.TotalHours < 48 ? $"{t.TotalHours:0.#} h" : $"{t.TotalDays:0.#} days";

    /// <summary>A staff login is told by email (and WhatsApp on the agency's add-on); they work in the agency's login, so the bell stays the agency's.</summary>
    private async Task TellStaffAsync(int agencyId, int staffId, string title, string text)
    {
        var s = await db.StaffMembers.AsNoTracking().Where(x => x.Id == staffId && x.AgencyId == agencyId && x.Active).Select(x => new { x.Name, x.Phone, x.Email }).FirstOrDefaultAsync();
        if (s == null) return;
        var agency = await db.Users.AsNoTracking().Where(u => u.Id == agencyId).Select(u => u.AgencyName).FirstAsync();
        if (!string.IsNullOrWhiteSpace(s.Email) && MailRules.EmailOn("staffsla.alert"))
            queue.Enqueue(new OutgoingMessage("email", s.Email, $"{title} | {agency}", $"Hello {s.Name},\n\n{agency}: {text}\n\nSee it: log in to Marketplace4Travel → Overview → Staff SLA.", null, false, agencyId));
        if (!string.IsNullOrWhiteSpace(s.Phone) && WaRules.AlertFor(agencyId, "staffsla.alert"))
            queue.Enqueue(new OutgoingMessage("wa-staff", s.Phone, title, $"{agency}: {text}", agencyId));
    }

    // ---------------- Alerts (StaffSlaJob) ----------------
    public async Task<SlaRunResult> RunAsync(DateTime? at = null)
    {
        var now = at ?? DateTime.UtcNow;
        var keys = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("staffsla.") && x.Value.Contains("\"enabled\":true")).Select(x => x.Key).ToListAsync();
        int agencies = 0, reminders = 0, late = 0, summaries = 0;
        foreach (var k in keys)
        {
            if (!int.TryParse(k["staffsla.".Length..], out var a)) continue;
            if (!await db.Users.AnyAsync(u => u.Id == a && u.Role == UserRole.Agent && u.Status == AccountStatus.Active)) continue;
            var s = await SettingsAsync(a);
            if (!s.Enabled) continue;
            agencies++;
            var (r, l, d) = await RunAgencyAsync(a, s, now);
            reminders += r; late += l; summaries += d;
        }
        // Old markers are not needed after 90 days.
        await db.StaffSlaAlerts.Where(x => x.SentAt < now.AddDays(-90)).ExecuteDeleteAsync();
        return new SlaRunResult(agencies, reminders, late, summaries);
    }

    private async Task<(int, int, int)> RunAgencyAsync(int a, StaffSlaSettings s, DateTime now)
    {
        var people = await PeopleAsync(a);
        var items = await ItemsAsync(a, s, now.AddDays(-30), now.AddMinutes(1), now);
        var sent = (await db.StaffSlaAlerts.AsNoTracking().Where(x => x.AgencyId == a && x.SentAt >= now.AddDays(-95)).Select(x => x.Key).ToListAsync()).ToHashSet();
        var since = s.EnabledAt ?? now;
        var zone = await AgencyTime.ZoneAsync(db, a);
        int reminders = 0, late = 0, daily = 0;
        bool Mark(string key) { if (!sent.Add(key)) return false; db.StaffSlaAlerts.Add(new StaffSlaAlert { AgencyId = a, Key = key, SentAt = now }); return true; }
        string N(int id) => people.TryGetValue(id, out var p) ? p.Name : "Staff";
        string When(DateTime utc, int person) => AgencyTime.Format(utc, person > 0 && AgencyTime.Valid(people.GetValueOrDefault(person)?.Zone) ? people[person].Zone! : zone) + " " +
            AgencyTime.Short(person > 0 && AgencyTime.Valid(people.GetValueOrDefault(person)?.Zone) ? people[person].Zone! : zone) + " time";
        var managers = people.Values.Where(p => p.Id > 0 && p.Active && p.Role == nameof(StaffRole.Manager)).Select(p => p.Id).ToList();

        foreach (var i in items.Where(i => i.DoneAt == null && !i.ForceLate && i.Due >= since).OrderBy(i => i.Due))
        {
            var who = i.Person;
            var what = $"{Measures[i.Measure]}: {i.Title}{(i.Reference != null ? $" ({i.Reference})" : "")}";
            if (now > i.Due)
            {
                if (late >= 50 || !Mark($"late:{i.Key}")) continue;
                late++;
                var text = $"{what} is late: it was due {When(i.Due, who)} ({Span(now - i.Due)} ago). {(who == Team ? "Nobody is assigned." : $"With {N(who)}.")}";
                if (s.AlertStaff && who > 0) await TellStaffAsync(a, who, "Late: " + Measures[i.Measure], text);
                if (s.AlertOwner)
                {
                    await notify.NotifyAsync(a, "staffsla.late", $"Staff SLA: late work ({N(who)})", text, "/app/staff-sla?tab=open");
                    foreach (var m in managers.Where(m => m != who)) await TellStaffAsync(a, m, $"Late work ({N(who)})", text);
                }
                else if (s.AlertStaff && who == Owner) await notify.NotifyAsync(a, "staffsla.late", "Late: " + Measures[i.Measure], text, "/app/staff-sla?tab=open");
            }
            else if (s.RemindBeforeMins > 0 && now >= i.Due.AddMinutes(-s.RemindBeforeMins) && who != Team && s.AlertStaff)
            {
                if (!Mark($"remind:{i.Key}")) continue;
                reminders++;
                var text = $"{what} is due {When(i.Due, who)}: {Span(i.Due - now)} left.";
                if (who > 0) await TellStaffAsync(a, who, "Due soon: " + Measures[i.Measure], text);
                else await notify.NotifyAsync(a, "staffsla.reminder", "Due soon: " + Measures[i.Measure], text, "/app/staff-sla?tab=open", email: false);
            }
        }

        // Daily summary at the hour on the agency's clock: yesterday's late work and what is overdue now, per person.
        var local = AgencyTime.Local(now, zone);
        if (s.DailySummary && local.Hour >= s.DailyHour && (s.EnabledAt == null || s.EnabledAt <= now) && Mark($"daily:{local:yyyy-MM-dd}"))
        {
            var dayStart = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local.Date.AddDays(-1), DateTimeKind.Unspecified), AgencyTime.Info(zone));
            var dayEnd = dayStart.AddDays(1);
            var all = await ItemsAsync(a, s, now.AddDays(-60), now.AddMinutes(1), now);
            var lines = all.GroupBy(i => i.Person).Select(g => new
            {
                Who = g.Key, LateYesterday = g.Count(i => i.State(now) == "late" && (i.DoneAt ?? i.Due) >= dayStart && (i.DoneAt ?? i.Due) < dayEnd),
                OnTimeYesterday = g.Count(i => i.State(now) == "ontime" && i.DoneAt >= dayStart && i.DoneAt < dayEnd),
                Overdue = g.Count(i => i.State(now) == "overdue"),
            }).Where(x => x.LateYesterday + x.Overdue > 0).OrderByDescending(x => x.Overdue).ThenByDescending(x => x.LateYesterday).ToList();
            if (lines.Count > 0)
            {
                daily = 1;
                var body = $"Staff SLA for {local.Date.AddDays(-1):dd MMM yyyy}: " + string.Join("; ", lines.Select(x =>
                    $"{N(x.Who)}: {x.LateYesterday} late yesterday ({x.OnTimeYesterday} on time), {x.Overdue} overdue now"));
                await notify.NotifyAsync(a, "staffsla.daily", "Staff SLA: daily summary", body, "/app/staff-sla");
                foreach (var m in managers) await TellStaffAsync(a, m, "Staff SLA: daily summary", body);
            }
        }
        await db.SaveChangesAsync();
        return (reminders, late, daily);
    }

    // ---------------- Sample data (test servers) ----------------
    public const string SampleMarker = "demo.staffsla";
    public Task<bool> SampleAlreadyAsync() => db.SiteSettings.AnyAsync(x => x.Key == SampleMarker);

    /// <summary>Switches Staff SLA on for Test Agency - Premium Plus API (and Skyline) and adds on-time, late and open work + a hand-over, so the screens are filled.</summary>
    public async Task SampleAsync()
    {
        var now = DateTime.UtcNow;
        foreach (var email in new[] { "test.premiumplusapi@test.m4t", "skyline@demo.m4t" })
        {
            var ag = await db.Users.FirstOrDefaultAsync(u => u.Email == email);
            if (ag == null) continue;
            var staff = await db.StaffMembers.Where(s => s.AgencyId == ag.Id && s.Active && s.Role != StaffRole.ReadOnly).OrderBy(s => s.Role).ThenBy(s => s.Id).ToListAsync();
            await SaveSettingsAsync(ag.Id, new StaffSlaSettings { Enabled = true });
            // Already switched on "earlier", so the alerts look at all the sample work.
            var row = await db.SiteSettings.FirstAsync(x => x.Key == Key(ag.Id));
            row.Value = Contracts.Json.Serialize(new StaffSlaSettings { Enabled = true, EnabledAt = now.AddDays(-30) });
            if (staff.Count == 0) { await db.SaveChangesAsync(); continue; }
            var s1 = staff[0]; var s2 = staff.Count > 1 ? staff[1] : staff[0];
            var market = ag.MarketCode;
            CrmLead Lead(string title, string name, int? staffId, string assigned, int hoursAgo) => new()
            {
                OwnerId = ag.Id, Kind = CrmKind.Manual, Source = "Phone", Title = title, ContactName = name, ContactPhone = Phones.Normalise("98" + Random.Shared.Next(10000000, 99999999), market),
                AssignedStaffId = staffId, AssignedTo = assigned, CreatedAt = now.AddHours(-hoursAgo), LastActivityAt = now.AddHours(-hoursAgo), Destination = "Goa",
            };
            var onTime = Lead("SLA sample: Goa family trip", "Meera Iyer", s2.Id, s2.Name, 30);
            onTime.FirstResponseAt = onTime.CreatedAt.AddMinutes(40); onTime.Stage = CrmStage.Contacted;
            var lateLead = Lead("SLA sample: Dubai honeymoon", "Arjun Rao", s2.Id, s2.Name, 52);
            lateLead.FirstResponseAt = lateLead.CreatedAt.AddHours(5); lateLead.Stage = CrmStage.Contacted;
            var openLead = Lead("SLA sample: Kerala group of 12", "Fatima Khan", s2.Id, s2.Name, 4);
            var handLead = Lead("SLA sample: Singapore corporate trip", "Vikram Shah", s1.Id, s1.Name, 1);
            db.CrmLeads.AddRange(onTime, lateLead, openLead, handLead);
            await db.SaveChangesAsync();
            db.CrmActivities.Add(new CrmActivity { LeadId = onTime.Id, Type = "Call", Text = "Called, sent options.", ByName = s2.Name, At = onTime.FirstResponseAt!.Value });
            db.CrmActivities.Add(new CrmActivity { LeadId = lateLead.Id, Type = "WhatsApp", Text = "Sent hotel options on WhatsApp.", ByName = s2.Name, At = lateLead.FirstResponseAt!.Value });
            // To-dos: done on time, done late, open overdue, open with time left.
            db.TodoTasks.AddRange(
                new TodoTask { UserId = ag.Id, Title = "SLA sample: send the Goa quote", AssignedStaffId = s1.Id, AssignedTo = s1.Name, CreatedAt = now.AddDays(-2), DueAt = now.AddDays(-1), DoneAt = now.AddDays(-1).AddHours(-3) },
                new TodoTask { UserId = ag.Id, Title = "SLA sample: collect passport copies", AssignedStaffId = s2.Id, AssignedTo = s2.Name, CreatedAt = now.AddDays(-3), DueAt = now.AddDays(-2), DoneAt = now.AddDays(-1) },
                new TodoTask { UserId = ag.Id, Title = "SLA sample: call the hotel about the late check-in", AssignedStaffId = s2.Id, AssignedTo = s2.Name, CreatedAt = now.AddHours(-10), DueAt = now.AddHours(-2) },
                new TodoTask { UserId = ag.Id, Title = "SLA sample: renew the bus permit copy", AssignedStaffId = s1.Id, AssignedTo = s1.Name, CreatedAt = now.AddHours(-1), DueAt = now.AddHours(6) });
            // Booking requests waiting on this agency: the first one goes to a staff member.
            var pending = await db.Bookings.Where(b => b.SellerId == ag.Id && b.BuyerId != ag.Id && b.Source == BookingSource.Network && b.Status == BookingStatus.Pending).OrderBy(b => b.Id).Select(b => b.Id).FirstOrDefaultAsync();
            if (pending > 0) db.StaffAssignments.Add(new StaffAssignment { AgencyId = ag.Id, Kind = KBooking, ItemId = pending, StaffId = s2.Id, At = now.AddHours(-1) });
            // A hand-over: the Singapore lead from s1 to s2.
            if (s1.Id != s2.Id)
            {
                handLead.AssignedStaffId = s2.Id; handLead.AssignedTo = s2.Name;
                db.CrmActivities.Add(new CrmActivity { LeadId = handLead.Id, Type = "System", Text = $"Handed over from {s1.Name} to {s2.Name}: on leave tomorrow, customer wants a call today", ByName = s1.Name });
                db.StaffAssignments.Add(new StaffAssignment { AgencyId = ag.Id, Kind = KCrm, ItemId = handLead.Id, StaffId = s2.Id, PreviousStaffId = s1.Id, ByStaffId = s1.Id, Reason = "On leave tomorrow, customer wants a call today", Handover = true, At = now.AddMinutes(-30) });
            }
            await db.SaveChangesAsync();
        }
        db.SiteSettings.Add(new SiteSetting { Key = SampleMarker, Value = now.ToString("O") });
        await db.SaveChangesAsync();
    }
}

public class StaffSlaJob(IServiceScopeFactory scopes, ILogger<StaffSlaJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(2), ct); } catch { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var r = await scope.ServiceProvider.GetRequiredService<StaffSlaService>().RunAsync();
                if (r.Reminders + r.Late + r.Summaries > 0) log.LogInformation("Staff SLA: {R} reminders, {L} late alerts, {D} daily summaries", r.Reminders, r.Late, r.Summaries);
            }
            catch (Exception ex) { log.LogWarning(ex, "Staff SLA alerts failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(10), ct); } catch { return; }
        }
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/staff-sla")]
public class StaffSlaController(StaffSlaService svc, AppDbContext db) : ControllerBase
{
    private SlaViewer Me => User.IsSwitched() ? new SlaViewer(User.UserId(), null, null) : new SlaViewer(User.UserId(), User.StaffId(), User.StaffRoleOf());
    private static (DateTime, DateTime) Range(DateTime? from, DateTime? to)
    {
        var t = to?.ToUniversalTime() ?? DateTime.UtcNow.AddMinutes(1);
        var f = from?.ToUniversalTime() ?? t.AddDays(-30);
        if (f >= t) f = t.AddDays(-1);
        if ((t - f).TotalDays > 400) f = t.AddDays(-400);
        return (f, t);
    }

    [HttpGet] public Task<StaffSlaReportDto> Report([FromQuery] DateTime? from, [FromQuery] DateTime? to) { var (f, t) = Range(from, to); return svc.ReportAsync(Me, f, t); }
    [HttpGet("open")] public Task<SlaOpenDto> Open() => svc.OpenAsync(Me);
    [HttpGet("items")] public Task<List<SlaItemDto>> Items([FromQuery] DateTime? from, [FromQuery] DateTime? to) { var (f, t) = Range(from, to); return svc.ItemListAsync(Me, f, t); }

    [HttpGet("items.csv")]
    public async Task<IActionResult> Csv([FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var (f, t) = Range(from, to);
        var csv = await svc.CsvAsync(Me, f, t);
        return File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(csv)).ToArray(), "text/csv", $"staff-sla-{f:yyyyMMdd}-{t:yyyyMMdd}.csv");
    }

    [HttpGet("settings")]
    public async Task<SlaSettingsView> Settings() => new(await svc.SettingsAsync(User.UserId()), Me.OwnerOrManager, await AgencyTime.ZoneAsync(db, User.UserId()));

    [HttpPut("settings")]
    public async Task<SlaSettingsView> Save(StaffSlaSettings s)
    {
        if (!Me.OwnerOrManager) throw new AppException("Only the agency owner or a Manager can change the Staff SLA.", 403);
        await svc.SaveSettingsAsync(User.UserId(), s);
        return await Settings();
    }

    [HttpPost("handover")]
    public async Task<object> Handover(SlaHandoverRequest r)
    {
        var item = await svc.HandoverAsync(Me, r);
        return new { message = "Handed over", item };
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/staff-sla")]
public class AdminStaffSlaController(StaffSlaService svc, AppDbContext db) : ControllerBase
{
    /// <summary>Agencies with staff logins and whether Staff SLA is on (read only; Super admin, like the agency-staff level of User productivity).</summary>
    [HttpGet("agencies")]
    public async Task<List<SlaAgencyRow>> Agencies()
    {
        await SuperAdminOnly.CheckAsync(db, User);
        var rows = await db.StaffMembers.AsNoTracking().GroupBy(s => new { s.AgencyId, s.Agency.AgencyName }).Select(g => new { g.Key.AgencyId, g.Key.AgencyName, N = g.Count() }).ToListAsync();
        var keys = rows.Select(r => StaffSlaService.Key(r.AgencyId)).ToList();
        var on = await db.SiteSettings.AsNoTracking().Where(x => keys.Contains(x.Key) && x.Value.Contains("\"enabled\":true")).Select(x => x.Key).ToListAsync();
        return rows.Select(r => new SlaAgencyRow(r.AgencyId, r.AgencyName, on.Contains(StaffSlaService.Key(r.AgencyId)), r.N)).OrderByDescending(r => r.Enabled).ThenBy(r => r.Agency).ToList();
    }

    /// <summary>One agency's Staff SLA, read only: the report and the open work. at = the clock (tests).</summary>
    [HttpGet("{agencyId:int}")]
    public async Task<object> Get(int agencyId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] DateTime? at)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        if (!await db.Users.AnyAsync(u => u.Id == agencyId && u.Role == UserRole.Agent)) throw new AppException("Agency not found.", 404);
        var now = at?.ToUniversalTime() ?? DateTime.UtcNow;
        var t = to?.ToUniversalTime() ?? now.AddMinutes(1);
        var f = from?.ToUniversalTime() ?? t.AddDays(-30);
        var v = new SlaViewer(agencyId, null, null);
        var report = await svc.ReportAsync(v, f, t, now);
        return new
        {
            report = report with { CanEdit = false, CanHandover = false },
            open = await svc.OpenAsync(v, now) is var o ? o with { CanHandoverAll = false } : null,
            items = await svc.ItemListAsync(v, f, t, now),
            settings = await svc.SettingsAsync(agencyId),
        };
    }

    /// <summary>Runs the reminders / late alerts / daily summary now, as of a time (Super admin; tests).</summary>
    [HttpPost("run")]
    public async Task<SlaRunResult> Run([FromQuery] DateTime? at)
    {
        await SuperAdminOnly.CheckAsync(db, User);
        return await svc.RunAsync(at?.ToUniversalTime());
    }
}
