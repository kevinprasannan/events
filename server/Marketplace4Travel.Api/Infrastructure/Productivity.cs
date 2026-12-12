using System.Text;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// User productivity report (owner, 22 Nov 2026: "user productivity report needed every level"; chose every level, activity + work done
/// + speed & SLA + business results, access by level, screen + CSV + scheduled email).
/// Levels: the MP4 admin team, agencies, agency staff logins and sub-agents on agency websites. Everything is counted from what is
/// already recorded: the audit log (who did what, when), bookings, SLA breaches, to-dos, looks and website orders.
/// Who sees what: a Super admin sees every level; another admin only their own row; an agency owner / Manager sees the agency,
/// its staff and its sub-agents; a staff login sees only themselves.
/// </summary>
public record ProdLevel(string Key, string Label);
public record ProdRow(int Id, string Name, string? Sub, int Logins, int ActiveDays, int Actions, DateTime? LastSeen, int Work, Dictionary<string, int> Areas,
    double? AnswerMins, double? ConfirmHours, int? Breaches, int? Overdue, double? OnTimePct,
    int? Bookings, Dictionary<string, decimal>? BookingValue, int? Sales, Dictionary<string, decimal>? SalesValue, int? Looks, double? LookToBook, double? ConversionPct);
public record ProdDay(DateTime Day, int Actions, int Work);
public record ProdTotals(int Users, int ActiveUsers, int Logins, int Actions, int Work);
public record ProdReport(string Level, DateTime From, DateTime To, List<ProdLevel> Levels, List<ProdRow> Rows, List<ProdDay> Days, ProdTotals Totals, Dictionary<string, string> AreaLabels, bool CanSettings);
public record ProdRecent(DateTime At, string Title, string? Area);
public record ProdDetail(ProdRow Row, List<ProdDay> Days, List<ProdRecent> Recent);
public record ProdEmailSettings(bool Enabled, string Frequency, int Hour, int Weekday, bool Admins, bool Agencies, DateTime? LastSentAt);

public class ProductivityService(AppDbContext db)
{
    public static readonly Dictionary<string, string> AreaLabels = new()
    {
        ["ticket"] = "Tickets issued / confirmed", ["answer"] = "Requests answered", ["cancel"] = "Cancellations handled", ["booking"] = "Bookings made",
        ["visa"] = "Visa steps", ["payment"] = "Payments confirmed", ["todo"] = "To-dos done", ["crm"] = "CRM follow-ups", ["listing"] = "Listing updates",
        ["complaint"] = "Complaints handled", ["support"] = "Support replies", ["approval"] = "Approvals & plan decisions", ["order"] = "Website orders",
    };
    public static readonly (string Key, string Label)[] AllLevels = [("admins", "MP4 admin team"), ("agencies", "Agencies"), ("staff", "Agency staff"), ("subagents", "Sub-agents")];

    private static readonly TimeZoneInfo Ist = FindIst();
    private static TimeZoneInfo FindIst() { try { return TimeZoneInfo.FindSystemTimeZoneById("Asia/Kolkata"); } catch { try { return TimeZoneInfo.FindSystemTimeZoneById("India Standard Time"); } catch { return TimeZoneInfo.Utc; } } }
    public static DateTime IstDay(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), Ist).Date;

    // ---------------- Who may see what ----------------
    public record Viewer(int UserId, bool Admin, bool SuperAdmin, int? StaffId, StaffRole? StaffRole);

    public static List<ProdLevel> LevelsFor(Viewer v) =>
        v.Admin ? (v.SuperAdmin ? AllLevels.Select(l => new ProdLevel(l.Key, l.Label)).ToList() : [new("admins", "My work")])
        : v.StaffId != null && v.StaffRole != StaffRole.Manager ? [new("staff", "My work")]
        : [new("agencies", "My agency"), new("staff", "Staff"), new("subagents", "Sub-agents")];

    // ---------------- The report ----------------
    private sealed record Act(DateTime At, string Action, string? EntityType, string? EntityId, string? Changes, int? UserId, int? StaffId, int? CustomerId, string Title);
    private sealed record Person(int Id, string Name, string? Sub);

    public async Task<ProdReport> ReportAsync(Viewer v, string level, DateTime from, DateTime to)
    {
        var levels = LevelsFor(v);
        if (!levels.Any(l => l.Key == level)) level = levels[0].Key;
        var people = await PeopleAsync(v, level);
        var acts = await ActsAsync(level, people.Select(p => p.Id).ToList(), from, to);
        var rows = await RowsAsync(level, people, acts, from, to);
        var days = Days(acts, from, to);
        var totals = new ProdTotals(rows.Count, rows.Count(r => r.Actions > 0 || r.Logins > 0), rows.Sum(r => r.Logins), rows.Sum(r => r.Actions), rows.Sum(r => r.Work));
        return new ProdReport(level, from, to, levels, rows.OrderByDescending(r => r.Work).ThenByDescending(r => r.Actions).ThenBy(r => r.Name).ToList(), days, totals, AreaLabels, v.SuperAdmin);
    }

    public async Task<ProdDetail> DetailAsync(Viewer v, string level, int id, DateTime from, DateTime to)
    {
        if (!LevelsFor(v).Any(l => l.Key == level)) throw new AppException("Not allowed.", 403);
        var person = (await PeopleAsync(v, level)).FirstOrDefault(p => p.Id == id) ?? throw new AppException("Not found.", 404);
        var acts = await ActsAsync(level, [id], from, to);
        var row = (await RowsAsync(level, [person], acts, from, to))[0];
        var recent = acts.OrderByDescending(a => a.At).Take(40).Select(a => new ProdRecent(a.At, a.Title, Outcome(a) is { } o ? AreaLabels[o] : null)).ToList();
        return new ProdDetail(row, Days(acts, from, to), recent);
    }

    private async Task<List<Person>> PeopleAsync(Viewer v, string level)
    {
        switch (level)
        {
            case "admins":
            {
                var q = db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin);
                if (!v.SuperAdmin) q = q.Where(u => u.Id == v.UserId);
                return (await q.Select(u => new { u.Id, u.FirstName, u.LastName, u.AdminRole }).ToListAsync())
                    .Select(u => new Person(u.Id, $"{u.FirstName} {u.LastName}".Trim(), AuditService.RoleName(u.AdminRole))).ToList();
            }
            case "agencies":
            {
                var q = db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status != AccountStatus.Pending);
                if (!v.Admin) q = q.Where(u => u.Id == v.UserId);
                return (await q.Select(u => new { u.Id, u.AgencyName, u.Plan, u.City }).ToListAsync())
                    .Select(u => new Person(u.Id, u.AgencyName, $"{PlanRules.Name(u.Plan)}{(string.IsNullOrEmpty(u.City) ? "" : " · " + u.City)}")).ToList();
            }
            case "staff":
            {
                var q = db.StaffMembers.AsNoTracking().AsQueryable();
                if (!v.Admin) q = q.Where(s => s.AgencyId == v.UserId);
                if (v.StaffId != null && v.StaffRole != StaffRole.Manager) q = q.Where(s => s.Id == v.StaffId);
                return (await q.Select(s => new { s.Id, s.Name, s.Role, s.Active, Agency = s.Agency.AgencyName }).ToListAsync())
                    .Select(s => new Person(s.Id, s.Name, $"{s.Role}{(s.Active ? "" : " (off)")}{(v.Admin ? " · " + s.Agency : "")}")).ToList();
            }
            default: // sub-agents
            {
                var q = db.PortalCustomers.AsNoTracking().AsQueryable();
                if (!v.Admin) q = q.Where(c => c.Portal.OwnerId == v.UserId);
                return (await q.Select(c => new { c.Id, c.Name, Site = c.Portal.BrandName }).ToListAsync())
                    .Select(c => new Person(c.Id, c.Name, c.Site)).ToList();
            }
        }
    }

    private async Task<List<Act>> ActsAsync(string level, List<int> ids, DateTime from, DateTime to)
    {
        if (ids.Count == 0) return [];
        var q = db.AuditLogs.AsNoTracking().Where(a => a.At >= from && a.At < to && a.Action != "notification.sent" && a.Action != "notification.read" && a.Action != "auth.login_failed" && a.Action != "auth.otp_sent");
        q = level switch
        {
            "admins" => q.Where(a => a.ActorRole == "Admin" && a.ActorUserId != null && ids.Contains(a.ActorUserId.Value)),
            "agencies" => q.Where(a => (a.ActorRole == "Agent" || a.ActorRole == "Staff") && a.ActorUserId != null && ids.Contains(a.ActorUserId.Value)),
            "staff" => q.Where(a => a.ActorStaffId != null && ids.Contains(a.ActorStaffId.Value)),
            _ => q.Where(a => a.ActorPortalCustomerId != null && ids.Contains(a.ActorPortalCustomerId.Value)),
        };
        return await q.OrderBy(a => a.At).Take(200_000)
            .Select(a => new Act(a.At, a.Action, a.EntityType, a.EntityId,
                a.EntityType == "Booking" || a.EntityType == "TodoTask" || a.EntityType == "Complaint" || a.EntityType == "User" || a.EntityType == "VisaApplication" ? a.ChangesJson : null,
                a.ActorUserId, a.ActorStaffId, a.ActorPortalCustomerId, a.Title))
            .ToListAsync();
    }

    private static List<ProdDay> Days(List<Act> acts, DateTime from, DateTime to)
    {
        var byDay = acts.Where(a => !a.Action.StartsWith("auth.")).GroupBy(a => IstDay(a.At)).ToDictionary(g => g.Key, g => (g.Count(), g.Count(a => Outcome(a) != null)));
        var list = new List<ProdDay>();
        for (var d = IstDay(from); d <= IstDay(to.AddSeconds(-1)) && list.Count < 400; d = d.AddDays(1))
            list.Add(byDay.TryGetValue(d, out var x) ? new ProdDay(d, x.Item1, x.Item2) : new ProdDay(d, 0, 0));
        return list;
    }

    /// <summary>What a recorded action achieved (null = activity only, e.g. viewing or editing a profile).</summary>
    private static string? Outcome(Act a)
    {
        var act = a.Action;
        if (act.StartsWith("auth.") || act.StartsWith("portal.login")) return null;
        if (a.EntityType == "Booking")
        {
            if (act == "booking.created") return "booking";
            if (act != "booking.updated") return null;
            var ch = Changes(a.Changes);
            if (ch.TryGetValue("Status", out var st)) return st.New switch { "Confirmed" => "ticket", "Cancelled" => "cancel", "Rejected" => "answer", _ => null };
            if (ch.ContainsKey("AcknowledgedAt") || ch.ContainsKey("RespondedAt") || ch.ContainsKey("CounterAt")) return "answer";
            if (ch.ContainsKey("TicketDetails") || ch.ContainsKey("Pnr")) return "ticket";
            return null;
        }
        if (act is "booking.ticket" or "booking.confirmed") return "ticket";
        if (act == "booking.cancelled") return "cancel";
        if (act.StartsWith("visa.") && !act.Contains(".view") && !act.Contains(".download") && !act.Contains("delayed") && !act.Contains("overdue")) return "visa";
        if (a.EntityType == "VisaApplication" && act.EndsWith(".updated")) return "visa";
        if (act is "payment.claim.approved" or "payment.claim.supplier_confirmed" or "payment.manual.confirmed" or "payment.manual.recorded" or "payment.manual.admin_verified"
            or "payment.verified" or "payment.received" or "payment.confirm" or "payment.resolved") return "payment";
        if (a.EntityType == "TodoTask" && act == "todotask.updated" && Changes(a.Changes).TryGetValue("DoneAt", out var done) && done.New != null) return "todo";
        if (a.EntityType is "CrmActivity" && act == "crmactivity.created") return "crm";
        if (a.EntityType is "CrmLead" && act is "crmlead.created" or "crmlead.updated") return "crm";
        if (a.EntityType is "Inventory" or "InventoryRate" || act == "rates.changed") return act.EndsWith(".deleted") ? "listing" : "listing";
        if (a.EntityType == "Complaint" && act == "complaint.updated" && Changes(a.Changes).ContainsKey("Status")) return "complaint";
        if (a.EntityType == "ProductRequestOffer" && act is "productrequestoffer.created" or "productrequestoffer.updated") return "answer";
        if (a.EntityType == "ProductRequest" && act == "productrequest.created") return "booking";
        if (act is "support.reply" or "support.ticket") return "support";
        if (act is "plan.approved" or "plan.rejected" || (a.EntityType == "User" && act == "user.updated" && Changes(a.Changes).ContainsKey("Status"))) return "approval";
        if (a.EntityType == "ChannelOrder" && act == "channelorder.created") return "order";
        return null;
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

    private async Task<List<ProdRow>> RowsAsync(string level, List<Person> people, List<Act> acts, DateTime from, DateTime to)
    {
        int KeyOf(Act a) => level switch { "staff" => a.StaffId ?? 0, "subagents" => a.CustomerId ?? 0, _ => a.UserId ?? 0 };
        var byPerson = acts.GroupBy(KeyOf).ToDictionary(g => g.Key, g => g.ToList());
        var ids = people.Select(p => p.Id).ToList();
        var now = DateTime.UtcNow;

        // Speed of the people's own booking answers (staff: from who answered; agencies: from the bookings they sell).
        var bookingIds = acts.Where(a => a.EntityType == "Booking" && int.TryParse(a.EntityId, out _) && Outcome(a) is "answer" or "ticket").Select(a => int.Parse(a.EntityId!)).Distinct().ToList();
        var bookingInfo = bookingIds.Count == 0 ? [] : await db.Bookings.AsNoTracking().Where(b => bookingIds.Contains(b.Id))
            .Select(b => new { b.Id, b.CreatedAt, b.TotalAmount, b.Currency }).ToDictionaryAsync(b => b.Id);

        // Agency-level data.
        Dictionary<int, List<(DateTime Created, DateTime? Answered, DateTime? Confirmed, BookingStatus Status, BookingMode Mode)>> sold = [];
        Dictionary<int, List<(decimal Total, string Cur, BookingStatus Status, DateTime? Confirmed)>> salesIn = [], bought = [];
        Dictionary<int, int> breaches = [], looks = [], pendingOld = [];
        Dictionary<int, (int Open, int Overdue, int DoneDue, int DoneOnTime)> todos = [];
        if (level == "agencies")
        {
            var s = await db.Bookings.AsNoTracking().Where(b => ids.Contains(b.SellerId) && b.CreatedAt >= from && b.CreatedAt < to)
                .Select(b => new { b.SellerId, b.CreatedAt, Answered = b.AcknowledgedAt ?? b.RespondedAt, b.ConfirmedAt, b.Status, b.Inventory.BookingMode }).ToListAsync();
            sold = s.GroupBy(b => b.SellerId).ToDictionary(g => g.Key, g => g.Select(b => (b.CreatedAt, b.Answered, b.ConfirmedAt, b.Status, b.BookingMode)).ToList());
            var sc = await db.Bookings.AsNoTracking().Where(b => ids.Contains(b.SellerId) && b.ConfirmedAt >= from && b.ConfirmedAt < to)
                .Select(b => new { b.SellerId, b.TotalAmount, b.Currency, b.Status, b.ConfirmedAt }).ToListAsync();
            salesIn = sc.GroupBy(b => b.SellerId).ToDictionary(g => g.Key, g => g.Select(b => (b.TotalAmount, b.Currency, b.Status, b.ConfirmedAt)).ToList());
            var bb = await db.Bookings.AsNoTracking().Where(b => ids.Contains(b.BuyerId) && b.CreatedAt >= from && b.CreatedAt < to)
                .Select(b => new { b.BuyerId, b.TotalAmount, b.Currency, b.Status, b.ConfirmedAt }).ToListAsync();
            bought = bb.GroupBy(b => b.BuyerId).ToDictionary(g => g.Key, g => g.Select(b => (b.TotalAmount, b.Currency, b.Status, b.ConfirmedAt)).ToList());
            breaches = (await db.SlaBreaches.AsNoTracking().Where(x => ids.Contains(x.SellerId) && !x.Excused && x.CreatedAt >= from && x.CreatedAt < to)
                .GroupBy(x => x.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).ToDictionary(x => x.Key, x => x.N);
            looks = (await db.LookDetails.AsNoTracking().Where(x => x.OwnerUserId != null && ids.Contains(x.OwnerUserId.Value) && x.Actor == "Agent" && x.Hour >= from && x.Hour < to)
                .GroupBy(x => x.OwnerUserId!.Value).Select(g => new { g.Key, N = g.Sum(x => x.Looks) }).ToListAsync()).ToDictionary(x => x.Key, x => x.N);
            var day = now.AddHours(-24);
            pendingOld = (await db.Bookings.AsNoTracking().Where(b => ids.Contains(b.SellerId) && b.Status == BookingStatus.Pending && b.CreatedAt < day)
                .GroupBy(b => b.SellerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync()).ToDictionary(x => x.Key, x => x.N);
        }
        if (level is "agencies" or "admins")
        {
            var t = await db.TodoTasks.AsNoTracking().Where(x => ids.Contains(x.UserId) && (x.DoneAt == null || (x.DoneAt >= from && x.DoneAt < to)))
                .Select(x => new { x.UserId, x.DueAt, x.DoneAt }).ToListAsync();
            todos = t.GroupBy(x => x.UserId).ToDictionary(g => g.Key, g => (
                g.Count(x => x.DoneAt == null), g.Count(x => x.DoneAt == null && x.DueAt < now),
                g.Count(x => x.DoneAt != null && x.DueAt != null), g.Count(x => x.DoneAt != null && x.DueAt != null && x.DoneAt <= x.DueAt)));
        }
        Dictionary<int, StaffMember> staffById = [];
        Dictionary<string, int> staffTodoOverdue = [];
        if (level == "staff")
        {
            staffById = await db.StaffMembers.AsNoTracking().Where(s => ids.Contains(s.Id)).ToDictionaryAsync(s => s.Id);
            var agencies = staffById.Values.Select(s => s.AgencyId).Distinct().ToList();
            staffTodoOverdue = (await db.TodoTasks.AsNoTracking().Where(x => agencies.Contains(x.UserId) && x.DoneAt == null && x.DueAt < now && x.AssignedTo != null)
                .Select(x => new { x.UserId, x.AssignedTo }).ToListAsync()).GroupBy(x => $"{x.UserId}|{x.AssignedTo!.Trim().ToLower()}").ToDictionary(g => g.Key, g => g.Count());
        }
        Dictionary<int, List<(decimal Total, string Cur, bool Cancelled)>> orders = [];
        if (level == "subagents")
        {
            var o = await db.ChannelOrders.AsNoTracking().Where(x => x.PortalCustomerId != null && ids.Contains(x.PortalCustomerId.Value) && x.CreatedAt >= from && x.CreatedAt < to)
                .Select(x => new { C = x.PortalCustomerId!.Value, x.TotalAmount, x.Currency, x.CancelledAt }).ToListAsync();
            orders = o.GroupBy(x => x.C).ToDictionary(g => g.Key, g => g.Select(x => (x.TotalAmount, x.Currency, x.CancelledAt != null)).ToList());
        }

        static Dictionary<string, decimal>? Money(IEnumerable<(decimal Total, string Cur)> xs)
        {
            var d = xs.GroupBy(x => x.Cur).ToDictionary(g => g.Key, g => Math.Round(g.Sum(x => x.Total), 2));
            return d.Count == 0 ? null : d;
        }

        var rows = new List<ProdRow>();
        foreach (var p in people)
        {
            var mine = byPerson.TryGetValue(p.Id, out var l) ? l : [];
            var logins = mine.Count(a => a.Action is "auth.login" or "portal.login");
            var work = mine.Where(a => !a.Action.StartsWith("auth.")).Select(a => (a, o: Outcome(a))).Where(x => x.o != null)
                // a booking counted once per outcome (several saves of one confirmation are one ticket)
                .DistinctBy(x => x.a.EntityType == "Booking" ? $"{x.o}|{x.a.EntityId}" : $"{x.o}|{x.a.At.Ticks}|{x.a.EntityId}").ToList();
            var areas = work.GroupBy(x => x.o!).ToDictionary(g => g.Key, g => g.Count());
            var actions = mine.Count(a => !a.Action.StartsWith("auth.") && a.Action != "portal.login");
            var active = mine.Select(a => IstDay(a.At)).Distinct().Count();
            DateTime? last = mine.Count > 0 ? mine.Max(a => a.At) : null;

            double? answerMins = null, confirmHours = null, onTime = null; int? breach = null, overdue = null, bookings = null, sales = null, look = null; double? l2b = null, conv = null;
            Dictionary<string, decimal>? bookVal = null, saleVal = null;
            switch (level)
            {
                case "agencies":
                {
                    var s = sold.TryGetValue(p.Id, out var sl) ? sl : [];
                    var answered = s.Where(b => b.Mode != BookingMode.Online && b.Answered != null).Select(b => (b.Answered!.Value - b.Created).TotalMinutes).ToList();
                    answerMins = answered.Count > 0 ? Math.Round(answered.Average(), 1) : null;
                    var confirmed = s.Where(b => b.Confirmed != null).Select(b => (b.Confirmed!.Value - b.Created).TotalHours).ToList();
                    confirmHours = confirmed.Count > 0 ? Math.Round(confirmed.Average(), 1) : null;
                    conv = s.Count > 0 ? Math.Round(100.0 * s.Count(b => b.Status == BookingStatus.Confirmed) / s.Count, 1) : null;
                    breach = breaches.GetValueOrDefault(p.Id);
                    var td = todos.GetValueOrDefault(p.Id);
                    overdue = td.Overdue + pendingOld.GetValueOrDefault(p.Id);
                    onTime = td.DoneDue > 0 ? Math.Round(100.0 * td.DoneOnTime / td.DoneDue, 1) : null;
                    var bb = bought.TryGetValue(p.Id, out var bl) ? bl : [];
                    bookings = bb.Count(b => b.Status != BookingStatus.Rejected); bookVal = Money(bb.Where(b => b.Status is BookingStatus.Confirmed).Select(b => (b.Total, b.Cur)));
                    var si = salesIn.TryGetValue(p.Id, out var sil) ? sil : [];
                    sales = si.Count(b => b.Status == BookingStatus.Confirmed); saleVal = Money(si.Where(b => b.Status == BookingStatus.Confirmed).Select(b => (b.Total, b.Cur)));
                    look = looks.GetValueOrDefault(p.Id); l2b = bookings > 0 ? Math.Round((double)look.Value / bookings.Value, 1) : null;
                    break;
                }
                case "admins":
                {
                    var td = todos.GetValueOrDefault(p.Id);
                    overdue = td.Overdue;
                    onTime = td.DoneDue > 0 ? Math.Round(100.0 * td.DoneOnTime / td.DoneDue, 1) : null;
                    break;
                }
                case "staff":
                {
                    var ans = work.Where(x => x.o == "answer" && int.TryParse(x.a.EntityId, out var id) && bookingInfo.ContainsKey(id))
                        .Select(x => (x.a.At - bookingInfo[int.Parse(x.a.EntityId!)].CreatedAt).TotalMinutes).Where(m => m >= 0).ToList();
                    answerMins = ans.Count > 0 ? Math.Round(ans.Average(), 1) : null;
                    var tk = work.Where(x => x.o == "ticket" && int.TryParse(x.a.EntityId, out var id) && bookingInfo.ContainsKey(id)).Select(x => bookingInfo[int.Parse(x.a.EntityId!)]).ToList();
                    confirmHours = tk.Count > 0 ? Math.Round(tk.Average(b => (work.First(w => w.o == "ticket" && w.a.EntityId == b.Id.ToString()).a.At - b.CreatedAt).TotalHours), 1) : null;
                    bookings = areas.GetValueOrDefault("booking"); sales = tk.Count; saleVal = Money(tk.Select(b => (b.TotalAmount, b.Currency)));
                    if (staffById.TryGetValue(p.Id, out var sm))
                    {
                        overdue = staffTodoOverdue.GetValueOrDefault($"{sm.AgencyId}|{sm.Name.Trim().ToLower()}");
                        if (sm.LastSeenAt != null && (last == null || sm.LastSeenAt > last) && sm.LastSeenAt < to) last = sm.LastSeenAt;
                    }
                    break;
                }
                default:
                {
                    var o = orders.TryGetValue(p.Id, out var ol) ? ol : [];
                    bookings = o.Count(x => !x.Cancelled); bookVal = Money(o.Where(x => !x.Cancelled).Select(x => (x.Total, x.Cur)));
                    if (o.Count > 0) { areas["order"] = o.Count; }
                    break;
                }
            }
            rows.Add(new ProdRow(p.Id, p.Name, p.Sub, logins, active, actions, last, areas.Values.Sum(), areas, answerMins, confirmHours, breach, overdue, onTime,
                bookings, bookVal, sales, saleVal, look, l2b, conv));
        }
        return rows;
    }

    // ---------------- Scheduled email ----------------
    public async Task<ProdEmailSettings> EmailSettingsAsync()
    {
        var s = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("prod.")).ToDictionaryAsync(x => x.Key, x => x.Value);
        string G(string k, string d) => s.TryGetValue(k, out var v) ? v : d;
        return new ProdEmailSettings(G("prod.email.enabled", "false") == "true", G("prod.email.frequency", "Weekly") == "Daily" ? "Daily" : "Weekly",
            int.TryParse(G("prod.email.hour", "8"), out var h) ? Math.Clamp(h, 0, 23) : 8, int.TryParse(G("prod.email.weekday", "1"), out var w) ? Math.Clamp(w, 0, 6) : 1,
            G("prod.email.admins", "true") == "true", G("prod.email.agencies", "false") == "true",
            DateTime.TryParse(G("prod.email.lastAt", ""), null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var l) ? l : null);
    }

    public async Task SaveEmailSettingsAsync(ProdEmailSettings x)
    {
        var values = new Dictionary<string, string>
        {
            ["prod.email.enabled"] = x.Enabled ? "true" : "false", ["prod.email.frequency"] = x.Frequency == "Daily" ? "Daily" : "Weekly",
            ["prod.email.hour"] = Math.Clamp(x.Hour, 0, 23).ToString(), ["prod.email.weekday"] = Math.Clamp(x.Weekday, 0, 6).ToString(),
            ["prod.email.admins"] = x.Admins ? "true" : "false", ["prod.email.agencies"] = x.Agencies ? "true" : "false",
        };
        await SetAsync(values);
    }

    private async Task SetAsync(Dictionary<string, string> values)
    {
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToListAsync();
        foreach (var (k, v) in values)
        {
            var row = rows.FirstOrDefault(r => r.Key == k);
            if (row == null) db.SiteSettings.Add(new SiteSetting { Key = k, Value = v }); else row.Value = v;
        }
        await db.SaveChangesAsync();
    }

    /// <summary>The period an email covers: yesterday (daily) or the last 7 days (weekly), in India time.</summary>
    public static (DateTime From, DateTime To, string Label) Period(string frequency, DateTime utcNow)
    {
        var today = IstDay(utcNow);
        var start = frequency == "Daily" ? today.AddDays(-1) : today.AddDays(-7);
        DateTime Utc(DateTime istDay) => TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(istDay, DateTimeKind.Unspecified), Ist);
        return (Utc(start), Utc(today), frequency == "Daily" ? start.ToString("dd MMM yyyy") : $"{start:dd MMM yyyy} – {today.AddDays(-1):dd MMM yyyy}");
    }

    /// <summary>Sends the summaries now (job, or "Send now" to one admin). Returns how many emails were queued.</summary>
    public async Task<int> SendAsync(MessageQueue queue, string frequency, int? onlyTo = null)
    {
        var s = await EmailSettingsAsync();
        var (from, to, label) = Period(frequency, DateTime.UtcNow);
        var sent = 0;
        var admins = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active && (onlyTo == null || u.Id == onlyTo)).ToListAsync();
        if (s.Admins || onlyTo != null)
            foreach (var a in admins)
            {
                var super = (a.AdminRole ?? AdminRole.SuperAdmin) == AdminRole.SuperAdmin;
                var v = new Viewer(a.Id, true, super, null, null);
                var body = new StringBuilder($"Hello {a.FirstName},\n\nProductivity for {label} (India time).\n");
                foreach (var lvl in LevelsFor(v))
                {
                    var r = await ReportAsync(v, lvl.Key, from, to);
                    body.Append($"\n== {lvl.Label}: {r.Totals.ActiveUsers} of {r.Totals.Users} active · {r.Totals.Logins} logins · {r.Totals.Actions} actions · {r.Totals.Work} work items\n");
                    foreach (var row in r.Rows.Where(x => x.Actions > 0 || x.Work > 0).Take(super ? 10 : 1)) body.Append(Line(row));
                }
                body.Append("\nFull report: Admin → Agents & plans → User productivity.\n\nTeam Marketplace4Travel");
                queue.Enqueue(new OutgoingMessage("email", a.Email, $"Productivity report · {label} | Marketplace4Travel", body.ToString(), a.Id));
                sent++;
            }
        if (s.Agencies && onlyTo == null)
        {
            // Agencies that worked in the period, or have staff logins.
            var activeIds = await db.AuditLogs.AsNoTracking().Where(x => x.At >= from && x.At < to && (x.ActorRole == "Agent" || x.ActorRole == "Staff") && x.ActorUserId != null)
                .Select(x => x.ActorUserId!.Value).Distinct().ToListAsync();
            var withStaff = await db.StaffMembers.AsNoTracking().Select(x => x.AgencyId).Distinct().ToListAsync();
            var ids = activeIds.Union(withStaff).ToHashSet();
            var agencies = await db.Users.AsNoTracking().Where(u => u.Role == UserRole.Agent && u.Status == AccountStatus.Active && ids.Contains(u.Id)).ToListAsync();
            foreach (var ag in agencies)
            {
                var v = new Viewer(ag.Id, false, false, null, null);
                var me = (await ReportAsync(v, "agencies", from, to)).Rows.FirstOrDefault();
                var staff = await ReportAsync(v, "staff", from, to);
                var body = new StringBuilder($"Hello {ag.FirstName},\n\nYour agency's work for {label} (India time).\n\n");
                if (me != null) body.Append(Line(me));
                if (staff.Rows.Count > 0) { body.Append("\nStaff:\n"); foreach (var row in staff.Rows) body.Append(Line(row)); }
                body.Append("\nFull report: Account → Productivity.\n\nTeam Marketplace4Travel");
                queue.Enqueue(new OutgoingMessage("email", ag.Email, $"Your productivity · {label} | Marketplace4Travel", body.ToString(), ag.Id));
                sent++;
            }
        }
        return sent;

        static string Line(ProdRow r)
        {
            var parts = new List<string> { $"{r.Logins} logins", $"{r.ActiveDays} days active", $"{r.Actions} actions", $"{r.Work} work items" };
            if (r.AnswerMins != null) parts.Add($"answers in {Mins(r.AnswerMins.Value)}");
            if (r.Breaches > 0) parts.Add($"{r.Breaches} SLA breaches");
            if (r.Overdue > 0) parts.Add($"{r.Overdue} overdue");
            if (r.Sales > 0) parts.Add($"{r.Sales} sales");
            if (r.Bookings > 0) parts.Add($"{r.Bookings} bookings");
            return $"- {r.Name}{(r.Sub != null ? $" ({r.Sub})" : "")}: {string.Join(", ", parts)}\n";
        }
        static string Mins(double m) => m < 90 ? $"{m:0} min" : $"{m / 60:0.#} h";
    }

    public async Task MarkSentAsync(string periodKey) => await SetAsync(new() { ["prod.email.last"] = periodKey, ["prod.email.lastAt"] = DateTime.UtcNow.ToString("o") });
    public async Task<string?> LastKeyAsync() => await db.SiteSettings.AsNoTracking().Where(x => x.Key == "prod.email.last").Select(x => x.Value).FirstOrDefaultAsync();
}

/// <summary>Sends the scheduled productivity emails (checks every 15 minutes; each period once).</summary>
public class ProductivityReportJob(IServiceScopeFactory scopes, ILogger<ProductivityReportJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        await Task.Delay(TimeSpan.FromSeconds(40), stop);
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var svc = scope.ServiceProvider.GetRequiredService<ProductivityService>();
                var s = await svc.EmailSettingsAsync();
                if (s.Enabled)
                {
                    var istNow = ProductivityService.IstDay(DateTime.UtcNow);
                    var hourIst = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, TimeZoneInfo.FindSystemTimeZoneById(OperatingSystem.IsWindows() ? "India Standard Time" : "Asia/Kolkata")).Hour;
                    var due = hourIst >= s.Hour && (s.Frequency == "Daily" || (int)istNow.DayOfWeek == s.Weekday);
                    var key = $"{s.Frequency}:{istNow:yyyy-MM-dd}";
                    if (due && await svc.LastKeyAsync() != key)
                    {
                        using (AuditScope.Suppress())
                        {
                            var n = await svc.SendAsync(scope.ServiceProvider.GetRequiredService<MessageQueue>(), s.Frequency);
                            await svc.MarkSentAsync(key);
                            log.LogInformation("Productivity report emails queued: {Count}", n);
                        }
                    }
                }
            }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Productivity report email failed"); }
            await Task.Delay(TimeSpan.FromMinutes(15), stop);
        }
    }
}

[ApiController]
[Authorize]
[Route("api/productivity")]
public class ProductivityController(ProductivityService svc, AppDbContext db) : ControllerBase
{
    private async Task<ProductivityService.Viewer> ViewerAsync()
    {
        var id = User.UserId();
        var admin = User.IsInRole(nameof(UserRole.Admin));
        if (!admin && !User.IsInRole(nameof(UserRole.Agent))) throw new AppException("Not available.", 403);
        var role = admin ? await db.Users.Where(u => u.Id == id).Select(u => u.AdminRole).FirstOrDefaultAsync() : null;
        // A Super admin switched into an agency sees what the agency owner sees.
        return new ProductivityService.Viewer(id, admin, admin && (role ?? AdminRole.SuperAdmin) == AdminRole.SuperAdmin, User.StaffId(), User.StaffRoleOf());
    }

    private static (DateTime From, DateTime To) Range(DateTime? from, DateTime? to)
    {
        var t = (to ?? DateTime.UtcNow).ToUniversalTime();
        var f = (from ?? t.AddDays(-30)).ToUniversalTime();
        if (f >= t) f = t.AddDays(-1);
        if ((t - f).TotalDays > 366) f = t.AddDays(-366);
        return (f, t);
    }

    [HttpGet]
    public async Task<ProdReport> Report([FromQuery] string? level, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var (f, t) = Range(from, to);
        return await svc.ReportAsync(await ViewerAsync(), level ?? "", f, t);
    }

    [HttpGet("detail")]
    public async Task<ProdDetail> Detail([FromQuery] string level, [FromQuery] int id, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        var (f, t) = Range(from, to);
        return await svc.DetailAsync(await ViewerAsync(), level, id, f, t);
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/productivity")]
public class AdminProductivityController(ProductivityService svc, MessageQueue queue) : ControllerBase
{
    [HttpGet("settings")] public Task<ProdEmailSettings> Settings() => svc.EmailSettingsAsync();
    [HttpPut("settings")] public async Task<ProdEmailSettings> Save(ProdEmailSettings dto) { await svc.SaveEmailSettingsAsync(dto); return await svc.EmailSettingsAsync(); }

    /// <summary>Sends this admin the summary now (to check how it looks).</summary>
    [HttpPost("send-now")]
    public async Task<object> SendNow()
    {
        var s = await svc.EmailSettingsAsync();
        var n = await svc.SendAsync(queue, s.Frequency, User.UserId());
        return new { message = n > 0 ? "Sent to your email." : "Nothing sent." };
    }
}
