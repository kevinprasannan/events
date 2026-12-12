using System.Net;
using System.Net.Sockets;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

// API booking for both keys + callbacks (owner, 26 Nov 2026: "need to enable avail, select, book and my booking and callback"; chose both keys, one
// style; callbacks on booking status changes with a test button and a delivery log; API Access and Partner API on one page under Network).

public record ApiCallbackDto(int? PartnerId, string? PartnerName, string Url, bool Enabled, List<string> Events, string SecretHint, DateTime UpdatedAt);
public record ApiCallbackSave(string Url, bool Enabled = true, List<string>? Events = null);
public record ApiCallbackSecretDto(ApiCallbackDto Callback, string? Secret, string Message);
public record ApiCallbackTestDto(bool Ok, int? Status, string? Error, long DeliveryId, string Message);
public record WebhookDeliveryDto(long Id, int? PartnerId, string Key, string EventType, string EventId, string? Reference, string Url, string State,
    int Attempts, int? LastStatus, string? LastError, DateTime? NextAttemptAt, DateTime? DeliveredAt, DateTime CreatedAt);
public record ApiListingRow(int Id, string Title, InventoryCategory Category, InventoryStatus Status, bool Included, string Currency, decimal Price, int Available);
public record ApiListingToggle(bool Included);

/// <summary>Rate limits keyed on the authenticated API key (not the raw header, so random keys can't each get their own allowance).</summary>
public static class ApiKeyLimits
{
    public const int PerMinute = 120;
    private static string CacheKey(string hash) => "apikey-ok:" + hash;

    /// <summary>Remembers a key that authenticated, with its partition (partner or agency).</summary>
    public static void Remember(IMemoryCache cache, string rawKey, string partition) =>
        cache.Set(CacheKey(Crypto.Sha256(rawKey.Trim())), partition, TimeSpan.FromMinutes(10));

    /// <summary>Known valid key → its own bucket; anything else (missing, unknown, random) → the caller's IP bucket.</summary>
    public static string Partition(HttpContext ctx)
    {
        var raw = ctx.Request.Headers["X-Api-Key"].ToString();
        if (raw.Length is > 0 and < 200 && ctx.RequestServices.GetService<IMemoryCache>() is { } cache && cache.TryGetValue(CacheKey(Crypto.Sha256(raw.Trim())), out string? p) && p != null)
            return "key:" + p;
        return "ip:" + (ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown");
    }
}

/// <summary>Callbacks (webhooks) for API keys: settings, signing, sending, the delivery log.</summary>
public class ApiCallbackService(AppDbContext db, IDataProtectionProvider protection, IHttpClientFactory http, ILogger<ApiCallbackService> log)
{
    public const string ApiVersionOwn = "v1", ApiVersionPartner = "v2";
    public static readonly string[] Events =
    [
        "booking.created", "booking.confirmed", "booking.rejected", "booking.cancelled", "booking.cancellation_requested",
        "booking.cancellation_declined", "booking.ticketed", "booking.changed", "booking.payment",
    ];
    /// <summary>Waits before retry n (after attempt n failed); after the last one the delivery is failed.</summary>
    public static readonly TimeSpan[] Backoff = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30), TimeSpan.FromHours(2), TimeSpan.FromHours(6)];

    /// <summary>Development (or ApiCallbacks:AllowLocal): http://localhost and private addresses allowed, for testing.</summary>
    public static bool AllowLocal { get; set; }

    public static readonly JsonSerializerOptions Json = Make();
    private static JsonSerializerOptions Make()
    {
        var o = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        o.Converters.Add(new JsonStringEnumConverter());
        return o;
    }

    private IDataProtector Protector => protection.CreateProtector("api-callback-secret");

    public static string NewSecret() => "whsec_" + Crypto.RandomToken(32);

    public static List<string> ParseEvents(string s) => string.IsNullOrWhiteSpace(s) ? [.. Events] : s.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
    public static bool Wants(ApiCallback c, string type) => string.IsNullOrWhiteSpace(c.Events) || ParseEvents(c.Events).Contains(type);

    public static ApiCallbackDto ToDto(ApiCallback c, string? partnerName) =>
        new(c.ApiPartnerId, partnerName, c.Url, c.Enabled, ParseEvents(c.Events), c.SecretHint, c.UpdatedAt);

    /// <summary>https only; http only for localhost while local addresses are allowed (Development). No private / local hosts on live.</summary>
    public static string CleanUrl(string? url)
    {
        url = (url ?? "").Trim();
        if (url.Length == 0) throw new AppException("Enter the callback address (https://…).");
        if (url.Length > 1000) throw new AppException("The callback address is too long.");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme is not ("https" or "http") || string.IsNullOrEmpty(u.Host))
            throw new AppException("Enter a full callback address, e.g. https://api.yourportal.com/mp4/callback.");
        if (!string.IsNullOrEmpty(u.UserInfo)) throw new AppException("Don't put a user name or password in the callback address.");
        var local = u.IsLoopback || u.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase);
        if (u.Scheme == "http" && !(AllowLocal && local)) throw new AppException("The callback address must start with https://.");
        if (!AllowLocal && (local || (IPAddress.TryParse(u.Host.Trim('[', ']'), out var ip) && IsPrivate(ip))))
            throw new AppException("The callback address must be a public internet address.");
        return u.ToString();
    }

    /// <summary>Not a public internet address: the same rule as the other outside calls (<see cref="SafeHttp.IsPublic"/>).</summary>
    public static bool IsPrivate(IPAddress a) => !SafeHttp.IsPublic(a) || a.Equals(IPAddress.IPv6None);

    /// <summary>Reads at most <paramref name="max"/> bytes of an answer as text.</summary>
    private static async Task<string> ReadStartAsync(HttpResponseMessage res, int max)
    {
        await using var s = await res.Content.ReadAsStreamAsync();
        var buf = new byte[max];
        var n = 0;
        while (n < max) { var r = await s.ReadAsync(buf.AsMemory(n, max - n)); if (r == 0) break; n += r; }
        return System.Text.Encoding.UTF8.GetString(buf, 0, n);
    }

    /// <summary>The callback client's connect step: refuses private / local addresses after DNS (also against DNS tricks), unless allowed.</summary>
    public static async ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext ctx, CancellationToken ct)
    {
        var addresses = await Dns.GetHostAddressesAsync(ctx.DnsEndPoint.Host, ct);
        var ok = addresses.Where(a => AllowLocal || !IsPrivate(a)).ToArray();
        if (ok.Length == 0) throw new HttpRequestException("The callback address points to a private or local network, which is not allowed.");
        var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try { await socket.ConnectAsync(ok, ctx.DnsEndPoint.Port, ct); return new NetworkStream(socket, ownsSocket: true); }
        catch { socket.Dispose(); throw; }
    }

    public static string Sign(string secret, string timestamp, string body) =>
        "sha256=" + Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(timestamp + "." + body))).ToLowerInvariant();

    public static string NewEventId() => "evt_" + Guid.NewGuid().ToString("N");

    public static string Payload(string eventId, string type, string apiVersion, JsonNode? data) =>
        JsonSerializer.Serialize(new JsonObject
        {
            ["id"] = eventId, ["type"] = type, ["createdAt"] = DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"),
            ["apiVersion"] = apiVersion, ["data"] = data,
        }, Json);

    // ---------------- Settings ----------------

    public async Task<int?> CheckPartnerAsync(int ownerId, int? partnerId)
    {
        if (partnerId == null)
        {
            var plan = await db.Users.Where(u => u.Id == ownerId).Select(u => u.Plan).FirstAsync();
            if (!PlanRules.CanUseApi(plan)) throw new AppException("Your own API key needs the Premium Plus API plan.", 403);
            return null;
        }
        if (!await db.ApiPartners.AnyAsync(p => p.Id == partnerId && p.OwnerId == ownerId)) throw new AppException("Partner not found.", 404);
        return partnerId;
    }

    public Task<ApiCallback?> FindAsync(int ownerId, int? partnerId) =>
        db.ApiCallbacks.FirstOrDefaultAsync(c => c.OwnerId == ownerId && (partnerId == null ? c.ApiPartnerId == null : c.ApiPartnerId == partnerId));

    public async Task<ApiCallbackSecretDto> SaveAsync(int ownerId, int? partnerId, ApiCallbackSave r)
    {
        await CheckPartnerAsync(ownerId, partnerId);
        var url = CleanUrl(r.Url);
        var events = (r.Events ?? []).Select(e => e.Trim()).Where(e => e.Length > 0).Distinct().ToList();
        if (events.Any(e => !Events.Contains(e))) throw new AppException($"Unknown event: {events.First(e => !Events.Contains(e))}.");
        if (r.Events != null && events.Count == 0) throw new AppException("Pick at least one event.");
        var c = await FindAsync(ownerId, partnerId);
        string? secret = null;
        if (c == null)
        {
            secret = NewSecret();
            c = new ApiCallback { OwnerId = ownerId, ApiPartnerId = partnerId, SecretEncrypted = Protector.Protect(secret), SecretHint = secret[..10] };
            db.ApiCallbacks.Add(c);
        }
        c.Url = url; c.Enabled = r.Enabled;
        c.Events = events.Count == 0 || events.Count == Events.Length ? "" : string.Join(",", events);
        c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return new(ToDto(c, await PartnerName(partnerId)), secret,
            secret != null ? "Callback saved. Copy the signing secret now: it won't be shown again." : "Callback saved.");
    }

    public async Task<ApiCallbackSecretDto> RegenerateAsync(int ownerId, int? partnerId)
    {
        await CheckPartnerAsync(ownerId, partnerId);
        var c = await FindAsync(ownerId, partnerId) ?? throw new AppException("Save the callback address first.");
        var secret = NewSecret();
        c.SecretEncrypted = Protector.Protect(secret); c.SecretHint = secret[..10]; c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return new(ToDto(c, await PartnerName(partnerId)), secret, "New signing secret made. Copy it now: the old one stopped working.");
    }

    public async Task DeleteAsync(int ownerId, int? partnerId)
    {
        var c = await FindAsync(ownerId, partnerId) ?? throw new AppException("No callback set.", 404);
        db.ApiCallbacks.Remove(c);
        await db.SaveChangesAsync();
    }

    private async Task<string?> PartnerName(int? partnerId) =>
        partnerId == null ? null : await db.ApiPartners.Where(p => p.Id == partnerId).Select(p => p.Name).FirstOrDefaultAsync();

    // ---------------- Sending ----------------

    /// <summary>Sends a "ping" to the callback now and returns the answer (also kept in the delivery log; not retried).</summary>
    public async Task<ApiCallbackTestDto> TestAsync(int ownerId, int? partnerId)
    {
        await CheckPartnerAsync(ownerId, partnerId);
        var c = await FindAsync(ownerId, partnerId) ?? throw new AppException("Save the callback address first.");
        var id = NewEventId();
        var d = new WebhookDelivery
        {
            OwnerId = ownerId, ApiPartnerId = partnerId, Url = c.Url, EventType = "ping", EventId = id,
            PayloadJson = Payload(id, "ping", partnerId == null ? ApiVersionOwn : ApiVersionPartner, new JsonObject { ["message"] = "Test callback from Marketplace4Travel." }),
        };
        db.WebhookDeliveries.Add(d);
        await db.SaveChangesAsync();
        await SendAsync(d, retry: false);
        return new(d.DeliveredAt != null, d.LastStatus, d.LastError, d.Id,
            d.DeliveredAt != null ? $"Delivered: your server answered {d.LastStatus}." : $"Not delivered: {d.LastError}");
    }

    /// <summary>Sends a delivery from the log again now (a failed one starts its retries again if this fails).</summary>
    public async Task<WebhookDeliveryDto> ResendAsync(int ownerId, long id)
    {
        var d = await db.WebhookDeliveries.FirstOrDefaultAsync(x => x.Id == id && x.OwnerId == ownerId) ?? throw new AppException("Not found", 404);
        if (d.DeliveredAt != null && d.EventType != "ping") throw new AppException("This callback was already delivered.");
        d.FailedAt = null; d.DeliveredAt = null; d.Attempts = 0;
        await SendAsync(d, retry: d.EventType != "ping");
        return (await LogAsync(ownerId, null, d.Id)).First();
    }

    public async Task SendAsync(WebhookDelivery d, bool retry = true)
    {
        var c = await db.ApiCallbacks.AsNoTracking().FirstOrDefaultAsync(x => x.OwnerId == d.OwnerId && (d.ApiPartnerId == null ? x.ApiPartnerId == null : x.ApiPartnerId == d.ApiPartnerId));
        d.Attempts++;
        d.NextAttemptAt = null;
        if (c == null) { d.LastError = "The callback settings were removed."; d.FailedAt = DateTime.UtcNow; await db.SaveChangesAsync(); return; }
        if (!c.Enabled && d.EventType != "ping") { d.LastError = "Callbacks are switched off for this key."; d.FailedAt = DateTime.UtcNow; await db.SaveChangesAsync(); return; }
        d.Url = c.Url;
        try
        {
            var secret = Protector.Unprotect(c.SecretEncrypted);
            var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
            using var req = new HttpRequestMessage(HttpMethod.Post, c.Url) { Content = new StringContent(d.PayloadJson, Encoding.UTF8, "application/json") };
            req.Headers.TryAddWithoutValidation("User-Agent", "MP4-Callbacks/1.0");
            req.Headers.Add("X-M4T-Event", d.EventType);
            req.Headers.Add("X-M4T-Delivery", d.EventId);
            req.Headers.Add("X-M4T-Timestamp", ts);
            req.Headers.Add("X-M4T-Signature", Sign(secret, ts, d.PayloadJson));
            // Headers only: the body is never buffered whole (a huge answer can't fill memory); only the first 1 KB of an error answer is read.
            using var res = await http.CreateClient("webhooks").SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
            d.LastStatus = (int)res.StatusCode;
            if (res.IsSuccessStatusCode) { d.DeliveredAt = DateTime.UtcNow; d.LastError = null; }
            else
            {
                var text = await ReadStartAsync(res, 1024);
                d.LastError = $"Your server answered {(int)res.StatusCode}{(text.Length > 0 ? ": " + (text.Length > 200 ? text[..200] : text) : "")}";
            }
        }
        catch (TaskCanceledException) { d.LastStatus = null; d.LastError = "No answer within 10 seconds."; }
        catch (Exception e) when (e is HttpRequestException or CryptographicException or IOException or SocketException or InvalidOperationException)
        {
            d.LastStatus = null;
            d.LastError = e is CryptographicException ? "The signing secret can't be read: make a new one." : (e.InnerException?.Message ?? e.Message);
        }
        if (d.LastError != null && d.LastError.Length > 1000) d.LastError = d.LastError[..1000];
        if (d.DeliveredAt == null)
        {
            if (retry && d.Attempts <= Backoff.Length) d.NextAttemptAt = DateTime.UtcNow + Backoff[d.Attempts - 1];
            else d.FailedAt = DateTime.UtcNow;
        }
        await db.SaveChangesAsync();
    }

    /// <summary>Sends what is due (the background job).</summary>
    public async Task<int> SendDueAsync(int max = 50)
    {
        var now = DateTime.UtcNow;
        var due = await db.WebhookDeliveries.Where(d => d.DeliveredAt == null && d.FailedAt == null && d.NextAttemptAt != null && d.NextAttemptAt <= now)
            .OrderBy(d => d.Id).Take(max).ToListAsync();
        foreach (var d in due)
        {
            try { await SendAsync(d); }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Callback {Id} failed", d.Id); }
        }
        return due.Count;
    }

    public async Task<List<WebhookDeliveryDto>> LogAsync(int ownerId, int? partnerId, long? id = null, bool ownOnly = false, int take = 100)
    {
        var q = db.WebhookDeliveries.AsNoTracking().Where(d => d.OwnerId == ownerId);
        if (id != null) q = q.Where(d => d.Id == id);
        if (partnerId != null) q = q.Where(d => d.ApiPartnerId == partnerId);
        else if (ownOnly) q = q.Where(d => d.ApiPartnerId == null);
        var rows = await q.OrderByDescending(d => d.Id).Take(take).ToListAsync();
        var ids = rows.Where(r => r.ApiPartnerId != null).Select(r => r.ApiPartnerId!.Value).Distinct().ToList();
        var names = await db.ApiPartners.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.Name);
        return rows.Select(d => new WebhookDeliveryDto(d.Id, d.ApiPartnerId, d.ApiPartnerId == null ? "Your API key" : names.GetValueOrDefault(d.ApiPartnerId.Value, "Partner"),
            d.EventType, d.EventId, d.Reference, d.Url,
            d.DeliveredAt != null ? "Delivered" : d.FailedAt != null ? "Failed" : d.Attempts == 0 ? "Waiting" : "Retrying",
            d.Attempts, d.LastStatus, d.LastError, d.NextAttemptAt, d.DeliveredAt, d.CreatedAt)).ToList();
    }
}

/// <summary>
/// Puts a callback in the outbox whenever a booking made through an API key changes: created, confirmed, rejected, cancelled, cancellation
/// requested / declined, ticketed (PNR / ticket / voucher), changed (BookingChanges), paid. One place for every path (MarketService, channel
/// orders, booking changes, jobs). Added in the same transaction as the change; failures here never block the booking.
/// </summary>
public class WebhookInterceptor(ILogger<WebhookInterceptor> log) : SaveChangesInterceptor
{
    private sealed record Ev(string Type, ChannelOrder? Order, int? BookingId, BookingChange? Change);
    private static readonly ConditionalWeakTable<DbContext, List<Ev>> Waiting = new();
    private static readonly ConditionalWeakTable<DbContext, object> Inner = new();

    public override InterceptionResult<int> SavingChanges(DbContextEventData e, InterceptionResult<int> r) { Capture(e.Context); return r; }
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData e, InterceptionResult<int> r, CancellationToken ct = default) { Capture(e.Context); return ValueTask.FromResult(r); }
    public override async ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData e, int result, CancellationToken ct = default) { await FlushAsync(e.Context, ct); return result; }
    public override int SavedChanges(SaveChangesCompletedEventData e, int result) { FlushAsync(e.Context, default).GetAwaiter().GetResult(); return result; }

    private static bool Changed<T>(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry en, string prop, out T? oldV, out T? newV)
    {
        var p = en.Property(prop);
        oldV = (T?)p.OriginalValue; newV = (T?)p.CurrentValue;
        return p.IsModified && !Equals(oldV, newV);
    }

    private static void Capture(DbContext? ctx)
    {
        if (ctx is not AppDbContext || Inner.TryGetValue(ctx, out _)) return;
        List<Ev>? list = null;
        void Add(Ev ev) => (list ??= []).Add(ev);
        foreach (var en in ctx.ChangeTracker.Entries())
        {
            switch (en.Entity)
            {
                case ChannelOrder o when o.Channel == ChannelKind.Api:
                    if (en.State == EntityState.Added) Add(new("booking.created", o, null, null));
                    else if (en.State == EntityState.Modified)
                    {
                        if (Changed<bool>(en, nameof(ChannelOrder.CancelRequested), out _, out var cr) && cr) Add(new("booking.cancellation_requested", o, null, null));
                        if (Changed<DateTime?>(en, nameof(ChannelOrder.CancelledAt), out var oc, out var nc) && oc == null && nc != null) Add(new("booking.cancelled", o, null, null));
                        if (Changed<bool>(en, nameof(ChannelOrder.Paid), out _, out var paid) && paid) Add(new("booking.payment", o, null, null));
                    }
                    break;
                case Booking b when en.State == EntityState.Modified && b.Id > 0:
                    if (Changed<BookingStatus>(en, nameof(Booking.Status), out _, out var st))
                    {
                        var t = st switch { BookingStatus.Confirmed => "booking.confirmed", BookingStatus.Rejected => "booking.rejected", BookingStatus.Cancelled => "booking.cancelled", _ => null };
                        if (t != null) Add(new(t, null, b.Id, null));
                    }
                    if (Changed<bool>(en, nameof(Booking.CancellationRequested), out _, out var req))
                    {
                        if (req) Add(new("booking.cancellation_requested", null, b.Id, null));
                        else if (b.Status == BookingStatus.Confirmed) Add(new("booking.cancellation_declined", null, b.Id, null));
                    }
                    if (b.Status == BookingStatus.Confirmed &&
                        ((Changed<DateTime?>(en, nameof(Booking.FulfilledAt), out var of, out var nf) && of == null && nf != null)
                         || (Changed<string>(en, nameof(Booking.SupplierReference), out _, out var pnr) && !string.IsNullOrWhiteSpace(pnr))
                         || (Changed<string>(en, nameof(Booking.TicketDetails), out _, out var tk) && !string.IsNullOrWhiteSpace(tk))
                         || (Changed<string>(en, nameof(Booking.AttachmentUrl), out _, out var at) && !string.IsNullOrWhiteSpace(at))))
                        Add(new("booking.ticketed", null, b.Id, null));
                    break;
                case BookingChange c when en.State == EntityState.Added:
                    Add(new("booking.changed", null, c.BookingId, c));
                    break;
            }
        }
        if (list == null) return;
        if (Waiting.TryGetValue(ctx, out var existing)) existing.AddRange(list); else Waiting.Add(ctx, list);
    }

    private async Task FlushAsync(DbContext? ctx, CancellationToken ct)
    {
        if (ctx is not AppDbContext db || Inner.TryGetValue(ctx, out _) || !Waiting.TryGetValue(ctx, out var events)) return;
        Waiting.Remove(ctx);
        var added = new List<WebhookDelivery>();
        try
        {
            var orderIds = events.Where(e => e.Order != null).Select(e => e.Order!.Id).Distinct().ToList();
            var bookingIds = events.Where(e => e.BookingId != null).Select(e => e.BookingId!.Value).Distinct().ToList();
            var orders = await db.ChannelOrders.Include(o => o.Inventory).Include(o => o.Booking).Include(o => o.ApiPartner)
                .Where(o => o.Channel == ChannelKind.Api && (orderIds.Contains(o.Id) || (o.BookingId != null && bookingIds.Contains(o.BookingId.Value))))
                .ToListAsync(ct);
            if (orders.Count == 0) return;
            var owners = orders.Select(o => o.OwnerId).Distinct().ToList();
            var callbacks = await db.ApiCallbacks.AsNoTracking().Where(c => owners.Contains(c.OwnerId) && c.Enabled).ToListAsync(ct);
            if (callbacks.Count == 0) return;
            var seen = new HashSet<(int, string)>();
            // A booking confirmed at once (own stock, instant supplier listings) is created and confirmed: both events, in that order.
            events = events.SelectMany(ev => ev.Type == "booking.created" && ev.Order?.BookingId is { } bid && orders.Any(o => o.BookingId == bid && o.Booking?.Status == BookingStatus.Confirmed)
                ? new[] { ev, ev with { Type = "booking.confirmed" } } : new[] { ev }).ToList();
            foreach (var ev in events)
            {
                var targets = ev.Order != null ? orders.Where(o => o.Id == ev.Order.Id) : orders.Where(o => o.BookingId == ev.BookingId);
                foreach (var o in targets.ToList())
                {
                    var cb = callbacks.FirstOrDefault(c => c.OwnerId == o.OwnerId && c.ApiPartnerId == o.ApiPartnerId);
                    if (cb == null || !ApiCallbackService.Wants(cb, ev.Type)) continue;
                    if (ev.Type != "booking.changed" && !seen.Add((o.Id, ev.Type))) continue;
                    var data = JsonSerializer.SerializeToNode(ChannelService.ToDto(o, false), ApiCallbackService.Json)!.AsObject();
                    if (ev.Change is { } ch)
                        data["changes"] = new JsonArray(new JsonObject
                        {
                            ["kind"] = ch.Kind.ToString(), ["oldValue"] = ch.OldValue, ["newValue"] = ch.NewValue, ["note"] = ch.Note,
                            ["actionRequired"] = ch.ActionRequired, ["respondBy"] = ch.RespondBy?.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'"),
                        });
                    var id = ApiCallbackService.NewEventId();
                    var d = new WebhookDelivery
                    {
                        OwnerId = o.OwnerId, ApiPartnerId = o.ApiPartnerId, Url = cb.Url, EventType = ev.Type, EventId = id, Reference = o.Reference,
                        PayloadJson = ApiCallbackService.Payload(id, ev.Type, o.ApiPartnerId == null ? ApiCallbackService.ApiVersionOwn : ApiCallbackService.ApiVersionPartner, data),
                        NextAttemptAt = DateTime.UtcNow,
                    };
                    added.Add(d);
                    db.WebhookDeliveries.Add(d);
                }
            }
            if (added.Count == 0) return;
            Inner.Add(ctx, new object());
            try { await db.SaveChangesAsync(ct); }
            finally { Inner.Remove(ctx); }
            WebhookJob.Poke();
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning(e, "Could not queue API callbacks");
            foreach (var d in added) db.Entry(d).State = EntityState.Detached;
        }
    }
}

/// <summary>Sends the callbacks that are due (once-only job: one server in cluster mode). Wakes up every 10 s, or at once after new ones.</summary>
public class WebhookJob(IServiceScopeFactory scopes, ILogger<WebhookJob> log) : BackgroundService
{
    private static readonly SemaphoreSlim Signal = new(0, 1);
    public static void Poke() { if (Signal.CurrentCount == 0) try { Signal.Release(); } catch (SemaphoreFullException) { } }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        await Task.Delay(TimeSpan.FromSeconds(5), stop);
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var scope = scopes.CreateScope();
                var svc = scope.ServiceProvider.GetRequiredService<ApiCallbackService>();
                while (await svc.SendDueAsync() == 50 && !stop.IsCancellationRequested) { }
            }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Sending API callbacks failed"); }
            await Signal.WaitAsync(TimeSpan.FromSeconds(10), stop);
            await Task.Delay(300, stop); // let the request that queued them finish
        }
    }
}

/// <summary>The agency's API & partners page: its own key's listings, callbacks for its own key and each partner, the delivery log.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Agent))]
[Route("api/my-api")]
public class MyApiController(AppDbContext db, ApiCallbackService callbacks) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var me = User.UserId();
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == me);
        var partners = await db.ApiPartners.AsNoTracking().Where(p => p.OwnerId == me).OrderByDescending(p => p.Id).Select(p => new { p.Id, p.Name }).ToListAsync();
        var cbs = await db.ApiCallbacks.AsNoTracking().Where(c => c.OwnerId == me).ToListAsync();
        var own = cbs.FirstOrDefault(c => c.ApiPartnerId == null);
        var listings = await db.Inventories.AsNoTracking()
            .Where(i => i.SellerId == me && i.SourceInventoryId == null && i.SupplierConnectionId == null && i.IssuedForId == null
                        && (i.Status == InventoryStatus.Active || i.Status == InventoryStatus.Paused || i.Status == InventoryStatus.SoldOut))
            .OrderByDescending(i => i.ApiDistribution).ThenBy(i => i.Title).Take(500)
            .Select(i => new ApiListingRow(i.Id, i.Title, i.Category, i.Status, i.ApiDistribution, i.Currency, i.NetPrice, i.AvailableQuantity)).ToListAsync();
        var origin = $"{Request.Scheme}://{Request.Host}";
        return Ok(new
        {
            canUseOwnKey = PlanRules.CanUseApi(u.Plan), hasKey = u.ApiKeyHash != null, keyPrefix = u.ApiKeyPrefix,
            listings, ownCallback = own == null ? null : ApiCallbackService.ToDto(own, null),
            partners = partners.Select(p => new { p.Id, p.Name, callback = cbs.FirstOrDefault(c => c.ApiPartnerId == p.Id) is { } c ? ApiCallbackService.ToDto(c, p.Name) : null }),
            events = ApiCallbackService.Events, v1Base = origin + "/api/v1/distribution", v2Base = origin + "/api/v2/partner",
            allowHttpLocal = ApiCallbackService.AllowLocal,
        });
    }

    /// <summary>Include / leave out one of my listings in my own API key (the listing's "API distribution" switch).</summary>
    [HttpPut("listings/{id:int}")]
    public async Task<IActionResult> Listing(int id, ApiListingToggle r)
    {
        var me = User.UserId();
        var plan = await db.Users.Where(u => u.Id == me).Select(u => u.Plan).FirstAsync();
        if (r.Included && !PlanRules.CanUseApi(plan)) throw new AppException("Your own API needs the Premium Plus API plan.", 403);
        var i = await db.Inventories.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == me && x.SourceInventoryId == null && x.SupplierConnectionId == null && x.IssuedForId == null)
                ?? throw new AppException("Not found", 404);
        i.ApiDistribution = r.Included; i.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Ok(new { message = r.Included ? "Included in your API." : "Left out of your API." });
    }

    [HttpGet("callback")]
    public async Task<ApiCallbackDto?> Callback([FromQuery] int? partnerId)
    {
        var me = User.UserId();
        if (partnerId != null) await callbacks.CheckPartnerAsync(me, partnerId);
        var c = await callbacks.FindAsync(me, partnerId);
        return c == null ? null : ApiCallbackService.ToDto(c, null);
    }

    [HttpPut("callback")]
    public Task<ApiCallbackSecretDto> Save([FromQuery] int? partnerId, ApiCallbackSave r)
    {
        User.BlockWhenSwitched("set an API callback");
        return callbacks.SaveAsync(User.UserId(), partnerId, r);
    }

    [HttpPost("callback/secret")]
    public Task<ApiCallbackSecretDto> Secret([FromQuery] int? partnerId)
    {
        User.BlockWhenSwitched("make a callback signing secret");
        return callbacks.RegenerateAsync(User.UserId(), partnerId);
    }

    [HttpDelete("callback")]
    public async Task<IActionResult> Delete([FromQuery] int? partnerId)
    {
        await callbacks.DeleteAsync(User.UserId(), partnerId);
        return Ok(new { message = "Callback removed." });
    }

    [HttpPost("callback/test")]
    public Task<ApiCallbackTestDto> Test([FromQuery] int? partnerId) => callbacks.TestAsync(User.UserId(), partnerId);

    [HttpGet("deliveries")]
    public Task<List<WebhookDeliveryDto>> Deliveries([FromQuery] int? partnerId, [FromQuery] bool own = false) => callbacks.LogAsync(User.UserId(), partnerId, null, own);

    [HttpPost("deliveries/{id:long}/resend")]
    public Task<WebhookDeliveryDto> Resend(long id) => callbacks.ResendAsync(User.UserId(), id);
}
