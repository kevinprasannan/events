using System.Text.Json;
using System.Text.RegularExpressions;
using MailKit;
using MailKit.Net.Imap;
using MailKit.Search;
using MailKit.Security;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MimeKit;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>One email in or out of an agency's CRM (the lead's email thread, and the log of what arrived).</summary>
public class CrmEmail
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    public int? LeadId { get; set; }
    /// <summary>"In" (received) or "Out" (sent from the CRM).</summary>
    public string Direction { get; set; } = "In";
    public string? MessageId { get; set; }
    public string? InReplyTo { get; set; }
    public string? FromAddress { get; set; }
    public string? FromName { get; set; }
    public string? ToAddress { get; set; }
    public string? Subject { get; set; }
    public string Body { get; set; } = "";
    public int Attachments { get; set; }
    /// <summary>Email sorting (28 Nov 2026): what this email is about and its priority (1 low … 4 critical); null for emails sent from the CRM.</summary>
    public string? Intent { get; set; }
    public int? Priority { get; set; }
    /// <summary>Imap / Mailgun / SendGrid / Test / Crm.</summary>
    public string Via { get; set; } = "";
    /// <summary>What happened: "New lead", "Added to lead", "Gmail forwarding confirmation", "Ignored: …".</summary>
    public string Status { get; set; } = "";
    public DateTime At { get; set; } = DateTime.UtcNow;
}

/// <summary>Admin settings. Mode: Imap (MP4's own mailbox with plus-addresses), Mailgun or SendGrid (inbound webhook). Plans that include it.</summary>
public record MailInSettings(bool Enabled = false, string Mode = "Imap", List<string>? Plans = null, string Mailbox = "", string ImapHost = "", int ImapPort = 993, bool ImapSsl = true,
    string ImapUser = "", string ImapPasswordProtected = "", string ImapFolder = "INBOX", string InboundDomain = "", string LocalPart = "enquiry", string WebhookToken = "",
    bool UseAi = true, bool ReplyFromCrm = true);
public record MailInAdminView(bool Enabled, string Mode, List<string> Plans, string Mailbox, string ImapHost, int ImapPort, bool ImapSsl, string ImapUser, bool ImapPasswordSet,
    string ImapFolder, string InboundDomain, string LocalPart, string WebhookUrl, bool UseAi, bool ReplyFromCrm, string ExampleAddress, string? LastPoll, int AgenciesOn);
public record MailInAdminUpdate(bool Enabled, string Mode, List<string>? Plans, string? Mailbox, string? ImapHost, int ImapPort, bool ImapSsl, string? ImapUser, string? ImapPassword,
    string? ImapFolder, string? InboundDomain, string? LocalPart, bool UseAi, bool ReplyFromCrm);
public record MailInLogRow(int Id, DateTime At, string? Agency, int OwnerId, string? FromAddress, string? FromName, string? Subject, string Via, string Status, int? LeadId);
public record MailInTestRequest(int AgencyId, string? FromAddress, string? FromName, string? Subject, string? Body, string? InReplyTo = null);
public record MailInAgencyView(bool Allowed, string? WhyNot, bool Enabled, string? Address, bool ReplyFromCrm, List<CrmEmailDto> Recent);
public record MailInAgencyUpdate(bool Enabled);
public record CrmEmailDto(int Id, string Direction, string? FromAddress, string? FromName, string? ToAddress, string? Subject, string Body, int Attachments, string Via, string Status, DateTime At, int? LeadId, string? MessageId = null,
    string? Intent = null, int? Priority = null);
public record CrmEmailSend(string? To, string Subject, string Body, string? Html = null);
/// <summary>An email as it arrived (from the mailbox or a webhook), before it is matched to an agency.</summary>
public record InboundMail(List<string> Recipients, string? FromAddress, string? FromName, string? Subject, string? Text, string? MessageId, string? InReplyTo, List<string> References,
    int Attachments, string Via, bool AutoReply = false, bool Bulk = false);

/// <summary>
/// Email enquiries in the CRM (owner, 25 Nov 2026: "some of agent still uses the mail to communicate for enquiry"; chose a forwarding
/// address per agency + reply from the CRM, as an add-on: admin switch + plans + each agency on / off; inbound by MP4's own mailbox, Mailgun
/// or SendGrid, admin chooses). The agency's address is {local}+{enquiry token}@{domain} (old +{referral code} addresses still accepted): forward a client's email there (or set a Gmail /
/// Outlook rule) and it becomes a CRM lead, read by the AI (destination, dates, travellers, budget); later emails in the thread join the same
/// lead. A reply from the CRM goes out from the agency's own email (else MP4's "via") with the enquiry address as reply-to, so the client's
/// answer comes back to the lead.
/// </summary>
public class EmailEnquiryService(AppDbContext db, IDataProtectionProvider protection, NotificationService notify, MessageQueue queue, IServiceProvider services, ILogger<EmailEnquiryService> log)
{
    private const string Key = "mailin.settings";
    private const string StateKey = "mailin.imap.state";
    private static string AgencyKey(int id) => $"mailin.on.{id}";
    private IDataProtector P => protection.CreateProtector("mailin-imap");
    public static readonly string[] AllPlans = Enum.GetNames<PlanTier>();
    private static string? C(string? s, int max) => string.IsNullOrWhiteSpace(s) ? null : s.Trim().Length > max ? s.Trim()[..max] : s.Trim();

    // ---------------- Settings ----------------
    public async Task<MailInSettings> SettingsAsync()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Key).Select(x => x.Value).FirstOrDefaultAsync();
        var s = (v != null ? Json.Deserialize<MailInSettings>(v) : null) ?? new MailInSettings();
        s = s with { Plans = s.Plans ?? [.. AllPlans] };
        if (string.IsNullOrEmpty(s.WebhookToken)) { s = s with { WebhookToken = Crypto.RandomCode(24).ToLowerInvariant() }; await PutAsync(Key, s); }
        return s;
    }

    private async Task PutAsync(string key, object value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = key });
        row.Value = value is string str ? str : Json.Serialize(value);
        await db.SaveChangesAsync();
    }

    /// <summary>The domain of the enquiry addresses: the mailbox's (Imap) or the inbound domain (Mailgun / SendGrid).</summary>
    public static string? Domain(MailInSettings s) => s.Mode == "Imap" ? (s.Mailbox.Contains('@') ? s.Mailbox[(s.Mailbox.IndexOf('@') + 1)..] : null) : (string.IsNullOrWhiteSpace(s.InboundDomain) ? null : s.InboundDomain.Trim());
    public static string Local(MailInSettings s) => s.Mode == "Imap" && s.Mailbox.Contains('@') ? s.Mailbox[..s.Mailbox.IndexOf('@')] : string.IsNullOrWhiteSpace(s.LocalPart) ? "enquiry" : s.LocalPart.Trim();
    public static string? AddressOf(MailInSettings s, string token) => Domain(s) is { } d ? $"{Local(s)}+{token.ToLowerInvariant()}@{d}".ToLowerInvariant() : null;

    // Security (27 Nov 2026): the address used to carry the agency's referral code, which is also its join code (a client who got a
    // reply could join the agency's network). Each agency now has its own random enquiry token (SiteSettings mailin.token.{id});
    // emails to the old +{referral code} address are still accepted so forwarding rules already set up keep working.
    private static string TokenKey(int id) => $"mailin.token.{id}";

    /// <summary>The agency's enquiry token (made on first use).</summary>
    public async Task<string> TokenAsync(int agencyId)
    {
        var t = await db.SiteSettings.AsNoTracking().Where(x => x.Key == TokenKey(agencyId)).Select(x => x.Value).FirstOrDefaultAsync();
        if (!string.IsNullOrEmpty(t)) return t;
        t = "e" + Crypto.RandomCode(15).ToLowerInvariant();
        await PutAsync(TokenKey(agencyId), t);
        return t;
    }

    /// <summary>The agency's enquiry address (with its own token, never the join code).</summary>
    public async Task<string?> AgencyAddressAsync(MailInSettings s, int agencyId) => Domain(s) == null ? null : AddressOf(s, await TokenAsync(agencyId));

    public async Task<MailInAdminView> AdminViewAsync(string baseUrl)
    {
        var s = await SettingsAsync();
        var poll = await db.SiteSettings.AsNoTracking().Where(x => x.Key == StateKey).Select(x => x.Value).FirstOrDefaultAsync();
        var on = await db.SiteSettings.AsNoTracking().CountAsync(x => x.Key.StartsWith("mailin.on.") && x.Value == "true");
        return new MailInAdminView(s.Enabled, s.Mode, s.Plans!, s.Mailbox, s.ImapHost, s.ImapPort, s.ImapSsl, s.ImapUser, s.ImapPasswordProtected.Length > 0, s.ImapFolder, s.InboundDomain, s.LocalPart,
            $"{baseUrl.TrimEnd('/')}/api/mail-in/{s.WebhookToken}", s.UseAi, s.ReplyFromCrm, AddressOf(s, "abc123") ?? "(set the mailbox / inbound domain first)",
            poll != null ? Json.Deserialize<ImapState>(poll)?.Note : null, on);
    }

    public async Task SaveAdminAsync(MailInAdminUpdate u)
    {
        var s = await SettingsAsync();
        var mode = u.Mode is "Imap" or "Mailgun" or "SendGrid" ? u.Mode : "Imap";
        var mailbox = (u.Mailbox ?? "").Trim().ToLowerInvariant();
        if (mode == "Imap" && mailbox.Length > 0 && !System.Net.Mail.MailAddress.TryCreate(mailbox, out _)) throw new AppException("Enter the mailbox address, e.g. enquiry@marketplace4travel.com.");
        if (mode == "Imap" && mailbox.Contains('+')) throw new AppException("Use the plain mailbox address, without a + part.");
        var domain = (u.InboundDomain ?? "").Trim().ToLowerInvariant().TrimStart('@');
        if (mode != "Imap" && domain.Length > 0 && !Regex.IsMatch(domain, @"^[a-z0-9.-]+\.[a-z0-9]{2,}$")) throw new AppException("Enter the inbound domain, e.g. in.marketplace4travel.com.");
        var local = Regex.Replace((u.LocalPart ?? "enquiry").Trim().ToLowerInvariant(), "[^a-z0-9._-]", "");
        if (u.Enabled && mode == "Imap" && (mailbox.Length == 0 || string.IsNullOrWhiteSpace(u.ImapHost) || string.IsNullOrWhiteSpace(u.ImapUser) || (s.ImapPasswordProtected.Length == 0 && string.IsNullOrEmpty(u.ImapPassword))))
            throw new AppException("To switch on with your own mailbox, fill in the mailbox, IMAP server, user and password.");
        if (u.Enabled && mode != "Imap" && domain.Length == 0) throw new AppException($"To switch on with {mode}, enter the inbound domain you set up there.");
        var plans = (u.Plans ?? []).Where(p => AllPlans.Contains(p)).Distinct().ToList();
        var pass = string.IsNullOrEmpty(u.ImapPassword) ? s.ImapPasswordProtected : P.Protect(u.ImapPassword);
        var changedBox = mailbox != s.Mailbox || (u.ImapHost ?? "").Trim() != s.ImapHost || (u.ImapFolder ?? "INBOX").Trim() != s.ImapFolder;
        await PutAsync(Key, s with
        {
            Enabled = u.Enabled, Mode = mode, Plans = plans, Mailbox = mailbox, ImapHost = (u.ImapHost ?? "").Trim(), ImapPort = u.ImapPort is > 0 and < 65536 ? u.ImapPort : 993, ImapSsl = u.ImapSsl,
            ImapUser = (u.ImapUser ?? "").Trim(), ImapPasswordProtected = pass, ImapFolder = string.IsNullOrWhiteSpace(u.ImapFolder) ? "INBOX" : u.ImapFolder.Trim(),
            InboundDomain = domain, LocalPart = local.Length == 0 ? "enquiry" : local, UseAi = u.UseAi, ReplyFromCrm = u.ReplyFromCrm,
        });
        if (changedBox) db.SiteSettings.RemoveRange(db.SiteSettings.Where(x => x.Key == StateKey)); // a new mailbox starts from its newest email
        await db.SaveChangesAsync();
    }

    // ---------------- Agency ----------------
    private async Task<(bool Ok, string? Why, MailInSettings S, User U)> AllowedAsync(int userId)
    {
        var s = await SettingsAsync();
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == userId);
        if (!s.Enabled) return (false, "Email enquiries are not switched on by Marketplace4Travel yet.", s, u);
        if (!s.Plans!.Contains(u.Plan.ToString())) return (false, $"Email enquiries are not included in the {PlanRules.Name(u.Plan)} plan.", s, u);
        if (Domain(s) == null) return (false, "Email enquiries are being set up by Marketplace4Travel.", s, u);
        return (true, null, s, u);
    }

    private async Task<bool> AgencyOnAsync(int userId) => await db.SiteSettings.AsNoTracking().AnyAsync(x => x.Key == AgencyKey(userId) && x.Value == "true");

    public async Task<MailInAgencyView> AgencyViewAsync(int userId)
    {
        var (ok, why, s, u) = await AllowedAsync(userId);
        var on = await AgencyOnAsync(userId);
        var recent = await db.CrmEmails.AsNoTracking().Where(e => e.OwnerId == userId && e.Direction == "In").OrderByDescending(e => e.Id).Take(20).ToListAsync();
        return new MailInAgencyView(ok, why, on && ok, ok ? await AgencyAddressAsync(s, u.Id) : null, ok && s.ReplyFromCrm, recent.Select(Dto).ToList());
    }

    public async Task<MailInAgencyView> AgencySaveAsync(int userId, bool enabled)
    {
        var (ok, why, _, _) = await AllowedAsync(userId);
        if (enabled && !ok) throw new AppException(why ?? "Not available.");
        await PutAsync(AgencyKey(userId), enabled ? "true" : "false");
        return await AgencyViewAsync(userId);
    }

    public static CrmEmailDto Dto(CrmEmail e) => new(e.Id, e.Direction, e.FromAddress, e.FromName, e.ToAddress, e.Subject, e.Body, e.Attachments, e.Via, e.Status, e.At, e.LeadId, e.MessageId, e.Intent, e.Priority);

    // ---------------- Receiving ----------------
    private static readonly Regex PlusCode = new(@"^[^+@\s]+\+([a-z0-9]{3,20})@", RegexOptions.IgnoreCase);
    private static string NormSubject(string? s) => Regex.Replace(s ?? "", @"^\s*((re|fw|fwd|aw|wg|tr)\s*:\s*|\[[^\]]*\]\s*)+", "", RegexOptions.IgnoreCase).Trim().ToLowerInvariant();

    /// <summary>Matches an arrived email to its agency and makes / updates the CRM lead. Returns the status.</summary>
    public async Task<string> ProcessAsync(InboundMail m)
    {
        var s = await SettingsAsync();
        if (!s.Enabled) return "Ignored: email enquiries are off";
        var domain = Domain(s);
        string? code = null, to = null;
        foreach (var r in m.Recipients.Select(x => x.Trim().ToLowerInvariant()))
        {
            var mm = PlusCode.Match(r);
            if (mm.Success && (domain == null || r.EndsWith("@" + domain))) { code = mm.Groups[1].Value.ToUpperInvariant(); to = r; break; }
        }
        if (code == null) return "Ignored: not sent to an enquiry address";
        // The agency's own token first; else the old +{referral code} address (kept so existing forwarding rules still work).
        var token = code.ToLowerInvariant();
        var byToken = await db.SiteSettings.AsNoTracking().Where(x => x.Key.StartsWith("mailin.token.") && x.Value == token).Select(x => x.Key).FirstOrDefaultAsync();
        User? agency = null;
        if (byToken != null && int.TryParse(byToken["mailin.token.".Length..], out var tokId))
            agency = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == tokId && u.Role == UserRole.Agent);
        agency ??= await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.ReferralCode == code && u.Role == UserRole.Agent);
        if (agency == null) return "Ignored: unknown address";
        var e = new CrmEmail
        {
            OwnerId = agency.Id, Direction = "In", MessageId = C(m.MessageId, 300), InReplyTo = C(m.InReplyTo, 300), FromAddress = C(m.FromAddress?.ToLowerInvariant(), 200), FromName = C(m.FromName, 200),
            ToAddress = C(to, 300), Subject = C(m.Subject, 300), Body = Clean(m.Text, 8000), Attachments = m.Attachments, Via = m.Via,
        };
        async Task<string> Done(string status) { e.Status = status; db.CrmEmails.Add(e); await db.SaveChangesAsync(); return status; }
        if (e.MessageId != null && await db.CrmEmails.AnyAsync(x => x.OwnerId == agency.Id && x.MessageId == e.MessageId && x.Direction == "In")) return "Ignored: already received";

        // Gmail sends a confirmation email to a new forwarding address: show the code to the agency instead of making a lead.
        if ((e.FromAddress ?? "").Contains("forwarding-noreply@google.com"))
        {
            var codeG = Regex.Match(e.Body, @"(?:Confirmation code|code de confirmation)[^\d]{0,10}(\d{6,10})", RegexOptions.IgnoreCase).Groups[1].Value;
            await notify.NotifyAsync(agency.Id, "crm.email", "Gmail forwarding confirmation", codeG.Length > 0
                ? $"Gmail asks to confirm forwarding to your enquiry address. Confirmation code: {codeG} (enter it in Gmail → Settings → Forwarding)."
                : "Gmail asks to confirm forwarding to your enquiry address: open CRM → Email enquiries to see the email.", "/app/crm?mail=1", email: false);
            return await Done("Gmail forwarding confirmation");
        }
        if (!(await AllowedAsync(agency.Id)).Ok || !await AgencyOnAsync(agency.Id)) return await Done("Ignored: email enquiries are off for this agency");
        if (m.AutoReply) return await Done("Ignored: automatic reply");
        if (e.FromAddress != null && e.FromAddress == to) return await Done("Ignored: sent from the enquiry address itself");

        // Forwarded by the agency itself: the customer is the "From:" inside the forwarded email.
        var own = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { agency.Email };
        var acct = await db.AgencyMailAccounts.AsNoTracking().Where(a => a.UserId == agency.Id).Select(a => a.FromAddress).FirstOrDefaultAsync();
        if (acct != null) own.Add(acct);
        foreach (var st in await db.StaffMembers.AsNoTracking().Where(x => x.AgencyId == agency.Id).Select(x => x.Email).ToListAsync()) if (!string.IsNullOrWhiteSpace(st)) own.Add(st);
        string? custEmail = e.FromAddress, custName = e.FromName, subject = e.Subject;
        var forwarded = e.FromAddress != null && own.Contains(e.FromAddress);
        if (forwarded)
        {
            var (fe, fn, fs) = ForwardedFrom(e.Body);
            custEmail = fe; custName = fn ?? custName; subject = fs ?? Regex.Replace(subject ?? "", @"^\s*(fw|fwd)\s*:\s*", "", RegexOptions.IgnoreCase);
        }

        // Spam (27 Nov 2026): a blocked sender always goes to Spam; the automatic guess only for a new conversation (not a reply to our email).
        var inbox = await CrmInbox.SettingsAsync(db, agency.Id);
        var spamWhy = CrmInbox.Blocked(inbox, custEmail);

        // Same conversation: a reply to an email of this agency (our reply from the CRM or an earlier email), else same customer + subject, recent, not archived.
        var refs = m.References.Concat(m.InReplyTo is { } irt ? [irt] : []).Select(x => x.Trim()).Where(x => x.Length > 0).Distinct().ToList();
        CrmLead? lead = null;
        if (refs.Count > 0)
        {
            var lid = await db.CrmEmails.Where(x => x.OwnerId == agency.Id && x.LeadId != null && x.MessageId != null && refs.Contains(x.MessageId)).OrderByDescending(x => x.Id).Select(x => x.LeadId).FirstOrDefaultAsync();
            if (lid != null) lead = await db.CrmLeads.FirstOrDefaultAsync(l => l.Id == lid && l.ArchivedAt == null);
        }
        if (lead == null && custEmail != null)
        {
            var since = DateTime.UtcNow.AddDays(-60); var ns = NormSubject(subject);
            var cands = await db.CrmLeads.Where(l => l.OwnerId == agency.Id && l.ArchivedAt == null && l.ContactEmail == custEmail && l.LastActivityAt >= since).OrderByDescending(l => l.LastActivityAt).Take(10).ToListAsync();
            var ids = cands.Select(c => c.Id).ToList();
            var subs = await db.CrmEmails.AsNoTracking().Where(x => x.LeadId != null && ids.Contains(x.LeadId.Value)).Select(x => new { x.LeadId, x.Subject }).ToListAsync();
            lead = cands.FirstOrDefault(c => ns.Length > 0 && subs.Any(x => x.LeadId == c.Id && NormSubject(x.Subject) == ns));
        }
        var snippet = Regex.Replace(TopOfReply(e.Body), @"\s+", " ").Trim();
        if (spamWhy == null && lead == null && inbox.AutoSpam && !forwarded) spamWhy = CrmInbox.Guess(custEmail, subject, e.Body, m.Bulk);
        if (spamWhy != null || lead?.SpamAt != null)
        {
            // Into the sender's spam lead of the last 30 days, else a new spam lead: no alert, no follow-up, not counted anywhere.
            var cut = DateTime.UtcNow.AddDays(-30);
            var sl = lead?.SpamAt != null ? lead : custEmail == null ? null : await db.CrmLeads.Where(l => l.OwnerId == agency.Id && l.SpamAt != null && l.SpamAt >= cut && l.ContactEmail == custEmail).OrderByDescending(l => l.Id).FirstOrDefaultAsync();
            if (sl == null)
            {
                sl = new CrmLead
                {
                    OwnerId = agency.Id, Kind = CrmKind.Email, Source = "Email", Title = C(string.IsNullOrWhiteSpace(subject) ? $"Email from {custName ?? custEmail}" : subject, 200)!,
                    ContactName = C(custName ?? custEmail?.Split('@')[0], 200), ContactEmail = C(custEmail, 200), Currency = Currency(agency), Notes = C(snippet, 2000),
                    SpamAt = DateTime.UtcNow, SpamReason = spamWhy ?? "Spam conversation",
                };
                db.CrmLeads.Add(sl); await db.SaveChangesAsync();
            }
            e.LeadId = sl.Id; sl.LastActivityAt = DateTime.UtcNow;
            db.CrmActivities.Add(new CrmActivity { LeadId = sl.Id, Type = "Email", Text = C($"Email from {custName ?? custEmail}: {subject}\n{snippet}", 2000)!, ByName = custName ?? custEmail ?? "Customer" });
            return await Done($"Spam: {sl.SpamReason}");
        }
        if (lead != null)
        {
            e.LeadId = lead.Id;
            db.CrmActivities.Add(new CrmActivity { LeadId = lead.Id, Type = "Email", Text = C($"Email from {custName ?? custEmail}: {subject}\n{snippet}", 2000)!, ByName = custName ?? custEmail ?? "Customer" });
            lead.LastActivityAt = DateTime.UtcNow;
            if (lead.Stage is not (CrmStage.Won or CrmStage.Lost)) lead.NextFollowUpAt = lead.NextFollowUpAt is { } f && f < DateTime.UtcNow.AddHours(2) ? f : DateTime.UtcNow.AddHours(2);
            lead.FollowUpNotifiedAt = null;
            lead.UnreadAt = DateTime.UtcNow;
            // Email sorting (28 Nov 2026): a reply can change the topic (e.g. a cancellation) and raise the priority; the AI reads it too when allowed.
            await services.GetRequiredService<CrmTriageService>().ApplyAsync(agency, lead, e, await ReadAiAsync(s, agency.Id, subject, e.Body), isNew: false);
            await notify.NotifyAsync(agency.Id, "crm.email", "New email on a lead", $"{custName ?? custEmail} wrote about \"{lead.Title}\".", $"/app/crm?lead={lead.Id}", email: false);
            return await Done("Added to lead");
        }

        // New lead, read by the AI when admin allows it (else the subject and the text as they are).
        AiParsed? ai = null;
        if (s.UseAi)
        {
            try { ai = await services.GetRequiredService<AiSearchService>().ParseAsync(agency.Id, $"{subject}\n{TopOfReply(e.Body)}"[..Math.Min(4000, $"{subject}\n{TopOfReply(e.Body)}".Length)]); }
            catch (Exception ex) when (ex is not OperationCanceledException) { log.LogInformation("Email enquiry: AI not used ({Error})", ex.Message); }
        }
        var phone = PhoneIn(e.Body, agency.MarketCode);
        lead = new CrmLead
        {
            OwnerId = agency.Id, Kind = CrmKind.Email, Title = C(ai?.Title ?? (string.IsNullOrWhiteSpace(subject) ? $"Email from {custName ?? custEmail}" : subject), 200)!,
            ContactName = C(custName ?? custEmail?.Split('@')[0], 200), ContactEmail = C(custEmail, 200), ContactPhone = phone, Destination = C(ai?.Destination, 200), TravelDate = ai?.TravelDate,
            Pax = ai != null && ai.Adults + ai.Children > 0 ? ai.Adults + ai.Children : null, Value = ai?.Budget, Currency = ai?.Currency ?? Currency(agency),
            Source = "Email", Notes = C(ai?.Details ?? snippet, 2000), NextFollowUpAt = DateTime.UtcNow.AddHours(2), UnreadAt = DateTime.UtcNow,
        };
        db.CrmLeads.Add(lead);
        await db.SaveChangesAsync();
        await CrmCustomerData.FillAndLogAsync(db, lead); // known customer / MP4 agency: name, mobile, company filled in (27 Nov 2026)
        e.LeadId = lead.Id;
        await services.GetRequiredService<CrmTriageService>().ApplyAsync(agency, lead, e, ai, isNew: true); // type, priority, follow-up, assign, alerts
        db.CrmActivities.Add(new CrmActivity { LeadId = lead.Id, Type = "Email", Text = C($"Email{(forwarded ? " forwarded" : "")} from {custName ?? custEmail}: {subject}\n{snippet}", 2000)!, ByName = custName ?? custEmail ?? "Customer" });
        await notify.NotifyAsync(agency.Id, "crm.email", "New email enquiry", $"{custName ?? custEmail}: {lead.Title}", $"/app/crm?lead={lead.Id}", email: false);
        return await Done("New lead");
    }

    /// <summary>The AI reading of an email (when admin allows it); null when off or it failed.</summary>
    private async Task<AiParsed?> ReadAiAsync(MailInSettings s, int agencyId, string? subject, string body)
    {
        if (!s.UseAi) return null;
        var text = $"{subject}\n{TopOfReply(body)}"; if (text.Length > 4000) text = text[..4000];
        try { return await services.GetRequiredService<AiSearchService>().ParseAsync(agencyId, text); }
        catch (Exception ex) when (ex is not OperationCanceledException) { log.LogInformation("Email sorting: AI not used ({Error})", ex.Message); return null; }
    }

    private static string Currency(User u) => u.TradeCurrencies.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault() ?? "INR";

    /// <summary>The customer inside an email the agency forwarded: the first "From:" line of the forwarded part (Gmail, Outlook, Apple Mail).</summary>
    public static (string? Email, string? Name, string? Subject) ForwardedFrom(string body)
    {
        var m = Regex.Match(body, @"^[\s>*]*(?:From|De|Von|Van)\s*:\s*\**\s*(?<v>[^\r\n]+)", RegexOptions.Multiline | RegexOptions.IgnoreCase);
        if (!m.Success) return (null, null, null);
        var v = m.Groups["v"].Value.Replace("[mailto:", "<").Replace("]", ">").Trim('*', ' ');
        string? email = Regex.Match(v, @"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}").Value is { Length: > 0 } x ? x.ToLowerInvariant() : null;
        var name = Regex.Replace(v, @"<[^>]*>|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "").Trim(' ', '"', '\'', '<', '>', '*');
        var sub = Regex.Match(body[m.Index..], @"^[\s>*]*(?:Subject|Objet|Betreff|Onderwerp)\s*:\s*\**\s*(?<s>[^\r\n]+)", RegexOptions.Multiline | RegexOptions.IgnoreCase);
        return (email, name.Length > 0 ? name : null, sub.Success ? sub.Groups["s"].Value.Trim('*', ' ') : null);
    }

    /// <summary>The new part of a reply (cut at "On … wrote:", "-----Original Message-----", "From:" of the quoted email, or quoted lines).</summary>
    public static string TopOfReply(string body)
    {
        var cut = Regex.Match(body, @"(^On .{5,200}wrote:\s*$|^-{2,}\s*Original Message\s*-{2,}|^_{5,}|^\s*>)", RegexOptions.Multiline | RegexOptions.IgnoreCase);
        var top = cut.Success && cut.Index > 20 ? body[..cut.Index] : body;
        return top.Length > 3000 ? top[..3000] : top;
    }

    private static string? PhoneIn(string body, string market)
    {
        foreach (Match m in Regex.Matches(body, @"(?<!\d)(\+?\d[\d \-()]{8,16}\d)(?!\d)"))
        {
            var digits = Regex.Replace(m.Value, @"\D", "");
            if (digits.Length is < 10 or > 13) continue;
            if (Phones.Normalise(m.Value, market) is { } p) return p;
        }
        return null;
    }

    private static string Clean(string? text, int max)
    {
        var t = (text ?? "").Replace("\r\n", "\n").Trim();
        t = Regex.Replace(t, @"\n{3,}", "\n\n");
        return t.Length > max ? t[..max] : t;
    }

    public static string HtmlToText(string html)
    {
        var t = Regex.Replace(html, @"<(script|style)[^>]*>.*?</\1>", "", RegexOptions.Singleline | RegexOptions.IgnoreCase);
        t = Regex.Replace(t, @"<br\s*/?>|</p>|</div>|</tr>|</li>", "\n", RegexOptions.IgnoreCase);
        t = Regex.Replace(t, "<[^>]+>", "");
        return System.Net.WebUtility.HtmlDecode(t);
    }

    public static InboundMail FromMime(MimeMessage msg, string via, IEnumerable<string>? envelopeTo = null)
    {
        var to = msg.To.Mailboxes.Concat(msg.Cc.Mailboxes).Select(x => x.Address).ToList();
        foreach (var h in new[] { "Delivered-To", "X-Original-To", "X-Forwarded-To", "Envelope-To" })
            foreach (var v in msg.Headers.Where(x => x.Field.Equals(h, StringComparison.OrdinalIgnoreCase)).Select(x => x.Value.Trim())) to.Insert(0, v);
        if (envelopeTo != null) to.InsertRange(0, envelopeTo);
        var from = msg.From.Mailboxes.FirstOrDefault();
        var auto = msg.Headers["Auto-Submitted"] is { } a && !a.Trim().Equals("no", StringComparison.OrdinalIgnoreCase)
                   || (msg.Headers["Precedence"] ?? "").Trim().ToLowerInvariant() is "bulk" or "auto_reply" or "junk" || msg.Headers["X-Autoreply"] != null;
        return new InboundMail(to, from?.Address, from?.Name, msg.Subject, msg.TextBody ?? (msg.HtmlBody != null ? HtmlToText(msg.HtmlBody) : ""),
            msg.MessageId is { } id ? $"<{id.Trim('<', '>')}>" : null, msg.InReplyTo is { } r ? $"<{r.Trim('<', '>')}>" : null,
            msg.References.Select(x => $"<{x.Trim('<', '>')}>").ToList(), msg.Attachments.Count(), via, auto, msg.Headers["List-Unsubscribe"] != null || msg.Headers["List-Id"] != null);
    }

    // ---------------- Own mailbox (IMAP) ----------------
    private record ImapState(uint Validity, uint LastUid, string? Note);

    /// <summary>Reads new emails in MP4's mailbox. The first run (or a new mailbox) starts after the newest email already there.</summary>
    public async Task<(int Read, string? Error)> PollImapAsync(CancellationToken ct = default)
    {
        var s = await SettingsAsync();
        if (!s.Enabled || s.Mode != "Imap" || string.IsNullOrWhiteSpace(s.ImapHost) || s.ImapPasswordProtected.Length == 0) return (0, "The mailbox is not set up.");
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == StateKey).Select(x => x.Value).FirstOrDefaultAsync();
        var st = raw != null ? Json.Deserialize<ImapState>(raw) : null;
        var read = 0;
        try
        {
            using var client = new ImapClient { Timeout = 30000 };
            await client.ConnectAsync(s.ImapHost, s.ImapPort, s.ImapSsl ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTlsWhenAvailable, ct);
            await client.AuthenticateAsync(s.ImapUser, P.Unprotect(s.ImapPasswordProtected), ct);
            var folder = s.ImapFolder.Equals("INBOX", StringComparison.OrdinalIgnoreCase) ? client.Inbox : await client.GetFolderAsync(s.ImapFolder, ct);
            await folder.OpenAsync(FolderAccess.ReadOnly, ct);
            var all = await folder.SearchAsync(SearchQuery.All, ct);
            var max = all.Count > 0 ? all.Max(u => u.Id) : 0u;
            if (st == null || st.Validity != folder.UidValidity)
                st = new ImapState(folder.UidValidity, max, null); // start from now: older emails are not turned into leads
            else
                foreach (var uid in all.Where(u => u.Id > st.LastUid).OrderBy(u => u.Id).Take(50))
                {
                    var msg = await folder.GetMessageAsync(uid, ct);
                    try { await ProcessAsync(FromMime(msg, "Imap")); } catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "Email enquiry failed"); }
                    st = st with { LastUid = uid.Id }; read++;
                }
            await client.DisconnectAsync(true, ct);
            st = st with { Note = $"Last checked {DateTime.UtcNow.AddMinutes(330):dd MMM yyyy, HH:mm} IST: {read} new" };
            await PutAsync(StateKey, st);
            return (read, null);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var note = $"Last check {DateTime.UtcNow.AddMinutes(330):dd MMM yyyy, HH:mm} IST failed: {ex.Message}";
            await PutAsync(StateKey, (st ?? new ImapState(0, 0, null)) with { Note = note });
            return (read, ex.Message);
        }
    }

    // ---------------- Webhooks (Mailgun / SendGrid) ----------------
    public async Task<string?> WebhookAsync(string token, IFormCollection f)
    {
        var s = await SettingsAsync();
        if (!s.Enabled || s.Mode == "Imap" || !string.Equals(token, s.WebhookToken, StringComparison.Ordinal)) return null;
        InboundMail m;
        if (f.TryGetValue("email", out var rawMime) && rawMime.ToString().Length > 0)
        {
            // SendGrid "post the raw, full MIME message"
            using var ms = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(rawMime.ToString()));
            var env = EnvelopeTo(f);
            m = FromMime(await MimeMessage.LoadAsync(ms), "SendGrid", env);
        }
        else if (f.ContainsKey("body-plain") || f.ContainsKey("recipient"))
        {
            // Mailgun "forward" route (parsed fields)
            var from = MailboxAddress.TryParse(f["from"].ToString(), out var fa) ? fa : null;
            var recips = f["recipient"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
            var headers = f["message-headers"].ToString();
            string? H(string name) { try { return JsonSerializer.Deserialize<List<List<string>>>(headers)?.FirstOrDefault(x => x.Count == 2 && x[0].Equals(name, StringComparison.OrdinalIgnoreCase))?[1]; } catch { return null; } }
            var auto = (H("Auto-Submitted") is { } a && !a.Equals("no", StringComparison.OrdinalIgnoreCase)) || (H("Precedence") ?? "").ToLowerInvariant() is "bulk" or "auto_reply";
            m = new InboundMail(recips, from?.Address ?? f["sender"], from?.Name, f["subject"], f["body-plain"], NullIf(f["Message-Id"]), NullIf(f["In-Reply-To"]),
                f["References"].ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries).ToList(), int.TryParse(f["attachment-count"], out var n) ? n : 0, "Mailgun", auto, H("List-Unsubscribe") != null || H("List-Id") != null);
        }
        else
        {
            // SendGrid Inbound Parse (parsed fields)
            var from = MailboxAddress.TryParse(f["from"].ToString(), out var fa) ? fa : null;
            var recips = EnvelopeTo(f).Concat(Addresses(f["to"])).Concat(Addresses(f["cc"])).ToList();
            var hdr = f["headers"].ToString();
            string? H(string name) => Regex.Match(hdr, $@"^{Regex.Escape(name)}:\s*(.+)$", RegexOptions.Multiline | RegexOptions.IgnoreCase) is { Success: true } mm ? mm.Groups[1].Value.Trim() : null;
            var text = f["text"].ToString();
            if (text.Length == 0 && f["html"].ToString().Length > 0) text = HtmlToText(f["html"]);
            var auto = (H("Auto-Submitted") is { } a && !a.Equals("no", StringComparison.OrdinalIgnoreCase)) || (H("Precedence") ?? "").ToLowerInvariant() is "bulk" or "auto_reply";
            m = new InboundMail(recips, from?.Address, from?.Name, f["subject"], text, H("Message-ID"), H("In-Reply-To"), (H("References") ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries).ToList(),
                int.TryParse(f["attachments"], out var n) ? n : 0, "SendGrid", auto, H("List-Unsubscribe") != null || H("List-Id") != null);
        }
        return await ProcessAsync(m);
    }

    private static string? NullIf(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();
    private static IEnumerable<string> Addresses(string? list) => InternetAddressList.TryParse(list ?? "", out var l) ? l.Mailboxes.Select(x => x.Address) : [];
    private static List<string> EnvelopeTo(IFormCollection f)
    {
        try { return JsonDocument.Parse(f["envelope"].ToString()).RootElement.GetProperty("to").EnumerateArray().Select(x => x.GetString() ?? "").Where(x => x.Length > 0).ToList(); }
        catch { return []; }
    }

    // ---------------- Logs, test, the lead's email thread, reply ----------------
    public async Task<List<MailInLogRow>> AdminLogAsync()
    {
        var rows = await db.CrmEmails.AsNoTracking().Where(e => e.Direction == "In").OrderByDescending(e => e.Id).Take(100).ToListAsync();
        var ids = rows.Select(r => r.OwnerId).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.AgencyName);
        return rows.Select(e => new MailInLogRow(e.Id, e.At, names.GetValueOrDefault(e.OwnerId), e.OwnerId, e.FromAddress, e.FromName, e.Subject, e.Via, e.Status, e.LeadId)).ToList();
    }

    /// <summary>Admin: process an email as if it arrived at that agency's enquiry address.</summary>
    public async Task<string> TestAsync(MailInTestRequest r)
    {
        var s = await SettingsAsync();
        var u = await db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == r.AgencyId && x.Role == UserRole.Agent) ?? throw new AppException("Choose an agency.");
        var to = await AgencyAddressAsync(s, u.Id) ?? throw new AppException("Set the mailbox / inbound domain first.");
        return await ProcessAsync(new InboundMail([to], C(r.FromAddress, 200) ?? "customer@example.com", C(r.FromName, 200), C(r.Subject, 300) ?? "Test enquiry", r.Body ?? "",
            $"<test-{Guid.NewGuid():N}@mp4>", C(r.InReplyTo, 300), [], 0, "Test"));
    }

    public async Task<List<CrmEmailDto>> LeadEmailsAsync(int ownerId, int leadId)
    {
        if (!await db.CrmLeads.AnyAsync(l => l.Id == leadId && l.OwnerId == ownerId)) throw new AppException("Not found", 404);
        return (await db.CrmEmails.AsNoTracking().Where(e => e.OwnerId == ownerId && e.LeadId == leadId).OrderBy(e => e.Id).Take(200).ToListAsync()).Select(Dto).ToList();
    }

    /// <summary>A reply from the lead: from the agency's own email (else MP4's "via"), reply-to = the agency's enquiry address so the answer joins the lead.</summary>
    public async Task<CrmEmailDto> SendAsync(int ownerId, int leadId, CrmEmailSend r, string by)
    {
        var (ok, why, s, u) = await AllowedAsync(ownerId);
        if (!ok) throw new AppException(why ?? "Not available.", 403);
        if (!s.ReplyFromCrm) throw new AppException("Sending emails from the CRM is switched off by Marketplace4Travel.", 403);
        var lead = await db.CrmLeads.FirstOrDefaultAsync(l => l.Id == leadId && l.OwnerId == ownerId) ?? throw new AppException("Not found", 404);
        var to = (C(r.To, 200) ?? lead.ContactEmail ?? "").ToLowerInvariant();
        if (!System.Net.Mail.MailAddress.TryCreate(to, out _)) throw new AppException("Enter the customer's email address.");
        var subject = C(r.Subject, 250) ?? throw new AppException("Enter a subject.");
        var body = (r.Body ?? "").Trim();
        if (body.Length < 2) throw new AppException("Write the message.");
        if (body.Length > 8000) body = body[..8000];
        var last = await db.CrmEmails.AsNoTracking().Where(e => e.LeadId == leadId && e.MessageId != null).OrderByDescending(e => e.Id).Select(e => e.MessageId).FirstOrDefaultAsync();
        var id = $"<crm-{leadId}-{Guid.NewGuid():N}@marketplace4travel>";
        var headers = new Dictionary<string, string> { ["Message-ID"] = id };
        if (last != null) { headers["In-Reply-To"] = last; headers["References"] = last; }
        var replyTo = await AgencyOnAsync(ownerId) ? await AgencyAddressAsync(s, u.Id) : null;
        // Rich-text reply (27 Nov 2026): the editor's HTML, cut down to a safe allow-list; the plain text stays as the text part.
        var html = SafeHtml.Clean(r.Html) is { Length: > 0 } clean ? SafeHtml.Email(clean) : null;
        queue.Enqueue(new OutgoingMessage("email", to, subject, body, null, false, ownerId, replyTo, headers, Html: html));
        var e = new CrmEmail { OwnerId = ownerId, LeadId = leadId, Direction = "Out", MessageId = id, InReplyTo = last, FromAddress = replyTo, FromName = by, ToAddress = to, Subject = subject, Body = body, Via = "Crm", Status = "Sent" };
        db.CrmEmails.Add(e);
        db.CrmActivities.Add(new CrmActivity { LeadId = leadId, Type = "Email", Text = C($"Email sent: {subject}\n{body}", 2000)!, ByName = by });
        lead.LastActivityAt = DateTime.UtcNow;
        if (lead.FirstResponseAt == null) lead.FirstResponseAt = DateTime.UtcNow;
        if (lead.Stage == CrmStage.New) { lead.Stage = CrmStage.Contacted; db.CrmActivities.Add(new CrmActivity { LeadId = leadId, Type = "Stage", Text = "New → Contacted: email sent", ByName = by }); }
        await db.SaveChangesAsync();
        return Dto(e);
    }
}

/// <summary>Reads MP4's enquiry mailbox every minute when admin chose "own mailbox".</summary>
public class MailInJob(IServiceScopeFactory scopes, ILogger<MailInJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(50), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var svc = scope.ServiceProvider.GetRequiredService<EmailEnquiryService>();
                var s = await svc.SettingsAsync();
                if (s.Enabled && s.Mode == "Imap")
                {
                    var (n, err) = await svc.PollImapAsync(ct);
                    if (n > 0) log.LogInformation("Email enquiries: {Count} new email(s)", n);
                    if (err != null) log.LogWarning("Email enquiries: mailbox check failed: {Error}", err);
                }
            }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) { log.LogWarning(ex, "Email enquiries job failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
public class EmailEnquiriesController(EmailEnquiryService svc) : ControllerBase
{
    /// <summary>Mailgun / SendGrid post each email here (the token in the address is the secret).</summary>
    [HttpPost("/api/mail-in/{token}"), AllowAnonymous, RequestSizeLimit(30_000_000), RequestFormLimits(MultipartBodyLengthLimit = 30_000_000, ValueLengthLimit = 30_000_000)]
    public async Task<IActionResult> Inbound(string token)
    {
        if (!Request.HasFormContentType) return BadRequest();
        var status = await svc.WebhookAsync(token, await Request.ReadFormAsync());
        return status == null ? NotFound() : Ok(new { status }); // 200 so the service doesn't retry; 404 for a wrong token
    }

    [HttpGet("/api/admin/mail-in"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<MailInAdminView> Get() => svc.AdminViewAsync(BaseUrl());
    [HttpPut("/api/admin/mail-in"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<MailInAdminView> Save(MailInAdminUpdate u) { await svc.SaveAdminAsync(u); return await svc.AdminViewAsync(BaseUrl()); }
    [HttpPost("/api/admin/mail-in/check"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Check() { var (n, err) = await svc.PollImapAsync(); return Ok(new { ok = err == null, message = err ?? $"Mailbox checked: {n} new email(s)." }); }
    [HttpPost("/api/admin/mail-in/test"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> Test(MailInTestRequest r) => Ok(new { status = await svc.TestAsync(r) });
    [HttpGet("/api/admin/mail-in/log"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<List<MailInLogRow>> Log() => svc.AdminLogAsync();

    [HttpGet("/api/crm/mail-in"), Authorize]
    public Task<MailInAgencyView> Mine() => svc.AgencyViewAsync(User.UserId());
    [HttpPut("/api/crm/mail-in"), Authorize]
    public Task<MailInAgencyView> SaveMine(MailInAgencyUpdate u)
    {
        if (User.StaffId() != null && User.StaffRoleOf() != StaffRole.Manager) throw new AppException("Only the agency owner or a Manager can switch email enquiries on or off.", 403);
        return svc.AgencySaveAsync(User.UserId(), u.Enabled);
    }
    [HttpGet("/api/crm/leads/{id:int}/emails"), Authorize]
    public Task<List<CrmEmailDto>> LeadEmails(int id) => svc.LeadEmailsAsync(User.UserId(), id);
    [HttpPost("/api/crm/leads/{id:int}/email"), Authorize]
    public Task<CrmEmailDto> Send(int id, CrmEmailSend r) => svc.SendAsync(User.UserId(), id, r, User.StaffName() ?? "You");

    private string BaseUrl() => Request.Headers.Origin.FirstOrDefault() is { Length: > 0 } o ? o : $"{Request.Scheme}://{Request.Host}";
}
