using Marketplace4Travel.Api.Contracts;
using System.Net;
using System.Net.Mail;
using System.Threading.Channels;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

public class SmtpOptions
{
    /// <summary>When false, emails are written to the log instead of being sent.</summary>
    public bool Enabled { get; set; }
    public string Host { get; set; } = "";
    public int Port { get; set; } = 587;
    public bool UseSsl { get; set; } = true;
    public string? Username { get; set; }
    public string? Password { get; set; }
    public string From { get; set; } = "no-reply@eventgaruda.com";
    public string FromName { get; set; } = $"{Brand.Name}";
}

/// <summary>Sensitive = contains a one-time code: its text is never logged or written to the audit log.</summary>
/// <summary>SenderAgencyId (24 Nov 2026): an email to that agency's customer / sub-agent, sent from the agency's own email when set up.</summary>
/// <summary>ReplyTo / Headers (25 Nov 2026, CRM email): a reply from the CRM asks the customer to answer to the agency's enquiry address and
/// carries Message-Id / In-Reply-To so the answer joins the same lead.</summary>
public record OutgoingMessage(string Channel, string To, string Subject, string Body, int? UserId = null, bool Sensitive = false, int? SenderAgencyId = null,
    string? ReplyTo = null, Dictionary<string, string>? Headers = null, string? Html = null, string? Kind = null, string? Link = null,
    bool ToAdmin = false, bool IsDigest = false); // ToAdmin / IsDigest: email guard (28 Nov 2026): an MP4 admin alert / the admin digest itself

/// <summary>
/// Emails and SMS go through a queue, so a slow mail server never slows down an API request.
/// </summary>
public class MessageQueue
{
    private readonly Channel<OutgoingMessage> _channel = Channel.CreateBounded<OutgoingMessage>(
        new BoundedChannelOptions(5000) { FullMode = BoundedChannelFullMode.DropOldest });

    public void Enqueue(OutgoingMessage m) => _channel.Writer.TryWrite(m);
    public IAsyncEnumerable<OutgoingMessage> ReadAllAsync(CancellationToken ct) => _channel.Reader.ReadAllAsync(ct);
}

/// <summary>Sends SMS. Replace LoggingSmsSender with a provider (MSG91, Twilio, etc.) when one is chosen.</summary>
public interface ISmsSender
{
    Task SendAsync(string phone, string text, CancellationToken ct);
}

/// <summary>No SMS provider yet. In Development the text is logged for testing; elsewhere nothing of the text is logged
/// (it may hold a one-time code), only that an SMS could not be sent.</summary>
public class LoggingSmsSender(ILogger<LoggingSmsSender> logger, IHostEnvironment env) : ISmsSender
{
    public Task SendAsync(string phone, string text, CancellationToken ct)
    {
        if (env.IsDevelopment()) logger.LogInformation("[SMS] to {Phone}: {Text}", phone, text);
        else logger.LogWarning("SMS not sent to {Phone}: no SMS provider is configured", Messaging.Mask(phone));
        return Task.CompletedTask;
    }
}

public static class Messaging
{
    /// <summary>Made-up addresses of sample / test data that must never be emailed: any *.test domain (demo, showcase, staff, sample,
    /// platform agencies; the reserved .test ending), the old *.m4t ones, example.com / .org / .net, and the demo / test logins (DemoAccounts: they look real).</summary>
    public static bool IsSampleAddress(string? to)
    {
        var at = (to ?? "").Trim().LastIndexOf('@');
        if (at < 0) return false;
        var d = to!.Trim()[(at + 1)..].ToLowerInvariant();
        return DemoAccounts.Is(to) || d.EndsWith(".test") || d.EndsWith(".m4t") || d is "example.com" or "example.org" or "example.net";
    }

    public static string Mask(string to) => to.Contains('@')
        ? (to.IndexOf('@') > 2 ? to[..2] + new string('•', to.IndexOf('@') - 2) + to[to.IndexOf('@')..] : "•••" + to[to.IndexOf('@')..])
        : to.Length > 4 ? new string('•', to.Length - 4) + to[^4..] : to;
}

public class MessageDispatcher(MessageQueue queue, IOptions<SmtpOptions> smtp, ISmsSender sms, IAlertSender alerts, ILogger<MessageDispatcher> logger, IServiceScopeFactory scopes, IHostEnvironment env, IConfiguration config, MailGuard guard) : BackgroundService
{
    // No SMS anywhere (owner, 25 Nov 2026: "SMS no need"): login codes and alerts go by WhatsApp, email and the bell. Sms:Enabled=true brings SMS back.
    private readonly bool _smsOn = config.GetValue("Sms:Enabled", false);
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        await foreach (var m in queue.ReadAllAsync(ct))
        {
            string? error = null;
            try
            {
                if (m.Channel == "sms") { if (!_smsOn) continue; await sms.SendAsync(m.To, m.Body, ct); }
                else if (m.Channel == "whatsapp") await alerts.WhatsAppAsync(m.To, m.Subject, m.Body, ct);
                else if (m.Channel is "wa" or "wa-otp" or "wa-staff")
                {
                    using var scope = scopes.CreateScope();
                    var wa = scope.ServiceProvider.GetRequiredService<WhatsAppService>();
                    if (m.Channel == "wa-otp") await wa.SendOtpAsync(m.UserId ?? 0, m.To, m.Body, ct);
                    // Staff SLA (26 Nov 2026): an agency's alert to one of its staff logins, on the agency's WhatsApp add-on, to the staff member's own number.
                    else if (m.UserId is { } uid) await wa.SendAlertAsync(uid, m.To, m.Subject, m.Body, ct, exactPhone: m.Channel == "wa-staff", kind: m.Kind, link: m.Link);
                    continue; // logged in WhatsAppMessages (with NEXA's ids), not in the audit log
                }
                else if (m.Channel == "call") await alerts.CallAsync(m.To, m.Body, ct);
                else if (!env.IsDevelopment() && Messaging.IsSampleAddress(m.To))
                {
                    // Sample / test data (owner, 27 Nov 2026; outside Development only): never email made-up addresses (demo / showcase / test agencies), so the
                    // platform mailbox isn't flooded with bounces and the provider doesn't block it for sending to bad addresses.
                    logger.LogInformation("Email skipped (sample address) to {To}: {Subject}", Messaging.Mask(m.To), m.Sensitive ? "one-time code" : m.Subject);
                    continue;
                }
                else
                {
                    // Email guard (28 Nov 2026): repeats, the daily cap per person and the admin digest, before a mailbox is picked.
                    var (decision, reason) = guard.Decide(m);
                    if (decision == MailDecision.Skip) { await RecordAsync(m, null, "email.skipped", reason); continue; }
                    if (decision == MailDecision.Digest)
                    {
                        using var scope = scopes.CreateScope();
                        await scope.ServiceProvider.GetRequiredService<MailDigestService>().SaveAsync(m);
                        await RecordAsync(m, null, "email.digest", "kept for the next admin digest");
                        continue;
                    }
                    _held = false;
                    await SendEmail(m, ct);
                    if (_held) continue; // waiting for a free mailbox; recorded when it goes (or fails)
                }
            }
            catch (Exception ex)
            {
                error = ex.Message;
                if (m.Channel == "email") guard.Forget(m);
                logger.LogError(ex, "Failed to send {Channel} to {To}", m.Channel, Messaging.Mask(m.To));
            }
            await RecordAsync(m, error);
        }
    }
    private string? _via;
    private bool _held;
    private sealed record SenderAgency(string AgencyName, string Email);
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');
    /// <summary>The branded HTML part (27 Nov 2026): the caller's own HTML, else the plain text laid out; the plain text stays as the text part.</summary>
    private string? HtmlOf(OutgoingMessage m, bool own, string? agencyName)
    {
        if (config.GetValue("Mail:Html", true) == false) return null;
        try { return m.Html ?? EmailLayout.For(m, BaseUrl, agencyName); } catch (Exception ex) { logger.LogWarning(ex, "Email layout failed"); return null; }
    }

    /// <summary>Every email / SMS goes into the audit log (category Notification) with whether it was sent.</summary>
    private async Task RecordAsync(OutgoingMessage m, string? error, string? action = null, string? note = null)
    {
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<Data.AppDbContext>();
            var masked = m.Channel is "sms" or "whatsapp" or "call" ? Messaging.Mask(m.To) : m.To;
            var what = m.Sensitive ? "one-time code (hidden)" : m.Channel == "sms" ? m.Body : m.Subject;
            db.AuditLogs.Add(new AuditLog
            {
                Category = AuditCategory.Notification, Action = action ?? (error == null ? $"{m.Channel}.sent" : $"{m.Channel}.failed"),
                Severity = error == null ? AuditSeverity.Info : AuditSeverity.Warning, EntityType = "Message",
                Title = AuditInterceptor.Cut($"{m.Channel switch { "sms" => "SMS", "whatsapp" => "WhatsApp", "call" => "Alert call", _ => "Email" }} {(action == "email.skipped" ? "not sent" : action == "email.digest" ? "kept for the digest" : error == null ? "sent" : "failed")} to {masked}{(m.Channel == "email" && action == null && _via != null ? $" ({_via})" : "")}: {what}", 300)!,
                ChangesJson = Json.Serialize(error != null ? [new AuditChange("Error", null, AuditInterceptor.Cut(error))] : note != null ? [new AuditChange("Why", null, AuditInterceptor.Cut(note))] : new List<AuditChange>()),
                OwnerUserId = m.UserId ?? m.SenderAgencyId, ActorName = "System", ActorRole = "System",
            });
            await db.SaveChangesAsync();
        }
        catch (Exception ex) { logger.LogWarning(ex, "Could not record message delivery"); }
    }

    private async Task SendEmail(OutgoingMessage m, CancellationToken ct)
    {
        _via = null;
        // An email to an agency's customer / sub-agent: from the agency's own email when set up (24 Nov 2026).
        string? replyTo = null, fromName = null;
        SenderAgency? agency = null;
        if (m.SenderAgencyId is { } agencyId)
        {
            using var scope = scopes.CreateScope();
            var mailer = scope.ServiceProvider.GetRequiredService<MailService>();
            var adb = scope.ServiceProvider.GetRequiredService<Data.AppDbContext>();
            var (own, account) = await mailer.AgencyConfigAsync(agencyId);
            agency = await adb.Users.AsNoTracking().Where(u => u.Id == agencyId).Select(u => new SenderAgency(u.AgencyName, u.Email)).FirstOrDefaultAsync(ct);
            if (own != null)
            {
                try
                {
                    await MailService.SendAsync(own, m.To, m.Subject, m.Body, m.ReplyTo, null, ct, m.Headers, HtmlOf(m, own: true, agency?.AgencyName));
                    account!.LastSentAt = DateTime.UtcNow; await adb.SaveChangesAsync(ct); _via = "agency's own email"; return;
                }
                catch (Exception ex) { account!.LastError = MailService.Explain(ex); account.LastErrorAt = DateTime.UtcNow; await adb.SaveChangesAsync(ct); }
            }
            replyTo = m.ReplyTo ?? account?.FromAddress ?? agency?.Email; fromName = agency != null ? $"{agency.AgencyName} via {Brand.Name}" : null;
            _via = own != null ? $"agency's email failed, sent by {Brand.Name}" : $"sent by {Brand.Name} for the agency";
        }
        // Platform email: the mailboxes on Admin → Email & alerts (main + extra, each with its jobs and limits; 28 Nov 2026), the first free one;
        // a mailbox that fails is paused and the email tries the next; none free = the email waits (speed limit).
        if (MailRules.Platform is not null)
        {
            var (boxes, retryAt) = guard.Pick(m);
            if (boxes.Count == 0)
            {
                if (retryAt != null && guard.Hold(m, retryAt.Value)) { _held = true; return; }
                guard.Record(m, "failed");
                throw new InvalidOperationException(retryAt != null ? "Not sent: every mailbox for this email was busy or at its sending limit for 24 hours." : "Not sent: no mailbox is set up.");
            }
            Exception? last = null;
            foreach (var box in boxes)
            {
                try
                {
                    await MailService.SendAsync(box.Config, m.To, m.Subject, m.Body, replyTo ?? m.ReplyTo, fromName, ct, m.Headers, HtmlOf(m, false, agency?.AgencyName));
                    guard.Sent(box, m);
                    _via = (_via != null ? _via + ", " : "") + "mailbox: " + box.Name;
                    return;
                }
                catch (Exception ex) { last = ex; guard.Failed(box, MailService.Explain(ex)); logger.LogWarning("Mailbox {Box} failed: {Error}", box.Name, ex.Message); }
            }
            // Every mailbox failed: wait a little and try again (they are paused, so the next try picks one that is back).
            if (guard.Hold(m, DateTime.UtcNow.AddMinutes(5))) { _held = true; return; }
            guard.Record(m, "failed");
            throw last!;
        }
        var o = smtp.Value;
        if (!o.Enabled || string.IsNullOrWhiteSpace(o.Host))
        {
            if (env.IsDevelopment()) logger.LogInformation("[EMAIL] to {To}: {Subject}\n{Body}", m.To, m.Subject, m.Body);
            else logger.LogWarning("Email not sent to {To}: SMTP is not configured ({Subject})", Messaging.Mask(m.To), m.Sensitive ? "one-time code" : m.Subject);
            return;
        }
        using var client = new SmtpClient(o.Host, o.Port) { EnableSsl = o.UseSsl };
        if (!string.IsNullOrEmpty(o.Username)) client.Credentials = new NetworkCredential(o.Username, o.Password);
        using var mail = new MailMessage(new MailAddress(o.From, o.FromName), new MailAddress(m.To))
        {
            Subject = m.Subject,
            Body = m.Body,
            IsBodyHtml = false
        };
        MailService.AddHtml(mail, HtmlOf(m, false, agency?.AgencyName));
        if ((replyTo ?? m.ReplyTo) is { Length: > 0 } rt) mail.ReplyToList.Add(new MailAddress(rt));
        foreach (var (k, v) in m.Headers ?? []) mail.Headers.Add(k, v);
        await client.SendMailAsync(mail, ct);
    }
}

/// <summary>
/// Creates in-app notifications and sends a matching email.
/// The notification is saved together with the caller's SaveChanges. The email is queued right away.
/// </summary>
public class NotificationService(AppDbContext db, MessageQueue queue, IConfiguration config, IHttpContextAccessor? http = null)
{
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');

    /// <summary>In-app always; email, SMS, WhatsApp and an alert call (missed call) when asked (sent by MSG91 / SMTP when configured).</summary>
    /// <param name="facts">Detail lines ("PNR", "AB12CD") shown as the email's details card and kept in the text (27 Nov 2026).</param>
    public async Task NotifyAsync(int userId, string type, string title, string message, string? link = null, bool email = true, bool sms = false, bool whatsapp = false, bool call = false,
        IReadOnlyList<EmailFact>? facts = null, bool noWhatsApp = false)
    {
        db.Notifications.Add(new Notification { UserId = userId, Type = type, Title = title, Message = message, Link = link });
        // Account manager (26 Nov 2026): the agency's plan, account and fee alerts also go to its MP4 account manager.
        if (ManagerAlerts.For(type)) await CopyToManagerAsync(userId, type, title, message);
        // WhatsApp alerts add-on (25 Nov 2026): the agency picked this group; sent by MP4's NEXA account (free per plan, then wallet) or its own.
        var wa = !noWhatsApp && WaRules.AlertFor(userId, type);
        if (!email && !sms && !whatsapp && !call && !wa) return;

        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (user == null) return;
        // Admin → Email & alerts can switch email off per alert type (the bell always gets it).
        if (email && !MailRules.EmailOn(type)) email = false;
        if (!email && !sms && !whatsapp && !call && !wa) return;
        if (email && !string.IsNullOrWhiteSpace(user.Email))
        {
            // Critical alerts (security, account, admin / settings): who did it, from where (IP, location, browser, device; 27 Nov 2026).
            if (DeviceInfo.IsCritical(type) && http?.HttpContext is { } hc && !config.GetValue("Alerts:NoDevice", false))
            {
                try { facts = [.. facts ?? [], .. await DeviceInfo.FactsAsync(hc, db)]; } catch { /* details are extra, never block the alert */ }
            }
            // The alert's email template (Admin → Email & alerts → Alert list → Edit; 28 Nov 2026), else the normal text.
            var (subject, body) = MailTemplates.Email(type, user.FirstName, user.AgencyName, title, message, facts, link != null && BaseUrl.Length > 0 ? BaseUrl + link : null);
            queue.Enqueue(new OutgoingMessage("email", user.Email, subject, body, userId, Kind: type, Link: link, ToAdmin: user.Role == UserRole.Admin));
        }
        if (sms && !string.IsNullOrWhiteSpace(user.Phone))
            queue.Enqueue(new OutgoingMessage("sms", user.Phone, "", $"{Brand.Name}: {title}. {message}", userId));
        if (wa && !string.IsNullOrWhiteSpace(user.Phone))
            queue.Enqueue(new OutgoingMessage("wa", user.Phone, title, MailTemplates.WhatsApp(type, user.FirstName, user.AgencyName, title, message, link != null && BaseUrl.Length > 0 ? BaseUrl + link : null), userId, Kind: type, Link: link));
        // The older MSG91 WhatsApp path, only while MP4's WhatsApp supplier (NEXA) is not switched on.
        else if (whatsapp && !WaRules.Ready && !string.IsNullOrWhiteSpace(user.Phone))
            queue.Enqueue(new OutgoingMessage("whatsapp", user.Phone, title, message, userId));
        if (call && !string.IsNullOrWhiteSpace(user.Phone))
            queue.Enqueue(new OutgoingMessage("call", user.Phone, title, $"{Brand.Name} alert. {title}.", userId));
    }

    private async Task CopyToManagerAsync(int agencyId, string type, string title, string message)
    {
        var a = await db.Users.AsNoTracking().Where(u => u.Id == agencyId && u.Role == UserRole.Agent && u.AccountManagerId != null)
            .Select(u => new { u.AgencyName, u.Email, u.AccountManagerId }).FirstOrDefaultAsync();
        if (a == null) return;
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == OnboardingService.Key).Select(x => x.Value).FirstOrDefaultAsync();
        OnboardSettings s; try { s = raw == null ? new() : Contracts.Json.Deserialize<OnboardSettings>(raw) ?? new(); } catch { s = new(); }
        if (!s.AlertManager) return;
        await NotifyAsync(a.AccountManagerId!.Value, "manager." + type, $"{a.AgencyName}: {title}", $"Your agency {a.AgencyName}: {message}", $"/admin/agents?q={Uri.EscapeDataString(a.Email)}");
    }

    public async Task NotifyAdminsAsync(string type, string title, string message, string? link = null, bool whatsapp = false, int? except = null)
    {
        var admins = await db.Users.Where(u => u.Role == UserRole.Admin && u.Status == AccountStatus.Active && (except == null || u.Id != except)).Select(u => u.Id).ToListAsync();
        foreach (var id in admins) await NotifyAsync(id, type, title, message, link, whatsapp: whatsapp);
        // Extra admin alert recipients (Admin → Email & alerts), e.g. operations@.
        if (MailRules.EmailOn(type))
            foreach (var to in MailRules.AdminTo)
                queue.Enqueue(new OutgoingMessage("email", to, $"{title} | {Brand.Name} admin", $"{message}\n\n" + (link != null && BaseUrl.Length > 0 ? $"Open: {BaseUrl}{link}\n\n" : "") + $"{Brand.Name}", Kind: type, Link: link, ToAdmin: true));
    }
}
