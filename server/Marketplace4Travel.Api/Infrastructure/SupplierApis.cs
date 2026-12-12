using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// Supplier APIs (owner, 21 Nov 2026: "seller can add their own api which we integrated, they can enable on handshake, they show this
/// availability, use own booking"; "dont use price api"; first real API = JCP (JustClickNPay), mostly series fares; admin enables API types
/// one by one and can block agencies). Separate from the Price APIs.
/// A seller connects their own account on an API type the admin switched on. Their live fares then show in flight search to their handshake
/// buyers (instant on credit or as a request, the seller's choice) and, if the seller opens it, to every agent at the Open price (with daily
/// search limits against look-to-book abuse). A booking is an ordinary marketplace booking on a hidden listing per connection (credit, ledger,
/// invoice, SLA, platform fee); the fare is checked live just before booking and the seller tickets it in their own API account (PNR).
/// </summary>
public class SupplierConnection
{
    public int Id { get; set; }
    public int SellerId { get; set; }
    public User Seller { get; set; } = null!;
    /// <summary>The API type's code ("JCP", "SIMULATED").</summary>
    public string Type { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>"Live" or "Test" (the admin sets each type's addresses).</summary>
    public string Environment { get; set; } = "Test";
    public string Login { get; set; } = "";
    /// <summary>The password / key, encrypted (Data Protection). Never sent back to the screen.</summary>
    public string? SecretEncrypted { get; set; }
    /// <summary>JCP: the IP address registered with the supplier.</summary>
    public string? IpAddress { get; set; }
    /// <summary>JCP InventoryType (0 = all; the supplier's own codes, e.g. series).</summary>
    public int InventoryType { get; set; }
    /// <summary>Only these airlines (comma-separated codes), empty = all.</summary>
    public string? Airlines { get; set; }
    public SupplierApiMode Mode { get; set; } = SupplierApiMode.Request;
    public SupplierApiAudience Audience { get; set; } = SupplierApiAudience.Handshake;
    public bool Active { get; set; } = true;
    public bool Deleted { get; set; }
    public bool AdminSuspended { get; set; }
    public string? AdminNote { get; set; }
    /// <summary>The hidden listing that carries the bookings and the seller's four price levels.</summary>
    public int InventoryId { get; set; }
    public DateTime? LastSearchAt { get; set; }
    public string? LastError { get; set; }
    public DateTime? LastErrorAt { get; set; }
    public int Searches { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public enum SupplierApiMode { Instant = 1, Request = 2 }
/// <summary>Handshake: handshake buyers only. Open: handshake buyers plus every agent on the marketplace (Open price).</summary>
public enum SupplierApiAudience { Handshake = 1, Open = 2 }

/// <summary>CanBook: booking through this API is integrated. When false (JCP today: search only), every fare goes as an offline booking.</summary>
public record SupplierApiTypeDto(string Code, string Name, string Product, bool Enabled, string? LiveUrl, string? TestUrl, string? Note, bool CanBook = false);
public record SupplierApiSettingsDto(bool Enabled, string MinPlan, List<SupplierApiTypeDto> Types, List<int> BlockedAgencyIds, int OpenDailySearches,
    int HandshakeDailySearches, int CacheMinutes, decimal PriceRiseTolerancePercent);
public record SupplierConnectionDto(int Id, string Type, string TypeName, string Name, string Environment, string Login, bool HasSecret, string? IpAddress,
    int InventoryType, string? Airlines, string Mode, string Audience, bool Active, bool AdminSuspended, string? AdminNote, string Status,
    string AgentMarkupType, decimal AgentMarkup, string HandshakeMarkupType, decimal HandshakeMarkup, string OpenMarkupType, decimal OpenMarkup,
    DateTime? LastSearchAt, string? LastError, int Searches, int Bookings, DateTime CreatedAt, int? SellerId = null, string? Seller = null, string? SellerPlan = null, string? Product = null,
    bool? HasApiKey = null);
public record SupplierConnectionRequest(string Type, string Name, string? Environment, string? Login, string? Secret, string? IpAddress, int? InventoryType,
    string? Airlines, string? Mode, string? Audience, bool? Active, string? AgentMarkupType, decimal? AgentMarkup, string? HandshakeMarkupType, decimal? HandshakeMarkup,
    string? OpenMarkupType, decimal? OpenMarkup, string? ApiKey = null);
public record SupplierApiAvailabilityDto(bool Enabled, bool Allowed, string? Reason, string MinPlan, bool CanOpen, List<SupplierApiTypeDto> Types);
public record SupplierTestRequest(string? From, string? To, DateTime? Date, string? Airport = null, string? ServiceType = null);
public record SupplierTestDto(bool Ok, string Message, int Flights, decimal? Cheapest, string? Currency, List<string> Sample);
public record SupplierSuspendRequest(bool Suspend, string? Note);



public class SupplierApiService(AppDbContext db, MarketService market, NotificationService notify, IHttpClientFactory http, IDataProtectionProvider protection,
    IMemoryCache cache, IWebHostEnvironment env, ILogger<SupplierApiService> log, IConfiguration config, IServiceProvider services)
{
    public const string SettingsKey = "supplierapi.settings";
    private IDataProtector Secrets => protection.CreateProtector("supplier-api-secrets");

    /// <summary>The login saved on one of the seller's connections (null = not found).</summary>
    public Task<string?> LoginOfAsync(int sellerId, int id) => db.SupplierConnections.AsNoTracking().Where(c => c.Id == id && c.SellerId == sellerId).Select(c => c.Login).FirstOrDefaultAsync();

    // ---------------- Settings (admin) ----------------
    private List<SupplierApiTypeDto> DefaultTypes() =>
    [
        // Airport services (owner, 26 Nov 2026): Airssist meet & greet / fast track resold through the agency's own Airssist API key.
        // The address is Airssist's "public-interface/v1/" base; until it is set, test servers use the simulated Airssist (Airssist:Simulated).
        new(AirportService.TypeCode, "Airssist airport services", "Airport services", true, null, null,
            "Meet & greet, fast track and VIP at airports worldwide. Sellers enter their own Airssist API key; bookings are sent to Airssist automatically (wallet payment) on Instant, or when you confirm a request.", CanBook: true),
        // Airportzo (owner, 27 Nov 2026: "another airport services"): sellers enter their own Airportzo username + password (HTTP Basic). OFF by
        // default; the address is the one in Airportzo's Postman collection, not yet confirmed as their test or live server.
        new(AirportzoService.TypeCode, "Airportzo airport services", "Airport services", false, null, AirportzoService.DocsUrl,
            "Meet & greet, porter, lounge and more at airports, from Airportzo. Sellers enter their own Airportzo username and password; bookings are sent to Airportzo automatically on Instant, or when you confirm a request. The address is from Airportzo's documents: confirm with Airportzo whether it is their test or live server.", CanBook: true),
        // Sports Events 365 (owner, 26 Nov 2026): official sports-ticket / hospitality broker, inside the Events product. Sellers enter their own
        // username, password and API key (Basic auth + apiKey on every call). Test = sandbox, Live = production (prefilled; endpoints from their
        // Postman collection). A development server without a login uses the simulated broker (Sports365Api).
        new(Sports365Service.TypeCode, "Sports Events 365 (sports tickets)", "Events", true, Sports365Client.LiveUrl, Sports365Client.SandboxUrl,
            "Football, F1, tennis, cricket and more from an official sports-ticket broker, in Search → Events. Sellers enter their own Sports Events 365 username, password and API key; tickets are ordered automatically on Instant, or when you confirm a request, and delivered to the booking.", CanBook: true),
    ];

    public async Task<SupplierApiSettingsDto> SettingsAsync()
    {
        var raw = await db.SiteSettings.AsNoTracking().Where(s => s.Key == SettingsKey).Select(s => s.Value).FirstOrDefaultAsync();
        var saved = raw == null ? null : Json.Deserialize<SupplierApiSettingsDto>(raw);
        var types = DefaultTypes();
        if (saved != null)
            types = types.Select(t => saved.Types.FirstOrDefault(x => x.Code == t.Code) is { } x ? t with { Enabled = x.Enabled, LiveUrl = x.LiveUrl, TestUrl = x.TestUrl ?? t.TestUrl, CanBook = t.CanBook, Name = t.Name, Product = t.Product, Note = t.Note } : t).ToList();
        return saved == null
            ? new SupplierApiSettingsDto(true, nameof(PlanTier.Premium), types, [], 30, 300, 5, 0.5m)
            : saved with { Types = types, BlockedAgencyIds = saved.BlockedAgencyIds ?? [] };
    }

    public async Task<SupplierApiSettingsDto> SaveSettingsAsync(SupplierApiSettingsDto s)
    {
        if (!Enum.TryParse<PlanTier>(s.MinPlan, out _)) throw new AppException("Choose the lowest plan that may connect an API.");
        if (s.OpenDailySearches is < 0 or > 10000 || s.HandshakeDailySearches is < 0 or > 100000) throw new AppException("Daily searches: 0 to 10,000 (open) and 0 to 100,000 (handshake).");
        if (s.CacheMinutes is < 0 or > 60) throw new AppException("Keep results for 0 to 60 minutes.");
        if (s.PriceRiseTolerancePercent is < 0 or > 10) throw new AppException("Allowed price rise at booking: 0 to 10%.");
        foreach (var t in s.Types)
            foreach (var u in new[] { t.LiveUrl, t.TestUrl }.Where(x => !string.IsNullOrWhiteSpace(x)))
                if (!Uri.TryCreate(u!.Trim(), UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
                    throw new AppException($"{t.Name}: enter a full web address (http:// or https://).");
        var known = DefaultTypes().Select(t => t.Code).ToHashSet();
        var clean = s with { Types = s.Types.Where(t => known.Contains(t.Code)).Select(t => t with { LiveUrl = Blank(t.LiveUrl), TestUrl = Blank(t.TestUrl) }).ToList(),
            BlockedAgencyIds = (s.BlockedAgencyIds ?? []).Distinct().ToList() };
        var row = await db.SiteSettings.FirstOrDefaultAsync(x => x.Key == SettingsKey);
        if (row == null) db.SiteSettings.Add(new SiteSetting { Key = SettingsKey, Value = Json.Serialize(clean) });
        else row.Value = Json.Serialize(clean);
        await db.SaveChangesAsync();
        return await SettingsAsync();
    }

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    // ---------------- Seller: connections ----------------
    public async Task<SupplierApiAvailabilityDto> AvailabilityAsync(int sellerId)
    {
        var s = await SettingsAsync();
        var u = await db.Users.AsNoTracking().FirstAsync(x => x.Id == sellerId);
        var min = Enum.Parse<PlanTier>(s.MinPlan);
        string? reason = !s.Enabled ? "Supplier APIs are switched off by Marketplace4Travel."
            : s.BlockedAgencyIds.Contains(sellerId) ? "Your agency can't use supplier APIs right now. Contact Marketplace4Travel support."
            : u.Plan < min ? $"Connecting a supplier API needs the {PlanRules.Name(min)} plan or higher." : null;
        return new SupplierApiAvailabilityDto(s.Enabled, reason == null, reason, s.MinPlan, u.Plan >= PlanTier.PremiumPlus, s.Types.Where(t => t.Enabled).ToList());
    }

    public async Task<List<SupplierConnectionDto>> MineAsync(int sellerId) => await ListAsync(db.SupplierConnections.Where(c => c.SellerId == sellerId && !c.Deleted), false);

    private async Task<List<SupplierConnectionDto>> ListAsync(IQueryable<SupplierConnection> q, bool admin)
    {
        var s = await SettingsAsync();
        var rows = await q.AsNoTracking().Include(c => c.Seller).OrderByDescending(c => c.Id).Take(500).ToListAsync();
        var invIds = rows.Select(r => r.InventoryId).ToList();
        var invs = await db.Inventories.AsNoTracking().Where(i => invIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id);
        var counts = await db.Bookings.AsNoTracking().Where(b => invIds.Contains(b.InventoryId)).GroupBy(b => b.InventoryId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);
        return rows.Select(c =>
        {
            var inv = invs.GetValueOrDefault(c.InventoryId);
            var type = s.Types.FirstOrDefault(t => t.Code == c.Type);
            return new SupplierConnectionDto(c.Id, c.Type, type?.Name ?? c.Type, c.Name, c.Environment, c.Login, c.SecretEncrypted != null, c.IpAddress, c.InventoryType, c.Airlines,
                Mode(c, type).ToString(), c.Audience.ToString(), c.Active, c.AdminSuspended, c.AdminNote, StatusOf(c, s, c.Seller, AirssistClient.Simulated(config, env, Url(type, c))),
                (inv?.AgentMarkupType ?? MarkupType.Fixed).ToString(), inv?.AgentMarkup ?? 0, (inv?.HandshakeMarkupType ?? MarkupType.Fixed).ToString(), inv?.HandshakeMarkup ?? 0,
                (inv?.OpenMarkupType ?? MarkupType.Fixed).ToString(), inv?.OpenMarkup ?? 0, c.LastSearchAt, c.LastError, c.Searches, counts.GetValueOrDefault(c.InventoryId), c.CreatedAt,
                admin ? c.SellerId : null, admin ? c.Seller.AgencyName : null, admin ? c.Seller.Plan.ToString() : null, type?.Product,
                c.Type == Sports365Service.TypeCode ? Sports365Service.SplitSecret(SecretOf(c)).ApiKey != null : null);
        }).ToList();
    }

    /// <summary>Why a connection is (not) live, in words.</summary>
    private static string StatusOf(SupplierConnection c, SupplierApiSettingsDto s, User seller, bool airssistSimulated = false)
    {
        var type = s.Types.FirstOrDefault(t => t.Code == c.Type);
        if (c.AdminSuspended) return "Suspended by Marketplace4Travel";
        if (!s.Enabled) return "Supplier APIs switched off";
        if (type is not { Enabled: true }) return "This API type is switched off";
        if (s.BlockedAgencyIds.Contains(c.SellerId)) return "Agency blocked by Marketplace4Travel";
        if (seller.Plan < Enum.Parse<PlanTier>(s.MinPlan)) return "Plan too low";
        if (seller.Status != AccountStatus.Active) return "Agency not active";
        if (Url(type, c) == null && c.Type != "SIMULATED" && !(c.Type == AirportService.TypeCode && airssistSimulated)) return $"No {c.Environment.ToLowerInvariant()} address set yet";
        if (!c.Active) return "Paused";
        return "Live";
    }

    /// <summary>The booking mode that applies: Instant only when the API type can book.</summary>
    private static SupplierApiMode Mode(SupplierConnection c, SupplierApiTypeDto? t) => t?.CanBook == true ? c.Mode : SupplierApiMode.Request;

    public static string? Url(SupplierApiTypeDto? t, SupplierConnection c) => c.Environment == "Live" ? t?.LiveUrl : t?.TestUrl;

    /// <summary>The connection's password / API key in plain text (for the supplier call only; never sent to a screen). Null when it can't be read.</summary>
    public string? SecretOf(SupplierConnection c)
    {
        try { return c.SecretEncrypted == null ? null : Secrets.Unprotect(c.SecretEncrypted); } catch { return null; }
    }

    public async Task<SupplierConnectionDto> SaveAsync(int sellerId, int? id, SupplierConnectionRequest r)
    {
        var avail = await AvailabilityAsync(sellerId);
        if (!avail.Allowed) throw new AppException(avail.Reason!, 403);
        var type = avail.Types.FirstOrDefault(t => t.Code == r.Type) ?? throw new AppException("Choose an API type that Marketplace4Travel has switched on.");
        var name = (r.Name ?? "").Trim();
        if (name.Length == 0) throw new AppException("Give the connection a name (e.g. \"My Sports Events 365 account\").");
        var c = id == null ? new SupplierConnection { SellerId = sellerId }
            : await db.SupplierConnections.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == sellerId && !x.Deleted) ?? throw new AppException("Not found", 404);
        if (id != null && c.Type != r.Type) throw new AppException("The API type can't be changed. Add a new connection instead.");
        c.Type = type.Code;
        c.Name = name[..Math.Min(name.Length, 80)];
        c.Environment = r.Environment == "Live" ? "Live" : "Test";
        c.Login = (r.Login ?? "").Trim();
        var sports = c.Type == Sports365Service.TypeCode;
        if (sports)
        {
            // Sports Events 365: username + password + API key; the password and the key are kept together in one encrypted value.
            var (oldPass, oldKey) = Sports365Service.SplitSecret(SecretOf(c));
            var pass = string.IsNullOrWhiteSpace(r.Secret) ? oldPass : r.Secret;
            var key = string.IsNullOrWhiteSpace(r.ApiKey) ? oldKey : r.ApiKey.Trim();
            if ((pass?.Length ?? 0) > 500 || (key?.Length ?? 0) > 500) throw new AppException("That password or API key is too long.");
            c.SecretEncrypted = pass == null && key == null ? null : Secrets.Protect(Sports365Service.JoinSecret(pass, key));
        }
        else if (!string.IsNullOrWhiteSpace(r.Secret)) c.SecretEncrypted = Secrets.Protect(r.Secret.Trim());
        c.IpAddress = Blank(r.IpAddress);
        c.InventoryType = Math.Clamp(r.InventoryType ?? 0, 0, 99);
        c.Airlines = string.Join(",", (r.Airlines ?? "").Split(',', ' ', ';').Select(a => a.Trim().ToUpperInvariant()).Where(a => a.Length == 2)) is { Length: > 0 } al ? al : null;
        c.Mode = type.CanBook && Enum.TryParse<SupplierApiMode>(r.Mode, out var m) ? m : SupplierApiMode.Request; // not integrated → offline booking
        c.Audience = Enum.TryParse<SupplierApiAudience>(r.Audience, out var a) ? a : SupplierApiAudience.Handshake;
        if (c.Audience == SupplierApiAudience.Open && !avail.CanOpen) throw new AppException("Opening fares to every agent needs the Premium Plus plan.");
        c.Active = r.Active ?? true;
        var airport = c.Type == AirportService.TypeCode;
        var azo = c.Type == AirportzoService.TypeCode;
        if (azo)
        {
            // Airportzo: username + password (HTTP Basic); no IP or airline filter.
            c.IpAddress = null; c.Airlines = null; c.InventoryType = 0;
            if (c.Login.Length == 0) throw new AppException("Enter your Airportzo username.");
            if (c.SecretEncrypted == null) throw new AppException("Enter your Airportzo password.");
        }
        else if (airport)
        {
            // Airssist: only the API key (the "Api-Key" header); no user ID, IP or airline filter.
            c.IpAddress = null; c.Airlines = null; c.InventoryType = 0;
            if (c.SecretEncrypted == null) throw new AppException("Enter your Airssist API key.");
        }
        else if (sports)
        {
            c.IpAddress = null; c.Airlines = null; c.InventoryType = 0;
            var (p0, k0) = Sports365Service.SplitSecret(SecretOf(c));
            if (c.Login.Length == 0) throw new AppException("Enter your Sports Events 365 username.");
            if (p0 == null) throw new AppException("Enter your Sports Events 365 password.");
            if (k0 == null) throw new AppException("Enter your Sports Events 365 API key.");
        }
        else if (c.Type != "SIMULATED")
        {
            if (c.Login.Length == 0) throw new AppException("Enter your user ID for this API.");
            if (c.SecretEncrypted == null) throw new AppException("Enter your password for this API.");
            if (c.Type == "JCP" && c.IpAddress == null) throw new AppException("Enter the IP address registered with JCP.");
        }
        c.UpdatedAt = DateTime.UtcNow;

        // The hidden listing: carries bookings and the seller's price levels (markups over the API fare).
        var inv = id == null ? null : await db.Inventories.FirstOrDefaultAsync(i => i.Id == c.InventoryId);
        if (inv == null)
        {
            var seller = await db.Users.AsNoTracking().FirstAsync(u => u.Id == sellerId);
            inv = new Inventory
            {
                SellerId = sellerId, Category = airport || azo ? InventoryCategory.AirportService : sports ? InventoryCategory.Event : InventoryCategory.Airline, Status = InventoryStatus.Paused, Visibility = Visibility.Private,
                Unit = airport || azo ? "pax" : sports ? "ticket" : "seat", Currency = airport || azo || sports ? AirportService.TradeCurrency(seller) : "INR", TotalQuantity = 0, AvailableQuantity = 0, NetPrice = 0,
            };
            db.Inventories.Add(inv);
        }
        inv.Title = azo ? $"Live airport services (Airportzo): {c.Name}" : airport ? $"Live airport services: {c.Name}" : sports ? $"Live sports events: {c.Name}" : $"Live fares: {c.Name}";
        inv.Description = azo ? "Airport services from Airportzo (the seller's own Airportzo account). Sent to Airportzo automatically when confirmed."
            : airport ? "Airport services from Airssist (the seller's own Airssist account). Sent to Airssist automatically when confirmed."
            : sports ? "Sports tickets from Sports Events 365 (the seller's own account). Ordered automatically when confirmed; tickets delivered to the booking."
            : $"Fares from {type.Name} (supplier API connection). Booked by the seller in their own {c.Type} account.";
        inv.BookingMode = c.Mode == SupplierApiMode.Instant ? BookingMode.Online : BookingMode.Offline; // Offline = the seller confirms after booking it in their own account
        (inv.AgentMarkupType, inv.AgentMarkup) = Markup(r.AgentMarkupType, r.AgentMarkup);
        (inv.HandshakeMarkupType, inv.HandshakeMarkup) = Markup(r.HandshakeMarkupType, r.HandshakeMarkup);
        (inv.OpenMarkupType, inv.OpenMarkup) = Markup(r.OpenMarkupType, r.OpenMarkup);
        if (id == null) db.SupplierConnections.Add(c);
        await db.SaveChangesAsync();
        if (inv.SupplierConnectionId != c.Id || c.InventoryId != inv.Id) { inv.SupplierConnectionId = c.Id; c.InventoryId = inv.Id; await db.SaveChangesAsync(); }
        Forget(c.Id);
        return (await ListAsync(db.SupplierConnections.Where(x => x.Id == c.Id), false))[0];
    }

    private static (MarkupType, decimal) Markup(string? type, decimal? value)
    {
        var v = Math.Round(value ?? 0, 2);
        if (v < 0) throw new AppException("Markups can't be negative.");
        var t = type == nameof(MarkupType.Percent) ? MarkupType.Percent : MarkupType.Fixed;
        if (t == MarkupType.Percent && v > 100) throw new AppException("A percentage markup can't be more than 100%.");
        return (t, v);
    }

    public async Task DeleteAsync(int sellerId, int id)
    {
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.Id == id && x.SellerId == sellerId && !x.Deleted) ?? throw new AppException("Not found", 404);
        c.Deleted = true; c.Active = false; c.SecretEncrypted = null; c.UpdatedAt = DateTime.UtcNow; // bookings keep their listing
        await db.SaveChangesAsync();
        Forget(c.Id);
    }

    public async Task<SupplierTestDto> TestAsync(int sellerId, int id, SupplierTestRequest r)
    {
        var c = await db.SupplierConnections.Include(x => x.Seller).FirstOrDefaultAsync(x => x.Id == id && x.SellerId == sellerId && !x.Deleted) ?? throw new AppException("Not found", 404);
        var s = await SettingsAsync();
        var type = s.Types.FirstOrDefault(t => t.Code == c.Type && t.Enabled) ?? throw new AppException("This API type is switched off by Marketplace4Travel.");
        if (c.Type == AirportService.TypeCode)
            return await services.GetRequiredService<AirportService>().TestConnectionAsync(c, Url(type, c), SecretOf(c), r.Airport, r.ServiceType, r.Date);
        if (c.Type == AirportzoService.TypeCode)
            return await services.GetRequiredService<AirportzoService>().TestConnectionAsync(c, Url(type, c), r.Airport, r.ServiceType, r.Date);
        if (c.Type == Sports365Service.TypeCode)
            return await services.GetRequiredService<Sports365Service>().TestConnectionAsync(c, Url(type, c), SecretOf(c));
        throw new AppException("This API type has no connection test.");
    }

    // ---------------- Admin ----------------
    public Task<List<SupplierConnectionDto>> AdminListAsync() => ListAsync(db.SupplierConnections.Where(c => !c.Deleted), true);

    public async Task SuspendAsync(int id, SupplierSuspendRequest r, string admin)
    {
        var c = await db.SupplierConnections.FirstOrDefaultAsync(x => x.Id == id && !x.Deleted) ?? throw new AppException("Not found", 404);
        if (r.Suspend && string.IsNullOrWhiteSpace(r.Note)) throw new AppException("Give a reason: the agency sees it.");
        c.AdminSuspended = r.Suspend; c.AdminNote = r.Suspend ? r.Note!.Trim() : null; c.UpdatedAt = DateTime.UtcNow;
        await notify.NotifyAsync(c.SellerId, "supplierapi.suspend", r.Suspend ? "Supplier API suspended" : "Supplier API back on",
            r.Suspend ? $"Marketplace4Travel suspended your API connection \"{c.Name}\": {c.AdminNote}" : $"Your API connection \"{c.Name}\" is live again.", "/app/supplier-apis");
        await db.SaveChangesAsync();
        Forget(c.Id);
        log.LogInformation("Supplier API {Id} {Action} by {Admin}", id, r.Suspend ? "suspended" : "resumed", admin);
    }

    private void Forget(int connectionId) => cache.Remove($"sapi:gen:{connectionId}");
}

[ApiController]
[Authorize]
[Route("api/supplier-apis")]
public class SupplierApisController(SupplierApiService svc) : ControllerBase
{
    [HttpGet("availability")] public Task<SupplierApiAvailabilityDto> Availability() => svc.AvailabilityAsync(User.UserId());
    [HttpGet] public Task<List<SupplierConnectionDto>> Mine() => svc.MineAsync(User.UserId());
    // Supplier logins (Airssist / Sports Events 365 / Airportzo) are the agency's own accounts: a Super admin switched into the agency
    // may not add one or change its login / password (27 Nov 2026). Other settings (markups, mode, who sees it) may still be changed.
    [HttpPost] public Task<SupplierConnectionDto> Create(SupplierConnectionRequest r) { User.BlockWhenSwitched("connect a supplier API login"); return svc.SaveAsync(User.UserId(), null, r); }
    [HttpPut("{id:int}")]
    public async Task<SupplierConnectionDto> Update(int id, SupplierConnectionRequest r)
    {
        if (User.IsSwitched() && (!string.IsNullOrWhiteSpace(r.Secret) || !string.IsNullOrWhiteSpace(r.ApiKey) || await svc.LoginOfAsync(User.UserId(), id) != (r.Login ?? "").Trim()))
            User.BlockWhenSwitched("change a supplier API login, password or key");
        return await svc.SaveAsync(User.UserId(), id, r);
    }
    [HttpDelete("{id:int}")] public async Task<IActionResult> Delete(int id) { await svc.DeleteAsync(User.UserId(), id); return NoContent(); }
    [HttpPost("{id:int}/test")] public Task<SupplierTestDto> Test(int id, SupplierTestRequest r) => svc.TestAsync(User.UserId(), id, r);
}

[ApiController]
[Route("api/admin/supplier-apis")]
[Authorize(Roles = nameof(UserRole.Admin))]
public class AdminSupplierApisController(SupplierApiService svc) : ControllerBase
{
    [HttpGet("settings")] public Task<SupplierApiSettingsDto> Settings() => svc.SettingsAsync();
    [HttpPut("settings")] public Task<SupplierApiSettingsDto> SaveSettings(SupplierApiSettingsDto s) => svc.SaveSettingsAsync(s);
    [HttpGet("connections")] public Task<List<SupplierConnectionDto>> Connections() => svc.AdminListAsync();
    [HttpPost("connections/{id:int}/suspend")]
    public async Task<IActionResult> Suspend(int id, SupplierSuspendRequest r) { await svc.SuspendAsync(id, r, User.Identity?.Name ?? "admin"); return Ok(new { message = r.Suspend ? "Suspended." : "Back on." }); }
}
