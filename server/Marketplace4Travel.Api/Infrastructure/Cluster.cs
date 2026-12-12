using System.Collections.Concurrent;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

// ============================================================================================================================================
// More than one server, spread by code (owner, 25 Nov 2026: "code based only, enough admin setting based"; plan docs/load-balancer-plan.md).
// Off unless Cluster:Enabled=true on the server (one server = exactly as before). With it on, each copy of the app:
//  - reports itself every 15 s (ClusterNodes: address, load, version);
//  - runs the once-only background jobs only while it holds the "jobs" lease (ClusterLeases; the admin may name the server), LeaderOnly<T>;
//  - reloads settings when another server changed one (SiteSettings "cluster.version", bumped on every settings save);
//  - shares uploads and private files through the database (StoredFiles), deletions too;
// and GET /api/cluster/assign gives a logged-in agent a server by the admin's method (round robin, weighted, least busy, region, pins);
// the browser then sends its calls there and asks for another one if it stops answering.
// ============================================================================================================================================

public class ClusterNode
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Url { get; set; } = "";
    public DateTime StartedAt { get; set; }
    public DateTime LastSeen { get; set; }
    public int InFlight { get; set; }
    public double CpuPercent { get; set; }
    public int RequestsLastMinute { get; set; }
    public bool RunsJobs { get; set; }
    public string Version { get; set; } = "";
}

public class ClusterLease
{
    public string Name { get; set; } = "";
    public string Holder { get; set; } = "";
    public DateTime ExpiresAt { get; set; }
}

public class StoredFile
{
    public int Id { get; set; }
    /// <summary>"uploads" (public pictures) or "private" (passports, proofs, KYC, tickets, visa documents).</summary>
    public string Root { get; set; } = "";
    public string RelPath { get; set; } = "";
    public byte[]? Bytes { get; set; }
    public long Size { get; set; }
    public bool Deleted { get; set; }
    public string FromNode { get; set; } = "";
    public DateTime At { get; set; } = DateTime.UtcNow;
}

public record ClusterNodeSetting(int Weight = 1, bool Enabled = true, bool Drain = false, string? Region = null);
public record ClusterSettings(string Method = "Weighted", Dictionary<string, ClusterNodeSetting>? Nodes = null, Dictionary<int, string>? Pins = null, string? JobsNode = null);
public record ClusterNodeView(string Id, string Name, string Url, DateTime StartedAt, DateTime LastSeen, bool Alive, int InFlight, double CpuPercent, int RequestsLastMinute,
    bool RunsJobs, string Version, int Weight, bool Enabled, bool Drain, string? Region, bool Self);
public record ClusterView(bool Enabled, string SelfId, string Method, List<ClusterNodeView> Nodes, Dictionary<int, string> Pins, string? JobsNode, List<string> Methods, int StoredFiles);
public record ClusterAssign(string? Url, string? NodeId, string? Name);

/// <summary>This server's place in the cluster (from the server's settings file / environment).</summary>
public static class Cluster
{
    public static bool Enabled;
    public static string NodeId = Environment.MachineName;
    public static string NodeName = Environment.MachineName;
    public static string NodeUrl = "";
    public static bool Leader;
    public static readonly DateTime Started = DateTime.UtcNow;
    public static string SeenVersion = "";
    public const string SettingsKey = "cluster.settings", VersionKey = "cluster.version";
    public static readonly string[] Methods = ["RoundRobin", "Weighted", "LeastBusy", "Region"];
    /// <summary>Settings saved many times a minute that must not make every server reload.</summary>
    public static bool Volatile(string key) => key == VersionKey || key.StartsWith("google.calls") || key.StartsWith("prod.email.last") || key.StartsWith("demo.") || key.EndsWith(".state") || key.StartsWith("stsnp");
    /// <summary>Files deleted here, to be marked deleted in the database by the sync (so other servers delete them too).</summary>
    public static readonly ConcurrentQueue<(string Root, string Rel)> Deletions = new();

    public static void Configure(IConfiguration c)
    {
        Enabled = c.GetValue("Cluster:Enabled", false);
        NodeId = c["Cluster:NodeId"] is { Length: > 0 } id ? id : $"{Environment.MachineName}-{c["Cluster:NodeName"] ?? "1"}".ToLowerInvariant();
        NodeName = c["Cluster:NodeName"] is { Length: > 0 } n ? n : Environment.MachineName;
        NodeUrl = (c["Cluster:NodeUrl"] ?? "").TrimEnd('/');
        Leader = !Enabled; // one server: it runs the jobs, as before
    }

    /// <summary>Call after a file is deleted (any server), so the other servers delete their copy too.</summary>
    public static void FileDeleted(string root, string fullPath, string rootDir)
    {
        if (!Enabled) return;
        var rel = Path.GetRelativePath(rootDir, fullPath).Replace('\\', '/');
        Deletions.Enqueue((root, rel));
    }
}

/// <summary>Bumps "cluster.version" after any settings change, so every server reloads (cluster mode only).</summary>
public class ClusterSettingsInterceptor : SaveChangesInterceptor
{
    private static readonly AsyncLocal<bool> Changed = new();
    public override InterceptionResult<int> SavingChanges(DbContextEventData e, InterceptionResult<int> r) { Mark(e.Context); return r; }
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData e, InterceptionResult<int> r, CancellationToken ct = default) { Mark(e.Context); return ValueTask.FromResult(r); }
    private static void Mark(DbContext? db)
    {
        if (!Cluster.Enabled || db == null) return;
        Changed.Value = db.ChangeTracker.Entries<SiteSetting>().Any(x => x.State is EntityState.Added or EntityState.Modified or EntityState.Deleted && !Cluster.Volatile(x.Entity.Key));
    }
    public override async ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData e, int result, CancellationToken ct = default)
    {
        if (Changed.Value && e.Context is AppDbContext db) { Changed.Value = false; await BumpAsync(db); }
        return result;
    }
    public override int SavedChanges(SaveChangesCompletedEventData e, int result)
    {
        if (Changed.Value && e.Context is AppDbContext db) { Changed.Value = false; BumpAsync(db).GetAwaiter().GetResult(); }
        return result;
    }
    private static async Task BumpAsync(AppDbContext db)
    {
        var v = Guid.NewGuid().ToString("N");
        var n = await db.SiteSettings.Where(s => s.Key == Cluster.VersionKey).ExecuteUpdateAsync(s => s.SetProperty(x => x.Value, v));
        if (n == 0) { db.SiteSettings.Add(new SiteSetting { Key = Cluster.VersionKey, Value = v }); await db.SaveChangesAsync(); }
        Cluster.SeenVersion = v; // this server already has the new settings
    }
}

public class ClusterService(AppDbContext db)
{
    private static int _rr;

    public async Task<ClusterSettings> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == Cluster.SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        ClusterSettings s;
        try { s = raw == null ? new ClusterSettings() : Json.Deserialize<ClusterSettings>(raw) ?? new ClusterSettings(); } catch { s = new ClusterSettings(); }
        return s with { Nodes = s.Nodes ?? [], Pins = s.Pins ?? [] };
    }

    public async Task<ClusterView> ViewAsync()
    {
        var s = await SettingsAsync();
        var nodes = await db.Set<ClusterNode>().AsNoTracking().OrderBy(n => n.Name).ToListAsync();
        var files = Cluster.Enabled ? await db.Set<StoredFile>().CountAsync(f => !f.Deleted) : 0;
        return new ClusterView(Cluster.Enabled, Cluster.NodeId, s.Method, nodes.Select(n => View(n, s)).ToList(), s.Pins!, s.JobsNode, Cluster.Methods.ToList(), files);
    }

    private static ClusterNodeView View(ClusterNode n, ClusterSettings s)
    {
        var c = s.Nodes!.GetValueOrDefault(n.Id) ?? new ClusterNodeSetting();
        return new ClusterNodeView(n.Id, n.Name, n.Url, n.StartedAt, n.LastSeen, n.LastSeen > DateTime.UtcNow.AddSeconds(-45), n.InFlight, n.CpuPercent, n.RequestsLastMinute,
            n.RunsJobs, n.Version, Math.Max(0, c.Weight), c.Enabled, c.Drain, c.Region, n.Id == Cluster.NodeId);
    }

    public async Task<ClusterView> SaveAsync(ClusterSettings s)
    {
        if (!Cluster.Methods.Contains(s.Method)) throw new AppException("Choose how agents are spread.");
        if ((s.Nodes ?? []).Values.Any(n => n.Weight is < 0 or > 100)) throw new AppException("Weights are 0 to 100.");
        var known = await db.Set<ClusterNode>().Select(n => n.Id).ToListAsync();
        if (s.JobsNode != null && !known.Contains(s.JobsNode)) throw new AppException("Unknown server for the background jobs.");
        if ((s.Pins ?? []).Values.Any(v => !known.Contains(v))) throw new AppException("A pin points to an unknown server.");
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == Cluster.SettingsKey);
        var json = Json.Serialize(s);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = Cluster.SettingsKey, Value = json }); else row.Value = json;
        await db.SaveChangesAsync();
        return await ViewAsync();
    }

    /// <summary>A server for this agent: pinned, else by the admin's method among the servers that are up, switched on and not draining.</summary>
    public async Task<ClusterAssign> AssignAsync(int userId, string? exclude)
    {
        if (!Cluster.Enabled) return new(null, null, null);
        var s = await SettingsAsync();
        var cut = DateTime.UtcNow.AddSeconds(-45);
        var alive = (await db.Set<ClusterNode>().AsNoTracking().Where(n => n.LastSeen > cut && n.Url != "").ToListAsync())
            .Where(n => n.Id != exclude && (s.Nodes!.GetValueOrDefault(n.Id) ?? new ClusterNodeSetting()) is { Enabled: true, Drain: false, Weight: > 0 }).ToList();
        if (alive.Count == 0) return new(null, null, null); // nobody else: stay on the main address
        ClusterNode pick;
        if (s.Pins!.TryGetValue(userId, out var pin) && alive.FirstOrDefault(n => n.Id == pin) is { } p) pick = p;
        else
        {
            int W(ClusterNode n) => Math.Max(1, (s.Nodes!.GetValueOrDefault(n.Id) ?? new ClusterNodeSetting()).Weight);
            var pool = alive;
            if (s.Method == "Region")
            {
                var market = await db.Users.Where(u => u.Id == userId).Select(u => u.MarketCode).FirstOrDefaultAsync();
                var inRegion = alive.Where(n => string.Equals(s.Nodes!.GetValueOrDefault(n.Id)?.Region, market, StringComparison.OrdinalIgnoreCase)).ToList();
                if (inRegion.Count > 0) pool = inRegion;
            }
            pick = s.Method switch
            {
                "RoundRobin" => pool.OrderBy(n => n.Id).ElementAt((Interlocked.Increment(ref _rr) & int.MaxValue) % pool.Count),
                "LeastBusy" => pool.OrderBy(n => (n.InFlight * 10 + n.CpuPercent) / W(n)).ThenBy(n => n.RequestsLastMinute / (double)W(n)).First(),
                _ => Weighted(pool, W),
            };
        }
        return new(pick.Url, pick.Id, pick.Name);
    }

    private static ClusterNode Weighted(List<ClusterNode> pool, Func<ClusterNode, int> w)
    {
        var total = pool.Sum(w); var r = Random.Shared.Next(total);
        foreach (var n in pool) { r -= w(n); if (r < 0) return n; }
        return pool[^1];
    }

    // --- heartbeat, jobs lease, settings version ---
    public async Task HeartbeatAsync()
    {
        var now = DateTime.UtcNow;
        var lastMin = Perf.Minutes.Where(kv => kv.Key >= now.AddMinutes(-1)).Sum(kv => kv.Value.Count);
        var cpu = Perf.Samples.LastOrDefault()?.CpuPercent ?? 0;
        var n = await db.Set<ClusterNode>().FirstOrDefaultAsync(x => x.Id == Cluster.NodeId);
        if (n == null) { n = new ClusterNode { Id = Cluster.NodeId, StartedAt = Cluster.Started }; db.Add(n); }
        n.Name = Cluster.NodeName; n.Url = Cluster.NodeUrl; n.LastSeen = now; n.InFlight = Perf.InFlight; n.CpuPercent = Math.Round(cpu, 1); n.RequestsLastMinute = lastMin;
        n.RunsJobs = Cluster.Leader; n.Version = typeof(Cluster).Assembly.GetName().Version?.ToString() ?? ""; n.StartedAt = Cluster.Started;
        await db.SaveChangesAsync();
    }

    /// <summary>Takes or keeps the "jobs" lease (60 s). With a named server, only that one may take it while it is up.</summary>
    public async Task<bool> JobsLeaseAsync()
    {
        var s = await SettingsAsync();
        var now = DateTime.UtcNow;
        if (s.JobsNode != null && s.JobsNode != Cluster.NodeId && await db.Set<ClusterNode>().AnyAsync(n => n.Id == s.JobsNode && n.LastSeen > now.AddSeconds(-45)))
        {
            // Another server is named for the jobs and is up: let go if this one holds it.
            await db.Set<ClusterLease>().Where(l => l.Name == "jobs" && l.Holder == Cluster.NodeId).ExecuteDeleteAsync();
            return false;
        }
        var got = await db.Set<ClusterLease>().Where(l => l.Name == "jobs" && (l.Holder == Cluster.NodeId || l.ExpiresAt < now))
            .ExecuteUpdateAsync(x => x.SetProperty(l => l.Holder, Cluster.NodeId).SetProperty(l => l.ExpiresAt, now.AddSeconds(60)));
        if (got == 1) return true;
        if (!await db.Set<ClusterLease>().AnyAsync(l => l.Name == "jobs"))
        {
            try { db.Add(new ClusterLease { Name = "jobs", Holder = Cluster.NodeId, ExpiresAt = now.AddSeconds(60) }); await db.SaveChangesAsync(); return true; }
            catch (DbUpdateException) { return false; }
        }
        return false;
    }

    public Task<string?> VersionAsync() => db.SiteSettings.AsNoTracking().Where(s => s.Key == Cluster.VersionKey).Select(s => s.Value).FirstOrDefaultAsync();
}

/// <summary>Runs a once-only background job only on the server holding the "jobs" lease (always, with one server).</summary>
public class LeaderOnly<T>(T job, ILogger<LeaderOnly<T>> log) : BackgroundService where T : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var running = false;
        while (!ct.IsCancellationRequested)
        {
            if (Cluster.Leader && !running) { await job.StartAsync(ct); running = true; log.LogInformation("{Job} started on {Node}", typeof(T).Name, Cluster.NodeName); }
            else if (!Cluster.Leader && running) { await job.StopAsync(CancellationToken.None); running = false; log.LogInformation("{Job} stopped on {Node} (jobs moved)", typeof(T).Name, Cluster.NodeName); }
            try { await Task.Delay(TimeSpan.FromSeconds(5), ct); } catch (OperationCanceledException) { break; }
        }
        if (running) await job.StopAsync(CancellationToken.None);
    }
}

public static class ClusterRegistration
{
    /// <summary>Registers a background job that must run on one server only.</summary>
    public static IServiceCollection AddOnceJob<T>(this IServiceCollection s) where T : BackgroundService
    {
        s.AddSingleton<T>();
        return s.AddHostedService(sp => new LeaderOnly<T>(sp.GetRequiredService<T>(), sp.GetRequiredService<ILogger<LeaderOnly<T>>>()));
    }
}

/// <summary>Cluster mode: heartbeat + jobs lease every 15 s, settings reload, and file sharing through the database every 10 s.</summary>
public class ClusterJob(IServiceScopeFactory scopes, IConfiguration config, IWebHostEnvironment env, IMemoryCache cache, PlatformKeyStore keys, ILogger<ClusterJob> log) : BackgroundService
{
    private int _lastFileId;
    private bool _pushedAll;

    private string UploadsDir => Controllers.UploadsController.UploadsRoot(env, config);
    private string PrivateDir => Path.GetFullPath(config["PrivateFiles:Path"] ?? Path.Combine(env.ContentRootPath, "private-files"));
    private string Dir(string root) => root == "uploads" ? UploadsDir : PrivateDir;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!Cluster.Enabled) return;
        log.LogInformation("Cluster mode on: this server is {Name} ({Id}) at {Url}", Cluster.NodeName, Cluster.NodeId, Cluster.NodeUrl);
        var tick = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var svc = scope.ServiceProvider.GetRequiredService<ClusterService>();
                if (tick % 3 == 0)
                {
                    Cluster.Leader = await svc.JobsLeaseAsync();
                    await svc.HeartbeatAsync();
                    var v = await svc.VersionAsync();
                    if (v != null && v != Cluster.SeenVersion)
                    {
                        if (Cluster.SeenVersion != "") await ReloadAsync(scope.ServiceProvider);
                        Cluster.SeenVersion = v;
                    }
                }
                if (tick % 2 == 0) await SyncFilesAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), ct);
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex) { log.LogWarning(ex, "Cluster step failed"); }
            tick++;
            try { await Task.Delay(TimeSpan.FromSeconds(5), ct); } catch (OperationCanceledException) { break; }
        }
        // Leaving: give the jobs lease back so another server takes over at once.
        try { using var scope = scopes.CreateScope(); await scope.ServiceProvider.GetRequiredService<AppDbContext>().Set<ClusterLease>().Where(l => l.Name == "jobs" && l.Holder == Cluster.NodeId).ExecuteDeleteAsync(); } catch { }
    }

    /// <summary>Another server changed a setting: drop caches and reload what is kept in memory.</summary>
    private async Task ReloadAsync(IServiceProvider sp)
    {
        if (cache is MemoryCache mc) mc.Compact(1.0);
        BrandingController.Reset();
        await Brand.LoadAsync(sp.GetRequiredService<AppDbContext>(), config);
        await PlanNames.LoadAsync(sp.GetRequiredService<AppDbContext>());
        await keys.LoadAsync();
        await sp.GetRequiredService<WhatsAppService>().LoadAsync();
        await sp.GetRequiredService<MailService>().LoadAsync();
        log.LogInformation("Settings changed on another server: reloaded");
    }

    /// <summary>Shares uploads and private files through the database: new local files up, other servers' files down, deletions both ways.</summary>
    public async Task SyncFilesAsync(AppDbContext db, CancellationToken ct)
    {
        while (Cluster.Deletions.TryDequeue(out var d))
        {
            var row = await db.Set<StoredFile>().FirstOrDefaultAsync(f => f.Root == d.Root && f.RelPath == d.Rel, ct);
            if (row == null) db.Add(new StoredFile { Root = d.Root, RelPath = d.Rel, Deleted = true, FromNode = Cluster.NodeId });
            else { row.Deleted = true; row.Bytes = null; row.Size = 0; row.At = DateTime.UtcNow; row.FromNode = Cluster.NodeId; }
            await db.SaveChangesAsync(ct);
        }
        // Up: local files the database doesn't have yet.
        var known = (await db.Set<StoredFile>().AsNoTracking().Select(f => new { f.Root, f.RelPath }).ToListAsync(ct)).Select(f => $"{f.Root}|{f.RelPath}").ToHashSet();
        var since = _pushedAll ? DateTime.UtcNow.AddMinutes(-10) : DateTime.MinValue;
        foreach (var root in new[] { "uploads", "private" })
        {
            var dir = Dir(root);
            if (!Directory.Exists(dir)) continue;
            foreach (var path in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories))
            {
                var info = new FileInfo(path);
                if (info.LastWriteTimeUtc < since || info.Length > 20_000_000) continue;
                var rel = Path.GetRelativePath(dir, path).Replace('\\', '/');
                if (known.Contains($"{root}|{rel}")) continue;
                db.Add(new StoredFile { Root = root, RelPath = rel, Bytes = await File.ReadAllBytesAsync(path, ct), Size = info.Length, FromNode = Cluster.NodeId, At = DateTime.UtcNow });
                known.Add($"{root}|{rel}");
                await db.SaveChangesAsync(ct);
                db.ChangeTracker.Clear();
            }
        }
        _pushedAll = true;
        // Down: files other servers added (or deleted) since the last look.
        var rows = await db.Set<StoredFile>().AsNoTracking().Where(f => f.Id > _lastFileId).OrderBy(f => f.Id).Take(200).Select(f => new { f.Id, f.Root, f.RelPath, f.Deleted, f.FromNode }).ToListAsync(ct);
        foreach (var r in rows)
        {
            _lastFileId = r.Id;
            if (r.FromNode == Cluster.NodeId) continue;
            var full = Path.GetFullPath(Path.Combine(Dir(r.Root), r.RelPath));
            if (!full.StartsWith(Dir(r.Root), StringComparison.Ordinal)) continue; // never outside the folder
            if (r.Deleted) { try { if (File.Exists(full)) File.Delete(full); } catch { } continue; }
            if (File.Exists(full)) continue;
            var bytes = await db.Set<StoredFile>().Where(f => f.Id == r.Id).Select(f => f.Bytes).FirstOrDefaultAsync(ct);
            if (bytes == null) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            await File.WriteAllBytesAsync(full, bytes, ct);
        }
    }

    /// <summary>A picture asked for here before the sync brought it: fetch it from the database at once.</summary>
    public static async Task<bool> FetchUploadAsync(AppDbContext db, string uploadsDir, string rel)
    {
        rel = rel.TrimStart('/');
        var full = Path.GetFullPath(Path.Combine(uploadsDir, rel));
        if (!full.StartsWith(Path.GetFullPath(uploadsDir), StringComparison.Ordinal) || File.Exists(full)) return File.Exists(full);
        var bytes = await db.Set<StoredFile>().Where(f => f.Root == "uploads" && f.RelPath == rel && !f.Deleted).Select(f => f.Bytes).FirstOrDefaultAsync();
        if (bytes == null) return false;
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        await File.WriteAllBytesAsync(full, bytes);
        return true;
    }
}

[ApiController]
public class ClusterController(ClusterService cluster, AppDbContext db) : ControllerBase
{
    /// <summary>A server for this agent (null = stay on the main address).</summary>
    [HttpGet("/api/cluster/assign"), Authorize]
    public Task<ClusterAssign> Assign([FromQuery] string? exclude) => cluster.AssignAsync(User.UserId(), exclude);

    /// <summary>Ready: the app and its database answer (for server checks and load balancers).</summary>
    [HttpGet("/api/health/ready"), AllowAnonymous]
    public async Task<IActionResult> Ready()
    {
        try { await db.Database.ExecuteSqlRawAsync("SELECT 1"); return Ok(new { status = "ready", node = Cluster.NodeName, cluster = Cluster.Enabled, jobs = Cluster.Leader }); }
        catch (Exception ex) { return StatusCode(503, new { status = "database not reachable", error = ex.Message }); }
    }

    // Super admin only (owner, 26 Nov 2026: "server and load need special access, only a super admin").
    [HttpGet("/api/admin/cluster"), Authorize(Roles = nameof(UserRole.Admin))] public async Task<ClusterView> Get() { await SuperAdminOnly.CheckAsync(db, User); return await cluster.ViewAsync(); }
    [HttpPut("/api/admin/cluster"), Authorize(Roles = nameof(UserRole.Admin))] public async Task<ClusterView> Save(ClusterSettings s) { await SuperAdminOnly.CheckAsync(db, User); return await cluster.SaveAsync(s); }
}

/// <summary>An encryption key (Data Protection) kept in the database, so every server can read secrets saved on another (cluster mode).</summary>
public class DataProtectionKey
{
    public int Id { get; set; }
    public string FriendlyName { get; set; } = "";
    public string Xml { get; set; } = "";
}

/// <summary>
/// Keeps the Data Protection keys in the database in cluster mode. On first use it copies the keys already in the server's keys folder,
/// so secrets saved before (gateway keys, SMTP, NEXA, AI keys) can still be read.
/// </summary>
public class DbXmlRepository(IServiceScopeFactory scopes, string filesDir) : Microsoft.AspNetCore.DataProtection.Repositories.IXmlRepository
{
    private bool _imported;
    public IReadOnlyCollection<System.Xml.Linq.XElement> GetAllElements()
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        if (!_imported)
        {
            _imported = true;
            if (!db.Set<DataProtectionKey>().Any() && Directory.Exists(filesDir))
            {
                foreach (var f in Directory.EnumerateFiles(filesDir, "*.xml"))
                    db.Add(new DataProtectionKey { FriendlyName = Path.GetFileNameWithoutExtension(f), Xml = File.ReadAllText(f) });
                db.SaveChanges();
            }
        }
        return db.Set<DataProtectionKey>().AsNoTracking().Select(k => k.Xml).ToList().Select(x => System.Xml.Linq.XElement.Parse(x)).ToList();
    }
    public void StoreElement(System.Xml.Linq.XElement element, string friendlyName)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.Add(new DataProtectionKey { FriendlyName = friendlyName, Xml = element.ToString(System.Xml.Linq.SaveOptions.DisableFormatting) });
        db.SaveChanges();
    }
}
