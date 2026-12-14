using System.Collections.Concurrent;
using System.Diagnostics;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Health monitor (owner, 25 Nov 2026: "need health monitor, server and service performance"): every API request is timed (per endpoint and
/// per minute, kept 24 h in memory), the server is sampled every minute (CPU, memory, disk, threads, GC), the database is pinged, and the
/// services are checked (email, WhatsApp, AI, payment gateway, Google Maps, message queue). Admin → Health monitor shows it; admins are
/// alerted (bell + email, once an hour per kind) when CPU, memory, disk, errors, slow answers or the database cross the limits.
/// Everything is in memory: a restart starts the history again.
/// </summary>
public static class Perf
{
    public sealed class Bucket { public int Count, Errors; public double TotalMs, MaxMs; public readonly List<double> Samples = []; }
    public sealed class EndpointStat { public long Count, Errors; public double TotalMs, MaxMs; public readonly Queue<double> Recent = new(); public DateTime LastAt; }
    public record ServerSample(DateTime At, double CpuPercent, double ProcessMb, double SystemUsedPercent, double DiskFreePercent, int Threads, double GcHeapMb);

    public static readonly DateTime Started = DateTime.UtcNow;
    public static readonly ConcurrentDictionary<DateTime, Bucket> Minutes = new();
    public static readonly ConcurrentDictionary<string, EndpointStat> Endpoints = new();
    public static readonly ConcurrentQueue<ServerSample> Samples = new();
    public static int InFlight;

    public static void Record(string endpoint, int status, double ms)
    {
        var minute = DateTime.UtcNow; minute = new DateTime(minute.Year, minute.Month, minute.Day, minute.Hour, minute.Minute, 0, DateTimeKind.Utc);
        var b = Minutes.GetOrAdd(minute, _ => new Bucket());
        lock (b) { b.Count++; if (status >= 500) b.Errors++; b.TotalMs += ms; b.MaxMs = Math.Max(b.MaxMs, ms); if (b.Samples.Count < 2000) b.Samples.Add(ms); }
        var e = Endpoints.GetOrAdd(endpoint, _ => new EndpointStat());
        lock (e) { e.Count++; if (status >= 500) e.Errors++; e.TotalMs += ms; e.MaxMs = Math.Max(e.MaxMs, ms); e.Recent.Enqueue(ms); if (e.Recent.Count > 200) e.Recent.Dequeue(); e.LastAt = DateTime.UtcNow; }
        if (Minutes.Count > 1500) foreach (var k in Minutes.Keys.Where(k => k < DateTime.UtcNow.AddHours(-24)).ToList()) Minutes.TryRemove(k, out _);
    }

    public static double P95(IEnumerable<double> xs) { var a = xs.OrderBy(x => x).ToList(); return a.Count == 0 ? 0 : a[Math.Min(a.Count - 1, (int)Math.Ceiling(a.Count * 0.95) - 1)]; }
}

/// <summary>Times every /api request (grouped by the route pattern, so /bookings/12 and /bookings/13 are one line).</summary>
public class PerfMiddleware(RequestDelegate next, ILogger<PerfMiddleware> log)
{
    public async Task InvokeAsync(HttpContext ctx)
    {
        if (!ctx.Request.Path.StartsWithSegments("/api") || ctx.Request.Path.StartsWithSegments("/api/admin/health")) { await next(ctx); return; }
        var sw = Stopwatch.StartNew();
        // Where the time goes (30 Nov 2026): database time, queries, connection opens and named steps, as a Server-Timing header.
        var timing = new RequestTiming();
        ctx.Items[RequestTiming.ItemKey] = timing;
        ctx.Response.OnStarting(() => { ctx.Response.Headers["Server-Timing"] = timing.Header(sw.Elapsed.TotalMilliseconds); return Task.CompletedTask; });
        Interlocked.Increment(ref Perf.InFlight);
        try { await next(ctx); }
        finally
        {
            Interlocked.Decrement(ref Perf.InFlight);
            var pattern = (ctx.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText;
            var name = $"{ctx.Request.Method} /{(pattern ?? ctx.Request.Path.Value ?? "").TrimStart('/')}";
            var ms = sw.Elapsed.TotalMilliseconds;
            Perf.Record(name.Length > 120 ? name[..120] : name, ctx.Response.StatusCode, ms);
            if (ms > 1000) log.LogWarning("Slow request {Name} {Ms:0} ms: {Timing}", name, ms, timing.Header(ms));
        }
    }
}

public record HealthLimits(bool Alerts = true, double CpuPercent = 85, double MemoryPercent = 90, double DiskFreePercent = 10, double ErrorPercent = 5, double P95Ms = 3000, double DbMs = 500);
public record HealthTile(string Key, string Label, string Value, string State, string? Note = null);
public record HealthService(string Name, string State, string Note);
public record HealthEndpoint(string Endpoint, long Count, long Errors, double AvgMs, double P95Ms, double MaxMs, DateTime LastAt);
public record HealthPoint(DateTime At, double Value);
public record HealthView(DateTime At, DateTime StartedAt, string Uptime, string Host, string Os, string Runtime, int Cores, List<HealthTile> Tiles, List<HealthService> Services,
    List<HealthEndpoint> Slowest, List<HealthEndpoint> Busiest, List<HealthEndpoint> Errors, Dictionary<string, List<HealthPoint>> Charts, HealthLimits Limits);

public class HealthService2(AppDbContext db, IConfiguration config, IHostEnvironment env, PaymentGateway gateway, MailService mail, WhatsAppService wa, GoogleMapsService maps)
{
    public const string LimitsKey = "health.limits";

    public async Task<HealthLimits> LimitsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == LimitsKey).Select(s => s.Value).FirstOrDefaultAsync();
        try { return raw == null ? new HealthLimits() : Json.Deserialize<HealthLimits>(raw) ?? new HealthLimits(); } catch { return new HealthLimits(); }
    }
    public async Task<HealthLimits> SaveLimitsAsync(HealthLimits l)
    {
        if (l.CpuPercent is < 10 or > 100 || l.MemoryPercent is < 10 or > 100 || l.DiskFreePercent is < 1 or > 90 || l.ErrorPercent is < 0.1 or > 100 || l.P95Ms < 100 || l.DbMs < 10) throw new AppException("Check the limits.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(s => s.Key == LimitsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = LimitsKey, Value = Json.Serialize(l) }); else row.Value = Json.Serialize(l);
        await db.SaveChangesAsync();
        return l;
    }

    public async Task<double> DbPingMsAsync()
    {
        var sw = Stopwatch.StartNew();
        await db.Database.ExecuteSqlRawAsync("SELECT 1");
        return sw.Elapsed.TotalMilliseconds;
    }

    public async Task<long?> DbSizeAsync()
    {
        try
        {
            if (db.Database.IsNpgsql())
            {
                var conn = db.Database.GetDbConnection();
                if (conn.State != System.Data.ConnectionState.Open) await conn.OpenAsync();
                await using var cmd = conn.CreateCommand();
                cmd.CommandText = "SELECT pg_database_size(current_database())";
                return Convert.ToInt64(await cmd.ExecuteScalarAsync());
            }
            var path = db.Database.GetDbConnection().DataSource;
            return File.Exists(path) ? new FileInfo(path).Length : null;
        }
        catch { return null; }
    }

    private static string State(double value, double limit, bool higherIsBad = true) => higherIsBad ? (value >= limit ? "bad" : value >= limit * 0.8 ? "warn" : "ok") : (value <= limit ? "bad" : value <= limit * 1.5 ? "warn" : "ok");
    private static string Mb(double bytes) => bytes >= 1 << 30 ? $"{bytes / (1 << 30):0.0} GB" : $"{bytes / (1 << 20):0} MB";

    public async Task<HealthView> ViewAsync()
    {
        var limits = await LimitsAsync();
        var last = Perf.Samples.LastOrDefault() ?? ServerSampler.Take();
        var now = DateTime.UtcNow;
        var hour = Perf.Minutes.Where(kv => kv.Key >= now.AddMinutes(-60)).Select(kv => kv.Value).ToList();
        int reqs, errs; double avg, p95;
        lock (hour) { reqs = hour.Sum(b => b.Count); errs = hour.Sum(b => b.Errors); avg = reqs == 0 ? 0 : hour.Sum(b => b.TotalMs) / reqs; p95 = Perf.P95(hour.SelectMany(b => b.Samples)); }
        var errPct = reqs == 0 ? 0 : errs * 100.0 / reqs;
        double dbMs; string dbState; string? dbNote = null;
        try { dbMs = await DbPingMsAsync(); dbState = State(dbMs, limits.DbMs); } catch (Exception ex) { dbMs = -1; dbState = "bad"; dbNote = ex.Message; }
        var dbSize = await DbSizeAsync();
        var up = now - Perf.Started;
        var tiles = new List<HealthTile>
        {
            new("cpu", "CPU (this app)", $"{last.CpuPercent:0}%", State(last.CpuPercent, limits.CpuPercent), $"{Environment.ProcessorCount} cores"),
            new("memory", "Server memory used", last.SystemUsedPercent >= 0 ? $"{last.SystemUsedPercent:0}%" : "—", last.SystemUsedPercent >= 0 ? State(last.SystemUsedPercent, limits.MemoryPercent) : "ok", $"This app {last.ProcessMb:0} MB, heap {last.GcHeapMb:0} MB"),
            new("disk", "Disk free", last.DiskFreePercent >= 0 ? $"{last.DiskFreePercent:0}%" : "—", last.DiskFreePercent >= 0 ? State(last.DiskFreePercent, limits.DiskFreePercent, false) : "ok", ServerSampler.DiskNote),
            new("requests", "Requests (last hour)", reqs.ToString("N0"), "ok", $"{Perf.InFlight} running now · {last.Threads} threads"),
            new("speed", "Answer time (last hour)", $"{avg:0} ms avg", State(p95, limits.P95Ms), $"95% within {p95:0} ms"),
            new("errors", "Server errors (last hour)", $"{errPct:0.0}%", reqs == 0 ? "ok" : State(errPct, limits.ErrorPercent), $"{errs} of {reqs}"),
            new("db", "Database", dbMs >= 0 ? $"{dbMs:0} ms" : "down", dbState, dbNote ?? $"{(db.Database.IsNpgsql() ? "PostgreSQL" : "SQLite")}{(dbSize != null ? $" · {Mb(dbSize.Value)}" : "")}"),
            new("uptime", "Up since restart", Uptime(up), "ok", $"Started {Perf.Started:dd MMM yyyy, HH:mm} UTC"),
        };
        var services = await ServicesAsync();
        var eps = Perf.Endpoints.Select(kv => { lock (kv.Value) return new HealthEndpoint(kv.Key, kv.Value.Count, kv.Value.Errors, kv.Value.Count == 0 ? 0 : kv.Value.TotalMs / kv.Value.Count, Perf.P95(kv.Value.Recent), kv.Value.MaxMs, kv.Value.LastAt); }).ToList();
        var since = now.AddHours(-24);
        var mins = Perf.Minutes.Where(kv => kv.Key >= since).OrderBy(kv => kv.Key).ToList();
        // Charts: per 10 minutes over 24 h.
        List<HealthPoint> Per10(Func<List<Perf.Bucket>, double> f) => mins.GroupBy(kv => new DateTime(kv.Key.Year, kv.Key.Month, kv.Key.Day, kv.Key.Hour, kv.Key.Minute / 10 * 10, 0, DateTimeKind.Utc))
            .Select(g => { var bs = g.Select(x => x.Value).ToList(); lock (bs) return new HealthPoint(g.Key, Math.Round(f(bs), 1)); }).ToList();
        var samples = Perf.Samples.Where(s => s.At >= since).ToList();
        var charts = new Dictionary<string, List<HealthPoint>>
        {
            ["Requests per 10 minutes"] = Per10(bs => bs.Sum(b => b.Count)),
            ["Answer time, 95% (ms)"] = Per10(bs => Perf.P95(bs.SelectMany(b => b.Samples))),
            ["Server errors (%)"] = Per10(bs => { var c = bs.Sum(b => b.Count); return c == 0 ? 0 : bs.Sum(b => b.Errors) * 100.0 / c; }),
            ["CPU (%)"] = samples.Select(s => new HealthPoint(s.At, Math.Round(s.CpuPercent, 1))).ToList(),
            ["Memory used (%)"] = samples.Where(s => s.SystemUsedPercent >= 0).Select(s => new HealthPoint(s.At, Math.Round(s.SystemUsedPercent, 1))).ToList(),
            ["This app's memory (MB)"] = samples.Select(s => new HealthPoint(s.At, Math.Round(s.ProcessMb))).ToList(),
        };
        return new HealthView(now, Perf.Started, Uptime(up), Environment.MachineName, System.Runtime.InteropServices.RuntimeInformation.OSDescription,
            System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription, Environment.ProcessorCount, tiles, services,
            eps.Where(e => e.Count >= 3).OrderByDescending(e => e.P95Ms).Take(12).ToList(), eps.OrderByDescending(e => e.Count).Take(12).ToList(),
            eps.Where(e => e.Errors > 0).OrderByDescending(e => e.Errors).Take(12).ToList(), charts, limits);
    }

    private static string Uptime(TimeSpan t) => t.TotalDays >= 1 ? $"{(int)t.TotalDays} d {t.Hours} h" : t.TotalHours >= 1 ? $"{(int)t.TotalHours} h {t.Minutes} min" : $"{t.Minutes} min";

    private async Task<List<HealthService>> ServicesAsync()
    {
        var day = DateTime.UtcNow.AddHours(-24);
        var list = new List<HealthService>();
        async Task Add(string name, Func<Task<HealthService>> f) { try { list.Add(await f()); } catch (Exception ex) { list.Add(new(name, "warn", $"Could not check: {ex.Message}")); } }
        await Add("Email (SMTP)", async () =>
        {
            var v = await mail.ViewAsync();
            var failed = await db.AuditLogs.CountAsync(a => a.Action == "email.failed" && a.At >= day);
            var sent = await db.AuditLogs.CountAsync(a => a.Action == "email.sent" && a.At >= day);
            return new("Email (SMTP)", v.Source == "Not set up" ? "off" : failed > 0 && failed >= sent ? "bad" : failed > 0 ? "warn" : "ok", v.Source == "Not set up" ? "Not set up" : $"{sent} sent, {failed} failed in 24 h · {v.Host}");
        });
        await Add("WhatsApp (NEXA)", async () =>
        {
            var v = await wa.AdminViewAsync();
            var rows = await db.WhatsAppMessages.Where(m => m.At >= day).GroupBy(m => m.Status).Select(g => new { g.Key, N = g.Count() }).ToListAsync();
            int N(string s) => rows.FirstOrDefault(r => r.Key == s)?.N ?? 0;
            return new("WhatsApp (NEXA)", !v.Enabled ? "off" : N("Failed") > N("Sent") ? "bad" : N("Failed") > 0 ? "warn" : "ok", !v.Enabled ? "Switched off" : $"{N("Sent")} sent, {N("Failed")} failed, {N("Skipped")} skipped in 24 h");
        });
        await Add("AI", async () =>
        {
            var rows = await db.AiUsages.Where(a => a.At >= day).GroupBy(a => a.Ok).Select(g => new { g.Key, N = g.Count() }).ToListAsync();
            var ok = rows.FirstOrDefault(r => r.Key)?.N ?? 0; var bad = rows.FirstOrDefault(r => !r.Key)?.N ?? 0;
            var lastErr = bad > 0 ? await db.AiUsages.Where(a => !a.Ok && a.At >= day).OrderByDescending(a => a.At).Select(a => a.Error).FirstOrDefaultAsync() : null;
            return new("AI", ok + bad == 0 ? "ok" : bad > ok ? "bad" : bad > 0 ? "warn" : "ok", ok + bad == 0 ? "No calls in 24 h" : $"{ok} answers, {bad} errors in 24 h{(lastErr != null ? $" · last: {lastErr[..Math.Min(80, lastErr.Length)]}" : "")}");
        });
        await Add("Payment gateway", () =>
        {
            var p = gateway.Provider;
            return Task.FromResult(new HealthService("Payment gateway", p is "Razorpay" or "Paytm" ? "ok" : "off", p is "Razorpay" or "Paytm" ? $"{p} ({Brand.Name}'s own)" : p == "Simulated" ? "Test gateway (no real money)" : "Not set up"));
        });
        await Add("Payments (24 h)", async () =>
        {
            var rows = await db.Payments.Where(x => x.CreatedAt >= day).GroupBy(x => x.Status).Select(g => new { g.Key, N = g.Count() }).ToListAsync();
            int N(PaymentStatus s) => rows.FirstOrDefault(r => r.Key == s)?.N ?? 0;
            return new("Payments (24 h)", N(PaymentStatus.Failed) > N(PaymentStatus.Paid) && N(PaymentStatus.Failed) > 2 ? "warn" : "ok", $"{N(PaymentStatus.Paid)} paid, {N(PaymentStatus.Failed)} failed, {N(PaymentStatus.Created)} started");
        });
        await Add("Google Maps", async () =>
        {
            var v = await maps.SettingsAsync();
            return new("Google Maps", !(v.ServerKeySet || v.UsingTransfersKey) ? "off" : v.DailyLimit > 0 && v.UsedToday >= v.DailyLimit ? "warn" : "ok",
                !(v.ServerKeySet || v.UsingTransfersKey) ? "No key: free place list and OpenStreetMap used" : $"{v.UsedToday} of {v.DailyLimit} calls today");
        });
        await Add("Background jobs", async () =>
        {
            var snap = await db.Set<HomeSnapshot>().OrderByDescending(h => h.Id).Select(h => (DateTime?)h.GeneratedAt).FirstOrDefaultAsync();
            return new("Background jobs", snap == null || snap < DateTime.UtcNow.AddHours(-12) ? "warn" : "ok", snap == null ? "Home showcase not built yet" : $"Home showcase rebuilt {Math.Max(0, (int)(DateTime.UtcNow - snap.Value).TotalMinutes)} min ago");
        });
        return list;
    }

    /// <summary>Alerts admins (bell + email) when a limit is crossed; once an hour per kind.</summary>
    private static readonly ConcurrentDictionary<string, DateTime> LastAlert = new();
    public async Task CheckAlertsAsync(NotificationService notify)
    {
        if (!Features.HealthMonitor) return; // the Health monitor screen is off (14 Dec 2026): no alerts pointing at it
        var limits = await LimitsAsync();
        if (!limits.Alerts) return;
        var v = await ViewAsync();
        var minutesUp = (DateTime.UtcNow - Perf.Started).TotalMinutes;
        foreach (var t in v.Tiles.Where(t => t.State == "bad" && (minutesUp > 5 || t.Key is "disk" or "db")))
        {
            if (LastAlert.TryGetValue(t.Key, out var at) && at > DateTime.UtcNow.AddHours(-1)) continue;
            LastAlert[t.Key] = DateTime.UtcNow;
            await notify.NotifyAdminsAsync("system.health", $"Server health: {t.Label} {t.Value}", $"{t.Label} is {t.Value} ({t.Note}). See Admin → Health monitor.", "/admin/health");
        }
        await db.SaveChangesAsync();
    }
}

/// <summary>Samples the server every minute (kept 24 h) and checks the alert limits every 5 minutes.</summary>
public class ServerSampler(IServiceScopeFactory scopes, ILogger<ServerSampler> log) : BackgroundService
{
    private static TimeSpan _lastCpu = Process.GetCurrentProcess().TotalProcessorTime;
    private static DateTime _lastAt = DateTime.UtcNow;
    public static string DiskNote = "";

    public static Perf.ServerSample Take()
    {
        var p = Process.GetCurrentProcess();
        var now = DateTime.UtcNow; var cpu = p.TotalProcessorTime;
        var secs = Math.Max(0.5, (now - _lastAt).TotalSeconds);
        var cpuPct = Math.Clamp((cpu - _lastCpu).TotalSeconds / secs / Environment.ProcessorCount * 100, 0, 100);
        _lastCpu = cpu; _lastAt = now;
        double sysUsed = -1;
        try
        {
            if (File.Exists("/proc/meminfo"))
            {
                var kv = File.ReadAllLines("/proc/meminfo").Select(l => l.Split(':')).Where(a => a.Length == 2).ToDictionary(a => a[0].Trim(), a => double.Parse(a[1].Trim().Split(' ')[0]));
                if (kv.TryGetValue("MemTotal", out var tot) && kv.TryGetValue("MemAvailable", out var av) && tot > 0) sysUsed = (tot - av) * 100 / tot;
            }
            else
            {
                var gi = GC.GetGCMemoryInfo();
                if (gi.TotalAvailableMemoryBytes > 0) sysUsed = gi.MemoryLoadBytes * 100.0 / gi.TotalAvailableMemoryBytes;
            }
        }
        catch { /* not available */ }
        double diskFree = -1;
        try
        {
            var d = new DriveInfo(Path.GetPathRoot(AppContext.BaseDirectory) ?? "/");
            if (d.TotalSize > 0) { diskFree = d.AvailableFreeSpace * 100.0 / d.TotalSize; DiskNote = $"{d.AvailableFreeSpace / (1L << 30):0} GB free of {d.TotalSize / (1L << 30):0} GB"; }
        }
        catch { /* not available */ }
        return new Perf.ServerSample(now, cpuPct, p.WorkingSet64 / 1048576.0, sysUsed, diskFree, p.Threads.Count, GC.GetTotalMemory(false) / 1048576.0);
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var n = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                Perf.Samples.Enqueue(Take());
                while (Perf.Samples.Count > 1440) Perf.Samples.TryDequeue(out _);
                if (++n % 5 == 0)
                {
                    using var scope = scopes.CreateScope();
                    await scope.ServiceProvider.GetRequiredService<HealthService2>().CheckAlertsAsync(scope.ServiceProvider.GetRequiredService<NotificationService>());
                }
            }
            catch (Exception ex) { log.LogWarning(ex, "Health sample failed"); }
            try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (TaskCanceledException) { }
        }
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
public class HealthMonitorController(HealthService2 health, AppDbContext db) : ControllerBase
{
    // Super admin only (owner, 26 Nov 2026: "server and load need special access, only a super admin").
    [HttpGet("/api/admin/health")] public async Task<HealthView> Get() { await SuperAdminOnly.CheckAsync(db, User); return await health.ViewAsync(); }
    [HttpPut("/api/admin/health/limits")] public async Task<HealthLimits> Save(HealthLimits l) { await SuperAdminOnly.CheckAsync(db, User); return await health.SaveLimitsAsync(l); }
}
