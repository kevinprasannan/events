using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Warm-up after a start (owner, 30 Nov 2026: "why login slow on server"): the first login after a deploy took ~5 s because the database
/// queries, the database connections and the password check were all prepared by that first request. A few seconds after the app starts this
/// runs the login's queries (with an address that can't exist), the alert rules, a password check, the to-do / notification counts and opens a
/// few database connections, once, in the background. Nothing is written. `WarmUp:Enabled=false` switches it off.
/// </summary>
public class WarmUpJob(IServiceScopeFactory scopes, IHostApplicationLifetime life, IConfiguration config, ILogger<WarmUpJob> log) : IHostedService
{
    public Task StartAsync(CancellationToken ct)
    {
        if (!config.GetValue("WarmUp:Enabled", true)) return Task.CompletedTask;
        life.ApplicationStarted.Register(() => _ = Task.Run(RunAsync));
        return Task.CompletedTask;
    }
    public Task StopAsync(CancellationToken ct) => Task.CompletedTask;

    private async Task RunAsync()
    {
        try
        {
            await Task.Delay(3000, life.ApplicationStopping);
            var sw = System.Diagnostics.Stopwatch.StartNew();
            // A few connections in parallel, so the pool has some ready (each new one is a TLS + password handshake).
            await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
            {
                using var s = scopes.CreateScope();
                var db = s.ServiceProvider.GetRequiredService<AppDbContext>();
                await db.Database.ExecuteSqlRawAsync("SELECT 1");
            }));
            using (var scope = scopes.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                const string nobody = "warm-up@invalid.invalid";
                var since = DateTime.UtcNow.AddMinutes(-15);
                _ = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Email == nobody);
                _ = await db.Users.AsNoTracking().Where(u => u.Phone != null && new[] { "0000000000" }.Contains(u.Phone)).FirstOrDefaultAsync();
                _ = await db.StaffMembers.AsNoTracking().Include(s => s.Agency).FirstOrDefaultAsync(s => s.Email == nobody);
                _ = await db.AuditLogs.AsNoTracking().CountAsync(a => a.Action == "auth.login_failed" && a.OwnerUserId == -1 && a.At >= since);
                _ = await db.AuditLogs.AsNoTracking().AnyAsync(a => a.Action == "auth.login" && a.OwnerUserId == -1 && a.Ip == "0.0.0.0");
                _ = await db.AlertRules.AsNoTracking().Where(r => r.Enabled).ToListAsync();
                _ = await db.Notifications.AsNoTracking().Where(n => n.UserId == -1 && !n.IsRead).CountAsync();
                _ = await db.SiteSettings.AsNoTracking().Where(x => x.Key == "ui.model").Select(x => x.Value).FirstOrDefaultAsync();
            }
            // The password check's code path (bcrypt), on a throw-away hash.
            _ = BCrypt.Net.BCrypt.Verify("warm-up", BCrypt.Net.BCrypt.HashPassword("warm-up", 11));
            log.LogInformation("Warm-up done in {Ms:0} ms", sw.Elapsed.TotalMilliseconds);
        }
        catch (OperationCanceledException) { }
        catch (Exception e) { log.LogWarning(e, "Warm-up failed (harmless)"); }
    }
}
