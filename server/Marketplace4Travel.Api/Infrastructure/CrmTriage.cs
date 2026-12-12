using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// Email sorting in the CRM (owner, 28 Nov 2026: "CRM mail read need to give priority high critical, enquiry booking cancel reschedule need to
// separate ... client escalation"; chose all types (enquiry, booking, cancellation, reschedule, escalation, payment, documents & visa), rules + AI
// (rules always, the AI wins when it is sure), folders + badges, faster follow-up, team alerts, auto-assign, travel-date urgency, booking link,
// mood + VIP, and changing it by hand (remembered for that sender)).
// Priority: 1 Low, 2 Normal, 3 High, 4 Critical (CrmLead.Priority). Every incoming email gets an intent + priority; the lead shows its latest topic
// and keeps the highest priority it had while open.

public record TriageResult(string Intent, int Priority, string Mood, List<string> Why, string? Reference);

public static class CrmTriage
{
    public static readonly string[] Intents = ["Enquiry", "Booking", "Cancellation", "Reschedule", "Escalation", "Payment", "Documents"];
    public static string PriorityName(int p) => p switch { >= 4 => "Critical", 3 => "High", 1 => "Low", _ => "Normal" };

    private static Regex R(string words) => new($@"\b({words})\b", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex Strong = R(@"legal action|lawyer|advocate|consumer (court|forum)|police|fir|cheat(ed|ing)?|fraud|scam|worst|pathetic|disgusting|horrible|terrible|unacceptable|shameful|never again|social media|review everywhere");
    private static readonly Regex Complaint = R(@"complain(t|ts|ing)?|disappointed|not happy|unhappy|very bad|poor service|bad service|no response|not responding|no reply|still waiting|escalat(e|ion)|manager|refund immediately|want my money|money back|angry|frustrat(ed|ing)|misbehav(e|ed|iour)|rude");
    private static readonly Regex Cancel = R(@"cancel+(ation|ed|ing)?|call(ing)? off|not travel+ing|drop(ping)? the (plan|trip)|don'?t want to (go|travel)|withdraw(ing)?");
    private static readonly Regex Resched = R(@"re-?schedul(e|ed|ing)|postpone(d)?|prepone(d)?|change (the |my |of )?(date|dates|flight|travel date|names?|timing)|date change|shift (the )?(date|trip)|new dates?|amend(ment)?|move (the|my) (trip|booking)|name correction|correct(ion of)? (the )?spelling");
    private static readonly Regex Pay = R(@"payment|paid|transfer(red)? (done|the)|utr|neft|imps|rtgs|upi|invoice|receipt|bill|payment link|refund status|gst invoice|amount (sent|credited)");
    private static readonly Regex Docs = R(@"passports?|visa (copy|copies|documents?|papers?|form)|documents?|ticket copy|e-?tickets?|vouchers?|itinerary copy|pan card|aadhaar|photo(graph)?s?|id proof|boarding pass");
    private static readonly Regex Book = R(@"confirm(ed)?|book (it|this|the|now)|go ahead|proceed|please book|finali[sz]e(d)?|block (the|seats|rooms)|hold (the|seats|rooms)|we('| a)re (ok|fine) with|accept(ed)? the (quote|offer)|advance (paid|payment)");
    private static readonly Regex Urgent = R(@"urgent(ly)?|asap|immediately|right now|emergency|today itself|tonight|stranded|stuck|missed (the|my) flight|flight (is )?cancel+ed|at the airport|within an hour|time sensitive");
    private static readonly Regex Happy = R(@"thank(s| you)|great|wonderful|excellent|awesome|amazing|loved|lovely|happy|appreciate|superb|fantastic");
    private static readonly Regex Thanks = new(@"^\W*(thanks?( a lot| so much)?|thank you( so much| very much)?|ok(ay)?( thanks?)?|noted|received)\W*$", RegexOptions.IgnoreCase);
    public static readonly Regex BookingRef = new(@"\b(M4T[0-9A-Z]{8,14}|API[0-9A-Z]{6,14}|REQ[0-9A-Z]{4,12})\b", RegexOptions.IgnoreCase);
    private static readonly Regex PnrRx = new(@"\b(?:PNR|booking ref(?:erence)?|confirmation (?:no|number|code)|ref(?:erence)? no)\.?\s*[:#-]?\s*([A-Z0-9]{5,10})\b", RegexOptions.IgnoreCase);

    /// <summary>The rules (always run, free): type by words in this order (escalation first), the base priority of the type, urgent words.</summary>
    public static TriageResult Rules(string? subject, string? body)
    {
        var text = $"{subject}\n{body}";
        var why = new List<string>();
        string intent; int p;
        if (Strong.IsMatch(text)) { intent = "Escalation"; p = 4; why.Add("serious complaint words"); }
        else if (Complaint.IsMatch(text)) { intent = "Escalation"; p = 3; why.Add("complaint"); }
        else if (Cancel.IsMatch(text)) { intent = "Cancellation"; p = 3; }
        else if (Resched.IsMatch(text)) { intent = "Reschedule"; p = 3; }
        else if (Pay.IsMatch(text)) { intent = "Payment"; p = 2; }
        else if (Docs.IsMatch(text)) { intent = "Documents"; p = 2; }
        else if (Book.IsMatch(text)) { intent = "Booking"; p = 3; }
        else { intent = "Enquiry"; p = 2; }
        if (Urgent.IsMatch(text)) { p = Math.Min(4, p + 1); why.Add("marked urgent"); }
        var top = (body ?? "").Trim();
        if (intent == "Enquiry" && top.Length < 80 && Thanks.IsMatch(top)) { p = 1; why.Add("just a thank-you"); }
        var mood = intent == "Escalation" ? "upset" : Happy.IsMatch(text) ? "happy" : "neutral";
        var reference = BookingRef.Match(text) is { Success: true } m ? m.Value.ToUpperInvariant() : PnrRx.Match(text) is { Success: true } m2 ? m2.Groups[1].Value.ToUpperInvariant() : null;
        return new(intent, p, mood, why, reference);
    }
}

/// <summary>Sorts an incoming email onto its lead and acts on the result (follow-up time, assignment, alerts).</summary>
public class CrmTriageService(AppDbContext db, NotificationService notify, MessageQueue queue)
{
    private static string SenderKey(int agencyId) => $"crm.triage.{agencyId}";
    private static readonly Dictionary<int, TimeSpan> FollowUp = new() { [4] = TimeSpan.FromMinutes(15), [3] = TimeSpan.FromHours(1), [2] = TimeSpan.FromHours(2), [1] = TimeSpan.FromHours(20) };

    /// <summary>Priorities remembered for senders when staff corrected one by hand ({email: priority}).</summary>
    public async Task<Dictionary<string, int>> SendersAsync(int agencyId)
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == SenderKey(agencyId)).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? new(StringComparer.OrdinalIgnoreCase) : new(Json.Deserialize<Dictionary<string, int>>(raw) ?? [], StringComparer.OrdinalIgnoreCase); }
        catch { return new(StringComparer.OrdinalIgnoreCase); }
    }

    private async Task RememberAsync(int agencyId, string email, int? priority)
    {
        var d = await SendersAsync(agencyId);
        if (priority == null) d.Remove(email); else d[email] = priority.Value;
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SenderKey(agencyId));
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = SenderKey(agencyId) });
        row.Value = Json.Serialize(d);
    }

    /// <summary>
    /// Sort one incoming email (already linked to its lead, saved or not): rules, then the AI when it gave an answer, then the raises (travel soon,
    /// VIP / repeat customer, upset, the sender's remembered priority), the booking link, follow-up, auto-assign and alerts. Caller saves.
    /// </summary>
    public async Task<TriageResult> ApplyAsync(User agency, CrmLead lead, CrmEmail e, AiParsed? ai, bool isNew)
    {
        var r = CrmTriage.Rules(e.Subject, e.Body);
        var why = new List<string>(r.Why);
        var intent = r.Intent; var p = r.Priority; var mood = r.Mood;
        if (ai?.Intent != null && ai.Intent != intent)
        {
            // The AI wins when it is sure, except that a complaint the rules caught stays an escalation.
            if (!(intent == "Escalation" && r.Priority >= 3)) { intent = ai.Intent; p = intent switch { "Escalation" => 3, "Cancellation" or "Reschedule" or "Booking" => 3, _ => 2 }; }
        }
        if (ai?.Urgency is { } u)
        {
            if (u == "low" && intent == "Enquiry" && p <= 2) p = 1;
            else p = Math.Max(p, u == "critical" ? 4 : u == "high" ? 3 : p);
        }
        if (ai?.Mood is { } m) mood = m;
        if (ai?.Intent != null || ai?.Urgency != null) why.Add("read by AI");

        // The booking the email talks about (reference / PNR), on a booking this agency bought or sold.
        Booking? bk = null;
        if (r.Reference is { } rf)
        {
            bk = await db.Bookings.AsNoTracking().Where(b => (b.SellerId == agency.Id || b.BuyerId == agency.Id) && (b.Reference == rf || b.SupplierReference == rf))
                .OrderByDescending(b => b.Id).FirstOrDefaultAsync();
            if (bk != null) { lead.RelatedBookingId = bk.Id; why.Add($"booking {bk.Reference}"); }
        }
        // Travel soon: within 72 h one step up; a cancellation / change / complaint within 24 h is Critical.
        var travel = bk?.TravelDate ?? lead.TravelDate;
        if (travel is { } t && t.Date >= DateTime.UtcNow.Date)
        {
            var hours = (t - DateTime.UtcNow).TotalHours;
            if (hours <= 24 && intent is "Cancellation" or "Reschedule" or "Escalation") { p = 4; why.Add("travels within a day"); }
            else if (hours <= 72) { p = Math.Min(4, p + 1); why.Add($"travels {t:dd MMM yyyy}"); }
        }
        if (mood == "upset" && intent != "Escalation") { p = Math.Min(4, Math.Max(p, 3)); why.Add("client upset"); }
        // VIP / repeat customer: the VIP label, or 2+ confirmed bookings for this email.
        var email = (lead.ContactEmail ?? "").ToLowerInvariant();
        var vip = (lead.Tags ?? "").Split(',').Any(x => x.Trim().Equals("VIP", StringComparison.OrdinalIgnoreCase));
        if (!vip && email.Length > 0)
            vip = await db.Bookings.CountAsync(b => (b.SellerId == agency.Id || b.BuyerId == agency.Id) && b.CustomerEmail == email && b.Status == BookingStatus.Confirmed) >= 2;
        if (vip && p < 4) { p++; why.Add("VIP / repeat customer"); }
        // A priority staff set for this sender is the least it gets.
        if (email.Length > 0 && (await SendersAsync(agency.Id)).TryGetValue(email, out var floor) && floor > p) { p = floor; why.Add($"sender set to {CrmTriage.PriorityName(floor)}"); }

        e.Intent = intent; e.Priority = p;
        var open = lead.Stage is not (CrmStage.Won or CrmStage.Lost);
        lead.Intent = intent; lead.Mood = mood;
        var before = lead.Priority;
        lead.Priority = isNew || !open ? p : Math.Max(lead.Priority, p);
        lead.TriageReason = Cut($"{intent} · {CrmTriage.PriorityName(p)}{(why.Count > 0 ? ": " + string.Join(", ", why) : "")}", 300);
        if (open) { var due = DateTime.UtcNow + FollowUp[Math.Clamp(p, 1, 4)]; if (lead.NextFollowUpAt == null || lead.NextFollowUpAt > due || isNew) lead.NextFollowUpAt = due; lead.FollowUpNotifiedAt = null; }

        // Auto-assign when nobody has it: escalations to a Manager login (else the owner), changes / cancellations to whoever has the booking's lead.
        if (lead.AssignedStaffId == null && string.IsNullOrWhiteSpace(lead.AssignedTo))
        {
            if (intent == "Escalation" || p >= 4)
            {
                var mgr = await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == agency.Id && s.Active && s.Role == StaffRole.Manager).OrderBy(s => s.Id).Select(s => new { s.Id, s.Name }).FirstOrDefaultAsync();
                if (mgr != null) { lead.AssignedStaffId = mgr.Id; lead.AssignedTo = mgr.Name; } else lead.AssignedTo = $"{agency.FirstName} {agency.LastName}".Trim();
            }
            else if (bk != null && intent is "Cancellation" or "Reschedule" or "Payment" or "Documents")
            {
                var owner = await db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == agency.Id && l.BookingId == bk.Id && (l.AssignedStaffId != null || l.AssignedTo != null))
                    .Select(l => new { l.AssignedStaffId, l.AssignedTo }).FirstOrDefaultAsync();
                if (owner != null) { lead.AssignedStaffId = owner.AssignedStaffId; lead.AssignedTo = owner.AssignedTo; }
            }
        }

        db.CrmActivities.Add(new CrmActivity { LeadId = lead.Id, Type = "System", Text = $"Email sorted: {lead.TriageReason}", ByName = "Marketplace4Travel" });

        // Alerts at once for Critical and for escalations (more than the normal new-email bell).
        if ((p >= 4 || intent == "Escalation") && (isNew || p > before || intent == "Escalation"))
        {
            var who = lead.ContactName ?? lead.ContactEmail ?? "A client";
            var title = intent == "Escalation" ? $"Client escalation ({CrmTriage.PriorityName(p)})" : $"{CrmTriage.PriorityName(p)} email: {intent}";
            var text = $"{who}: {e.Subject ?? lead.Title}. {lead.TriageReason}";
            await notify.NotifyAsync(agency.Id, "crm.urgent", title, text, $"/app/crm?lead={lead.Id}", email: true, whatsapp: true);
            var staff = await db.StaffMembers.AsNoTracking().Where(s => s.AgencyId == agency.Id && s.Active && (s.Role == StaffRole.Manager || s.Id == lead.AssignedStaffId))
                .Select(s => new { s.Name, s.Email, s.Phone }).ToListAsync();
            foreach (var s in staff)
            {
                var body = $"{agency.AgencyName}: {text}";
                if (!string.IsNullOrWhiteSpace(s.Phone)) queue.Enqueue(new OutgoingMessage("whatsapp", s.Phone, title, body));
                if (!string.IsNullOrWhiteSpace(s.Email)) queue.Enqueue(new OutgoingMessage("email", s.Email, $"{title} | {agency.AgencyName}", $"Hello {s.Name},\n\n{body}\n\nOpen the CRM: log in to Marketplace4Travel → CRM → Urgent.", null, false, agency.Id));
            }
        }
        return new(intent, p, mood, why, r.Reference);
    }

    /// <summary>Staff correct the type / priority by hand; remember = this sender's emails get at least this priority from now on.</summary>
    public async Task SetAsync(int agencyId, int leadId, string? intent, int? priority, bool remember, string by)
    {
        var l = await db.CrmLeads.FirstOrDefaultAsync(x => x.Id == leadId && x.OwnerId == agencyId) ?? throw new AppException("Not found", 404);
        if (intent != null && !CrmTriage.Intents.Contains(intent)) throw new AppException("Unknown type.");
        if (priority is < 1 or > 4) throw new AppException("Priority is 1 (low) to 4 (critical).");
        var parts = new List<string>();
        if (intent != null && intent != l.Intent) { l.Intent = intent; parts.Add(intent); }
        if (priority != null && priority != l.Priority) { l.Priority = priority.Value; parts.Add(CrmTriage.PriorityName(priority.Value)); }
        if (parts.Count > 0)
        {
            l.TriageReason = Cut($"{l.Intent ?? "Enquiry"} · {CrmTriage.PriorityName(l.Priority)}: set by {by}", 300);
            db.CrmActivities.Add(new CrmActivity { LeadId = l.Id, Type = "System", Text = $"Sorting changed to {string.Join(" · ", parts)} by {by}.", ByName = by });
        }
        if (remember && !string.IsNullOrWhiteSpace(l.ContactEmail)) await RememberAsync(agencyId, l.ContactEmail.ToLowerInvariant(), l.Priority);
        await db.SaveChangesAsync();
    }

    private static string Cut(string s, int n) => s.Length <= n ? s : s[..n];
}
