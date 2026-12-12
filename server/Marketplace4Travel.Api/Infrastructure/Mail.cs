using System.Net;
using Marketplace4Travel.Api.Contracts;
using System.Net.Mail;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Email (owner, 24 Nov 2026: "i have mail credential, need to set up a screen for admin for alerts ... if any of the business deals, agency
/// need to contact their own email credentials"; chose: own email for emails to the agency's customers and sub-agents, agencies on the plans
/// admin picks, and on the admin screen a delivery log, email on / off per alert type and extra admin alert recipients).
/// - Platform email: Admin → System → Email &amp; alerts. SMTP saved here (password encrypted) wins over the Smtp section of the env file.
/// - Agency's own email: Account → Email settings (owner only). Emails to the agency's customers and sub-agents (booking change notices,
///   review links, website order emails, staff CRM alerts) go out from it; if it fails, MP4's email sends them "from {agency} via
///   Marketplace4Travel" with the agency as reply-to, and the agency sees the error.
/// </summary>
public class AgencyMailAccount
{
    public int UserId { get; set; }
    public bool Enabled { get; set; } = true;
    public string Host { get; set; } = "";
    public int Port { get; set; } = 587;
    public bool UseSsl { get; set; } = true;
    public string Username { get; set; } = "";
    public string PasswordProtected { get; set; } = "";
    public string FromAddress { get; set; } = "";
    public string? FromName { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? LastSentAt { get; set; }
    public DateTime? LastErrorAt { get; set; }
    public string? LastError { get; set; }
}

public record SmtpConfig(string Host, int Port, bool UseSsl, string? Username, string? Password, string From, string FromName);

public record MailGroup(string Key, string Label, string[] Prefixes);
public record PlatformMailView(bool Enabled, string Host, int Port, bool UseSsl, string? Username, bool PasswordSet, string From, string FromName, string Source,
    List<string> OffGroups, List<string> AdminRecipients, bool OwnEnabled, List<string> OwnPlans, List<int> OwnBlocked, List<MailGroup> Groups);
public record PlatformMailUpdate(bool Enabled, string? Host, int Port, bool UseSsl, string? Username, string? Password, string? From, string? FromName,
    List<string>? OffGroups, List<string>? AdminRecipients, bool OwnEnabled, List<string>? OwnPlans, List<int>? OwnBlocked);
public record MailTestRequest(string? To);
public record MailLogDto(DateTime At, string Action, string Title, string? Error, int? OwnerUserId);
public record AgencyMailView(bool Allowed, string? WhyNot, bool Set, bool Enabled, string Host, int Port, bool UseSsl, string Username, bool PasswordSet, string FromAddress, string? FromName,
    DateTime? LastSentAt, DateTime? LastErrorAt, string? LastError, List<string> UsedFor);
public record AgencyMailUpdate(bool Enabled, string Host, int Port, bool UseSsl, string Username, string? Password, string FromAddress, string? FromName);
public record AgencyMailRow(int UserId, string Agency, string Plan, string FromAddress, bool Enabled, DateTime? LastSentAt, string? LastError);

/// <summary>Process-wide email rules (loaded at start and after every save): platform SMTP, alert types with email off, extra admin recipients.</summary>
public static class MailRules
{
    public static readonly List<MailGroup> Groups =
    [
        new("booking", "Bookings: requests, confirmations, changes, cancellations", ["booking"]),
        new("payment", "Payments, credit and payouts", ["payment", "credit", "payout", "gateway"]),
        new("plan", "Plans and add-ons", ["plan", "addon"]),
        new("fees", "Platform fees and paid services", ["fees", "service"]),
        new("connection", "Handshakes (connections)", ["connection"]),
        new("channel", "Agency website and partner API orders", ["channel", "portal"]),
        new("requests", "Product, transfer and airline fare requests", ["preq", "transfer", "flight"]),
        new("visa", "Visa applications", ["visa"]),
        new("support", "Support, complaints, chats, SLA and reviews", ["escalation", "complaint", "support", "chat", "penalty", "trust", "review"]),
        new("crm", "CRM follow-ups and to-do", ["crm", "todo"]),
        new("staffsla", "Staff SLA: reminders, late work, hand-overs, daily summary", ["staffsla"]),
        new("stock", "Stock and stock-risk alerts", ["stock", "risk"]),
        new("deal", "Deal announcements from your suppliers", ["deal"]),
        new("pulse", "Sales pulse: sudden peaks, drops, sellers gone quiet", ["pulse"]),
        new("target", "Sales targets: achieved, behind pace, weekly summary", ["target"]),
        new("manager", "Account manager: your agencies' sign-ups, plans, account and fee alerts", ["manager"]),
        new("ticket", "Ticket resale", ["ticket", "resale"]),
        new("ads", "Advertising", ["ads"]),
        new("supplierapi", "Supplier APIs", ["supplierapi"]),
        new("other", "Other alerts", []),
    ];
    public static volatile SmtpConfig? Platform;
    public static volatile HashSet<string> Off = [];
    public static volatile List<string> AdminTo = [];
    /// <summary>Per alert type (28 Nov 2026, Alert list): "on" / "off" over its group; a pattern "x.*" covers every type starting with "x.".</summary>
    public static volatile Dictionary<string, string> TypeOverrides = new();
    public static string? TypeOverride(string type) => TypeOverrides.TryGetValue(type, out var v) ? v : null;

    public static string GroupOf(string type)
    {
        var prefix = type.Split('.')[0];
        return Groups.FirstOrDefault(g => g.Prefixes.Contains(prefix))?.Key ?? "other";
    }
    /// <summary>Is email on for this alert type? (The bell always gets it.)</summary>
    public static bool EmailOn(string type)
    {
        if (type.StartsWith("account.")) return true; // account emails (sign-up, approval, suspended, listing taken off sale) always go
        var o = TypeOverride(type) ?? TypeOverrides.Where(kv => kv.Key.EndsWith(".*") && type.StartsWith(kv.Key[..^1])).Select(kv => kv.Value).FirstOrDefault();
        return o == "on" || (o != "off" && !Off.Contains(GroupOf(type)));
    }
}

public class MailService(AppDbContext db, IDataProtectionProvider protection, IOptions<SmtpOptions> smtp, MessageQueue queue, IConfiguration config, MailGuard guard)
{
    private IDataProtector P => protection.CreateProtector("mail-smtp");
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');
    private static readonly string[] AllPlans = Enum.GetNames<PlanTier>();
    private static readonly Regex EmailRx = new(@"^[^@\s]+@[^@\s]+\.[^@\s]+$");

    private async Task<Dictionary<string, string>> SettingsAsync() =>
        await db.SiteSettings.AsNoTracking().Where(s => s.Key.StartsWith("mail.")).ToDictionaryAsync(s => s.Key, s => s.Value);
    private static List<string> List(Dictionary<string, string> s, string k, string? def = null) =>
        (s.TryGetValue(k, out var v) ? v : def ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();

    /// <summary>Loads the rules into MailRules (start, after saves).</summary>
    public async Task LoadAsync()
    {
        var s = await SettingsAsync();
        MailRules.Off = [.. List(s, "mail.off")];
        MailRules.AdminTo = List(s, "mail.adminTo");
        var tpls = new Dictionary<string, AlertTemplate>();
        foreach (var (k, raw) in s.Where(kv => kv.Key.StartsWith(TplKey)))
            try { if (Json.Deserialize<AlertTemplate>(raw) is { } t) tpls[k[TplKey.Length..]] = t; } catch { /* a broken one is skipped */ }
        MailTemplates.All = tpls;
        try { MailRules.TypeOverrides = s.TryGetValue(TypeKey, out var to) ? Json.Deserialize<Dictionary<string, string>>(to) ?? new() : new(); } catch { MailRules.TypeOverrides = new(); }
        MailRules.Platform = await PlatformAsync(s);
        await LoadGuardAsync(s);
    }

    // ---- Email guard + extra mailboxes (28 Nov 2026) ----
    private const string GuardKey = "mail.guard", BoxesKey = "mail.boxes", TypeKey = "mail.typeOverrides", TplKey = "mail.tpl.";

    /// <summary>Saves (or with null removes) one alert's email template.</summary>
    public async Task SetTemplateAsync(string type, AlertTemplate? t)
    {
        // One setting per alert ("mail.tpl.{type}"), so no single value grows past the 4,000-character column.
        var key = TplKey + type;
        if (t == null)
        {
            var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
            if (row != null) { db.SiteSettings.Remove(row); await db.SaveChangesAsync(); }
            await LoadAsync();
            return;
        }
        var json = Json.Serialize(t);
        if (json.Length > 3900) throw new AppException("This template is too long. Shorten the texts (all fields together, about 3,500 characters).");
        await PutAsync(key, json);
    }

    /// <summary>Email on / off for one alert type (null = follow its group).</summary>
    public async Task SetTypeOverrideAsync(string type, string? value)
    {
        var d = new Dictionary<string, string>(MailRules.TypeOverrides);
        if (value == null) d.Remove(type); else d[type] = value;
        await PutAsync(TypeKey, Json.Serialize(d));
    }

    public async Task<List<MailBoxSaved>> BoxesAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(x => x.Key == BoxesKey).Select(x => x.Value).FirstOrDefaultAsync();
        try { return raw == null ? [] : Json.Deserialize<List<MailBoxSaved>>(raw) ?? []; } catch { return []; }
    }
    private async Task PutAsync(string key, string value)
    {
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == key);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = key, Value = value }); else row.Value = value;
        await db.SaveChangesAsync();
        await LoadAsync();
    }
    public Task SetBoxesAsync(List<MailBoxSaved> boxes) => PutAsync(BoxesKey, Json.Serialize(boxes));
    public Task SetGuardAsync(MailGuardSettings s) => PutAsync(GuardKey, Json.Serialize(s));

    /// <summary>The SMTP of one mailbox ("main" = the Email account tab).</summary>
    public async Task<SmtpConfig?> BoxConfigAsync(string id)
    {
        if (id == "main") return await PlatformAsync();
        var b = (await BoxesAsync()).FirstOrDefault(x => x.Id == id);
        return b == null ? null : Config(b);
    }
    private SmtpConfig Config(MailBoxSaved b)
    {
        string? pass = null;
        if (b.PassProtected.Length > 0) { try { pass = P.Unprotect(b.PassProtected); } catch { pass = null; } }
        return new SmtpConfig(b.Host, b.Port, b.UseSsl, b.User, pass, b.From, b.FromName);
    }

    private async Task LoadGuardAsync(Dictionary<string, string> s)
    {
        MailGuardSettings g;
        try { g = s.TryGetValue(GuardKey, out var raw) ? Json.Deserialize<MailGuardSettings>(raw) ?? new() : new(); } catch { g = new(); }
        // Tests (tests/run-suites.sh): MailGuard:Enabled=false = no limits, no repeats check, no cap, no digest.
        if (!config.GetValue("MailGuard:Enabled", true)) g = new MailGuardSettings { SpeedOn = false, NoRepeatOn = false, CapOn = false, DigestOn = false, MainPurposes = g.MainPurposes };
        var boxes = new List<MailGuard.Box>();
        if (MailRules.Platform is { } main)
            boxes.Add(new MailGuard.Box { Id = "main", Name = "Main mailbox", Main = true, Config = main, Purposes = [.. g.MainPurposes.DefaultIfEmpty("all")],
                PerMinute = g.MainPerMinute, PerHour = g.MainPerHour, PerDay = g.MainPerDay });
        List<MailBoxSaved> saved;
        try { saved = s.TryGetValue(BoxesKey, out var rb) ? Json.Deserialize<List<MailBoxSaved>>(rb) ?? [] : []; } catch { saved = []; }
        foreach (var b in saved.Where(b => b.Enabled && b.Host.Length > 0))
            boxes.Add(new MailGuard.Box { Id = b.Id, Name = b.Name, Main = false, Config = Config(b), Purposes = [.. b.Purposes.DefaultIfEmpty("all")], PerMinute = b.PerMinute, PerHour = b.PerHour, PerDay = b.PerDay });
        guard.Load(g, boxes);
        if (guard.NeedsCounts)
        {
            var since = DateTime.UtcNow.AddDays(-1);
            var rows = await db.AuditLogs.AsNoTracking().Where(a => a.Category == AuditCategory.Notification && a.Action == "email.sent" && a.At >= since)
                .OrderBy(a => a.At).Select(a => new { a.At, a.Title }).ToListAsync();
            guard.SeedCounts(rows.Select(r => (r.At, System.Text.RegularExpressions.Regex.Match(r.Title, @"mailbox: ([^,)]+)") is { Success: true } mm ? mm.Groups[1].Value : "Main mailbox")));
        }
    }

    /// <summary>The platform SMTP: saved on screen (wins), else the env file / appsettings; null = not set up (emails are only logged).</summary>
    private async Task<SmtpConfig?> PlatformAsync(Dictionary<string, string>? s = null)
    {
        s ??= await SettingsAsync();
        if (s.TryGetValue("mail.host", out var host) && !string.IsNullOrWhiteSpace(host))
        {
            if (s.GetValueOrDefault("mail.enabled") != "true") return null;
            string? pass = null;
            if (s.TryGetValue("mail.pass", out var enc) && enc.Length > 0) { try { pass = P.Unprotect(enc); } catch { pass = null; } }
            return new SmtpConfig(host, int.TryParse(s.GetValueOrDefault("mail.port"), out var port) ? port : 587, s.GetValueOrDefault("mail.ssl") != "false",
                s.GetValueOrDefault("mail.user"), pass, s.GetValueOrDefault("mail.from") ?? "", s.GetValueOrDefault("mail.fromName") ?? "Marketplace4Travel");
        }
        var o = smtp.Value;
        return o.Enabled && !string.IsNullOrWhiteSpace(o.Host) ? new SmtpConfig(o.Host, o.Port, o.UseSsl, o.Username, o.Password, o.From, o.FromName) : null;
    }

    public async Task<PlatformMailView> ViewAsync()
    {
        var s = await SettingsAsync();
        var onScreen = !string.IsNullOrWhiteSpace(s.GetValueOrDefault("mail.host"));
        var o = smtp.Value;
        return new PlatformMailView(
            onScreen ? s.GetValueOrDefault("mail.enabled") == "true" : o.Enabled,
            onScreen ? s["mail.host"] : o.Host, onScreen ? (int.TryParse(s.GetValueOrDefault("mail.port"), out var p) ? p : 587) : o.Port,
            onScreen ? s.GetValueOrDefault("mail.ssl") != "false" : o.UseSsl, onScreen ? s.GetValueOrDefault("mail.user") : o.Username,
            onScreen ? !string.IsNullOrEmpty(s.GetValueOrDefault("mail.pass")) : !string.IsNullOrEmpty(o.Password),
            onScreen ? s.GetValueOrDefault("mail.from") ?? "" : o.From, onScreen ? s.GetValueOrDefault("mail.fromName") ?? "Marketplace4Travel" : o.FromName,
            onScreen ? "Saved on this screen" : o.Enabled && !string.IsNullOrWhiteSpace(o.Host) ? "Server settings file" : "Not set up",
            List(s, "mail.off"), List(s, "mail.adminTo"), s.GetValueOrDefault("mail.own.enabled") != "false", List(s, "mail.own.plans", string.Join(",", AllPlans)),
            List(s, "mail.own.blocked").Select(x => int.TryParse(x, out var i) ? i : 0).Where(i => i > 0).ToList(), MailRules.Groups);
    }

    public async Task SaveAsync(PlatformMailUpdate u)
    {
        var host = (u.Host ?? "").Trim();
        if (u.Enabled && host.Length == 0) throw new AppException("Enter the mail server (SMTP host), e.g. smtp.gmail.com.");
        if (u.Port is < 1 or > 65535) throw new AppException("The port must be between 1 and 65535 (usually 587 or 465).");
        var from = (u.From ?? "").Trim();
        if (host.Length > 0 && !EmailRx.IsMatch(from)) throw new AppException("Enter the sender address (From), e.g. alerts@marketplace4travel.com.");
        var admins = (u.AdminRecipients ?? []).Select(x => x.Trim()).Where(x => x.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (admins.FirstOrDefault(x => !EmailRx.IsMatch(x)) is { } bad) throw new AppException($"\"{bad}\" is not an email address.");
        if (admins.Count > 10) throw new AppException("Up to 10 extra admin alert addresses.");
        var off = (u.OffGroups ?? []).Where(g => MailRules.Groups.Any(x => x.Key == g)).Distinct().ToList();
        var plans = (u.OwnPlans ?? AllPlans.ToList()).Where(p => AllPlans.Contains(p)).Distinct().ToList();
        var values = new Dictionary<string, string>
        {
            ["mail.enabled"] = u.Enabled ? "true" : "false", ["mail.host"] = host, ["mail.port"] = u.Port.ToString(), ["mail.ssl"] = u.UseSsl ? "true" : "false",
            ["mail.user"] = (u.Username ?? "").Trim(), ["mail.from"] = from, ["mail.fromName"] = string.IsNullOrWhiteSpace(u.FromName) ? "Marketplace4Travel" : u.FromName.Trim(),
            ["mail.off"] = string.Join(",", off), ["mail.adminTo"] = string.Join(",", admins), ["mail.own.enabled"] = u.OwnEnabled ? "true" : "false",
            ["mail.own.plans"] = string.Join(",", plans), ["mail.own.blocked"] = string.Join(",", (u.OwnBlocked ?? []).Distinct()),
        };
        if (!string.IsNullOrEmpty(u.Password)) values["mail.pass"] = P.Protect(u.Password);
        if (host.Length == 0) values["mail.pass"] = "";
        var rows = await db.SiteSettings.Where(x => values.Keys.Contains(x.Key)).ToDictionaryAsync(x => x.Key);
        foreach (var (k, v) in values)
            if (rows.TryGetValue(k, out var r)) r.Value = v; else db.SiteSettings.Add(new SiteSetting { Key = k, Value = v });
        await db.SaveChangesAsync();
        await LoadAsync();
    }

    /// <summary>Plain text stays the body; the branded HTML is an alternative part (clients that show text only still get everything).</summary>
    public static void AddHtml(MailMessage mail, string? html)
    {
        if (string.IsNullOrEmpty(html)) return;
        mail.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(mail.Body, System.Text.Encoding.UTF8, "text/plain"));
        mail.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(html, System.Text.Encoding.UTF8, "text/html"));
    }

    public static async Task SendAsync(SmtpConfig c, string to, string subject, string body, string? replyTo, string? fromName, CancellationToken ct = default, Dictionary<string, string>? headers = null, string? html = null)
    {
        using var client = new SmtpClient(c.Host, c.Port) { EnableSsl = c.UseSsl, Timeout = 20000 };
        if (!string.IsNullOrEmpty(c.Username)) client.Credentials = new NetworkCredential(c.Username, c.Password);
        using var mail = new MailMessage(new MailAddress(c.From, fromName ?? c.FromName), new MailAddress(to)) { Subject = subject, Body = body, IsBodyHtml = false };
        if (!string.IsNullOrWhiteSpace(replyTo)) mail.ReplyToList.Add(new MailAddress(replyTo));
        foreach (var (k, v) in headers ?? []) mail.Headers.Add(k, v);
        AddHtml(mail, html);
        await client.SendMailAsync(mail, ct);
    }

    /// <summary>Sends a test now (not through the queue) and returns the error, if any.</summary>
    public async Task<string?> TestPlatformAsync(string to)
    {
        if (!EmailRx.IsMatch(to ?? "")) throw new AppException("Enter the address to send the test to.");
        var c = await PlatformAsync() ?? throw new AppException("Save the email settings (switched on) first.");
        const string text = "Hello,\n\nThis is a test email from Marketplace4Travel. Your email settings work.\n\nSent from: Admin → Email & alerts\nLayout: branded HTML with a plain-text copy\n\nTeam Marketplace4Travel";
        var html = EmailLayout.Render(EmailLayout.FromPlain("Test email", text) with { Badge = "Test", Tone = "good" }, "Marketplace4Travel",
            BaseUrl.Length > 0 ? BaseUrl + (BrandingController.ActiveUrl ?? "/logo.png") : null, "Marketplace4Travel email settings test.");
        try { await SendAsync(c, to!, "Test email | Marketplace4Travel", text, null, null, html: html); return null; }
        catch (Exception ex) { return Explain(ex); }
    }

    /// <summary>A sample of each email design for Admin → Email & alerts → "Preview the email designs".</summary>
    public static string Preview(string? kind, string baseUrl)
    {
        if (kind == "otp") return EmailLayout.Otp("Priya", "482913", "login", baseUrl).Html;
        var link = baseUrl.Length > 0 ? baseUrl : "http://localhost:5082";
        var (type, subject, body, agency) = kind switch
        {
            "booking" => ("booking.confirmed", "Booking confirmed", "Hello Priya,\n\nBK00123: Goa Beach Holiday 4N has been confirmed by Coastal Holidays. Reference: ABC123.\n\nBooking: BK00123\nProduct: Goa Beach Holiday 4N\nTravel date: Sat, 12 Dec 2026\nQuantity: 2 pax\nCustomer: Ravi Kumar\nPNR / confirmation no.: ABC123\nSupplier: Coastal Holidays\nTotal: INR 48,500.00\n\nOpen: " + link + "/app/trips?booking=123\n\nTeam Marketplace4Travel", (string?)null),
            "payment" => ("payment.reminder", "Payment due", "Hello Priya,\n\nPayment reminder from Coastal Holidays: INR 12,500 (2nd instalment) for BK00123 (Goa Beach Holiday 4N).\n\nBooking: BK00123\nProduct: Goa Beach Holiday 4N\nAmount: INR 12,500 (2nd instalment)\nDue date: Tue, 15 Dec 2026 (today)\nPay to: Coastal Holidays\n\nOpen: " + link + "/app/payments?tab=pay\n\nTeam Marketplace4Travel", null),
            "report" => ("pulse.daily", "Sales report 27 Nov: INR 1,25,000", "Hello Priya,\n\nToday INR 1,25,000 from 14 sales (usual full day INR 98,000): Good. Top product: Flights INR 80,000.\n\nSales today: INR 1,25,000 (14 confirmed)\nBookings made today: 17 (INR 1,52,000)\nUsual full day: INR 98,000\nHow today went: Good\nYesterday: INR 91,000 (11)\n30-day average: INR 96,500\nTop product today: Flights: INR 80,000\n\nOpen: " + link + "/app/sales-pulse\n\nTeam Marketplace4Travel", null),
            "agency" => ("", "Your booking with Skyline Travels", "Dear Ravi,\n\nThank you for booking with us. Your Goa Beach Holiday 4N is confirmed for Sat, 12 Dec 2026.\n\nReference: WEB00045\nTravellers: 2 adults\n\nView: " + link + "/p/skyline\n\nRegards,\nSkyline Travels", "Skyline Travels"),
            _ => ("stock.expiring", "Stops selling in 6 day(s): Dubai Desert Safari", "Hello Priya,\n\n\"Dubai Desert Safari\" stops selling on 03 Dec, 00:00 Dubai time (last date 05 Dec 2026, cut-off 2 days before travel). 12 pax still unsold. Extend the dates to keep selling; otherwise it goes off sale then.\n\nOpen: " + link + "/app/inventory/42\n\nTeam Marketplace4Travel", null),
        };
        var m = new OutgoingMessage("email", "preview@example.com", $"{subject} | Marketplace4Travel", body, SenderAgencyId: agency != null ? 1 : null, Kind: type);
        return EmailLayout.For(m, baseUrl, agency);
    }

    public static string Explain(Exception ex)
    {
        var m = ex.InnerException?.Message is { Length: > 0 } inner ? $"{ex.Message} ({inner})" : ex.Message;
        if (m.Contains("5.7.") || m.Contains("Authentication", StringComparison.OrdinalIgnoreCase))
            m += " Check the user name and password. Gmail / Google Workspace and Outlook need an app password (not the normal login password).";
        return m.Length > 500 ? m[..500] : m;
    }

    public async Task<List<MailLogDto>> LogAsync(bool failedOnly, int? ownerId = null)
    {
        var q = db.AuditLogs.AsNoTracking().Where(a => a.Category == AuditCategory.Notification && (a.Action == "email.sent" || a.Action == "email.failed" || a.Action == "email.skipped" || a.Action == "email.digest"));
        if (failedOnly) q = q.Where(a => a.Action == "email.failed");
        if (ownerId != null) q = q.Where(a => a.OwnerUserId == ownerId);
        var rows = await q.OrderByDescending(a => a.Id).Take(200).Select(a => new { a.At, a.Action, a.Title, a.ChangesJson, a.OwnerUserId }).ToListAsync();
        return rows.Select(r => new MailLogDto(r.At, r.Action, r.Title, r.Action != "email.sent" ? (Json.Deserialize<List<AuditChange>>(r.ChangesJson ?? "[]") ?? []).FirstOrDefault()?.New : null, r.OwnerUserId)).ToList();
    }

    // ---------------- Agency's own email ----------------

    public static readonly List<string> OwnUsedFor =
        ["Booking change notices to your customers", "Review links to travellers", "Order emails to travellers and sub-agents on your website", "CRM alerts to your staff logins"];

    private async Task<(bool Ok, string? Why)> AllowedAsync(int userId)
    {
        var s = await SettingsAsync();
        if (s.GetValueOrDefault("mail.own.enabled") == "false") return (false, "Marketplace4Travel has switched agencies' own email off for now.");
        if (List(s, "mail.own.blocked").Contains(userId.ToString())) return (false, "Your own email is switched off by Marketplace4Travel. Contact support.");
        var plan = await db.Users.AsNoTracking().Where(x => x.Id == userId).Select(x => x.Plan).FirstAsync();
        if (!List(s, "mail.own.plans", string.Join(",", AllPlans)).Contains(plan.ToString())) return (false, "Your own email is available on higher plans.");
        return (true, null);
    }

    public async Task<AgencyMailView> AgencyViewAsync(int userId)
    {
        var (ok, why) = await AllowedAsync(userId);
        var a = await db.AgencyMailAccounts.AsNoTracking().FirstOrDefaultAsync(x => x.UserId == userId);
        return a == null
            ? new AgencyMailView(ok, why, false, false, "", 587, true, "", false, "", null, null, null, null, OwnUsedFor)
            : new AgencyMailView(ok, why, true, a.Enabled, a.Host, a.Port, a.UseSsl, a.Username, a.PasswordProtected.Length > 0, a.FromAddress, a.FromName, a.LastSentAt, a.LastErrorAt, a.LastError, OwnUsedFor);
    }

    public async Task<AgencyMailView> AgencySaveAsync(int userId, AgencyMailUpdate u)
    {
        var (ok, why) = await AllowedAsync(userId);
        if (!ok) throw new AppException(why!, 403);
        var host = (u.Host ?? "").Trim();
        if (host.Length < 3 || host.Contains(' ')) throw new AppException("Enter your mail server (SMTP host), e.g. smtp.gmail.com.");
        if (u.Port is < 1 or > 65535) throw new AppException("The port must be between 1 and 65535 (usually 587 or 465).");
        if (!EmailRx.IsMatch((u.FromAddress ?? "").Trim())) throw new AppException("Enter your sender address, e.g. bookings@youragency.com.");
        if (string.IsNullOrWhiteSpace(u.Username)) throw new AppException("Enter the mail login (usually your email address).");
        var a = await db.AgencyMailAccounts.FirstOrDefaultAsync(x => x.UserId == userId);
        if (a == null)
        {
            if (string.IsNullOrEmpty(u.Password)) throw new AppException("Enter the password (an app password for Gmail / Outlook).");
            a = new AgencyMailAccount { UserId = userId }; db.AgencyMailAccounts.Add(a);
        }
        a.Enabled = u.Enabled; a.Host = host; a.Port = u.Port; a.UseSsl = u.UseSsl; a.Username = u.Username.Trim()[..Math.Min(200, u.Username.Trim().Length)];
        a.FromAddress = u.FromAddress.Trim(); a.FromName = string.IsNullOrWhiteSpace(u.FromName) ? null : u.FromName.Trim()[..Math.Min(120, u.FromName.Trim().Length)];
        if (!string.IsNullOrEmpty(u.Password)) a.PasswordProtected = P.Protect(u.Password);
        a.UpdatedAt = DateTime.UtcNow; a.LastError = null; a.LastErrorAt = null;
        await db.SaveChangesAsync();
        return await AgencyViewAsync(userId);
    }

    public async Task AgencyDeleteAsync(int userId)
    {
        var a = await db.AgencyMailAccounts.FirstOrDefaultAsync(x => x.UserId == userId);
        if (a != null) { db.AgencyMailAccounts.Remove(a); await db.SaveChangesAsync(); }
    }

    /// <summary>The agency's own SMTP when it may be used (allowed, switched on, password readable); else null.</summary>
    public async Task<(SmtpConfig? Config, AgencyMailAccount? Account)> AgencyConfigAsync(int userId)
    {
        var a = await db.AgencyMailAccounts.FirstOrDefaultAsync(x => x.UserId == userId);
        if (a == null || !a.Enabled || !(await AllowedAsync(userId)).Ok) return (null, a);
        string pass;
        try { pass = P.Unprotect(a.PasswordProtected); } catch { return (null, a); }
        var brand = a.FromName ?? await db.Users.AsNoTracking().Where(x => x.Id == userId).Select(x => x.AgencyName).FirstAsync();
        return (new SmtpConfig(a.Host, a.Port, a.UseSsl, a.Username, pass, a.FromAddress, brand), a);
    }

    public async Task<string?> AgencyTestAsync(int userId, string? to)
    {
        var me = await db.Users.AsNoTracking().Where(x => x.Id == userId).Select(x => new { x.Email, x.AgencyName }).FirstAsync();
        var target = string.IsNullOrWhiteSpace(to) ? me.Email : to.Trim();
        if (!EmailRx.IsMatch(target)) throw new AppException("Enter the address to send the test to.");
        var (c, a) = await AgencyConfigAsync(userId);
        if (c == null) throw new AppException(a == null ? "Save your email settings first." : !a.Enabled ? "Switch your email on first." : "Your own email can't be used now.");
        try
        {
            await SendAsync(c, target, $"Test email | {me.AgencyName}", $"This is a test email from {me.AgencyName} through Marketplace4Travel. Your email settings work.", null, null);
            a!.LastSentAt = DateTime.UtcNow; a.LastError = null; a.LastErrorAt = null; await db.SaveChangesAsync(); return null;
        }
        catch (Exception ex) { var e = Explain(ex); a!.LastError = e; a.LastErrorAt = DateTime.UtcNow; await db.SaveChangesAsync(); return e; }
    }

    public async Task<List<AgencyMailRow>> AgencyListAsync()
    {
        var rows = await db.AgencyMailAccounts.AsNoTracking().Join(db.Users, a => a.UserId, u => u.Id, (a, u) => new { a.UserId, u.AgencyName, u.Plan, a.FromAddress, a.Enabled, a.LastSentAt, a.LastError })
            .Take(500).ToListAsync();
        return rows.Select(x => new AgencyMailRow(x.UserId, x.AgencyName, x.Plan.ToString(), x.FromAddress, x.Enabled, x.LastSentAt, x.LastError)).OrderBy(x => x.Agency).ToList();
    }

    // ---------------- Emails for the agency's customers / sub-agents ----------------

    /// <summary>Queues an email to the agency's customer or sub-agent: sent from the agency's own email when set up, else MP4's on its behalf.</summary>
    public void ForAgency(int agencyId, string to, string subject, string body)
    {
        if (string.IsNullOrWhiteSpace(to) || !EmailRx.IsMatch(to.Trim())) return;
        queue.Enqueue(new OutgoingMessage("email", to.Trim(), subject, body, null, false, agencyId));
    }
}

/// <summary>Loads the email rules a few seconds after start.</summary>
public class MailRulesLoader(IServiceScopeFactory scopes, ILogger<MailRulesLoader> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(3), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<MailService>().LoadAsync(); }
            catch (Exception ex) { log.LogWarning(ex, "Email rules could not be loaded"); }
            try { await Task.Delay(TimeSpan.FromMinutes(10), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

[ApiController]
[Route("api/admin/mail")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminMailController(MailService mail) : ControllerBase
{
    [HttpGet] public Task<PlatformMailView> Get() => mail.ViewAsync();
    [HttpPut] public async Task<PlatformMailView> Save(PlatformMailUpdate u) { await mail.SaveAsync(u); return await mail.ViewAsync(); }
    [HttpPost("test")] public async Task<IActionResult> Test(MailTestRequest r) { var e = await mail.TestPlatformAsync(r.To ?? ""); return e == null ? Ok(new { ok = true, message = $"Test email sent to {r.To}." }) : Ok(new { ok = false, message = e }); }
    [HttpGet("log")] public Task<List<MailLogDto>> Log([FromQuery] bool failed = false) => mail.LogAsync(failed);
    [HttpGet("agencies")] public Task<List<AgencyMailRow>> Agencies() => mail.AgencyListAsync();
    /// <summary>The email designs with sample content (27 Nov 2026): kind = otp | booking | payment | report | alert | agency.</summary>
    [HttpGet("preview")] public IActionResult Preview([FromQuery] string? kind, [FromServices] IConfiguration config) => Content(MailService.Preview(kind, (config["App:BaseUrl"] ?? "").TrimEnd('/')), "text/html");
}

[ApiController]
[Route("api/account/email")]
[Authorize]
public class AccountMailController(MailService mail) : ControllerBase
{
    [HttpGet] public Task<AgencyMailView> Get() => mail.AgencyViewAsync(User.UserId());
    [HttpPut] public Task<AgencyMailView> Save(AgencyMailUpdate u) { User.BlockWhenSwitched("change the agency's own email account"); return mail.AgencySaveAsync(User.UserId(), u); }
    [HttpDelete] public async Task<IActionResult> Delete() { User.BlockWhenSwitched("remove the agency's own email account"); await mail.AgencyDeleteAsync(User.UserId()); return NoContent(); }
    [HttpPost("test")] public async Task<IActionResult> Test(MailTestRequest r) { var e = await mail.AgencyTestAsync(User.UserId(), r.To); return Ok(new { ok = e == null, message = e ?? "Test email sent from your own email." }); }
    [HttpGet("log")] public Task<List<MailLogDto>> Log() => mail.LogAsync(false, User.UserId());
}
