using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Email guard (owner, 28 Nov 2026: "Alert by Email need a good set up, too many mail and alert came so unusual activity blocked ... and add
/// multiple email so we can control"; chose all four: sending speed limit, admin digest, no repeats, daily cap per person + flood report;
/// digest for MP4 admins only). Sits between the alerts and the mailboxes:
/// - Mailboxes: the main one (Email account tab) + extra ones, each with jobs (login codes, account, bookings & business, admin alerts,
///   reports, or all) and its own limits a minute / hour / day; an email goes from the first free mailbox for its job, a mailbox that fails
///   is paused (30 min when the provider blocks or limits it, else 5 min) and the email moves to the next one.
/// - Speed limit: platform default a minute / hour / day per mailbox; over it the email waits (in memory) and goes out later. Login codes and
///   account emails never wait.
/// - No repeats: the same alert (address + type + subject + text) only once within N minutes (the bell keeps every one).
/// - Daily cap per person: at most N alert emails a day per address (bookings and payments not capped by default); MP4 admins' extra go into
///   the digest, agencies' are skipped (the bell has them).
/// - Digest for MP4 admins: admin alerts (to admin logins and the extra admin recipients) are stored (`MailDigestItems`) and sent as one
///   summary every N hours by `MailDigestJob`; "send at once" types (security, server health, refunds…) still go at once.
/// - Flood report: what each alert type did in the last 24 h (in memory, since the server started).
/// Settings: SiteSettings `mail.guard` (JSON), extra mailboxes `mail.boxes` (JSON, passwords encrypted with protector `mail-smtp`).
/// </summary>
public class MailGuardSettings
{
    public bool SpeedOn { get; set; } = true;
    public int PerMinute { get; set; } = 10;
    public int PerHour { get; set; } = 150;
    public int PerDay { get; set; } = 400;
    public bool NoRepeatOn { get; set; } = true;
    public int RepeatMinutes { get; set; } = 60;
    public bool CapOn { get; set; } = true;
    public int PerPersonDay { get; set; } = 40;
    public List<string> CapSkipGroups { get; set; } = ["booking", "payment"];
    public bool DigestOn { get; set; } = true;
    public int DigestHours { get; set; } = 3;
    /// <summary>Alert types (prefixes) that are never put in the digest or capped.</summary>
    public List<string> AtOnce { get; set; } = ["security.", "alert.security.", "alert.admin.", "system.health", "refund.due", "auth."];
    /// <summary>The main mailbox's jobs and own limits (0 = the platform default).</summary>
    public List<string> MainPurposes { get; set; } = ["all"];
    public int MainPerMinute { get; set; }
    public int MainPerHour { get; set; }
    public int MainPerDay { get; set; }
}

public class MailBoxSaved
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public bool Enabled { get; set; } = true;
    public string Host { get; set; } = "";
    public int Port { get; set; } = 587;
    public bool UseSsl { get; set; } = true;
    public string? User { get; set; }
    public string PassProtected { get; set; } = "";
    public string From { get; set; } = "";
    public string FromName { get; set; } = "Marketplace4Travel";
    public List<string> Purposes { get; set; } = ["all"];
    public int PerMinute { get; set; }
    public int PerHour { get; set; }
    public int PerDay { get; set; }
}

/// <summary>Digest for MP4 admins: an admin alert waiting for the next summary email.</summary>
public class MailDigestItem
{
    public int Id { get; set; }
    public string To { get; set; } = "";
    public int? UserId { get; set; }
    public string Kind { get; set; } = "";
    public string Title { get; set; } = "";
    public string Message { get; set; } = "";
    public string? Link { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public DateTime? SentAt { get; set; }
}

public record MailPurpose(string Key, string Label);
public record MailBoxView(string Id, string Name, bool Main, bool Enabled, string Host, int Port, bool UseSsl, string? User, bool PasswordSet, string From, string FromName,
    List<string> Purposes, int PerMinute, int PerHour, int PerDay, int SentMinute, int SentHour, int SentToday, int LimitMinute, int LimitHour, int LimitDay,
    DateTime? PausedUntil, string? LastError, DateTime? LastErrorAt);
public record MailBoxSave(string? Id, string Name, bool Enabled, string Host, int Port, bool UseSsl, string? User, string? Password, string From, string? FromName,
    List<string>? Purposes, int PerMinute, int PerHour, int PerDay);
public record MailFloodRow(string Kind, string Group, int Total, int Sent, int Digest, int Repeat, int Cap, int Held, int Failed);
public record MailGuardView(MailGuardSettings Settings, List<MailBoxView> Boxes, List<MailFloodRow> Flood, int Waiting, int DigestPending, List<MailPurpose> Purposes,
    List<MailGroup> Groups, DateTime Since, bool CanEdit);
public record MailBoxTest(string? To);

public enum MailDecision { Send, Skip, Digest }

/// <summary>The guard's state (one per server process).</summary>
public class MailGuard
{
    public static readonly List<MailPurpose> Purposes =
    [
        new("all", "Everything"), new("codes", "Login codes"), new("account", "Account emails (sign-up, approval, suspension)"),
        new("business", "Bookings, payments and other agency emails"), new("alerts", "MP4 admin alerts and digests"), new("reports", "Sales reports and targets"),
    ];

    public sealed class Box
    {
        public required string Id; public required string Name; public required bool Main; public required SmtpConfig Config;
        public required HashSet<string> Purposes; public int PerMinute, PerHour, PerDay;
        public readonly List<DateTime> Sent = [];
        public DateTime? PausedUntil; public string? LastError; public DateTime? LastErrorAt;
    }
    private sealed class Held { public required OutgoingMessage M; public DateTime NotBefore; public DateTime FirstAt; }

    private readonly object _lock = new();
    private MailGuardSettings _s = new();
    private List<Box> _boxes = [];
    private readonly Dictionary<string, DateTime> _recent = [];
    private readonly Dictionary<string, (DateOnly Day, int Count)> _perPerson = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<Held> _held = [];
    private readonly HashSet<OutgoingMessage> _admitted = new(ReferenceEqualityComparer.Instance);
    private readonly List<(DateTime At, string Kind, string Outcome)> _flood = [];
    private bool _countsLoaded;
    public DateTime Since { get; } = DateTime.UtcNow;
    public MailGuardSettings Settings { get { lock (_lock) return _s; } }

    /// <summary>New settings / mailboxes (MailService.LoadAsync); keeps the counters of mailboxes that stay.</summary>
    public void Load(MailGuardSettings s, List<Box> boxes)
    {
        lock (_lock)
        {
            foreach (var b in boxes)
                if (_boxes.FirstOrDefault(o => o.Id == b.Id) is { } old) { b.Sent.AddRange(old.Sent); b.PausedUntil = old.PausedUntil; b.LastError = old.LastError; b.LastErrorAt = old.LastErrorAt; }
            _s = s; _boxes = boxes;
        }
    }
    public bool NeedsCounts { get { lock (_lock) return !_countsLoaded; } }
    /// <summary>After a restart: what each mailbox already sent in the last 24 h (from the delivery log), so the day limit still holds.</summary>
    public void SeedCounts(IEnumerable<(DateTime At, string Box)> sent)
    {
        lock (_lock)
        {
            if (_countsLoaded) return;
            foreach (var (at, name) in sent)
                (_boxes.FirstOrDefault(b => b.Name == name) ?? _boxes.FirstOrDefault(b => b.Main))?.Sent.Add(at);
            _countsLoaded = true;
        }
    }

    public static string PurposeOf(OutgoingMessage m)
    {
        var k = m.Kind ?? "";
        if (m.Sensitive) return "codes";
        if (k.StartsWith("account.")) return "account";
        if (m.ToAdmin || k.StartsWith("digest.")) return "alerts";
        if (k.StartsWith("pulse.") || k.StartsWith("target.") || k.StartsWith("productivity")) return "reports";
        return "business";
    }
    private bool Urgent(OutgoingMessage m) => m.Sensitive || (m.Kind ?? "").StartsWith("account.") || _s.AtOnce.Any(p => p.Length > 0 && (m.Kind ?? "").StartsWith(p));
    private static string KindOf(OutgoingMessage m) => m.Sensitive ? "login code" : string.IsNullOrEmpty(m.Kind) ? "other" : m.Kind;
    private void Note(OutgoingMessage m, string outcome)
    {
        _flood.Add((DateTime.UtcNow, KindOf(m), outcome));
        if (_flood.Count > 30000) _flood.RemoveRange(0, 5000);
    }
    public void Record(OutgoingMessage m, string outcome) { lock (_lock) Note(m, outcome); }

    /// <summary>Repeats, the daily cap and the digest (before a mailbox is picked). Reason = why it was skipped / held back.</summary>
    public (MailDecision Decision, string? Reason) Decide(OutgoingMessage m)
    {
        lock (_lock)
        {
            if (_admitted.Remove(m)) return (MailDecision.Send, null); // released after waiting: already decided
            if (m.IsDigest || m.Channel != "email") return (MailDecision.Send, null);
            var now = DateTime.UtcNow;
            var urgent = Urgent(m);
            if (_s.NoRepeatOn && !m.Sensitive && _s.RepeatMinutes > 0)
            {
                var key = $"{m.To.ToLowerInvariant()}|{m.Kind}|{m.Subject}|{(m.Body ?? "").GetHashCode()}"; // same text too: two different payments with one subject both go
                if (_recent.TryGetValue(key, out var last) && last > now.AddMinutes(-_s.RepeatMinutes)) { Note(m, "repeat"); return (MailDecision.Skip, $"same alert within {_s.RepeatMinutes} minutes"); }
                _recent[key] = now;
                if (_recent.Count > 20000) foreach (var k in _recent.Where(x => x.Value < now.AddMinutes(-_s.RepeatMinutes)).Select(x => x.Key).ToList()) _recent.Remove(k);
            }
            if (_s.DigestOn && m.ToAdmin && !urgent) { Note(m, "digest"); return (MailDecision.Digest, null); }
            if (_s.CapOn && !urgent && m.Kind is { Length: > 0 } && !_s.CapSkipGroups.Contains(MailRules.GroupOf(m.Kind)) && _s.PerPersonDay > 0)
            {
                var day = DateOnly.FromDateTime(now);
                var c = _perPerson.TryGetValue(m.To, out var v) && v.Day == day ? v.Count : 0;
                if (c >= _s.PerPersonDay)
                {
                    Note(m, "cap");
                    return m.ToAdmin ? (MailDecision.Digest, null) : (MailDecision.Skip, $"daily limit of {_s.PerPersonDay} alert emails for this address reached (the bell has it)");
                }
                _perPerson[m.To] = (day, c + 1);
            }
            return (MailDecision.Send, null);
        }
    }

    private int Lim(int own, int def) => own > 0 ? own : _s.SpeedOn ? def : 0;
    private static int Count(Box b, DateTime since) { var n = 0; for (var i = b.Sent.Count - 1; i >= 0 && b.Sent[i] >= since; i--) n++; return n; }

    /// <summary>The mailboxes to try for this email, in order; empty + a time = all busy (wait until then); empty + null = no mailbox set up.</summary>
    public (List<Box> Boxes, DateTime? RetryAt) Pick(OutgoingMessage m)
    {
        lock (_lock)
        {
            var now = DateTime.UtcNow;
            var purpose = PurposeOf(m);
            var urgent = Urgent(m);
            foreach (var b in _boxes) b.Sent.RemoveAll(t => t < now.AddDays(-1));
            var fit = _boxes.Where(b => b.Purposes.Contains(purpose) || b.Purposes.Contains("all")).OrderBy(b => b.Purposes.Contains(purpose) ? 0 : 1).ThenBy(b => b.Main ? 0 : 1).ToList();
            if (fit.Count == 0) fit = _boxes.Where(b => b.Main).ToList(); // nothing for this job: the main mailbox
            if (fit.Count == 0) return ([], null);
            var free = new List<Box>(); DateTime? retry = null;
            foreach (var b in fit)
            {
                if (b.PausedUntil > now) { retry = Min(retry, b.PausedUntil.Value); continue; }
                if (!urgent)
                {
                    int lm = Lim(b.PerMinute, _s.PerMinute), lh = Lim(b.PerHour, _s.PerHour), ld = Lim(b.PerDay, _s.PerDay);
                    if (ld > 0 && Count(b, now.AddDays(-1)) >= ld) { retry = Min(retry, b.Sent[^ld].AddDays(1)); continue; }
                    if (lh > 0 && Count(b, now.AddHours(-1)) >= lh) { retry = Min(retry, b.Sent[^lh].AddHours(1)); continue; }
                    if (lm > 0 && Count(b, now.AddMinutes(-1)) >= lm) { retry = Min(retry, b.Sent[^lm].AddMinutes(1)); continue; }
                }
                free.Add(b);
            }
            // Login codes / account emails: a paused mailbox is still better than none.
            if (free.Count == 0 && urgent) free = fit;
            return (free, free.Count > 0 ? null : retry ?? now.AddMinutes(1));
        }
    }
    private static DateTime Min(DateTime? a, DateTime b) => a == null || b < a ? b : a.Value;

    public void Sent(Box b, OutgoingMessage m) { lock (_lock) { b.Sent.Add(DateTime.UtcNow); Note(m, "sent"); } }

    private static readonly Regex Blocking = new(@"\b(535|550|551|552|553|554|421|450|451|452)\b|5\.7\.|4\.7\.|limit|block|unusual|suspend|too many|quota|rate|spam|denied|disabled",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    /// <summary>A mailbox failed: paused 30 minutes when the provider blocks / limits it, else 5 minutes; the email tries the next one.</summary>
    public void Failed(Box b, string error)
    {
        lock (_lock)
        {
            b.LastError = error; b.LastErrorAt = DateTime.UtcNow;
            b.PausedUntil = DateTime.UtcNow.AddMinutes(Blocking.IsMatch(error) ? 30 : 5);
        }
    }
    public bool Resume(string id) { lock (_lock) { var b = _boxes.FirstOrDefault(x => x.Id == id); if (b == null) return false; b.PausedUntil = null; return true; } }

    /// <summary>Wait and try again later. False = waited 24 h already: give up.</summary>
    public bool Hold(OutgoingMessage m, DateTime notBefore)
    {
        lock (_lock)
        {
            var h = _held.FirstOrDefault(x => ReferenceEquals(x.M, m));
            if (h == null) { if (_held.Count >= 5000) return false; _held.Add(h = new Held { M = m, FirstAt = DateTime.UtcNow }); Note(m, "held"); }
            if (h.FirstAt < DateTime.UtcNow.AddDays(-1)) { _held.Remove(h); return false; }
            h.NotBefore = notBefore < DateTime.UtcNow.AddSeconds(5) ? DateTime.UtcNow.AddSeconds(5) : notBefore;
            return true;
        }
    }
    public bool WasHeld(OutgoingMessage m) { lock (_lock) return _held.Any(x => ReferenceEquals(x.M, m)); }
    /// <summary>Emails whose wait is over (the pump puts them back in the queue).</summary>
    public List<OutgoingMessage> Due()
    {
        lock (_lock)
        {
            var now = DateTime.UtcNow;
            var due = _held.Where(h => h.NotBefore <= now).ToList();
            foreach (var h in due) { _held.Remove(h); _admitted.Add(h.M); }
            return due.Select(h => h.M).ToList();
        }
    }
    public void Forget(OutgoingMessage m) { lock (_lock) _held.RemoveAll(h => ReferenceEquals(h.M, m)); }
    public int Waiting { get { lock (_lock) return _held.Count; } }

    public List<MailBoxView> Views(List<MailBoxSaved> saved, MailGuardView? _ = null)
    {
        lock (_lock)
        {
            var now = DateTime.UtcNow;
            return _boxes.Select(b =>
            {
                var sv = saved.FirstOrDefault(x => x.Id == b.Id);
                return new MailBoxView(b.Id, b.Name, b.Main, true, b.Config.Host, b.Config.Port, b.Config.UseSsl, b.Config.Username, !string.IsNullOrEmpty(b.Config.Password),
                    b.Config.From, b.Config.FromName, [.. b.Purposes], b.PerMinute, b.PerHour, b.PerDay, Count(b, now.AddMinutes(-1)), Count(b, now.AddHours(-1)), Count(b, now.AddDays(-1)),
                    Lim(b.PerMinute, _s.PerMinute), Lim(b.PerHour, _s.PerHour), Lim(b.PerDay, _s.PerDay), b.PausedUntil > now ? b.PausedUntil : null, b.LastError, b.LastErrorAt);
            }).ToList();
        }
    }

    public List<MailFloodRow> Flood()
    {
        lock (_lock)
        {
            var since = DateTime.UtcNow.AddDays(-1);
            return _flood.Where(f => f.At >= since).GroupBy(f => f.Kind).Select(g => new MailFloodRow(g.Key, g.Key == "login code" ? "codes" : MailRules.GroupOf(g.Key),
                    g.Count(x => x.Outcome != "held"), g.Count(x => x.Outcome == "sent"), g.Count(x => x.Outcome == "digest"), g.Count(x => x.Outcome == "repeat"),
                    g.Count(x => x.Outcome == "cap"), g.Count(x => x.Outcome == "held"), g.Count(x => x.Outcome == "failed")))
                .OrderByDescending(r => r.Total).Take(60).ToList();
        }
    }
}

/// <summary>Puts emails whose wait is over back into the queue (every 10 s; one per server, like the queue itself).</summary>
public class MailGuardPump(MailGuard guard, MessageQueue queue) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try { await Task.Delay(TimeSpan.FromSeconds(10), ct); } catch (OperationCanceledException) { return; }
            foreach (var m in guard.Due()) queue.Enqueue(m);
        }
    }
}

/// <summary>Sends each MP4 admin's digest once its time has come (every 5 min; once-only job).</summary>
public class MailDigestJob(IServiceScopeFactory scopes, ILogger<MailDigestJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(40), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<MailDigestService>().RunAsync(false, ct); }
            catch (Exception ex) { log.LogWarning(ex, "Email digest failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }
}

public class MailDigestService(AppDbContext db, MailGuard guard, MessageQueue queue, IConfiguration config)
{
    private string BaseUrl => (config["App:BaseUrl"] ?? "").TrimEnd('/');

    public async Task SaveAsync(OutgoingMessage m)
    {
        var text = m.Body ?? "";
        // The alert's own text, without the greeting / "Open:" / sign-off the email adds.
        var lines = text.Replace("\r\n", "\n").Split('\n').Where(l => !l.StartsWith("Hello ") && !l.StartsWith("Open: ") && !l.StartsWith("Team Marketplace4Travel") && l.Trim() != "Marketplace4Travel").ToList();
        db.Add(new MailDigestItem
        {
            To = m.To.Length > 200 ? m.To[..200] : m.To, UserId = m.UserId, Kind = m.Kind ?? "other",
            Title = AuditInterceptor.Cut(m.Subject.Split(" | ")[0], 300)!, Message = AuditInterceptor.Cut(string.Join("\n", lines).Trim(), 1500)!, Link = m.Link,
        });
        await db.SaveChangesAsync();
    }

    /// <summary>Each address whose last digest is older than the digest hours (or all, when `now` / the digest is switched off) gets one email.</summary>
    public async Task<int> RunAsync(bool now, CancellationToken ct = default)
    {
        var s = guard.Settings;
        var pending = await db.Set<MailDigestItem>().Where(i => i.SentAt == null).OrderBy(i => i.At).ToListAsync(ct);
        if (pending.Count == 0) return 0;
        var sent = 0;
        foreach (var g in pending.GroupBy(i => i.To.ToLowerInvariant()))
        {
            var to = g.First().To;
            var last = await db.Set<MailDigestItem>().Where(i => i.To == to && i.SentAt != null).MaxAsync(i => (DateTime?)i.SentAt, ct);
            if (!now && s.DigestOn && last != null && last > DateTime.UtcNow.AddHours(-Math.Max(1, s.DigestHours))) continue;
            var items = g.ToList();
            queue.Enqueue(Build(to, items));
            foreach (var i in items) i.SentAt = DateTime.UtcNow;
            sent++;
        }
        db.Set<MailDigestItem>().RemoveRange(db.Set<MailDigestItem>().Where(i => i.SentAt != null && i.SentAt < DateTime.UtcNow.AddDays(-14)));
        await db.SaveChangesAsync(ct);
        return sent;
    }

    private OutgoingMessage Build(string to, List<MailDigestItem> items)
    {
        var first = AgencyTime.Format(items[0].At, "Asia/Kolkata", "dd MMM yyyy, HH:mm");
        var byGroup = items.GroupBy(i => MailRules.Groups.FirstOrDefault(gr => gr.Key == MailRules.GroupOf(i.Kind))?.Label ?? "Other alerts").OrderByDescending(x => x.Count());
        var counts = string.Join("\n", byGroup.Select(x => $"{Clean(x.Key)}: {x.Count()}"));
        var list = string.Join("\n\n", items.OrderByDescending(i => i.At).Take(25).Select(i =>
            $"{AgencyTime.Format(i.At, "Asia/Kolkata", "HH:mm")} · {i.Title}\n{(i.Message.Length > 220 ? i.Message[..220] + "…" : i.Message)}" + (i.Link != null && BaseUrl.Length > 0 ? $"\n{BaseUrl}{i.Link}" : "")));
        var more = items.Count > 25 ? $"\n\n…and {items.Count - 25} more in the bell." : "";
        var body = $"Hello,\n\n{items.Count} admin alert{(items.Count == 1 ? "" : "s")} since {first} (India time), in one email instead of {items.Count}. Each one is also in the bell.\n\n{counts}\n\n{list}{more}\n\n" +
                   (BaseUrl.Length > 0 ? $"Open: {BaseUrl}/admin\n\n" : "") + "Team Marketplace4Travel";
        return new OutgoingMessage("email", to, $"Admin alerts: {items.Count} new | Marketplace4Travel", body, items[0].UserId, Kind: "digest.admin", Link: "/admin", ToAdmin: true, IsDigest: true);
    }
    /// <summary>"Bookings: requests, confirmations…" → a short label the email's details card accepts.</summary>
    private static string Clean(string label) { var l = label.Split(':')[0].Split(',')[0].Trim(); l = Regex.Replace(l, @"[^A-Za-z0-9 /().'&-]", ""); return l.Length > 36 ? l[..36] : l; }
}

[ApiController]
[Route("api/admin/mail/guard")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class MailGuardController(AppDbContext db, MailGuard guard, MailService mail, MailDigestService digest, IDataProtectionProvider protection, AuditService audit) : ControllerBase
{
    private IDataProtector P => protection.CreateProtector("mail-smtp");
    private async Task<bool> SuperAsync() => await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync() is null or AdminRole.SuperAdmin;

    [HttpGet]
    public async Task<MailGuardView> Get()
    {
        var saved = await mail.BoxesAsync();
        var views = guard.Views(saved);
        // Extra mailboxes switched off are not running: list them too.
        views.AddRange(saved.Where(s => views.All(v => v.Id != s.Id)).Select(s => new MailBoxView(s.Id, s.Name, false, s.Enabled, s.Host, s.Port, s.UseSsl, s.User, s.PassProtected.Length > 0,
            s.From, s.FromName, s.Purposes, s.PerMinute, s.PerHour, s.PerDay, 0, 0, 0, 0, 0, 0, null, null, null)));
        var pending = await db.Set<MailDigestItem>().CountAsync(i => i.SentAt == null);
        return new MailGuardView(guard.Settings, views, guard.Flood(), guard.Waiting, pending, MailGuard.Purposes, MailRules.Groups, guard.Since, await SuperAsync());
    }

    [HttpPut]
    public async Task<MailGuardView> Save(MailGuardSettings s)
    {
        if (!await SuperAsync()) throw new AppException("Only a Super admin can change the email protection.", 403);
        s.PerMinute = Math.Clamp(s.PerMinute, 0, 1000); s.PerHour = Math.Clamp(s.PerHour, 0, 20000); s.PerDay = Math.Clamp(s.PerDay, 0, 100000);
        s.RepeatMinutes = Math.Clamp(s.RepeatMinutes, 1, 1440); s.PerPersonDay = Math.Clamp(s.PerPersonDay, 1, 1000); s.DigestHours = Math.Clamp(s.DigestHours, 1, 24);
        s.CapSkipGroups = s.CapSkipGroups.Where(g => MailRules.Groups.Any(x => x.Key == g)).Distinct().ToList();
        s.AtOnce = s.AtOnce.Select(x => x.Trim()).Where(x => x.Length > 1).Distinct().Take(40).ToList();
        s.MainPurposes = Purposes(s.MainPurposes);
        s.MainPerMinute = Math.Max(0, s.MainPerMinute); s.MainPerHour = Math.Max(0, s.MainPerHour); s.MainPerDay = Math.Max(0, s.MainPerDay);
        await mail.SetGuardAsync(s);
        await audit.LogAsync(AuditCategory.Settings, "mail.guard.saved", "Email protection settings changed", null, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return await Get();
    }

    private static List<string> Purposes(List<string>? p)
    {
        var l = (p ?? []).Where(x => MailGuard.Purposes.Any(y => y.Key == x)).Distinct().ToList();
        return l.Count == 0 || l.Contains("all") ? ["all"] : l;
    }

    [HttpPut("boxes")]
    public async Task<MailGuardView> SaveBox(MailBoxSave b)
    {
        if (!await SuperAsync()) throw new AppException("Only a Super admin can change the mailboxes.", 403);
        var boxes = await mail.BoxesAsync();
        var row = b.Id is { Length: > 0 } ? boxes.FirstOrDefault(x => x.Id == b.Id) ?? throw new AppException("Not found", 404) : null;
        if (row == null) { if (boxes.Count >= 6) throw new AppException("Up to 6 extra mailboxes."); boxes.Add(row = new MailBoxSaved { Id = Guid.NewGuid().ToString("N")[..10] }); }
        var name = (b.Name ?? "").Trim();
        if (name.Length == 0) throw new AppException("Give the mailbox a name, e.g. \"Alerts mailbox\".");
        if (boxes.Any(x => x != row && x.Name.Equals(name, StringComparison.OrdinalIgnoreCase)) || name.Equals("Main mailbox", StringComparison.OrdinalIgnoreCase)) throw new AppException("Another mailbox has this name.");
        if (string.IsNullOrWhiteSpace(b.Host)) throw new AppException("Enter the mail server (SMTP host).");
        if (!Regex.IsMatch(b.From ?? "", @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new AppException("Enter the sender address (From).");
        if (b.Port is < 1 or > 65535) throw new AppException("The port must be between 1 and 65535 (usually 587 or 465).");
        row.Name = name[..Math.Min(60, name.Length)]; row.Enabled = b.Enabled; row.Host = b.Host.Trim(); row.Port = b.Port; row.UseSsl = b.UseSsl; row.User = b.User?.Trim();
        if (!string.IsNullOrEmpty(b.Password)) row.PassProtected = P.Protect(b.Password);
        row.From = b.From!.Trim(); row.FromName = string.IsNullOrWhiteSpace(b.FromName) ? "Marketplace4Travel" : b.FromName.Trim();
        row.Purposes = Purposes(b.Purposes); row.PerMinute = Math.Max(0, b.PerMinute); row.PerHour = Math.Max(0, b.PerHour); row.PerDay = Math.Max(0, b.PerDay);
        await mail.SetBoxesAsync(boxes);
        await audit.LogAsync(AuditCategory.Settings, "mail.box.saved", $"Mailbox \"{row.Name}\" ({row.From}) saved", null, AuditSeverity.Critical, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return await Get();
    }

    [HttpDelete("boxes/{id}")]
    public async Task<MailGuardView> DeleteBox(string id)
    {
        if (!await SuperAsync()) throw new AppException("Only a Super admin can change the mailboxes.", 403);
        var boxes = await mail.BoxesAsync();
        var row = boxes.FirstOrDefault(x => x.Id == id) ?? throw new AppException("Not found", 404);
        boxes.Remove(row);
        await mail.SetBoxesAsync(boxes);
        await audit.LogAsync(AuditCategory.Settings, "mail.box.deleted", $"Mailbox \"{row.Name}\" removed", null, AuditSeverity.Critical, actorName: User.Identity?.Name, actorRole: "Admin", actorUserId: User.UserId());
        return await Get();
    }

    /// <summary>A test from one mailbox, sent now (not through the queue).</summary>
    [HttpPost("boxes/{id}/test")]
    public async Task<IActionResult> Test(string id, MailBoxTest t)
    {
        if (!Regex.IsMatch(t.To ?? "", @"^[^@\s]+@[^@\s]+\.[^@\s]+$")) throw new AppException("Enter the address to send the test to.");
        var c = await mail.BoxConfigAsync(id) ?? throw new AppException("Save the mailbox first.");
        try
        {
            await MailService.SendAsync(c, t.To!, "Test email | Marketplace4Travel", $"Hello,\n\nThis is a test from the mailbox \"{id}\" of Marketplace4Travel. It works.\n\nTeam Marketplace4Travel", null, null);
            guard.Resume(id);
            return Ok(new { ok = true, message = $"Test email sent to {t.To}." });
        }
        catch (Exception ex) { return Ok(new { ok = false, message = MailService.Explain(ex) }); }
    }

    [HttpPost("boxes/{id}/resume")]
    public IActionResult Resume(string id) => guard.Resume(id) ? Ok(new { message = "The mailbox sends again." }) : throw new AppException("Not found", 404);

    public record TryRequest(int UserId, string Kind, string Title, int Count = 1, bool SameTitle = false);
    /// <summary>Development only (tests): N alerts to one login, through the normal alert path.</summary>
    [HttpPost("try")]
    public async Task<IActionResult> Try(TryRequest r, [FromServices] NotificationService notify, [FromServices] IHostEnvironment env)
    {
        if (!env.IsDevelopment()) throw new AppException("Not available.", 404);
        for (var i = 0; i < Math.Clamp(r.Count, 1, 50); i++)
            await notify.NotifyAsync(r.UserId, r.Kind, r.SameTitle ? r.Title : $"{r.Title} {i + 1}", r.SameTitle ? "Test alert for the email guard." : $"Test alert {i + 1} for the email guard.", "/app");
        await db.SaveChangesAsync();
        return Ok(new { message = "Queued." });
    }

    [HttpPost("digest/run")]
    public async Task<IActionResult> RunDigest()
    {
        var n = await digest.RunAsync(true);
        return Ok(new { message = n == 0 ? "No admin alerts waiting for a digest." : $"Sent {n} digest email{(n == 1 ? "" : "s")}." });
    }
}
