using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Web application firewall inside MP4 (owner, 30 Nov 2026: "WAF level logic need to add"; chose in the code, attack patterns + rate limits per
/// IP + bad bots + levels with monitor mode, "with on and off and with speed also consider"). Runs early (after Access &amp; IP security's blocks):
/// rules "patterns" (SQL injection, script injection, path traversal, command injection in the path, query and small JSON / form bodies),
/// "probes" (scanner paths: /wp-admin, /.env, .php …), "bots" (attack tools' browser signatures; empty signature on website pages), "rate"
/// (requests a minute per IP → the IP waits N minutes). Each rule Off / Monitor (log only) / Block. Speed: settings and counters in memory
/// (settings re-read every 30 s), compiled patterns, bodies read only when JSON / form and ≤ 64 KB, static files skipped, the time spent is
/// measured and shown. Per server (counters and IP waits are not shared between servers). Settings SiteSettings waf.settings (Super admin).
/// `Waf:Enabled=false` switches it off (tests/run-suites.sh).
/// </summary>
public record WafSettings(bool Enabled = true, string Patterns = "Monitor", string Probes = "Monitor", string Bots = "Monitor", string Rate = "Monitor",
    int PerMinute = 600, int BlockMinutes = 10, List<string>? AllowIps = null, List<string>? SkipPaths = null);
public record WafEvent(DateTime At, string Ip, string Rule, string Action, string Method, string Path, string? Match, string? Agent);
public record WafRuleStat(string Rule, int Monitored, int Blocked);
public record WafWait(string Ip, DateTime Until, string Rule);
public record WafView(WafSettings Settings, bool ForcedOff, List<WafRuleStat> Stats, List<WafEvent> Events, List<WafWait> Waiting, long Checked, double AvgMicros, DateTime Since);
public record WafTest(string? Method, string? Path, string? Query, string? Body, string? Agent);
public record WafTestResult(string? Rule, string? Match, string Verdict);

public static class Waf
{
    public const string Key = "waf.settings";
    public static readonly string[] Modes = ["Off", "Monitor", "Block"];
    public static readonly string[] DefaultSkip = ["/api/health", "/api/payments/webhook", "/api/mail-in/", "/assets/", "/demo/", "/uploads/", "/guide/"];

    private const RegexOptions O = RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant;
    private static readonly TimeSpan T = TimeSpan.FromMilliseconds(50);
    /// <summary>Attack patterns: (name, pattern). Kept tight so travel text ("Select seats", "Union Square") never matches.</summary>
    public static readonly (string Name, Regex Re)[] Patterns =
    [
        ("SQL injection", new(@"\bunion\b[\s/*()]+(all[\s/*()]+)?select\b|\bselect\b[^;]{0,80}\bfrom\b[^;]{0,80}\b(information_schema|pg_catalog|sysobjects|sqlite_master)\b|'\s*(or|and)\s*'?\d+'?\s*=\s*'?\d+|;\s*(drop|truncate|alter)\s+table\b|\b(pg_sleep|benchmark)\s*\(|\bsleep\s*\(\s*\d+\s*\)|\bwaitfor\s+delay\b|\bxp_cmdshell\b", O, T)),
        ("Script injection", new(@"<\s*script\b|javascript\s*:|<[^>]{0,200}\son(error|load|mouseover|focus|click|toggle|begin)\s*=|<\s*(iframe|object|embed)\b|document\.cookie|\balert\s*\(\s*document", O, T)),
        ("Path traversal", new(@"\.\.[/\\]\.\.[/\\]|/etc/(passwd|shadow)|\b[c-d]:\\windows\\|/proc/self/", O, T)),
        ("Command injection", new(@"\$\(\s*(cat|id|whoami|uname|curl|wget|bash|sh)\b|`\s*(cat|id|whoami|uname)\b|[;|&]\s*(cat|curl|wget|bash|nc)\s+[/\w-]+\s*(\||;|$)|\|\s*(bash|sh|nc)\b", O, T)),
    ];
    public static readonly Regex Probe = new(@"^/(wp-admin|wp-login|wp-content|wp-includes|xmlrpc\.php|phpmyadmin|pma|myadmin|\.env|\.git|\.svn|\.aws|\.ssh|\.ds_store|cgi-bin|vendor/phpunit|server-status|actuator|boaform|hnap1|\.well-known/security\.txt\.php)|\.(php\d?|asp|aspx|jsp|cgi|pl)(/|$)", O, T);
    public static readonly Regex BadBot = new(@"sqlmap|nikto|nmap|masscan|zgrab|acunetix|nessus|wpscan|dirbuster|gobuster|nuclei|havij|w3af|openvas|fimap|commix|xsstrike|feroxbuster|\bffuf\b|jaeles|arachni|netsparker|appscan|burpcollaborator", O, T);

    // ---- In-memory state (per server) ----
    public static WafSettings Current = new();
    internal static DateTime Loaded = DateTime.MinValue;
    public static void Refresh() => Loaded = DateTime.MinValue;
    internal static readonly ConcurrentQueue<WafEvent> Events = new();
    internal static readonly ConcurrentDictionary<string, (int Mon, int Blk)> Stats = new();
    internal static readonly ConcurrentDictionary<string, (long Minute, int Count)> Counts = new();
    internal static readonly ConcurrentDictionary<string, (DateTime Until, string Rule)> Waiting = new();
    internal static readonly ConcurrentDictionary<string, DateTime> Logged = new();
    internal static long Checked, Ticks;
    internal static readonly DateTime Started = DateTime.UtcNow;
    internal static DateTime LastAlert = DateTime.MinValue;

    public static void Record(WafEvent e)
    {
        Events.Enqueue(e);
        while (Events.Count > 300 && Events.TryDequeue(out _)) { }
        Stats.AddOrUpdate(e.Rule, _ => e.Action == "Blocked" ? (0, 1) : (1, 0), (_, v) => e.Action == "Blocked" ? (v.Mon, v.Blk + 1) : (v.Mon + 1, v.Blk));
    }

    /// <summary>
    /// Runs every pattern once at start-up (8 Dec 2026): the first match of a compiled pattern builds its code and could pass the 50 ms timeout,
    /// so the very first request after a restart failed ("Regex engine has timed out") or counted as an attack. Errors here are ignored.
    /// </summary>
    public static void Warm()
    {
        foreach (var re in Patterns.Select(p => p.Re).Append(Probe).Append(BadBot))
            for (var i = 0; i < 2; i++) try { re.IsMatch("/api/warm-up?q=Mozilla/5.0 select seats near Union Square"); } catch { }
    }

    /// <summary>A probe / bot check that took too long counts as no match (never an error for the visitor).</summary>
    public static bool Hits(Regex re, string text, out string value)
    {
        value = "";
        try { var m = re.Match(text); value = m.Value; return m.Success; } catch (RegexMatchTimeoutException) { return false; }
    }

    /// <summary>The first pattern that matches the text (decoded once more, as attackers double-encode). Null = clean.</summary>
    public static (string Rule, string Match)? Scan(string? text)
    {
        if (string.IsNullOrEmpty(text)) return null;
        var t = text;
        try { t = Uri.UnescapeDataString(t.Replace('+', ' ')); } catch { }
        foreach (var (name, re) in Patterns)
        {
            try { var m = re.Match(t); if (m.Success) return (name, m.Value.Length > 80 ? m.Value[..80] : m.Value); }
            catch (RegexMatchTimeoutException) { return (name, "(too complex to read)"); }
        }
        return null;
    }

    public static bool Skip(WafSettings s, PathString path) =>
        (s.SkipPaths ?? []).Concat(DefaultSkip).Any(p => path.Value?.StartsWith(p, StringComparison.OrdinalIgnoreCase) == true)
        || Regex.IsMatch(path.Value ?? "", @"\.(js|css|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|map|webmanifest|txt|xml)$", RegexOptions.IgnoreCase);
}

public class WafGate(RequestDelegate next, IConfiguration config, IServiceScopeFactory scopes, ILogger<WafGate> log)
{
    public async Task InvokeAsync(HttpContext ctx)
    {
        if (!config.GetValue("Waf:Enabled", true)) { await next(ctx); return; }
        if (DateTime.UtcNow - Waf.Loaded > TimeSpan.FromSeconds(30)) await LoadAsync();
        var s = Waf.Current;
        if (!s.Enabled || Waf.Skip(s, ctx.Request.Path)) { await next(ctx); return; }
        var ip = ctx.Connection.RemoteIpAddress?.ToString() ?? "?";
        if (s.AllowIps?.Contains(ip) == true) { await next(ctx); return; }

        var sw = Stopwatch.StartNew();
        string? rule = null, match = null, mode = null;
        // The firewall's own admin calls never wait, so an admin sharing an IP with an attacker can always release it.
        var own = ctx.Request.Path.StartsWithSegments("/api/admin/waf");
        // An IP that crossed a Block rule recently waits.
        if (!own && Waf.Waiting.TryGetValue(ip, out var w))
        {
            if (w.Until > DateTime.UtcNow) { rule = "Waiting"; match = $"until {w.Until:HH:mm} UTC ({w.Rule})"; mode = "Block"; }
            else Waf.Waiting.TryRemove(ip, out _);
        }
        var path = ctx.Request.Path.Value ?? "/";
        var isApi = path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase);
        var agent = ctx.Request.Headers.UserAgent.ToString();
        if (rule == null && !own && s.Rate != "Off")
        {
            var minute = DateTime.UtcNow.Ticks / TimeSpan.TicksPerMinute;
            var c = Waf.Counts.AddOrUpdate(ip, _ => (minute, 1), (_, v) => v.Minute == minute ? (minute, v.Count + 1) : (minute, 1));
            if (c.Count > Math.Max(30, s.PerMinute)) { rule = "Rate limit"; match = $"{c.Count} requests this minute (limit {s.PerMinute})"; mode = s.Rate; }
            if (Waf.Counts.Count > 50_000) foreach (var k in Waf.Counts.Where(kv => kv.Value.Minute < minute).Select(kv => kv.Key).Take(10_000)) Waf.Counts.TryRemove(k, out _);
        }
        if (rule == null && s.Probes != "Off" && Waf.Hits(Waf.Probe, path, out _)) { rule = "Scanner probe"; match = path; mode = s.Probes; }
        if (rule == null && s.Bots != "Off")
        {
            if (Waf.Hits(Waf.BadBot, agent, out var bot)) { rule = "Bad bot"; match = bot; mode = s.Bots; }
            else if (!isApi && string.IsNullOrWhiteSpace(agent)) { rule = "Bad bot"; match = "no browser signature"; mode = s.Bots; }
        }
        if (rule == null && !own && s.Patterns != "Off") // the dry-run box carries attack samples on purpose
        {
            var hit = Waf.Scan(path) ?? Waf.Scan(ctx.Request.QueryString.Value);
            if (hit == null && ctx.Request.ContentLength is > 0 and <= 65_536 && !HttpMethods.IsGet(ctx.Request.Method)
                && (ctx.Request.ContentType?.Contains("json", StringComparison.OrdinalIgnoreCase) == true || ctx.Request.ContentType?.Contains("x-www-form-urlencoded", StringComparison.OrdinalIgnoreCase) == true))
            {
                ctx.Request.EnableBuffering();
                using var reader = new StreamReader(ctx.Request.Body, Encoding.UTF8, false, 4096, leaveOpen: true);
                var body = await reader.ReadToEndAsync();
                ctx.Request.Body.Position = 0;
                // JSON escapes: "<script" → "<script"
                hit = Waf.Scan(Regex.Unescape(body.Length > 65_536 ? body[..65_536] : body).Replace("\\/", "/"));
            }
            if (hit != null) { rule = hit.Value.Rule; match = hit.Value.Match; mode = s.Patterns; }
        }
        sw.Stop();
        Interlocked.Increment(ref Waf.Checked);
        Interlocked.Add(ref Waf.Ticks, sw.ElapsedTicks);

        if (rule == null) { await next(ctx); return; }
        var block = mode == "Block";
        if (rule != "Waiting")
        {
            Waf.Record(new WafEvent(DateTime.UtcNow, ip, rule, block ? "Blocked" : "Monitored", ctx.Request.Method, path.Length > 200 ? path[..200] : path, match, agent.Length > 160 ? agent[..160] : agent));
            if (block && rule == "Rate limit") Waf.Waiting[ip] = (DateTime.UtcNow.AddMinutes(Math.Clamp(s.BlockMinutes, 1, 1440)), rule);
            if (block) _ = LogAsync(ip, rule, path, match);
        }
        if (!block) { await next(ctx); return; }
        ctx.Response.StatusCode = rule is "Rate limit" or "Waiting" ? 429 : 403;
        if (ctx.Response.StatusCode == 429) ctx.Response.Headers.RetryAfter = (Math.Clamp(s.BlockMinutes, 1, 1440) * 60).ToString();
        ctx.Response.ContentType = "application/json";
        await ctx.Response.WriteAsync(rule is "Rate limit" or "Waiting"
            ? "{\"message\":\"Too many requests from your connection. Please wait a few minutes and try again.\"}"
            : "{\"message\":\"This request was blocked by the security filter. If you think this is a mistake, contact support.\"}");
    }

    private async Task LoadAsync()
    {
        Waf.Loaded = DateTime.UtcNow;
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Waf.Key).Select(x => x.Value).FirstOrDefaultAsync();
            Waf.Current = (v != null ? Json.Deserialize<WafSettings>(v) : null) ?? new WafSettings();
        }
        catch (Exception ex) { log.LogWarning(ex, "WAF settings could not be read"); }
    }

    /// <summary>A block goes to the audit log (once per IP and rule per 10 minutes) and admins hear about blocks once an hour.</summary>
    private async Task LogAsync(string ip, string rule, string path, string? match)
    {
        try
        {
            var key = $"{ip}|{rule}";
            if (Waf.Logged.TryGetValue(key, out var at) && DateTime.UtcNow - at < TimeSpan.FromMinutes(10)) return;
            Waf.Logged[key] = DateTime.UtcNow;
            if (Waf.Logged.Count > 20_000) Waf.Logged.Clear();
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.AuditLogs.Add(new AuditLog { Category = AuditCategory.Security, Action = "security.waf", Severity = AuditSeverity.Warning, Title = $"WAF blocked: {rule} from {ip}",
                ChangesJson = Json.Serialize(new[] { new { Field = "Path", Old = (string?)null, New = path }, new { Field = "Matched", Old = (string?)null, New = match } }), ActorRole = "Visitor", Ip = ip });
            await db.SaveChangesAsync();
            if (DateTime.UtcNow - Waf.LastAlert > TimeSpan.FromHours(1))
            {
                Waf.LastAlert = DateTime.UtcNow;
                await scope.ServiceProvider.GetRequiredService<NotificationService>().NotifyAdminsAsync("security.waf", "Security filter (WAF) is blocking requests",
                    $"{rule} from {ip} ({path}). See Admin → All settings → Web application firewall for everything it blocked.", "/admin/waf");
                await db.SaveChangesAsync();
            }
        }
        catch (Exception ex) { log.LogWarning(ex, "WAF log failed"); }
    }
}

[ApiController]
[Route("api/admin/waf")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class WafController(AppDbContext db, IConfiguration config) : ControllerBase
{
    [HttpGet]
    public async Task<WafView> Get()
    {
        var v = await db.SiteSettings.AsNoTracking().Where(x => x.Key == Waf.Key).Select(x => x.Value).FirstOrDefaultAsync();
        var s = (v != null ? Json.Deserialize<WafSettings>(v) : null) ?? new WafSettings();
        var rules = new[] { "SQL injection", "Script injection", "Path traversal", "Command injection", "Scanner probe", "Bad bot", "Rate limit" };
        var stats = rules.Select(r => Waf.Stats.TryGetValue(r, out var x) ? new WafRuleStat(r, x.Mon, x.Blk) : new WafRuleStat(r, 0, 0)).ToList();
        var now = DateTime.UtcNow;
        var waiting = Waf.Waiting.Where(kv => kv.Value.Until > now).Select(kv => new WafWait(kv.Key, kv.Value.Until, kv.Value.Rule)).OrderByDescending(x => x.Until).Take(200).ToList();
        var avg = Waf.Checked == 0 ? 0 : Waf.Ticks * 1_000_000.0 / Stopwatch.Frequency / Waf.Checked;
        return new WafView(s with { SkipPaths = s.SkipPaths ?? [], AllowIps = s.AllowIps ?? [] }, !config.GetValue("Waf:Enabled", true), stats,
            [.. Waf.Events.Reverse().Take(100)], waiting, Waf.Checked, Math.Round(avg, 1), Waf.Started);
    }

    [HttpPut]
    public async Task<IActionResult> Save(WafSettings s)
    {
        if (await Role() is not (null or AdminRole.SuperAdmin)) return StatusCode(403, new { message = "Only a Super admin can change the firewall." });
        string M(string x) => Waf.Modes.Contains(x) ? x : "Monitor";
        var me = HttpContext.Connection.RemoteIpAddress?.ToString();
        var clean = new WafSettings(s.Enabled, M(s.Patterns), M(s.Probes), M(s.Bots), M(s.Rate), Math.Clamp(s.PerMinute, 60, 100_000), Math.Clamp(s.BlockMinutes, 1, 1440),
            (s.AllowIps ?? []).Select(x => x.Trim()).Where(x => x.Length is > 0 and <= 60).Distinct().Take(200).ToList(),
            (s.SkipPaths ?? []).Select(x => x.Trim()).Where(x => x.StartsWith('/') && x.Length <= 120).Distinct().Take(100).ToList());
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Waf.Key);
        if (row == null) db.SiteSettings.Add(row = new SiteSetting { Key = Waf.Key });
        row.Value = Json.Serialize(clean);
        await db.SaveChangesAsync();
        Waf.Current = clean; Waf.Loaded = DateTime.UtcNow;
        // Never lock yourself out while changing it.
        if (me != null) Waf.Waiting.TryRemove(me, out _);
        return Ok(new { message = "Firewall settings saved" });
    }

    /// <summary>Let an IP that is waiting (rate limit) in again at once.</summary>
    [HttpPost("release")]
    public async Task<IActionResult> Release([FromQuery] string ip)
    {
        if (await Role() is not (null or AdminRole.SuperAdmin or AdminRole.Support)) return StatusCode(403, new { message = "Only a Super admin or Support admin can do this." });
        Waf.Waiting.TryRemove(ip, out _); Waf.Counts.TryRemove(ip, out _);
        return Ok(new { message = $"{ip} can come in again" });
    }

    /// <summary>Dry run: what would the patterns / probes / bots rules say about this request? (Nothing is blocked or logged.)</summary>
    [HttpPost("test")]
    public WafTestResult Test(WafTest t)
    {
        var path = string.IsNullOrWhiteSpace(t.Path) ? "/" : t.Path.Trim();
        if (Waf.Probe.IsMatch(path)) return new("Scanner probe", path, "Would match");
        if (!string.IsNullOrWhiteSpace(t.Agent) && Waf.BadBot.Match(t.Agent) is { Success: true } b) return new("Bad bot", b.Value, "Would match");
        var hit = Waf.Scan(path) ?? Waf.Scan(t.Query) ?? Waf.Scan(t.Body);
        return hit == null ? new(null, null, "Clean") : new(hit.Value.Rule, hit.Value.Match, "Would match");
    }

    private Task<AdminRole?> Role() => db.Users.AsNoTracking().Where(u => u.Id == User.UserId()).Select(u => u.AdminRole).FirstOrDefaultAsync();
}
