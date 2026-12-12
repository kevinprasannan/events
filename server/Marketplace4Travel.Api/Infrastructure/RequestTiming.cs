using System.Data.Common;
using System.Diagnostics;
using System.Globalization;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Where an API answer's time goes (owner, 30 Nov 2026: "why login slow on server"): every /api answer carries a Server-Timing header
/// (browser developer tools → Network → Timing show it) with the database time and number of queries, connection opens and the whole request,
/// plus named steps a controller adds (the login: find, password, lockout, audit, token). Slow requests (over 1 s) are written to the log with
/// the same breakdown. Cheap: counters in HttpContext.Items, no storage.
/// </summary>
public sealed class RequestTiming
{
    public const string ItemKey = "m4t.timing";
    public int Queries;
    public double DbMs;
    public int Opens;
    public double OpenMs;
    public readonly List<(string Name, double Ms)> Steps = [];
    private readonly Stopwatch _step = Stopwatch.StartNew();

    public static RequestTiming? Of(HttpContext? ctx) => ctx?.Items.TryGetValue(ItemKey, out var t) == true ? t as RequestTiming : null;

    /// <summary>Ends the current step (time since the last Mark or the start of the request) under this name.</summary>
    public void Mark(string name) { Steps.Add((name, _step.Elapsed.TotalMilliseconds)); _step.Restart(); }

    public string Header(double totalMs)
    {
        static string F(double v) => v.ToString("0.#", CultureInfo.InvariantCulture);
        var parts = new List<string> { $"db;dur={F(DbMs)};desc=\"{Queries} queries\"", $"conn;dur={F(OpenMs)};desc=\"{Opens} opens\"" };
        parts.AddRange(Steps.Select(s => $"{s.Name};dur={F(s.Ms)}"));
        parts.Add($"total;dur={F(totalMs)}");
        return string.Join(", ", parts);
    }
}

/// <summary>Counts the database time of the current request (commands and connection opens) into its RequestTiming.</summary>
public sealed class DbTimingInterceptor(IHttpContextAccessor http) : DbCommandInterceptor, IDbConnectionInterceptor
{
    private void Add(TimeSpan d) { if (RequestTiming.Of(http.HttpContext) is { } t) { Interlocked.Increment(ref t.Queries); lock (t) t.DbMs += d.TotalMilliseconds; } }
    public override DbDataReader ReaderExecuted(DbCommand c, CommandExecutedEventData e, DbDataReader r) { Add(e.Duration); return r; }
    public override ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand c, CommandExecutedEventData e, DbDataReader r, CancellationToken ct = default) { Add(e.Duration); return ValueTask.FromResult(r); }
    public override int NonQueryExecuted(DbCommand c, CommandExecutedEventData e, int r) { Add(e.Duration); return r; }
    public override ValueTask<int> NonQueryExecutedAsync(DbCommand c, CommandExecutedEventData e, int r, CancellationToken ct = default) { Add(e.Duration); return ValueTask.FromResult(r); }
    public override object? ScalarExecuted(DbCommand c, CommandExecutedEventData e, object? r) { Add(e.Duration); return r; }
    public override ValueTask<object?> ScalarExecutedAsync(DbCommand c, CommandExecutedEventData e, object? r, CancellationToken ct = default) { Add(e.Duration); return ValueTask.FromResult(r); }

    private void Open(TimeSpan d) { if (RequestTiming.Of(http.HttpContext) is { } t) { Interlocked.Increment(ref t.Opens); lock (t) t.OpenMs += d.TotalMilliseconds; } }
    public void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData) => Open(eventData.Duration);
    public Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData, CancellationToken cancellationToken = default) { Open(eventData.Duration); return Task.CompletedTask; }
}
