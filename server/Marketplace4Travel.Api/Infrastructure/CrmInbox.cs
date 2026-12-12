using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

// CRM inbox, labels, spam and analytics (owner, 27 Nov 2026: "CRM how set a lead continue .. like inboxes or labels .. delete spam mail ..
// report CRM usage level and SLA level .. some reports for CRM .. analytical view and dashboard way"; chose Inbox + labels, Spam folder + block
// sender, reports for the agency + MP4 admin).

public record CrmLabel(string Name, string Color);
/// <summary>Per agency (SiteSettings crm.inbox.{id}): coloured labels, blocked senders ("name@x.com" or "@x.com"), automatic spam guess, days spam is kept.</summary>
public record CrmInboxSettings(List<CrmLabel> Labels, List<string> Blocked, bool AutoSpam = true, int SpamDays = 30);
public record CrmLabelsSave(List<CrmLabel> Labels, Dictionary<string, string>? Renames = null);
public record CrmSpamSettingsSave(bool AutoSpam, int SpamDays, List<string> Blocked);
public record CrmLabelCount(string Name, string Color, int Count);
public record CrmFoldersDto(Dictionary<string, int> Counts, List<CrmLabelCount> Labels, CrmInboxSettings Settings, bool CanManage);
/// <summary>Bulk actions: read, unread, star, unstar, spam, notspam, archive, unarchive, label, unlabel, delete. Block: none / sender / domain (with spam).</summary>
public record CrmBulkRequest(List<int> Ids, string Action, string? Label = null, string? Block = null);
public record CrmBulkResult(int Done, int Skipped, string Message);
public record CrmMergeRequest(int IntoId);
public record CrmMoveEmailRequest(int? ToLeadId);

// ---- Analytics ----
public record CrmTrendPoint(string Label, DateTime Start, int NewLeads, int Won, int Lost, int Actions);
public record CrmFunnelStep(string Stage, int Count, double Pct);
public record CrmPersonUsage(int Id, string Name, string Role, bool Active, int Actions, int Activities, Dictionary<string, int> ByType, int LeadsAdded, int StageMoves, int ActiveDays,
    int AssignedOpen, int Won, Dictionary<string, decimal> WonValue, double ActionsPerWeek, string UsageLevel,
    int FirstOnTime, int FirstLate, int FollowOnTime, int FollowLate, int OpenOverdue, double? FirstOnTimePct, double? FollowOnTimePct, double? SlaPct, string SlaLevel);
public record CrmAnalyticsDto(int Days, string Zone, string Agency,
    int Leads, int Open, int Won, int Lost, double Conversion, Dictionary<string, decimal> WonValue, Dictionary<string, decimal> PipelineValue,
    double? AvgFirstReplyHours, double? MedianFirstReplyHours, int OverdueNow, int DueToday, int Unread, int Spam, int Emails,
    double? FirstOnTimePct, double? FollowOnTimePct, double? SlaPct, string SlaLevel, string UsageLevel, double ActionsPerWeek, int ActivePeople, int People,
    int FirstTargetMins, int FollowGraceMins, bool StaffSlaOn,
    List<CrmTrendPoint> Trend, string TrendBy, List<CrmFunnelStep> Funnel, List<CrmCountDto> BySource, List<CrmCountDto> ByKind, List<CrmCountDto> ByLabel,
    Dictionary<string, int> LostReasons, Dictionary<string, int> ActivityTypes, int[][] Heat, List<CrmPersonUsage> PeopleRows, bool OnlyMe);
public record CrmUsageRow(int AgencyId, string Agency, string Plan, int Leads, int Open, int Won, double Conversion, int Emails, int Actions, int ActivePeople, int People,
    double ActionsPerWeek, string UsageLevel, double? FirstOnTimePct, double? FollowOnTimePct, double? SlaPct, string SlaLevel, int OverdueNow, DateTime? LastUsed);
public record CrmUsageDto(int Days, List<CrmUsageRow> Rows, Dictionary<string, int> ByUsage, Dictionary<string, int> BySla, int Agencies, int Leads, int Actions);

public static class CrmInbox
{
    public static string Key(int ownerId) => $"crm.inbox.{ownerId}";
    public static readonly string[] Colors = ["red", "orange", "amber", "lime", "green", "teal", "sky", "blue", "violet", "pink", "slate"];
    public static readonly List<CrmLabel> DefaultLabels = [new("Hot", "red"), new("Honeymoon", "pink"), new("Family", "blue"), new("Group", "teal"), new("Corporate", "slate"), new("Follow later", "amber")];

    public static async Task<CrmInboxSettings> SettingsAsync(AppDbContext db, int ownerId)
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key(ownerId)).Select(x => x.Value).FirstOrDefaultAsync();
        CrmInboxSettings? s = null;
        try { s = v != null ? Json.Deserialize<CrmInboxSettings>(v) : null; } catch { }
        return s == null ? new CrmInboxSettings(DefaultLabels, []) : s with { Labels = s.Labels ?? [], Blocked = s.Blocked ?? [] };
    }

    public static async Task SaveAsync(AppDbContext db, int ownerId, CrmInboxSettings s)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Key(ownerId));
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Key(ownerId) });
        row.Value = Json.Serialize(s);
        await db.SaveChangesAsync();
    }

    /// <summary>"Blocked sender" when the address (or its domain, "@x.com") is on the agency's block list.</summary>
    public static string? Blocked(CrmInboxSettings s, string? email)
    {
        var e = email?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(e) || s.Blocked.Count == 0) return null;
        return s.Blocked.Any(b => b.StartsWith('@') ? e.EndsWith(b, StringComparison.OrdinalIgnoreCase) : e.Equals(b, StringComparison.OrdinalIgnoreCase)) ? "Blocked sender" : null;
    }

    private static readonly Regex NoReply = new(@"^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|newsletter|news|marketing|promo(tions)?|offers|notifications?|bounce|deals)[^@]*@", RegexOptions.IgnoreCase);
    private static readonly Regex SpamWords = new(@"\b(lottery|you have won|claim your prize|bitcoin|crypto ?currency|casino|viagra|seo (services|expert)|backlinks?|guest post|web ?design services|loan approved|work from home and earn|increase your (sales|traffic)|rank (your website|on google))\b", RegexOptions.IgnoreCase);

    /// <summary>The automatic spam guess for a new email (agency switch, on by default): bulk / newsletter headers, no-reply or marketing senders, an unsubscribe link, typical spam phrases.</summary>
    public static string? Guess(string? email, string? subject, string? body, bool bulk)
    {
        if (bulk) return "Newsletter / bulk mail";
        if (email != null && NoReply.IsMatch(email)) return "Sent from a no-reply or marketing address";
        var text = $"{subject}\n{body}";
        if (SpamWords.IsMatch(text)) return "Looks like spam";
        if (Regex.IsMatch(body ?? "", @"\bunsubscribe\b", RegexOptions.IgnoreCase)) return "Has an unsubscribe link (mailing)";
        return null;
    }

    /// <summary>Spam older than the agency's spam days is deleted for good (runs with the hourly CRM clean-up).</summary>
    public static async Task<int> EmptyOldSpamAsync(AppDbContext db, int? onlyOwner, DateTime now)
    {
        var owners = await db.CrmLeads.AsNoTracking().Where(l => l.SpamAt != null && l.SpamAt < now.AddDays(-7) && (onlyOwner == null || l.OwnerId == onlyOwner)).Select(l => l.OwnerId).Distinct().ToListAsync();
        var n = 0;
        foreach (var o in owners)
        {
            var days = Math.Clamp((await SettingsAsync(db, o)).SpamDays, 7, 90);
            var ids = await db.CrmLeads.Where(l => l.OwnerId == o && l.SpamAt != null && l.SpamAt < now.AddDays(-days) && l.BookingId == null && l.ChannelOrderId == null).Select(l => l.Id).Take(5000).ToListAsync();
            n += await DeleteLeadsAsync(db, ids);
        }
        return n;
    }

    public static async Task<int> DeleteLeadsAsync(AppDbContext db, List<int> ids)
    {
        if (ids.Count == 0) return 0;
        db.CrmActivities.RemoveRange(db.CrmActivities.Where(a => ids.Contains(a.LeadId)));
        db.CrmEmails.RemoveRange(db.CrmEmails.Where(e => e.LeadId != null && ids.Contains(e.LeadId.Value)));
        db.CrmLeads.RemoveRange(db.CrmLeads.Where(l => ids.Contains(l.Id)));
        await db.SaveChangesAsync();
        return ids.Count;
    }

    public static List<string> TagsOf(CrmLead l) => (l.Tags ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
    /// <summary>Only leads that aren't a booking or an order can be spam: those are real business between agencies.</summary>
    public static bool CanSpam(CrmLead l) => l.BookingId == null && l.ChannelOrderId == null;
}

public class CrmInboxService(AppDbContext db, CrmService crm)
{
    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    private void Log(int leadId, string text, string by) => db.CrmActivities.Add(new CrmActivity { LeadId = leadId, Type = "System", Text = text.Length > 2000 ? text[..2000] : text, ByName = by });

    public async Task<CrmFoldersDto> FoldersAsync(int ownerId, int? staffId, bool canManage)
    {
        var now = DateTime.UtcNow;
        var all = db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == ownerId && l.SpamAt == null && l.ArchivedAt == null);
        var ownerName = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => u.FirstName + " " + u.LastName).FirstAsync();
        ownerName = ownerName.Trim();
        var counts = new Dictionary<string, int>
        {
            ["all"] = await all.CountAsync(),
            ["open"] = await all.CountAsync(l => l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost),
            ["unread"] = await all.CountAsync(l => l.UnreadAt != null),
            ["mine"] = staffId != null ? await all.CountAsync(l => l.AssignedStaffId == staffId) : await all.CountAsync(l => l.AssignedStaffId == null && l.AssignedTo == ownerName),
            ["due"] = await all.CountAsync(l => l.NextFollowUpAt != null && l.NextFollowUpAt < now.AddDays(1) && l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost),
            ["email"] = await all.CountAsync(l => l.Kind == CrmKind.Email),
            ["website"] = await all.CountAsync(l => l.Kind == CrmKind.Website),
            ["starred"] = await all.CountAsync(l => l.StarredAt != null),
            ["urgent"] = await all.CountAsync(l => l.Priority >= 3 && l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost),
            ["spam"] = await db.CrmLeads.CountAsync(l => l.OwnerId == ownerId && l.SpamAt != null),
            ["archive"] = await db.CrmLeads.CountAsync(l => l.OwnerId == ownerId && l.SpamAt == null && l.ArchivedAt != null),
        };
        var s = await CrmInbox.SettingsAsync(db, ownerId);
        var tags = (await all.Where(l => l.Tags != null && l.Tags != "").Select(l => l.Tags!).ToListAsync())
            .SelectMany(t => t.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)).GroupBy(t => t, StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.Count(), StringComparer.OrdinalIgnoreCase);
        var labels = s.Labels.Select(l => new CrmLabelCount(l.Name, l.Color, tags.GetValueOrDefault(l.Name))).ToList();
        // Tags typed before labels existed show as grey labels.
        labels.AddRange(tags.Where(t => !s.Labels.Any(l => l.Name.Equals(t.Key, StringComparison.OrdinalIgnoreCase))).OrderByDescending(t => t.Value).Take(20).Select(t => new CrmLabelCount(t.Key, "gray", t.Value)));
        return new CrmFoldersDto(counts, labels, s, canManage);
    }

    public async Task<CrmInboxSettings> SaveLabelsAsync(int ownerId, CrmLabelsSave r)
    {
        var s = await CrmInbox.SettingsAsync(db, ownerId);
        var list = new List<CrmLabel>();
        foreach (var l in r.Labels ?? [])
        {
            var name = C(l.Name?.Replace(",", " "), 30);
            if (name == null || list.Any(x => x.Name.Equals(name, StringComparison.OrdinalIgnoreCase))) continue;
            list.Add(new CrmLabel(name, CrmInbox.Colors.Contains(l.Color) ? l.Color : "slate"));
        }
        if (list.Count > 30) throw new AppException("Up to 30 labels.");
        // Renamed labels follow on the leads; removed labels come off the leads.
        var renames = (r.Renames ?? []).Where(kv => !string.IsNullOrWhiteSpace(kv.Key) && !string.IsNullOrWhiteSpace(kv.Value)).ToDictionary(kv => kv.Key.Trim(), kv => C(kv.Value.Replace(",", " "), 30)!, StringComparer.OrdinalIgnoreCase);
        var removed = s.Labels.Where(o => !list.Any(n => n.Name.Equals(o.Name, StringComparison.OrdinalIgnoreCase)) && !renames.ContainsKey(o.Name)).Select(o => o.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (renames.Count > 0 || removed.Count > 0)
        {
            var leads = await db.CrmLeads.Where(l => l.OwnerId == ownerId && l.Tags != null && l.Tags != "").ToListAsync();
            foreach (var l in leads)
            {
                var t = CrmInbox.TagsOf(l);
                var n = t.Where(x => !removed.Contains(x)).Select(x => renames.TryGetValue(x, out var to) ? to : x).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                if (!n.SequenceEqual(t)) l.Tags = n.Count == 0 ? null : string.Join(",", n);
            }
        }
        var ns = s with { Labels = list };
        await CrmInbox.SaveAsync(db, ownerId, ns);
        return ns;
    }

    public async Task<CrmInboxSettings> SaveSpamAsync(int ownerId, CrmSpamSettingsSave r)
    {
        var s = await CrmInbox.SettingsAsync(db, ownerId);
        if (r.SpamDays is < 7 or > 90) throw new AppException("Keep spam 7 to 90 days.");
        var blocked = new List<string>();
        foreach (var b in r.Blocked ?? [])
        {
            var x = b.Trim().ToLowerInvariant();
            if (x.Length == 0) continue;
            if (!Regex.IsMatch(x, @"^([a-z0-9._%+-]+)?@[a-z0-9.-]+\.[a-z]{2,}$")) throw new AppException($"\"{b}\" is not an email address or a domain like @example.com.");
            if (!blocked.Contains(x)) blocked.Add(x);
        }
        if (blocked.Count > 500) throw new AppException("Up to 500 blocked senders.");
        var ns = s with { AutoSpam = r.AutoSpam, SpamDays = r.SpamDays, Blocked = blocked };
        await CrmInbox.SaveAsync(db, ownerId, ns);
        return ns;
    }

    public async Task<CrmBulkResult> BulkAsync(int ownerId, CrmBulkRequest r, string by, bool canDelete)
    {
        var ids = (r.Ids ?? []).Distinct().Take(500).ToList();
        if (ids.Count == 0) throw new AppException("Choose at least one lead.");
        var leads = await db.CrmLeads.Where(l => l.OwnerId == ownerId && ids.Contains(l.Id)).ToListAsync();
        if (leads.Count == 0) throw new AppException("Not found", 404);
        var now = DateTime.UtcNow; int done = 0, skipped = 0;
        var label = C(r.Label?.Replace(",", " "), 30);
        CrmInboxSettings? s = null;
        var toDelete = new List<int>();
        foreach (var l in leads)
        {
            var ok = true;
            switch (r.Action)
            {
                case "read": l.UnreadAt = null; break;
                case "unread": l.UnreadAt = now; break;
                case "star": l.StarredAt ??= now; break;
                case "unstar": l.StarredAt = null; break;
                case "spam":
                    if (!CrmInbox.CanSpam(l)) { ok = false; break; }
                    if (l.SpamAt == null) { l.SpamAt = now; l.SpamReason = "Reported by " + by; l.NextFollowUpAt = null; l.UnreadAt = null; Log(l.Id, "Reported as spam.", by); }
                    if (r.Block is "sender" or "domain" && l.ContactEmail?.Contains('@') == true)
                    {
                        s ??= await CrmInbox.SettingsAsync(db, ownerId);
                        var key = r.Block == "domain" ? "@" + l.ContactEmail.Split('@')[1].ToLowerInvariant() : l.ContactEmail.ToLowerInvariant();
                        if (Free.Contains(key)) throw new AppException($"{key} is a free email service: block the sender, not the whole domain.");
                        if (!s.Blocked.Contains(key)) s = s with { Blocked = [.. s.Blocked, key] };
                    }
                    break;
                case "notspam":
                    if (l.SpamAt == null) { ok = false; break; }
                    l.SpamAt = null; l.SpamReason = null; l.UnreadAt = now;
                    if (l.ContactEmail?.Contains('@') == true)
                    {
                        s ??= await CrmInbox.SettingsAsync(db, ownerId);
                        var e = l.ContactEmail.ToLowerInvariant();
                        if (s.Blocked.Contains(e)) s = s with { Blocked = s.Blocked.Where(b => b != e).ToList() };
                    }
                    Log(l.Id, "Marked as not spam: back in the inbox.", by);
                    break;
                case "archive":
                    if (l.Stage is not (CrmStage.Won or CrmStage.Lost) || l.ArchivedAt != null) { ok = false; break; }
                    l.ArchivedAt = now; Log(l.Id, "Moved to the archive.", by); break;
                case "unarchive":
                    if (l.ArchivedAt == null) { ok = false; break; }
                    l.ArchivedAt = null; Log(l.Id, "Restored from the archive.", by); break;
                case "label" or "unlabel":
                    if (label == null) throw new AppException("Choose a label.");
                    var t = CrmInbox.TagsOf(l);
                    var has = t.Any(x => x.Equals(label, StringComparison.OrdinalIgnoreCase));
                    if (r.Action == "label" && !has) { if (t.Count >= 10) { ok = false; break; } t.Add(label); }
                    else if (r.Action == "unlabel" && has) t = t.Where(x => !x.Equals(label, StringComparison.OrdinalIgnoreCase)).ToList();
                    else { ok = false; break; }
                    l.Tags = t.Count == 0 ? null : string.Join(",", t);
                    break;
                case "delete":
                    if (!canDelete) throw new AppException("Only the agency owner or a Manager can delete leads.", 403);
                    if (l.Kind is not (CrmKind.Manual or CrmKind.Email) && !(l.SpamAt != null && CrmInbox.CanSpam(l))) { ok = false; break; }
                    toDelete.Add(l.Id); break;
                default: throw new AppException("Unknown action.");
            }
            if (ok) done++; else skipped++;
        }
        await db.SaveChangesAsync();
        if (s != null) await CrmInbox.SaveAsync(db, ownerId, s);
        if (toDelete.Count > 0) await CrmInbox.DeleteLeadsAsync(db, toDelete);
        var word = r.Action switch
        {
            "read" => "Marked read", "unread" => "Marked unread", "star" => "Starred", "unstar" => "Star removed", "spam" => "Moved to Spam", "notspam" => "Back in the inbox",
            "archive" => "Archived", "unarchive" => "Restored", "label" => $"Label \"{label}\" added", "unlabel" => $"Label \"{label}\" removed", "delete" => "Deleted", _ => "Done",
        };
        var why = r.Action switch
        {
            "spam" => " (bookings and orders can't be spam)", "archive" => " (only won / lost leads go to the archive)", "delete" => " (only your own, email or spam leads)", "label" => " (already had it, or 10 labels)", _ => "",
        };
        var blockNote = r.Action == "spam" && r.Block is "sender" or "domain" ? $" New emails from that {(r.Block == "domain" ? "domain" : "sender")} go straight to Spam." : "";
        return new CrmBulkResult(done, skipped, $"{word}: {done}{(skipped > 0 ? $", {skipped} skipped{why}" : "")}.{blockNote}");
    }

    private static readonly HashSet<string> Free = ["@gmail.com", "@yahoo.com", "@yahoo.co.in", "@outlook.com", "@hotmail.com", "@live.com", "@icloud.com", "@rediffmail.com", "@aol.com", "@proton.me", "@protonmail.com", "@zoho.com", "@ymail.com", "@msn.com"];

    /// <summary>Merge: the conversation, notes and emails of one lead move into another (the same customer wrote twice); the first lead is removed.</summary>
    public async Task<CrmLeadDetailDto> MergeAsync(int ownerId, int fromId, int intoId, string by)
    {
        if (fromId == intoId) throw new AppException("Choose another lead to merge into.");
        var from = await db.CrmLeads.FirstOrDefaultAsync(l => l.Id == fromId && l.OwnerId == ownerId) ?? throw new AppException("Not found", 404);
        var into = await db.CrmLeads.FirstOrDefaultAsync(l => l.Id == intoId && l.OwnerId == ownerId) ?? throw new AppException("The lead to merge into was not found.", 404);
        if (!CrmInbox.CanSpam(from)) throw new AppException("A lead linked to a booking or order can't be merged away. Merge the other lead into this one instead.");
        await db.CrmActivities.Where(a => a.LeadId == fromId).ExecuteUpdateAsync(x => x.SetProperty(a => a.LeadId, intoId));
        await db.CrmEmails.Where(e => e.LeadId == fromId).ExecuteUpdateAsync(x => x.SetProperty(e => e.LeadId, (int?)intoId));
        into.ContactName ??= from.ContactName; into.ContactPhone ??= from.ContactPhone; into.ContactEmail ??= from.ContactEmail; into.Company ??= from.Company;
        into.Destination ??= from.Destination; into.TravelDate ??= from.TravelDate; into.Pax ??= from.Pax; into.Value ??= from.Value;
        var tags = CrmInbox.TagsOf(into).Concat(CrmInbox.TagsOf(from)).Distinct(StringComparer.OrdinalIgnoreCase).Take(10).ToList();
        into.Tags = tags.Count == 0 ? null : string.Join(",", tags);
        if (from.Notes != null && into.Notes != from.Notes) into.Notes = C($"{into.Notes}\n{from.Notes}".Trim(), 2000);
        if (from.FirstResponseAt != null && (into.FirstResponseAt == null || from.FirstResponseAt < into.FirstResponseAt)) into.FirstResponseAt = from.FirstResponseAt;
        if (from.CreatedAt < into.CreatedAt && CrmInbox.CanSpam(into)) into.CreatedAt = from.CreatedAt;
        into.StarredAt ??= from.StarredAt;
        if (from.UnreadAt != null) into.UnreadAt = from.UnreadAt;
        into.LastActivityAt = DateTime.UtcNow;
        Log(intoId, $"Merged lead #{from.Id} \"{from.Title}\" into this one (its notes, calls and emails are here now).", by);
        db.CrmLeads.Remove(from);
        await db.SaveChangesAsync();
        return await crm.GetAsync(ownerId, intoId);
    }

    /// <summary>Move one email to the lead it belongs to (or a new lead): the conversation continues on the right lead.</summary>
    public async Task<CrmLeadDetailDto> MoveEmailAsync(int ownerId, int emailId, int? toLeadId, string by)
    {
        var e = await db.CrmEmails.FirstOrDefaultAsync(x => x.Id == emailId && x.OwnerId == ownerId) ?? throw new AppException("Email not found.", 404);
        if (toLeadId != null && toLeadId == e.LeadId) throw new AppException("The email is already on this lead.");
        CrmLead target;
        if (toLeadId is { } tid)
            target = await db.CrmLeads.FirstOrDefaultAsync(l => l.Id == tid && l.OwnerId == ownerId) ?? throw new AppException("Lead not found.", 404);
        else
        {
            var inbound = e.Direction == "In";
            var market = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => u.TradeCurrencies).FirstAsync();
            target = new CrmLead
            {
                OwnerId = ownerId, Kind = CrmKind.Email, Source = "Email", Title = C(e.Subject, 200) ?? "Email", ContactEmail = inbound ? e.FromAddress : e.ToAddress,
                ContactName = inbound ? C(e.FromName ?? e.FromAddress?.Split('@')[0], 120) : null, Currency = market.Split(',').FirstOrDefault()?.Trim() is { Length: 3 } c ? c : "INR",
                NextFollowUpAt = DateTime.UtcNow.AddHours(2), UnreadAt = DateTime.UtcNow,
            };
            db.CrmLeads.Add(target); await db.SaveChangesAsync();
        }
        var fromLead = e.LeadId;
        e.LeadId = target.Id;
        db.CrmActivities.Add(new CrmActivity { LeadId = target.Id, Type = "Email", Text = C($"Email {(e.Direction == "In" ? $"from {e.FromName ?? e.FromAddress}" : $"sent to {e.ToAddress}")}: {e.Subject}\n{e.Body}", 2000)!, ByName = by });
        Log(target.Id, $"Email \"{e.Subject}\" moved here{(fromLead != null ? $" from lead #{fromLead}" : "")}.", by);
        if (fromLead != null) Log(fromLead.Value, $"Email \"{e.Subject}\" moved to lead #{target.Id}.", by);
        target.LastActivityAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await crm.GetAsync(ownerId, target.Id);
    }
}

public class CrmAnalyticsService(AppDbContext db, StaffSlaService sla)
{
    public static string UsageLevel(double perWeek) => perWeek >= 25 ? "High" : perWeek >= 8 ? "Medium" : perWeek > 0 ? "Low" : "Not using";
    public static string SlaLevel(double? pct) => pct == null ? "No data" : pct >= 90 ? "Excellent" : pct >= 75 ? "Good" : pct >= 50 ? "Fair" : "Poor";
    private static double? Pct(int a, int total) => total == 0 ? null : Math.Round(100.0 * a / total, 1);
    private static readonly string[] Lead = ["CrmLead", "CrmActivity"];

    private sealed record Act(DateTime At, int? Staff, string Type, string Action, string? ActType, bool StageMove);

    private async Task<List<Act>> ActionsAsync(int ownerId, DateTime since)
    {
        var rows = await db.AuditLogs.AsNoTracking().Where(a => a.ActorUserId == ownerId && a.At >= since && a.EntityType != null && Lead.Contains(a.EntityType))
            .Select(a => new { a.At, a.ActorStaffId, a.EntityType, a.Action, a.ChangesJson }).ToListAsync();
        return rows.Select(a =>
        {
            string? type = null; var stage = false;
            if (a.EntityType == "CrmActivity" && a.Action.EndsWith(".created")) type = Field(a.ChangesJson, "Type");
            if (a.EntityType == "CrmLead" && a.ChangesJson.Contains("\"Stage\"")) stage = true;
            return new Act(a.At, a.ActorStaffId, a.EntityType!, a.Action, type, stage);
        }).ToList();
    }

    private static string? Field(string json, string field)
    {
        try
        {
            if (JsonNode.Parse(json) is JsonArray arr)
                foreach (var n in arr)
                    if (n?["field"]?.GetValue<string>() == field) return n["new"]?.GetValue<string>();
        }
        catch { }
        return null;
    }

    public async Task<CrmAnalyticsDto> AnalyticsAsync(int ownerId, int days, int? viewerStaff = null, bool onlyMe = false)
    {
        days = Math.Clamp(days, 7, 365);
        var now = DateTime.UtcNow; var since = now.AddDays(-days);
        var zone = await AgencyTime.WorkZoneAsync(db, ownerId, viewerStaff);
        var tz = AgencyTime.Info(zone);
        DateTime Local(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz);
        var agency = await db.Users.AsNoTracking().Where(u => u.Id == ownerId).Select(u => u.AgencyName).FirstAsync();

        var all = db.CrmLeads.AsNoTracking().Where(l => l.OwnerId == ownerId && l.SpamAt == null);
        var rows = await all.Where(l => l.CreatedAt >= since).ToListAsync();
        var open = await all.Where(l => l.Stage != CrmStage.Won && l.Stage != CrmStage.Lost).Select(l => new { l.Value, l.Currency, l.NextFollowUpAt, l.UnreadAt, l.AssignedStaffId, l.AssignedTo, l.ArchivedAt }).ToListAsync();
        var closedIn = await all.Where(l => l.ClosedAt >= since).Select(l => new { l.ClosedAt, l.Stage, l.Value, l.Currency, l.AssignedStaffId, l.AssignedTo }).ToListAsync();
        var spam = await db.CrmLeads.CountAsync(l => l.OwnerId == ownerId && l.SpamAt != null);
        var emails = await db.CrmEmails.CountAsync(e => e.OwnerId == ownerId && e.Direction == "In" && e.At >= since);
        var endToday = AgencyTime.EndOfTodayUtc(zone, now);

        var won = rows.Count(l => l.Stage == CrmStage.Won); var lost = rows.Count(l => l.Stage == CrmStage.Lost);
        var reply = rows.Where(l => l.Kind != CrmKind.Outgoing && l.FirstResponseAt != null).Select(l => (l.FirstResponseAt!.Value - l.CreatedAt).TotalHours).Where(h => h >= 0).OrderBy(h => h).ToList();

        // Trend: by day up to 92 days, else by week (Monday).
        var byWeek = days > 92;
        var acts = await ActionsAsync(ownerId, since);
        DateTime Bucket(DateTime utc) { var d = Local(utc).Date; return byWeek ? d.AddDays(-(((int)d.DayOfWeek + 6) % 7)) : d; }
        var first = Bucket(since); var last = Bucket(now);
        var trend = new List<CrmTrendPoint>();
        var nl = rows.GroupBy(l => Bucket(l.CreatedAt)).ToDictionary(g => g.Key, g => g.Count());
        var wn = closedIn.Where(l => l.Stage == CrmStage.Won).GroupBy(l => Bucket(l.ClosedAt!.Value)).ToDictionary(g => g.Key, g => g.Count());
        var ls = closedIn.Where(l => l.Stage == CrmStage.Lost).GroupBy(l => Bucket(l.ClosedAt!.Value)).ToDictionary(g => g.Key, g => g.Count());
        var ac = acts.GroupBy(a => Bucket(a.At)).ToDictionary(g => g.Key, g => g.Count());
        for (var d = first; d <= last; d = d.AddDays(byWeek ? 7 : 1))
            trend.Add(new CrmTrendPoint(d.ToString(byWeek ? "dd MMM" : "dd MMM", CultureInfo.InvariantCulture), d, nl.GetValueOrDefault(d), wn.GetValueOrDefault(d), ls.GetValueOrDefault(d), ac.GetValueOrDefault(d)));

        // Funnel: the furthest stage each lead reached (stage history from the lead's activity log).
        var ids = rows.Select(l => l.Id).ToList();
        var hist = ids.Count == 0 ? [] : await db.CrmActivities.AsNoTracking().Where(a => ids.Contains(a.LeadId) && a.Type == "Stage").Select(a => new { a.LeadId, a.Text }).ToListAsync();
        var reached = rows.ToDictionary(l => l.Id, l => new HashSet<CrmStage> { CrmStage.New, l.Stage });
        foreach (var h in hist)
            foreach (var st in Enum.GetValues<CrmStage>())
                if (h.Text.Contains($"→ {st}")) reached[h.LeadId].Add(st);
        foreach (var l in rows) if (l.FirstResponseAt != null) reached[l.Id].Add(CrmStage.Contacted);
        int Reached(CrmStage s) => rows.Count(l => reached[l.Id].Contains(s) || (s < CrmStage.Won && reached[l.Id].Any(x => x > s && x != CrmStage.Lost)));
        var funnel = new[] { CrmStage.New, CrmStage.Contacted, CrmStage.Quoted, CrmStage.Negotiating, CrmStage.Won }
            .Select(s => { var c = Reached(s); return new CrmFunnelStep(s.ToString(), c, rows.Count == 0 ? 0 : Math.Round(100.0 * c / rows.Count, 1)); }).ToList();

        List<CrmCountDto> Group(IEnumerable<(string Key, CrmLead L)> xs) => xs.GroupBy(x => x.Key).Select(g => new CrmCountDto(g.Key, g.Count(), g.Count(x => x.L.Stage == CrmStage.Won), g.Count(x => x.L.Stage == CrmStage.Lost),
            g.Where(x => x.L.Stage == CrmStage.Won).Sum(x => x.L.Value ?? 0))).OrderByDescending(x => x.Leads).ToList();
        var byLabel = Group(rows.SelectMany(l => CrmInbox.TagsOf(l).Select(t => (t, l))));
        var heat = Enumerable.Range(0, 7).Select(_ => new int[24]).ToArray();
        foreach (var l in rows) { var t = Local(l.CreatedAt); heat[((int)t.DayOfWeek + 6) % 7][t.Hour]++; }

        // SLA (first contact + follow-ups) per person, with the agency's Staff SLA targets.
        var (items, people, firstMins, graceMins) = await sla.CrmItemsAsync(ownerId, since, now.AddMinutes(1), now);
        var slaOn = (await sla.SettingsAsync(ownerId)) is { Enabled: true, CrmOn: true };
        int Cnt(IEnumerable<StaffSlaService.CrmSlaItem> xs, string measure, string state) => xs.Count(i => i.Measure == measure && i.State == state);

        var weeks = Math.Max(1.0, days / 7.0);
        var staffNames = people.ToDictionary(p => p.Id, p => p);
        var ownerName = staffNames.TryGetValue(StaffSlaService.Owner, out var on) ? on.Name.Replace(" (owner)", "") : agency;
        int PersonOf(int? staffId, string? typed) => staffId ?? (typed == null ? StaffSlaService.Team : typed == ownerName ? StaffSlaService.Owner : StaffSlaService.Team);
        var personRows = new List<CrmPersonUsage>();
        foreach (var p in people.Where(p => p.Id != StaffSlaService.Team || items.Any(i => i.Person == StaffSlaService.Team)))
        {
            var pa = p.Id == StaffSlaService.Team ? [] : acts.Where(a => (a.Staff ?? StaffSlaService.Owner) == p.Id).ToList();
            var activities = pa.Where(a => a.ActType != null && CrmService.Types.Contains(a.ActType)).ToList();
            var pi = items.Where(i => i.Person == p.Id).ToList();
            int fo = Cnt(pi, "crm-first", "ontime"), fl = Cnt(pi, "crm-first", "late") + Cnt(pi, "crm-first", "overdue");
            int uo = Cnt(pi, "crm-follow", "ontime"), ul = Cnt(pi, "crm-follow", "late") + Cnt(pi, "crm-follow", "overdue");
            var wonRows = closedIn.Where(l => l.Stage == CrmStage.Won && PersonOf(l.AssignedStaffId, l.AssignedTo) == p.Id).ToList();
            if (p.Id > 0 && !p.Active && pa.Count == 0 && pi.Count == 0 && wonRows.Count == 0) continue;
            var perWeek = Math.Round(pa.Count / weeks, 1);
            var slaPct = Pct(fo + uo, fo + fl + uo + ul);
            personRows.Add(new CrmPersonUsage(p.Id, p.Name, p.Role, p.Active, pa.Count, activities.Count,
                activities.GroupBy(a => a.ActType!).ToDictionary(g => g.Key, g => g.Count()), pa.Count(a => a.Type == "CrmLead" && a.Action.EndsWith(".created")), pa.Count(a => a.StageMove),
                pa.Select(a => Local(a.At).Date).Distinct().Count(),
                open.Count(l => l.ArchivedAt == null && PersonOf(l.AssignedStaffId, l.AssignedTo) == p.Id), wonRows.Count,
                wonRows.GroupBy(l => l.Currency).ToDictionary(g => g.Key, g => g.Sum(l => l.Value ?? 0)), perWeek, p.Id == StaffSlaService.Team ? "—" : UsageLevel(perWeek),
                fo, fl, uo, ul, pi.Count(i => i.State == "overdue"), Pct(fo, fo + fl), Pct(uo, uo + ul), slaPct, SlaLevel(slaPct)));
        }
        int tfo = Cnt(items, "crm-first", "ontime"), tfl = Cnt(items, "crm-first", "late") + Cnt(items, "crm-first", "overdue");
        int tuo = Cnt(items, "crm-follow", "ontime"), tul = Cnt(items, "crm-follow", "late") + Cnt(items, "crm-follow", "overdue");
        var totalSla = Pct(tfo + tuo, tfo + tfl + tuo + tul);
        var realPeople = personRows.Where(p => p.Id >= 0 && p.Active).ToList();
        var activePeople = personRows.Count(p => p.Id >= 0 && p.Actions > 0);
        var perWeekAll = Math.Round(acts.Count / weeks / Math.Max(1, realPeople.Count), 1);
        var shown = onlyMe ? personRows.Where(p => p.Id == (viewerStaff ?? StaffSlaService.Owner)).ToList() : personRows.OrderByDescending(p => p.Actions).ToList();

        return new CrmAnalyticsDto(days, zone, agency, rows.Count, rows.Count(l => l.Stage is not (CrmStage.Won or CrmStage.Lost)), won, lost,
            won + lost == 0 ? 0 : Math.Round(100.0 * won / (won + lost), 1),
            rows.Where(l => l.Stage == CrmStage.Won).GroupBy(l => l.Currency).ToDictionary(g => g.Key, g => g.Sum(l => l.Value ?? 0)),
            open.Where(l => l.ArchivedAt == null).GroupBy(l => l.Currency).ToDictionary(g => g.Key, g => g.Sum(l => l.Value ?? 0)),
            reply.Count == 0 ? null : Math.Round(reply.Average(), 1), reply.Count == 0 ? null : Math.Round(reply[reply.Count / 2], 1),
            open.Count(l => l.NextFollowUpAt != null && l.NextFollowUpAt < now), open.Count(l => l.NextFollowUpAt >= now && l.NextFollowUpAt < endToday),
            open.Count(l => l.UnreadAt != null), spam, emails,
            Pct(tfo, tfo + tfl), Pct(tuo, tuo + tul), totalSla, SlaLevel(totalSla), UsageLevel(perWeekAll), perWeekAll, activePeople, realPeople.Count,
            firstMins, graceMins, slaOn, trend, byWeek ? "week" : "day", funnel,
            Group(rows.Select(l => (l.Source, l))), Group(rows.Select(l => (l.Kind.ToString(), l))), byLabel,
            rows.Where(l => l.Stage == CrmStage.Lost).GroupBy(l => l.LostReason ?? "Not given").OrderByDescending(g => g.Count()).ToDictionary(g => g.Key, g => g.Count()),
            acts.Where(a => a.ActType != null && CrmService.Types.Contains(a.ActType)).GroupBy(a => a.ActType!).ToDictionary(g => g.Key, g => g.Count()),
            heat, shown, onlyMe);
    }

    /// <summary>MP4 admin: how much each agency uses the CRM and how well it keeps its CRM times (read only).</summary>
    public async Task<CrmUsageDto> UsageAsync(int days)
    {
        days = Math.Clamp(days, 7, 365);
        var now = DateTime.UtcNow; var since = now.AddDays(-days);
        var leadOwners = await db.CrmLeads.AsNoTracking().Where(l => l.SpamAt == null && (l.CreatedAt >= since || l.LastActivityAt >= since)).GroupBy(l => l.OwnerId).Select(g => new { g.Key, N = g.Count() }).ToListAsync();
        var actOwners = await db.AuditLogs.AsNoTracking().Where(a => a.At >= since && a.ActorUserId != null && a.EntityType != null && Lead.Contains(a.EntityType)).GroupBy(a => a.ActorUserId!.Value)
            .Select(g => new { g.Key, N = g.Count(), Last = g.Max(a => a.At) }).ToListAsync();
        var ownerIds = leadOwners.Select(x => x.Key).Union(actOwners.Select(x => x.Key)).ToList();
        var users = await db.Users.AsNoTracking().Where(u => ownerIds.Contains(u.Id) && u.Role == UserRole.Agent).Select(u => new { u.Id, u.AgencyName, u.Plan }).ToDictionaryAsync(u => u.Id);
        var order = ownerIds.Where(users.ContainsKey).OrderByDescending(id => (actOwners.FirstOrDefault(a => a.Key == id)?.N ?? 0) + (leadOwners.FirstOrDefault(a => a.Key == id)?.N ?? 0)).Take(200).ToList();
        var rows = new List<CrmUsageRow>();
        foreach (var id in order)
        {
            var a = await AnalyticsAsync(id, days);
            var last = actOwners.FirstOrDefault(x => x.Key == id)?.Last;
            rows.Add(new CrmUsageRow(id, users[id].AgencyName, PlanRules.Name(users[id].Plan), a.Leads, a.Open, a.Won, a.Conversion, a.Emails, a.PeopleRows.Sum(p => p.Actions), a.ActivePeople, a.People,
                a.ActionsPerWeek, a.UsageLevel, a.FirstOnTimePct, a.FollowOnTimePct, a.SlaPct, a.SlaLevel, a.OverdueNow, last));
        }
        string[] uL = ["High", "Medium", "Low", "Not using"], sL = ["Excellent", "Good", "Fair", "Poor", "No data"];
        return new CrmUsageDto(days, rows, uL.ToDictionary(x => x, x => rows.Count(r => r.UsageLevel == x)), sL.ToDictionary(x => x, x => rows.Count(r => r.SlaLevel == x)),
            rows.Count, rows.Sum(r => r.Leads), rows.Sum(r => r.Actions));
    }
}

[ApiController]
[Authorize]
[Route("api/crm")]
public class CrmInboxController(CrmInboxService inbox, CrmAnalyticsService analytics) : ControllerBase
{
    private bool OwnerOrManager => User.IsSwitched() || User.StaffId() == null || User.StaffRoleOf() == StaffRole.Manager;
    private string By => User.StaffName() ?? "You";

    [HttpGet("folders")] public Task<CrmFoldersDto> Folders() => inbox.FoldersAsync(User.UserId(), User.StaffId(), OwnerOrManager);
    [HttpPut("labels")] public Task<CrmInboxSettings> Labels(CrmLabelsSave r) => inbox.SaveLabelsAsync(User.UserId(), r);

    [HttpPut("spam-settings")]
    public Task<CrmInboxSettings> SpamSettings(CrmSpamSettingsSave r)
    {
        if (!OwnerOrManager) throw new AppException("Only the agency owner or a Manager can change the spam settings.", 403);
        return inbox.SaveSpamAsync(User.UserId(), r);
    }

    [HttpPost("leads/bulk")] public Task<CrmBulkResult> Bulk(CrmBulkRequest r) => inbox.BulkAsync(User.UserId(), r, By, OwnerOrManager);
    [HttpPost("leads/{id:int}/merge")] public Task<CrmLeadDetailDto> Merge(int id, CrmMergeRequest r) => inbox.MergeAsync(User.UserId(), id, r.IntoId, By);
    [HttpPost("emails/{id:int}/move")] public Task<CrmLeadDetailDto> MoveEmail(int id, CrmMoveEmailRequest r) => inbox.MoveEmailAsync(User.UserId(), id, r.ToLeadId, By);

    /// <summary>The CRM dashboard. Staff and Read-only logins see the agency figures and only their own row in the people table.</summary>
    [HttpGet("analytics")]
    public Task<CrmAnalyticsDto> Analytics([FromQuery] int days = 30) => analytics.AnalyticsAsync(User.UserId(), days, User.StaffId(), !OwnerOrManager);

    [HttpGet("/api/admin/crm-usage"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<CrmUsageDto> Usage([FromQuery] int days = 30) => analytics.UsageAsync(days);

    [HttpGet("/api/admin/crm-usage/{agencyId:int}"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<CrmAnalyticsDto> UsageOf(int agencyId, [FromQuery] int days = 30) => analytics.AnalyticsAsync(agencyId, days);
}
